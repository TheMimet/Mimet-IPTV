import { useEffect, useRef, useState } from 'preact/hooks';
import { TmdbApiClient, toTmdbLanguage } from '@iptvnator/shared/tmdb';
import type {
    Category,
    Kind,
    Media,
    ProviderClient,
    UserData,
} from '@iptvnator/tv/util';

/** One Netflix-style row on Home. `ranked` rows show large rank numbers. */
export interface HomeRow {
    id: string;
    title: string;
    items: Media[];
    ranked?: boolean;
}

const ADULT = /x{3}|adult|\+ ?18|18 ?\+|yeti[sş]kin|erotik|porn|for adults/i;
/** Catch-all provider buckets that make poor rows. */
const GENERIC = /^(all|t[uü]m[uü]?|hepsi|di[gğ]er|other|uncategori[sz]ed)\b/i;
const ROW_SIZE = 15;

/** Provider categories worth a Home row: no adult or catch-all buckets. */
export function rowCategories(categories: Category[], limit: number) {
    return categories
        .filter((c) => c.id && c.name && !ADULT.test(c.name))
        .filter((c) => !GENERIC.test(c.name.trim()))
        .slice(0, limit);
}

/** Lower case, no accents or punctuation, for matching TMDB titles to provider titles. */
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

/** The provider title matching a TMDB title, preferring the same year. */
export function matchTitle(
    wanted: { title: string; originalTitle?: string; year?: string },
    candidates: Media[]
): Media | undefined {
    const keys = [wanted.title, wanted.originalTitle]
        .filter((t): t is string => !!t)
        .map(titleKey)
        .filter(Boolean);
    const same = candidates.filter((item) => {
        const key = titleKey(item.title);
        return keys.some((k) => key === k);
    });
    return (
        same.find((item) => !wanted.year || item.year === wanted.year) ??
        same[0]
    );
}

async function categoryRows(
    client: ProviderClient,
    kind: Kind,
    limit: number,
    signal: AbortSignal
): Promise<HomeRow[]> {
    const first = await client.catalog(kind, '', 0, '', signal);
    const rows: HomeRow[] = [];
    // One at a time: the TV fetches these itself and has little memory.
    for (const category of rowCategories(first.categories, limit)) {
        if (signal.aborted) break;
        try {
            const page = await client.catalog(kind, category.id, 0, '', signal);
            if (page.items.length >= 3)
                rows.push({
                    id: `${kind}:${category.id}`,
                    title: category.name,
                    items: page.items.slice(0, ROW_SIZE),
                });
        } catch {
            /* A missing row is not worth an error on Home. */
        }
    }
    return rows;
}

async function trendingRow(
    client: ProviderClient,
    tmdb: UserData['tmdb'],
    signal: AbortSignal
): Promise<HomeRow | undefined> {
    const key = tmdb.apiKey.trim();
    if (!tmdb.enabled || !key) return undefined;
    const api = new TmdbApiClient(signal);
    const language = toTmdbLanguage(tmdb.language || 'tr');
    const [movies, shows] = await Promise.all([
        api.getTrending('movie', language, key).catch(() => []),
        api.getTrending('tv', language, key).catch(() => []),
    ]);
    // Interleave so films and series share the ten places.
    const wanted: {
        kind: Kind;
        title: string;
        originalTitle?: string;
        year?: string;
    }[] = [];
    // Ten of each: every search scans the whole list on a slow TV.
    for (let i = 0; i < 10; i++) {
        const movie = movies[i] as unknown as
            Record<string, unknown> | undefined;
        const show = shows[i] as unknown as Record<string, unknown> | undefined;
        if (movie)
            wanted.push({
                kind: 'movie',
                title: String(movie['title'] ?? ''),
                originalTitle: String(movie['original_title'] ?? ''),
                year: String(movie['release_date'] ?? '').slice(0, 4),
            });
        if (show)
            wanted.push({
                kind: 'series',
                title: String(show['name'] ?? ''),
                originalTitle: String(show['original_name'] ?? ''),
                year: String(show['first_air_date'] ?? '').slice(0, 4),
            });
    }
    const items: Media[] = [];
    for (const title of wanted) {
        if (items.length >= 10 || signal.aborted) break;
        if (!title.title) continue;
        try {
            const found = await client.catalog(
                title.kind,
                '',
                0,
                title.title,
                signal
            );
            const match = matchTitle(title, found.items);
            if (match && !items.some((m) => m.id === match.id))
                items.push(match);
        } catch {
            /* Skip titles the source cannot search. */
        }
    }
    return items.length >= 3
        ? {
              id: 'trending',
              title: 'Bu hafta popüler',
              items,
              ranked: true,
          }
        : undefined;
}

/**
 * Netflix-style rows for Home: rows from the provider's own film and series
 * categories first, then this week's TMDB trending titles found in the
 * source, placed on top when ready. Loaded in the background once per source
 * and kept when the person leaves Home, so a visit to another screen does not
 * start the work over. Home works without them.
 */
export function useHomeRows(
    client: ProviderClient | undefined,
    sourceId: string,
    active: boolean,
    tmdb: UserData['tmdb']
) {
    const [state, setState] = useState<{ key: string; rows: HomeRow[] }>({
        key: '',
        rows: [],
    });
    const key = JSON.stringify([sourceId, tmdb.enabled, tmdb.apiKey]);
    const started = useRef<{ key: string; client?: ProviderClient }>({
        key: '',
    });
    const controller = useRef<AbortController>();
    useEffect(() => () => controller.current?.abort(), []);
    useEffect(() => {
        if (!client || !active) return;
        const begun = started.current;
        if (begun.key === key && begun.client === client) return;
        controller.current?.abort();
        const own = new AbortController();
        controller.current = own;
        started.current = { key, client };
        const signal = own.signal;
        let rows: HomeRow[] = [];
        const publish = () => {
            if (!signal.aborted) setState({ key, rows: rows.slice() });
        };
        void (async () => {
            if (client.capabilities.movies) {
                rows = rows.concat(
                    await categoryRows(client, 'movie', 4, signal).catch(
                        () => []
                    )
                );
                publish();
            }
            if (client.capabilities.series) {
                rows = rows.concat(
                    await categoryRows(client, 'series', 3, signal).catch(
                        () => []
                    )
                );
                publish();
            }
            const trending = await trendingRow(client, tmdb, signal).catch(
                () => undefined
            );
            if (trending) {
                rows = [trending].concat(rows);
                publish();
            }
        })();
    }, [client, active, key]);
    return state.key === key ? state.rows : [];
}
