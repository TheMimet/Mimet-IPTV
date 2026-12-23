/**
 * Mimet popular titles: the films and series popular on Rotten Tomatoes right
 * now, read through the project's own service (baglan.mimet.uk/api/popular),
 * and how they are found in a source's own list. Used by the TV and PC home
 * screens. No DOM types here: web-backend compiles this lib.
 */
import type { CriticScoresFetch, CriticScoresStorage } from './critic-scores';
import { PHONE_LINK_PAGE } from './phone-link';

export const POPULAR_TITLES_ENDPOINT = `${PHONE_LINK_PAGE}/api/popular`;
/** The list moves about daily; a kept one answers without the network. */
export const POPULAR_TITLES_TTL_MS = 12 * 3600 * 1000;
/** Without the service, an older list still beats an empty row. */
const STALE_TTL_MS = 14 * 24 * 3600 * 1000;
const CACHE_KEY = 'mimet:popular:v1';
const ENDPOINT_KEY = 'mimet:popular-endpoint';

export interface PopularTitle {
    /** The Rotten Tomatoes name, then Turkish and original names. */
    titles: string[];
    year?: number;
}

export interface PopularTitles {
    movies: PopularTitle[];
    series: PopularTitle[];
}

/** localStorage `mimet:popular-endpoint` points tests at a local service. */
export function popularTitlesOverride(
    storage?: CriticScoresStorage | null
): string | null {
    try {
        return storage?.getItem(ENDPOINT_KEY) || null;
    } catch {
        return null;
    }
}

function parseList(value: unknown): PopularTitle[] {
    if (!Array.isArray(value)) return [];
    const list: PopularTitle[] = [];
    for (const entry of value as Record<string, unknown>[]) {
        const titles = Array.isArray(entry?.['titles'])
            ? (entry['titles'] as unknown[]).filter(
                  (title): title is string =>
                      typeof title === 'string' && !!title.trim()
              )
            : [];
        const year = entry?.['year'];
        if (titles.length)
            list.push(typeof year === 'number' ? { titles, year } : { titles });
    }
    return list;
}

/** null when the answer holds no title at all. */
export function parsePopularTitles(body: unknown): PopularTitles | null {
    if (!body || typeof body !== 'object') return null;
    const data = body as Record<string, unknown>;
    const movies = parseList(data['movies']);
    const series = parseList(data['series']);
    return movies.length || series.length ? { movies, series } : null;
}

function readCache(storage: CriticScoresStorage | null | undefined) {
    try {
        const entry = JSON.parse(storage?.getItem(CACHE_KEY) || 'null') as {
            at: number;
            list: unknown;
        } | null;
        const list = parsePopularTitles(entry?.list);
        const age = entry ? Date.now() - entry.at : -1;
        return list && age >= 0 && age < STALE_TTL_MS
            ? { list, fresh: age < POPULAR_TITLES_TTL_MS }
            : null;
    } catch {
        return null;
    }
}

/** The current list, the last one received, or null. Never rejects. */
export async function fetchPopularTitles(
    fetchFn: CriticScoresFetch,
    storage?: CriticScoresStorage | null
): Promise<PopularTitles | null> {
    const kept = readCache(storage);
    if (kept?.fresh) return kept.list;
    try {
        const reply = await fetchFn(
            popularTitlesOverride(storage) ?? POPULAR_TITLES_ENDPOINT
        );
        const list = reply.ok ? parsePopularTitles(await reply.json()) : null;
        if (!list) return kept?.list ?? null;
        try {
            storage?.setItem(
                CACHE_KEY,
                JSON.stringify({ at: Date.now(), list })
            );
        } catch {
            /* storage full: the list still shows this time */
        }
        return list;
    } catch {
        return kept?.list ?? null;
    }
}

/** Lower case, no accents, tags or punctuation, to match provider titles. */
export function titleKey(value: string) {
    return value
        .toLocaleLowerCase('tr')
        .replace(/[ıİ]/g, 'i')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(
            /\(\d{4}\)|\[\w+\]|\b(4k|uhd|fhd|hd|sd|tr|dublaj|altyazi)\b/g,
            ''
        )
        .replace(/^[a-z]{2,3}\s*[|:-]\s*/, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

/**
 * Finds popular titles in a source's list, fed one title at a time so the
 * caller can pause between them. A copy from another year never matches: a
 * popular remake must not bring up the old film of the same name.
 */
export class PopularTitleMatcher<T> {
    private readonly wanted = new Map<string, number[]>();
    private readonly found: ({ item: T; rank: number } | undefined)[] = [];

    constructor(private readonly list: readonly PopularTitle[]) {
        list.forEach((entry, index) => {
            for (const title of entry.titles) {
                const key = titleKey(title);
                const known = this.wanted.get(key);
                if (!key || known?.includes(index)) continue;
                if (known) known.push(index);
                else this.wanted.set(key, [index]);
            }
        });
    }

    /**
     * `item` is made only for a match, with its place in the list; undefined
     * rejects that copy.
     */
    visit(
        title: string,
        year: unknown,
        item: (index: number) => T | undefined
    ): void {
        const key = titleKey(title);
        // "Dune 2021": a year at the end is a tag, unless it is the name.
        const tail = key.match(/^(.+) ((?:19|20)\d{2})$/);
        const hits =
            this.wanted.get(key) ?? (tail ? this.wanted.get(tail[1]) : null);
        if (!hits) return;
        const stated =
            String(year ?? '').match(/(?:19|20)\d{2}/)?.[0] ??
            title.match(/[([]((?:19|20)\d{2})[)\]]/)?.[1] ??
            (this.wanted.has(key) ? undefined : tail?.[2]);
        for (const index of hits) {
            const want = this.list[index].year;
            const apart =
                want && stated ? Math.abs(want - Number(stated)) : null;
            if (apart !== null && apart > 1) continue;
            // The same year, then an unknown one, then a year off.
            const rank = apart === 0 ? 0 : apart === null ? 1 : 2;
            const kept = this.found[index];
            if (kept && kept.rank <= rank) continue;
            const match = item(index);
            if (match !== undefined) this.found[index] = { item: match, rank };
        }
    }

    /** The matches in the order of popularity. */
    results(limit: number): T[] {
        const items = new Set<T>();
        for (const match of this.found)
            if (match && items.size < limit) items.add(match.item);
        return Array.from(items);
    }
}
