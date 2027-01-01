import { awaitedWork, breather, launch, pause } from './background-work';
import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';
import { text, undotted } from '@iptvnator/tv/util';
import { artworkReader, artworkWriter } from './title-artwork';
import { tvLog } from './tv-log';

export { withArtwork } from './title-artwork';
export { titleLines } from './title-lines';

type Row = Record<string, unknown>;

/**
 * Mimet: search without the whole list. On the owner's TV a whole list does
 * not fit and downloading the films froze the screen for 8 s, so a search
 * keeps only id, category, name and artwork of each title, on the TV for two
 * months (after two weeks away the owner waited for the whole list again), so even the owner's 32,000 films fit. A later search or start takes
 * no download; once a day, while nothing plays, the list is read again.
 * The titles arrive a category at a time; see {@link TitleIndex.build}.
 */
const KEEP_MS = 60 * 24 * 60 * 60 * 1000;
/** Kept titles older than this are read again once nothing plays. */
const REFRESH_MS = 24 * 60 * 60 * 1000;
const VERSION = 2;
/**
 * Room for the owner's 32,000 films (about 2.3 million characters with
 * artwork, 1.2 million without) within the TV's web storage. Progress and
 * settings come first: when they no longer fit, kept titles are dropped
 * (see dropSearchTitles).
 */
const MAX_KEPT_CHARS = 2500000;
const PREFIX = 'mimet:titles:';
/** Search titles are gathered this long after connecting. */
export const WARM_AFTER_MS = 15000;
/** How often a paused warm-up looks again. */
const WARM_RETRY_MS = 30000;
let titleWarmPaused = false;
/** Mimet: true while something plays; search titles are gathered after. */
export function pauseTitleWarm(paused: boolean) {
    titleWarmPaused = paused;
    // Reading the list again took 52 s beside a live channel on the owner's
    // TV: it gives way, and starts over once nothing plays.
    if (paused) refreshing?.abort();
}
let refreshing: AbortController | undefined;
/** Titles per stored piece. */
const PART_SIZE = 2000;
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
    /** Artwork came with the titles. */
    artwork: boolean;
    /** Lower-case and normalized names, made once for every search. */
    keys?: Promise<Keys>;
}

interface Keys {
    lower: string[];
    normalized: string[];
}

/**
 * Made once per list, ahead of the first search when warmed: a search that
 * made them itself started over at every key the viewer typed.
 */
function searchKeys(index: Index): Promise<Keys> {
    if (!index.keys)
        index.keys = (async () => {
            const keys: Keys = { lower: [], normalized: [] };
            const breathe = breather();
            for (let i = 0; i < index.rows.length; i++) {
                if (breathe()) await pause(NEVER);
                const name = text(index.rows[i].name);
                keys.lower.push(undotted(name.toLowerCase()));
                keys.normalized.push(undotted(normalizeTitleKeys(name).exact));
            }
            return keys;
        })();
    return index.keys;
}

export class TitleIndex {
    private held = new Map<string, Promise<Index>>();
    /** Lists whose titles, artwork included, are in memory. */
    private settled = new Set<string>();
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
        /** The whole list as title lines, read away from the screen. */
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
                    if (!kept)
                        return this.build(type, NEVER).then((index) => {
                            this.settled.add(type);
                            return index;
                        });
                    // Kept titles answer now; without artwork, the next
                    // reading of the list brings it (see warmLater).
                    if (kept.artwork) this.settled.add(type);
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
    /**
     * Reads the list again when the kept titles are a day old or came
     * without artwork. False when it had to give way to the player.
     */
    private async refresh(type: string): Promise<boolean> {
        const kept = await this.held.get(type)?.catch(() => undefined);
        if (!kept || (kept.artwork && this.now() - kept.at < REFRESH_MS))
            return true;
        const own = (refreshing = new AbortController());
        const index = await this.lines(type, own.signal);
        if (own.signal.aborted) return false;
        if (index) this.held.set(type, Promise.resolve(index));
        this.settled.add(type);
        if (index) await searchKeys(index);
        return true;
    }
    /**
     * Kept titles: a first line "v|savedAt|parts|artwork", then
     * "id\tcategory\tname\tartwork" per title.
     */
    private async read(type: string): Promise<Index | undefined> {
        // Channels take one quick request and change often: never kept.
        if (type === 'live') return undefined;
        try {
            const head = localStorage.getItem(this.key(type));
            if (!head) return undefined;
            const [version, at, parts, artwork] = head.split('|').map(Number);
            if (version !== VERSION || !(this.now() - at <= KEEP_MS))
                return undefined;
            const rows: Row[] = [];
            const breathe = breather();
            for (let part = 0; part < parts; part++) {
                const raw = localStorage.getItem(`${this.key(type)}:${part}`);
                if (raw === null) return undefined;
                const lines = raw.split('\n');
                const picture = artworkReader();
                for (const line of lines) {
                    const [id, category, name, art] = line.split('\t');
                    if (id && name)
                        rows.push(
                            toRow([id, name, category, '', '', picture(art)])
                        );
                    if (breathe()) await pause(NEVER);
                }
            }
            return rows.length ? { at, rows, artwork: !!artwork } : undefined;
        } catch {
            return undefined;
        }
    }

    /**
     * The whole list from one request: the TV service reduces it to lines
     * while it arrives, in seconds instead of the 31 s that 80 categories
     * took on the owner's TV. Undefined without the service.
     */
    private async lines(
        type: string,
        signal: AbortSignal
    ): Promise<Index | undefined> {
        if (!this.whole) return undefined;
        const started = this.now();
        let text: unknown;
        try {
            text = await this.whole(type, signal);
        } catch {
            return undefined;
        }
        if (typeof text !== 'string' || !text || signal.aborted)
            return undefined;
        const entries: Entry[] = [];
        const archives: Row[] = [];
        const breathe = breather();
        for (const line of text.split('\n')) {
            const [id, category, name, extension, artwork, added, ...archive] =
                line.split('\t');
            if (!id || !name) continue;
            entries.push([id, name, category, extension, added, artwork]);
            // Channels that can be watched back.
            if (type === 'live')
                archives.push(
                    archive[0]
                        ? {
                              tv_archive: archive[0],
                              tv_archive_duration: archive[1],
                          }
                        : {}
                );
            if (breathe()) await pause(NEVER);
        }
        if (!entries.length) return undefined;
        const at = this.now();
        void this.keep(type, at, entries).catch(() => undefined);
        tvLog().info(
            'lists',
            `Search titles for ${type}: ${entries.length} in one request in ${((at - started) / 1000).toFixed(1)} s`
        );
        const rows = entries.map(toRow);
        archives.forEach((extra, i) => Object.assign(rows[i], extra));
        return { at, rows, artwork: true };
    }

    private async build(type: string, signal: AbortSignal): Promise<Index> {
        const fast = await this.lines(type, NEVER);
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
        const index = { at, rows: entries.map(toRow), artwork: true };
        if (failed) setTimeout(() => this.held.delete(type), 0);
        return index;
    }
    /**
     * Keeps the titles on the TV, unless they would take more than a fifth of
     * its small web storage: progress and settings live there too on the
     * owner's TV, and they must always fit.
     */
    private async keep(
        type: string,
        at: number,
        entries: Entry[],
        artwork = true
    ): Promise<void> {
        if (type === 'live') return this.drop(type);
        const clean = (value: string) => value.replace(/[\t\n\r]/g, ' ');
        const parts: string[] = [];
        let size = 0;
        const breathe = breather();
        for (let i = 0; i < entries.length; i += PART_SIZE) {
            const lines: string[] = [];
            const picture = artworkWriter();
            for (const [id, name, category, , , art] of entries.slice(
                i,
                i + PART_SIZE
            )) {
                lines.push(
                    `${id}\t${clean(category)}\t${clean(name)}${artwork && art ? `\t${picture(clean(art))}` : ''}`
                );
                if (breathe()) await pause(NEVER);
            }
            parts.push(lines.join('\n'));
            size += parts[parts.length - 1].length;
        }
        if (size > MAX_KEPT_CHARS)
            return artwork ? this.keep(type, at, entries, false) : undefined;
        this.drop(type);
        try {
            // A few thousand titles per write: one big write stalled the TV.
            for (let part = 0; part < parts.length; part++) {
                localStorage.setItem(`${this.key(type)}:${part}`, parts[part]);
                await pause(NEVER);
            }
            localStorage.setItem(
                this.key(type),
                `${VERSION}|${at}|${parts.length}|${artwork ? 1 : 0}`
            );
        } catch {
            // Without artwork they take half the room; else this session only.
            this.drop(type);
            if (artwork) return this.keep(type, at, entries, false);
        }
    }

    /** Gathers the titles ahead of a search, without anyone waiting. */
    warm(type: string) {
        return this.index(type, NEVER)
            .then(searchKeys)
            .then(
                () => undefined,
                () => undefined
            );
    }
    private warming?: ReturnType<typeof setTimeout>;
    /** Films, then series, for the lists `wanted` names, once Home has settled. */
    warmLater(
        wanted: (type: string) => boolean,
        after = launch.loading ? 0 : WARM_AFTER_MS
    ) {
        this.stop();
        this.stopped = false;
        this.warming = setTimeout(async () => {
            // Gathering 32,000 films froze the owner's TV for up to 4 s at a
            // time while an episode had just started: wait for the player.
            if (titleWarmPaused) {
                this.warmLater(wanted, WARM_RETRY_MS);
                return;
            }
            let later = false;
            const types = ['vod', 'series'].filter(wanted);
            for (const type of types) await this.warm(type);
            this.prepared = true;
            for (const type of types)
                if (titleWarmPaused || !(await this.refresh(type)))
                    later = true;
            if (this.stopped) return;
            if (later) this.warmLater(wanted, WARM_RETRY_MS);
            // A first start learns only later which lists do not fit.
            else if (!after && types.length < 2)
                this.warmLater(
                    (type) => types.indexOf(type) < 0 && wanted(type),
                    WARM_AFTER_MS
                );
        }, after);
    }
    /** The titles are in memory, ready for the first search. */
    prepared = false;
    private stopped = false;
    stop() {
        this.stopped = true;
        clearTimeout(this.warming);
    }
    /** Mimet: whether `all` answers at once, without a download. */
    ready(type: string) {
        return this.held.has(type) && this.settled.has(type);
    }
    /** Every kept title, e.g. to match this week's popular titles. */
    async all(type: string, signal: AbortSignal) {
        return (await this.index(type, signal)).rows;
    }
    /** Rows whose title matches, in list order; the screen gets a break every 3,000. */
    search(type: string, query: string, signal: AbortSignal) {
        return awaitedWork(() => this.find(type, query, signal));
    }
    private async find(type: string, query: string, signal: AbortSignal) {
        const index = await this.index(type, signal);
        const keys = await whileWanted(searchKeys(index), signal);
        const literal = undotted(query.toLowerCase());
        const normalized = undotted(normalizeTitleKeys(query).exact);
        // The screen gets a break every 40 ms: 3,000 titles at once stalled
        // the owner's TV for 1.7 s.
        const breathe = breather();
        const found: Row[] = [];
        for (let i = 0; i < index.rows.length; i++) {
            if (breathe()) await pause(signal);
            if (
                keys.lower[i].indexOf(literal) >= 0 ||
                (!!normalized && keys.normalized[i].indexOf(normalized) >= 0)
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
