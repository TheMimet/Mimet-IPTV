import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';
import { text } from '@iptvnator/tv/util';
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
/** id, name, category, extension, added */
type Entry = [string, string, string, string, string];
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
                .then(
                    (kept) =>
                        kept ?? this.build(type, new AbortController().signal)
                )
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
            const raw = localStorage.getItem(this.key(type));
            if (!raw) return undefined;
            const lines = raw.split('\n');
            const [version, at] = lines[0].split('|').map(Number);
            if (version !== VERSION || !(this.now() - at <= KEEP_MS))
                return undefined;
            const rows: Row[] = [];
            for (let i = 1; i < lines.length; i++) {
                const [id, category, name] = lines[i].split('\t');
                if (id && name) rows.push(toRow([id, name, category, '', '']));
            }
            return rows.length ? { at, rows } : undefined;
        } catch {
            return undefined;
        }
    }
    private async build(type: string, signal: AbortSignal): Promise<Index> {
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
        if (!failed && entries.length) this.keep(type, at, entries);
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
    private keep(type: string, at: number, entries: Entry[]) {
        const clean = (value: string) => value.replace(/[\t\n\r]/g, ' ');
        const lines = [`${VERSION}|${at}`];
        for (const [id, name, category] of entries)
            lines.push(`${id}\t${clean(category)}\t${clean(name)}`);
        const value = lines.join('\n');
        if (value.length > MAX_KEPT_CHARS) return;
        try {
            localStorage.setItem(this.key(type), value);
        } catch {
            // Kept for this session only.
        }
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
        if (!index.keys) {
            const keys: { lower: string; normalized: string }[] = [];
            for (let i = 0; i < index.rows.length; i++) {
                if (i && i % 3000 === 0) await pause(signal);
                const name = text(index.rows[i].name);
                keys.push({
                    lower: name.toLowerCase(),
                    normalized: normalizeTitleKeys(name).exact,
                });
            }
            index.keys = keys;
        }
        const keys = index.keys;
        return index.rows.filter(
            (_row, i) =>
                keys[i].lower.includes(literal) ||
                (!!normalized && keys[i].normalized.includes(normalized))
        );
    }
    /** Forgets kept titles, e.g. when the source changes. */
    forget(type: string) {
        this.held.delete(type);
        try {
            localStorage.removeItem(this.key(type));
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
    const wanted = [...new Set(shown.map((r) => text(r.category_id)))];
    for (const one of wanted.slice(0, 4)) {
        if (signal.aborted) break;
        const rows = await category(one).catch((): Row[] => []);
        rows.forEach((r) => full.set(id(r), r));
    }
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
    ];
}

function toRow([id, name, category, extension, added]: Entry): Row {
    const row: Row = {
        stream_id: id,
        series_id: id,
        name,
        category_id: category,
    };
    if (extension) row.container_extension = extension;
    if (added) row.added = added;
    return row;
}
