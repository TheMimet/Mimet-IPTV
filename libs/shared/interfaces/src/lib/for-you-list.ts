/**
 * Mimet "Bu hafta senin için": the week's ten titles. They are shared by
 * name, so every device finds them in its own list with the same matching as
 * the popular titles, and with their place in the source, for a phone that
 * never holds the whole list. Plain ES2015.
 */
import { PopularTitleMatcher, titleKey } from './popular-titles';
import {
    readSharedValue,
    SYNC_SETTING_FOR_YOU,
    writeSharedValue,
} from './shared-values';
import type { WatchSyncStore } from './watch-sync';

export const FOR_YOU_SIZE = 10;
/** Fewer than this make no row. */
export const FOR_YOU_MIN = 3;
/** One kind leaves the other this many places, when it can fill them. */
const OTHER_KIND = 3;
const DAY_MS = 86_400_000;

export interface ForYouTitle {
    kind: 'movie' | 'series';
    /** The shown name, then the original one. */
    titles: string[];
    year?: number;
    /** TMDB's poster path. */
    poster?: string;
}

/** Where the source of the list has the title. */
export interface ForYouPlace {
    id: string;
    category: string;
}

export interface ForYouKept extends ForYouTitle {
    place: ForYouPlace;
}

export interface ForYouList {
    week: string;
    /** Which source the places belong to, see forYouSource. */
    source: string;
    titles: ForYouKept[];
}

/** A title found in the source. */
export interface ForYouMatch<T> {
    title: ForYouTitle;
    item: T;
}

/** The ISO week: a new list comes on Monday, local time. */
export function forYouWeek(now: number): string {
    const date = new Date(now);
    const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const thursday = new Date(day + (3 - ((date.getDay() + 6) % 7)) * DAY_MS);
    const year = thursday.getUTCFullYear();
    const week = Math.floor(
        (thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS / 7
    );
    return `${year}-W${week < 9 ? '0' : ''}${week + 1}`;
}

export function readForYou(
    store: WatchSyncStore | undefined
): ForYouList | null {
    try {
        const value = JSON.parse(
            readSharedValue(store, SYNC_SETTING_FOR_YOU)
        ) as { w?: unknown; s?: unknown; t?: unknown };
        if (typeof value.w !== 'string' || !Array.isArray(value.t)) return null;
        const titles: ForYouKept[] = [];
        for (const row of value.t as unknown[]) {
            if (!Array.isArray(row)) continue;
            const names = row
                .slice(5)
                .filter((name) => typeof name === 'string' && name) as string[];
            if (!names.length) continue;
            const title: ForYouKept = {
                kind: row[0] === 'm' ? 'movie' : 'series',
                titles: names,
                place: { id: String(row[2]), category: String(row[3]) },
            };
            if (typeof row[1] === 'number' && row[1]) title.year = row[1];
            if (typeof row[4] === 'string' && row[4]) title.poster = row[4];
            titles.push(title);
        }
        return { week: value.w, source: String(value.s || ''), titles };
    } catch {
        return null;
    }
}

export function writeForYou(
    store: WatchSyncStore | undefined,
    list: ForYouList
): boolean {
    return writeSharedValue(
        store,
        SYNC_SETTING_FOR_YOU,
        JSON.stringify({
            w: list.week,
            s: list.source,
            t: list.titles.map((title) =>
                [
                    title.kind === 'movie' ? 'm' : 's',
                    title.year || 0,
                    title.place.id,
                    title.place.category,
                    title.poster || '',
                ].concat(
                    // Ten titles of two names stay within one sync value.
                    title.titles.slice(0, 2).map((name) => name.slice(0, 60))
                )
            ),
        })
    );
}

/** Reads a source's titles of one kind, one at a time. */
export type ForYouReader<T> = (
    kind: ForYouTitle['kind'],
    visit: (name: string, year: unknown, item: () => T | undefined) => void
) => Promise<unknown>;

/** The titles the source has, in the order of the list. */
export async function matchForYou<T>(
    titles: ForYouTitle[],
    read: ForYouReader<T>
): Promise<ForYouMatch<T>[]> {
    const found: { at: number; item: T }[] = [];
    for (const kind of ['movie', 'series'] as const) {
        const places: number[] = [];
        const wanted = titles.filter((title, index) => {
            if (title.kind === kind) places.push(index);
            return title.kind === kind;
        });
        if (!wanted.length) continue;
        const matcher = new PopularTitleMatcher<{ at: number; item: T }>(
            wanted
        );
        await read(kind, (name, year, make) =>
            matcher.visit(name, year, (index) => {
                const item = make();
                return item === undefined
                    ? undefined
                    : { at: places[index], item };
            })
        );
        found.push(...matcher.results(wanted.length));
    }
    return found
        .sort((a, b) => a.at - b.at)
        .map(({ at, item }) => ({ title: titles[at], item }));
}

/** Ten of the matches, best first; last week's come only when needed. */
export function pickForYou<T>(
    matches: ForYouMatch<T>[],
    previous: ForYouList | null
): ForYouMatch<T>[] {
    const old = new Set<string>();
    (previous?.titles ?? []).forEach((title) => old.add(forYouKey(title)));
    const isOld = (match: ForYouMatch<T>) => old.has(forYouKey(match.title));
    const ranked = matches
        .filter((match) => !isOld(match))
        .concat(matches.filter(isOld));
    const picked: ForYouMatch<T>[] = [];
    const count = { movie: 0, series: 0 };
    for (const match of ranked) {
        if (picked.length === FOR_YOU_SIZE) break;
        if (count[match.title.kind] === FOR_YOU_SIZE - OTHER_KIND) continue;
        count[match.title.kind]++;
        picked.push(match);
    }
    for (const match of ranked) {
        if (picked.length === FOR_YOU_SIZE) break;
        if (picked.indexOf(match) < 0) picked.push(match);
    }
    return picked;
}

function forYouKey(title: ForYouTitle): string {
    return `${title.kind}:${titleKey(title.titles[0])}`;
}

export interface ForYouRowSource<T> {
    /** See forYouSource. */
    tag: string;
    read: ForYouReader<T>;
    place: (item: T) => ForYouPlace;
    candidates: () => Promise<ForYouTitle[]>;
}

/** Names the source without telling anything about it. */
export function forYouSource(account: { id: string } | null): string {
    return account ? account.id.slice(0, 12) : '';
}

/**
 * The week's row for one source. The list kept for this week is found again;
 * else a new one is made from `candidates` and kept for every device. An
 * older list stands in while no new one can be made.
 */
export async function forYouRow<T>(
    store: WatchSyncStore | undefined,
    now: number,
    source: ForYouRowSource<T>
): Promise<ForYouMatch<T>[]> {
    const { read } = source;
    const week = forYouWeek(now);
    const kept = readForYou(store);
    if (kept && kept.week === week) {
        const found = await matchForYou(kept.titles, read);
        // Another source may not have the titles picked for the first one.
        if (found.length >= FOR_YOU_MIN) return found;
    }
    const wanted = await source.candidates();
    const picked = pickForYou(await matchForYou(wanted, read), kept);
    if (picked.length < FOR_YOU_MIN)
        return kept && kept.week !== week ? matchForYou(kept.titles, read) : [];
    if (!kept || kept.week !== week)
        writeForYou(store, {
            week,
            source: source.tag,
            titles: picked.map((match) => ({
                ...match.title,
                place: source.place(match.item),
            })),
        });
    return picked;
}
