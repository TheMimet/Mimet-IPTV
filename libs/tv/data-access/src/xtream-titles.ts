import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';
import { text } from '@iptvnator/tv/util';
import type { Source } from '@iptvnator/tv/util';
import type { ProviderGateway } from './gateway';
import { tvLog } from './tv-log';

type Row = Record<string, unknown>;

/**
 * Mimet: search without the whole list. On the owner's TV a whole list does
 * not fit and downloading the films froze the screen for 8 s, so a search
 * keeps only id, category and name of each title, on the TV for a week, so
 * even the owner's 32,000 films fit. A later search takes no download.
 * The titles arrive a category at a time; see {@link TitleIndex.build}.
 */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const VERSION = 2;
/**
 * Room for the owner's 32,000 films (about 1.2 million characters as id,
 * category and name only) within the TV's web storage. Progress and
 * settings come first: when they no longer fit, kept titles are dropped
 * (see dropSearchTitles).
 */
const MAX_KEPT_CHARS = 2500000;
const PREFIX = 'mimet:titles:';
/** Search titles are gathered this long after connecting. */
export const WARM_AFTER_MS = 15000;
/** Titles per stored piece. */
const PART_SIZE = 4000;
/** A signal that never aborts, for work no viewer waits on. */
const NEVER = new AbortController().signal;

/** Removes every kept title list; true when one was removed. */
export function dropSearchTitles() {
    let dropped = false;
    try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
            const key = localStorage.key(i);
            if (key && key.indexOf(PREFIX) === 0) {
                localStorage.removeItem(key);
                dropped = true;
            }
        }
    } catch {
        // Storage unavailable.
    }
    return dropped;
}
/** id, name, category, extension, added, artwork */
type Entry = [string, string, string, string, string, string?];
interface Index {
    at: number;
    rows: Row[];
    /** Lower-case and normalized names, made on first search. */
    keys?: { lower: string; normalized: string }[];
}

export class TitleIndex {
    private held = new Map<string, Promise<Index>>();
    constructor(
        private sourceId: string,
        private categories: (
            type: string,
            signal: AbortSignal
        ) => Promise<string[]>,
        private category: (
            type: string,
            id: string,
            signal: AbortSignal
        ) => Promise<Row[]>,
        /** The whole list as title lines from the TV service, when it runs. */
        private whole?: (type: string, signal: AbortSignal) => Promise<unknown>,
        private now = () => Date.now()
    ) {}
    private key(type: string) {
        return `${PREFIX}${this.sourceId}:${type}`;
    }
    /** The titles of a list, from memory, the TV, or one category at a time. */
    private index(type: string, signal: AbortSignal): Promise<Index> {
        let held = this.held.get(type);
        if (!held) {
            // A newer search cancels the older one, not the titles it started.
            held = this.read(type)
                .then((kept) => {
                    if (!kept) return this.build(type, NEVER);
                    // Kept titles answer now; the lines bring their artwork later.
                    void this.lines(type, false).then((index) => {
                        if (index) this.held.set(type, Promise.resolve(index));
                    });
                    return kept;
                })
                .catch((error: unknown) => {
                    this.held.delete(type);
                    throw error;
                });
            this.held.set(type, held);
        }
        return whileWanted(held, signal);
    }
    /** Kept titles: a first line "v|savedAt", then "id\tcategory\tname" per title. */
    private async read(type: string): Promise<Index | undefined> {
        try {
            const head = localStorage.getItem(this.key(type));
            if (!head) return undefined;
            const [version, at, parts] = head.split('|').map(Number);
            if (version !== VERSION || !(this.now() - at <= KEEP_MS))
                return undefined;
            const rows: Row[] = [];
            const breathe = breather(NEVER);
            for (let part = 0; part < parts; part++) {
                const raw = localStorage.getItem(`${this.key(type)}:${part}`);
                if (raw === null) return undefined;
                const lines = raw.split('\n');
                for (const line of lines) {
                    const [id, category, name] = line.split('\t');
                    if (id && name)
                        rows.push(toRow([id, name, category, '', '']));
                    await breathe();
                }
            }
            return rows.length ? { at, rows } : undefined;
        } catch {
            return undefined;
        }
    }

    /**
     * The whole list from one request: the TV service reduces it to lines
     * while it arrives, in seconds instead of the 31 s that 80 categories
     * took on the owner's TV. Undefined without the service.
     */
    private async lines(type: string, kept = true): Promise<Index | undefined> {
        if (!this.whole) return undefined;
        const started = this.now();
        let text: unknown;
        try {
            text = await this.whole(type, NEVER);
        } catch {
            return undefined;
        }
        if (typeof text !== 'string' || !text) return undefined;
        const entries: Entry[] = [];
        const breathe = breather(NEVER);
        for (const line of text.split('\n')) {
            const [id, category, name, extension, artwork, added] =
                line.split('\t');
            if (id && name)
                entries.push([id, name, category, extension, added, artwork]);
            await breathe();
        }
        if (!entries.length) return undefined;
        const at = this.now();
        if (kept) void this.keep(type, at, entries).catch(() => undefined);
        tvLog().info(
            'lists',
            `Search titles for ${type}: ${entries.length} from the TV service in ${((at - started) / 1000).toFixed(1)} s`
        );
        return { at, rows: entries.map(toRow) };
    }

    private async build(type: string, signal: AbortSignal): Promise<Index> {
        const fast = await this.lines(type);
        if (fast) return fast;
        const started = this.now();
        const ids = await this.categories(type, signal);
        const entries: Entry[] = [];
        const seen = new Set<string>();
        let next = 0;
        let failed = 0;
        const worker = async () => {
            while (next < ids.length) {
                const id = ids[next++];
                if (signal.aborted) throw abortError();
                const rows = await this.category(type, id, signal).catch(
                    (error: unknown) => {
                        if (signal.aborted) throw error;
                        failed++;
                        return [] as Row[];
                    }
                );
                for (const row of rows) {
                    const entry = toEntry(row);
                    if (!entry[2]) entry[2] = id;
                    if (!entry[0] || seen.has(entry[0])) continue;
                    seen.add(entry[0]);
                    entries.push(entry);
                }
                await pause(signal);
            }
        };
        await Promise.all([worker(), worker(), worker()]);
        const at = this.now();
        // A partial index is used for now but not kept.
        if (!failed && entries.length)
            void this.keep(type, at, entries).catch(() => undefined);
        tvLog().info(
            'lists',
            `Search titles for ${type}: ${entries.length} from ${ids.length} categories in ${((at - started) / 1000).toFixed(1)} s${failed ? ` (${failed} failed)` : ''}`
        );
        const index = { at, rows: entries.map(toRow) };
        if (failed) setTimeout(() => this.held.delete(type), 0);
        return index;
    }
    /**
     * Keeps the titles on the TV, unless they would take more than a fifth of
     * its small web storage: progress and settings live there too on the
     * owner's TV, and they must always fit.
     */
    private async keep(type: string, at: number, entries: Entry[]) {
        const clean = (value: string) => value.replace(/[\t\n\r]/g, ' ');
        const parts: string[] = [];
        let size = 0;
        const breathe = breather(NEVER);
        for (let i = 0; i < entries.length; i += PART_SIZE) {
            const lines: string[] = [];
            for (const [id, name, category] of entries.slice(
                i,
                i + PART_SIZE
            )) {
                lines.push(`${id}\t${clean(category)}\t${clean(name)}`);
                await breathe();
            }
            parts.push(lines.join('\n'));
            size += parts[parts.length - 1].length;
        }
        if (size > MAX_KEPT_CHARS) return;
        this.drop(type);
        try {
            // A few thousand titles per write: one big write stalled the TV.
            for (let part = 0; part < parts.length; part++) {
                localStorage.setItem(`${this.key(type)}:${part}`, parts[part]);
                await pause(NEVER);
            }
            localStorage.setItem(
                this.key(type),
                `${VERSION}|${at}|${parts.length}`
            );
        } catch {
            // Kept for this session only.
            this.drop(type);
        }
    }

    /** Gathers the titles ahead of a search, without anyone waiting. */
    warm(type: string) {
        return this.index(type, NEVER).then(
            () => undefined,
            () => undefined
        );
    }
    private warming?: ReturnType<typeof setTimeout>;
    /** Films, then series, for the lists `wanted` names, once Home has settled. */
    warmLater(wanted: (type: string) => boolean, after = WARM_AFTER_MS) {
        this.stop();
        this.warming = setTimeout(async () => {
            for (const type of ['vod', 'series'])
                if (wanted(type)) await this.warm(type);
        }, after);
    }
    stop() {
        clearTimeout(this.warming);
    }
    /** Every kept title, e.g. to match this week's popular titles. */
    async all(type: string, signal: AbortSignal) {
        return (await this.index(type, signal)).rows;
    }
    /** Rows whose title matches, in list order; the screen gets a break every 3,000. */
    async search(type: string, query: string, signal: AbortSignal) {
        const index = await this.index(type, signal);
        const literal = query.toLowerCase();
        const normalized = normalizeTitleKeys(query).exact;
        // The screen gets a break every 40 ms: 3,000 titles at once stalled
        // the owner's TV for 1.7 s.
        const breathe = breather(signal);
        if (!index.keys) {
            const keys: { lower: string; normalized: string }[] = [];
            for (let i = 0; i < index.rows.length; i++) {
                await breathe();
                const name = text(index.rows[i].name);
                keys.push({
                    lower: name.toLowerCase(),
                    normalized: normalizeTitleKeys(name).exact,
                });
            }
            index.keys = keys;
        }
        const keys = index.keys;
        const found: Row[] = [];
        for (let i = 0; i < index.rows.length; i++) {
            await breathe();
            if (
                keys[i].lower.includes(literal) ||
                (!!normalized && keys[i].normalized.includes(normalized))
            )
                found.push(index.rows[i]);
        }
        return found;
    }

    /** Forgets kept titles, e.g. when the source changes. */
    forget(type: string) {
        this.held.delete(type);
        this.drop(type);
    }
    /** Removes the kept titles of a list from the TV, not from memory. */
    private drop(type: string) {
        try {
            const prefix = this.key(type);
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const key = localStorage.key(i);
                if (key === prefix || (key && key.indexOf(`${prefix}:`) === 0))
                    localStorage.removeItem(key);
            }
        } catch {
            // Nothing kept.
        }
    }
}

/** Kept titles carry no artwork: the categories of a page bring it, four at most. */
export async function withArtwork(
    type: string,
    shown: Row[],
    signal: AbortSignal,
    category: (id: string) => Promise<Row[]>
) {
    const id = (r: Row) =>
        text(type === 'series' ? r.series_id : (r.stream_id ?? r.id));
    const full = new Map<string, Row>();
    // Titles from the TV service carry their artwork already.
    const bare = shown.filter((r) => !r.stream_icon && !r.cover);
    const wanted = [...new Set(bare.map((r) => text(r.category_id)))];
    // Together, not one after another: each takes about a second on the TV.
    const answers = await Promise.all(
        wanted
            .slice(0, 4)
            .map((one) =>
                signal.aborted
                    ? Promise.resolve([] as Row[])
                    : category(one).catch((): Row[] => [])
            )
    );
    answers.forEach((rows) => rows.forEach((r) => full.set(id(r), r)));
    return shown.map((r) => full.get(id(r)) ?? r);
}

const abortError = () => new DOMException('Cancelled', 'AbortError');

/** The answer, unless `signal` gives up waiting first. */
const whileWanted = <T>(work: Promise<T>, signal: AbortSignal) =>
    new Promise<T>((done, fail) => {
        if (signal.aborted) return fail(abortError());
        const stop = () => fail(abortError());
        signal.addEventListener('abort', stop);
        work.then(done, fail).then(
            () => signal.removeEventListener('abort', stop),
            () => signal.removeEventListener('abort', stop)
        );
    });

/** Awaitable that yields to the screen once 40 ms of work have passed. */
function breather(signal: AbortSignal) {
    let since = Date.now();
    let count = 0;
    return async () => {
        if (++count % 64) return;
        if (Date.now() - since < 40) return;
        await pause(signal);
        since = Date.now();
    };
}

const pause = (signal: AbortSignal) =>
    new Promise<void>((done, fail) =>
        setTimeout(() => (signal.aborted ? fail(abortError()) : done()), 0)
    );

function toEntry(row: Row): Entry {
    return [
        text(row.stream_id ?? row.series_id ?? row.id),
        text(row.name ?? row.title),
        text(row.category_id),
        text(row.container_extension),
        text(row.added ?? row.last_modified),
        text(row.stream_icon ?? row.cover),
    ];
}

function toRow([id, name, category, extension, added, artwork]: Entry): Row {
    const row: Row = {
        stream_id: id,
        series_id: id,
        name,
        category_id: category,
    };
    if (extension) row.container_extension = extension;
    if (added) row.added = added;
    if (artwork) {
        row.stream_icon = artwork;
        row.cover = artwork;
    }
    return row;
}

/** A whole film or series list as title lines, from the TV service. */
export const titleLines =
    (source: Source, gateway: ProviderGateway) =>
    (type: string, signal: AbortSignal) =>
        type === 'vod' || type === 'series'
            ? gateway.request(
                  source,
                  'titles',
                  { action: type === 'vod' ? 'get_vod_streams' : 'get_series' },
                  signal
              )
            : Promise.resolve(undefined);
