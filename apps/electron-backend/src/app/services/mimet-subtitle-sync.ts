import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MimetSubtitleSyncResult } from '@iptvnator/shared/interfaces';
import {
    levelFilter,
    matchSubtitles,
    readLevels,
    readSubtitleLines,
} from './mimet-subtitle-match';

const LOOK_EVERY_MS = 10_000;
/** Played time without a clear match after which it gives up. */
const LISTEN_AT_MOST_SECONDS = 5 * 60;
/** Looks without a single level: the filter was refused, or it is paused. */
const EMPTY_LOOKS = 12;
/** A paused film is waited for, but not for ever. */
const WAIT_AT_MOST_MS = 15 * 60_000;
/** Two looks in a row must agree this closely. */
const SAME_SECONDS = 0.3;

export interface SubtitleSyncPlayer {
    /** The subtitle file the session shows now, if it was added by the user. */
    subtitleFile(sessionId: string): string | null;
    /** Puts the listening filter in, or takes it out with null. */
    listen(sessionId: string, filter: string | null): void;
    setDelay(sessionId: string, seconds: number): void;
}

function readTimings(file: string): string {
    const bytes = readFileSync(file);
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe;
    return bytes.toString(wide ? 'utf16le' : 'utf8');
}

/**
 * Mimet: automatic subtitle timing. Listens to the film that is playing, so
 * the provider sees no second connection, and sets the subtitle delay once
 * the lines clearly sit on the speech.
 */
export class MimetSubtitleSync {
    private running: { sessionId: string; stop: () => void } | null = null;

    constructor(
        private readonly player: SubtitleSyncPlayer,
        private readonly lookEveryMs = LOOK_EVERY_MS
    ) {}

    stop(sessionId?: string): void {
        if (!sessionId || this.running?.sessionId === sessionId)
            this.running?.stop();
    }

    async start(sessionId: string): Promise<MimetSubtitleSyncResult> {
        this.stop();
        const file = this.player.subtitleFile(sessionId);
        const lines = file ? readSubtitleLines(readTimings(file)) : [];
        if (!lines.length) return { status: 'unreadable' };

        const folder = join(tmpdir(), 'mimet-subtitles');
        mkdirSync(folder, { recursive: true });
        const levels = join(folder, `levels-${Date.now()}.txt`);
        this.player.listen(sessionId, levelFilter(levels));

        let stopped = false;
        let wake: () => void = () => undefined;
        const run = {
            sessionId,
            stop: () => {
                stopped = true;
                wake();
            },
        };
        this.running = run;
        const until = Date.now() + WAIT_AT_MOST_MS;
        let before: number | null = null;
        let empty = 0;
        try {
            while (Date.now() < until) {
                await new Promise<void>((resolve) => {
                    const timer = setTimeout(resolve, this.lookEveryMs);
                    wake = () => {
                        clearTimeout(timer);
                        resolve();
                    };
                });
                // Another film, another subtitle or a closed player.
                if (stopped || this.player.subtitleFile(sessionId) !== file)
                    return { status: 'stopped' };
                const heard = readLevels(this.readHeard(levels));
                if (!heard.middle.length && ++empty >= EMPTY_LOOKS) break;
                const delay = matchSubtitles(heard, lines);
                if (
                    delay !== null &&
                    before !== null &&
                    Math.abs(delay - before) < SAME_SECONDS
                ) {
                    this.player.setDelay(sessionId, delay);
                    return { status: 'done', delaySeconds: delay };
                }
                before = delay;
                if (heard.middle.length / 20 > LISTEN_AT_MOST_SECONDS) break;
            }
            return { status: 'unsure' };
        } finally {
            if (this.running === run) this.running = null;
            this.quietly(() => this.player.listen(sessionId, null));
            // The player lets go of the file a moment later.
            setTimeout(
                () => this.quietly(() => rmSync(levels, { force: true })),
                3000
            ).unref();
        }
    }

    private readHeard(file: string): string {
        try {
            return readFileSync(file, 'utf8');
        } catch {
            return '';
        }
    }

    private quietly(action: () => void): void {
        try {
            action();
        } catch {
            // The session may be gone, and its filter with it.
        }
    }
}
