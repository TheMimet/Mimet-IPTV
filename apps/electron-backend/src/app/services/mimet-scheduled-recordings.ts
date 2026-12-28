import { app } from 'electron';
import {
    createWriteStream,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import {
    nextWeeklyRecording,
    type MimetRecordingRequest,
    type MimetScheduledRecording,
} from '@iptvnator/shared/interfaces';
import { getDatabase } from '../database/connection';
import * as schema from '../database/schema';
import { broadcastRecordingsUpdate } from '../events/database/recording-broadcast';

/**
 * Mimet: recordings scheduled from the programme guide ("Kaydet"). While
 * the app runs (in the tray or minimized is fine), the stream is fetched
 * straight from the provider into a .ts file from a minute before the start
 * to two minutes after the end. MPEG-TS streams are piped as they come;
 * HLS playlists are followed segment by segment. Each run appears in the
 * Recordings manager like a recording started from the player. A weekly
 * recording plans itself again for the next week and gets wider margins,
 * because next week's start is not read from the guide.
 */
const LEAD_MS = 60_000;
const TAIL_MS = 120_000;
const WEEKLY_LEAD_MS = 5 * 60_000;
const WEEKLY_TAIL_MS = 15 * 60_000;
const CHECK_MS = 20_000;
const RETRY_MS = 4_000;
/** A window that does not answer cannot hold a recording back. */
const ANSWER_MS = 25_000;
const USER_AGENT = 'VLC/3.0.20 LibVLC/3.0.20';

interface Active {
    abort: AbortController;
    rowId: Promise<number | null>;
    path: string;
    failures: number;
}

function safeName(value: string) {
    return (
        value
            // eslint-disable-next-line no-control-regex -- file names
            .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 80) || 'Kayit'
    );
}

function stamp(ms: number) {
    const d = new Date(ms);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}`;
}

const startsAt = (item: MimetScheduledRecording) =>
    item.start - (item.weekly ? WEEKLY_LEAD_MS : LEAD_MS);
const stopsAt = (item: MimetScheduledRecording) =>
    item.end + (item.weekly ? WEEKLY_TAIL_MS : TAIL_MS);

export class MimetScheduledRecordings {
    private items: MimetScheduledRecording[] = [];
    private readonly active = new Map<string, Active>();
    private timer?: ReturnType<typeof setInterval>;
    /** Asks the window whether the account is free; false without a window. */
    ask: (request: MimetRecordingRequest) => boolean = () => false;
    /** When a due recording was first asked about, until the answer. */
    private readonly asked = new Map<string, number>();
    private loaded = false;

    private file() {
        return join(app.getPath('userData'), 'mimet-scheduled-recordings.json');
    }

    private load() {
        if (this.loaded) return;
        this.loaded = true;
        try {
            const value = JSON.parse(readFileSync(this.file(), 'utf8'));
            this.items = Array.isArray(value) ? value : [];
        } catch {
            this.items = [];
        }
    }

    private save() {
        try {
            writeFileSync(this.file(), JSON.stringify(this.items), 'utf8');
        } catch (error) {
            console.warn('[Mimet recordings] schedule not saved', error);
        }
    }

    start() {
        this.load();
        if (!this.timer) {
            this.timer = setInterval(() => this.check(), CHECK_MS);
            this.check();
        }
    }

    list(): MimetScheduledRecording[] {
        this.load();
        return this.items.map((item) => ({
            ...item,
            url: '',
            running: this.active.has(item.id),
        }));
    }

    add(item: MimetScheduledRecording): MimetScheduledRecording[] {
        this.load();
        if (
            !item ||
            typeof item.id !== 'string' ||
            !/^https?:\/\//i.test(String(item.url)) ||
            !(item.end > item.start) ||
            item.end < Date.now()
        )
            throw new Error('Invalid recording schedule');
        this.items = this.items
            .filter((i) => i.id !== item.id)
            .concat({ ...item, running: false });
        this.save();
        this.start();
        return this.list();
    }

    cancel(id: string): MimetScheduledRecording[] {
        this.load();
        this.items = this.items.filter((i) => i.id !== id);
        this.active.get(id)?.abort.abort();
        this.save();
        return this.list();
    }

    setWeekly(id: string, weekly: boolean): MimetScheduledRecording[] {
        this.load();
        this.items = this.items.map((i) =>
            i.id === id ? { ...i, weekly } : i
        );
        this.save();
        return this.list();
    }

    /** Over: gone, or planned for next week. A cancelled one stays gone. */
    private done(id: string) {
        this.items = this.items.flatMap((i) =>
            i.id !== id
                ? [i]
                : i.weekly
                  ? [nextWeeklyRecording(i, Date.now())]
                  : []
        );
    }

    shutdown() {
        if (this.timer) clearInterval(this.timer);
        this.active.forEach((run) => run.abort.abort());
    }

    private check() {
        const now = Date.now();
        let changed = false;
        for (const item of this.items.slice()) {
            const stopAt = stopsAt(item);
            if (now >= stopAt) {
                // Done (or missed while the PC was off).
                if (!this.active.has(item.id)) {
                    this.done(item.id);
                    changed = true;
                }
                continue;
            }
            if (now >= startsAt(item) && !this.active.has(item.id))
                this.request(item, now);
        }
        if (changed) this.save();
    }

    /** Asked again at every check while the account is in use. */
    private request(item: MimetScheduledRecording, now: number) {
        const since = this.asked.get(item.id);
        if (since !== undefined && now - since < ANSWER_MS) return;
        const { id, url, title } = item;
        if (since === undefined && this.ask({ id, url, title })) {
            this.asked.set(id, now);
            return;
        }
        this.asked.delete(id);
        this.begin(item);
    }

    answer(id: string, allowed: boolean) {
        if (!this.asked.delete(id) || !allowed) return;
        const item = this.items.find((i) => i.id === id);
        if (item && !this.active.has(id) && Date.now() < stopsAt(item))
            this.begin(item);
    }

    /** Ends the run; a weekly recording stays planned for next week. */
    stop(id: string) {
        this.active.get(id)?.abort.abort();
    }

    private begin(item: MimetScheduledRecording) {
        const directory = item.directory?.trim() || app.getPath('downloads');
        mkdirSync(directory, { recursive: true });
        const path = join(
            directory,
            `${safeName(item.channelName)} - ${safeName(item.title)} - ${stamp(item.start)}.ts`
        );
        const abort = new AbortController();
        const rowId = this.insertRow(item, path);
        const run: Active = { abort, rowId, path, failures: 0 };
        this.active.set(item.id, run);
        const stopAt = stopsAt(item);
        const timer = setTimeout(
            () => abort.abort(),
            Math.max(0, stopAt - Date.now())
        );
        void this.capture(item, run, stopAt)
            .catch(() => undefined)
            .finally(async () => {
                clearTimeout(timer);
                this.active.delete(item.id);
                this.done(item.id);
                this.save();
                await this.finish(run, Date.now() >= stopAt - 5000);
            });
    }

    private async insertRow(item: MimetScheduledRecording, path: string) {
        try {
            const db = await getDatabase();
            const result = await db.insert(schema.recordings).values({
                sessionId: `mimet-scheduled-${item.id}`,
                ownerPid: process.pid,
                status: 'recording',
                filePath: path,
                channelName: item.channelName || 'Kanal',
                channelLogoUrl: item.logo,
                playlistId: item.playlistId,
                playlistName: item.playlistName,
                sourceType: 'xtream',
                programTitle: item.title,
                programStart: new Date(item.start).toISOString(),
                programStop: new Date(item.end).toISOString(),
                startedAt: new Date().toISOString(),
            });
            broadcastRecordingsUpdate();
            return Number(result.lastInsertRowid);
        } catch (error) {
            console.warn('[Mimet recordings] row not saved', error);
            return null;
        }
    }

    private async finish(run: Active, reachedEnd: boolean) {
        const rowId = await run.rowId;
        if (rowId === null) return;
        let size = 0;
        try {
            size = (await stat(run.path)).size;
        } catch {
            size = 0;
        }
        const status =
            size === 0 ? 'failed' : reachedEnd ? 'completed' : 'interrupted';
        try {
            const db = await getDatabase();
            await db
                .update(schema.recordings)
                .set({
                    status,
                    endedAt: new Date().toISOString(),
                    fileSizeBytes: size,
                    ...(size === 0
                        ? { errorMessage: 'Yayın kaydedilemedi.' }
                        : {}),
                    updatedAt: new Date().toISOString(),
                })
                .where(
                    and(
                        eq(schema.recordings.id, rowId),
                        eq(schema.recordings.status, 'recording')
                    )
                );
            broadcastRecordingsUpdate();
        } catch (error) {
            console.warn('[Mimet recordings] row not finished', error);
        }
    }

    /** Fetches until `stopAt`, reconnecting after drops. */
    private async capture(
        item: MimetScheduledRecording,
        run: Active,
        stopAt: number
    ) {
        const out = createWriteStream(run.path, { flags: 'a' });
        try {
            while (!run.abort.signal.aborted && Date.now() < stopAt) {
                try {
                    if (/\.m3u8?(\?|$)/i.test(item.url))
                        await this.captureHls(item.url, out, run.abort.signal);
                    else await this.captureStream(item.url, out, run);
                } catch (error) {
                    if (run.abort.signal.aborted) break;
                    run.failures++;
                    console.warn(
                        `[Mimet recordings] stream dropped (${run.failures})`,
                        (error as Error)?.message
                    );
                }
                if (run.abort.signal.aborted) break;
                await new Promise((r) => setTimeout(r, RETRY_MS));
            }
        } finally {
            await new Promise<void>((resolve) => out.end(() => resolve()));
        }
    }

    private async captureStream(
        url: string,
        out: NodeJS.WritableStream,
        run: Active
    ) {
        const response = await fetch(url, {
            headers: { 'User-Agent': USER_AGENT },
            signal: run.abort.signal,
        });
        if (!response.ok || !response.body)
            throw new Error(`HTTP ${response.status}`);
        const type = response.headers.get('content-type') || '';
        if (/mpegurl/i.test(type)) {
            await response.body.cancel().catch(() => undefined);
            return this.captureHls(url, out, run.abort.signal);
        }
        const reader = response.body.getReader();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && !out.write(Buffer.from(value)))
                await new Promise((r) => out.once('drain', r));
        }
    }

    private async captureHls(
        url: string,
        out: NodeJS.WritableStream,
        signal: AbortSignal
    ) {
        const seen = new Set<string>();
        let playlist = url;
        while (!signal.aborted) {
            const response = await fetch(playlist, {
                headers: { 'User-Agent': USER_AGENT },
                signal,
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const base = response.url || playlist;
            const lines = (await response.text())
                .split(/\r?\n/)
                .map((l) => l.trim());
            const variant = lines.findIndex((l) =>
                l.startsWith('#EXT-X-STREAM-INF')
            );
            if (variant >= 0 && lines[variant + 1]) {
                playlist = new URL(lines[variant + 1], base).href;
                continue;
            }
            const target =
                Number(
                    (
                        lines.find((l) =>
                            l.startsWith('#EXT-X-TARGETDURATION')
                        ) || ''
                    ).split(':')[1]
                ) || 6;
            for (const line of lines) {
                if (!line || line.startsWith('#')) continue;
                const segment = new URL(line, base).href;
                if (seen.has(segment)) continue;
                seen.add(segment);
                const part = await fetch(segment, {
                    headers: { 'User-Agent': USER_AGENT },
                    signal,
                });
                if (!part.ok) continue;
                const data = Buffer.from(await part.arrayBuffer());
                if (!out.write(data))
                    await new Promise((r) => out.once('drain', r));
            }
            if (lines.some((l) => l.startsWith('#EXT-X-ENDLIST'))) return;
            await new Promise((r) => setTimeout(r, (target * 1000) / 2));
        }
    }
}

export const mimetScheduledRecordings = new MimetScheduledRecordings();
