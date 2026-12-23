/**
 * Mimet: TMDB lookups shared by the TV and the desktop/phone app, for
 * "Beklediklerim" (find a title to wait for) and "Dizi takvimi" (when the
 * next episode airs).
 */
import {
    calendarFacts,
    keepCalendar,
    keptCalendar,
    type CalendarFacts,
} from '@iptvnator/shared/interfaces';
import type { TmdbApiClient } from './tmdb-api-client';
import { tmdbPosterUrl } from './tmdb-config';

export interface AwaitedTitle {
    kind: 'movie' | 'series';
    id: number;
    titles: string[];
    year?: number;
    poster?: string;
}

const RESULTS = 8;

/** Films and series TMDB knows by this name, the best of both in turn. */
export async function searchAwaitedTitles(
    api: Pick<TmdbApiClient, 'searchMovie' | 'searchTv'>,
    query: string,
    language: string,
    key: string
): Promise<AwaitedTitle[]> {
    const [films, series] = await Promise.all([
        api.searchMovie(query, null, language, key),
        api.searchTv(query, null, language, key),
    ]);
    const map = (kind: AwaitedTitle['kind'], rows: typeof films) =>
        (rows as unknown as Record<string, unknown>[]).map(
            (r): AwaitedTitle => {
                const date = String(
                    r['release_date'] ?? r['first_air_date'] ?? ''
                );
                return {
                    kind,
                    id: Number(r['id']),
                    titles: [
                        String(r['title'] ?? r['name'] ?? ''),
                        String(r['original_title'] ?? r['original_name'] ?? ''),
                    ],
                    year: Number(date.slice(0, 4)) || undefined,
                    poster:
                        tmdbPosterUrl(r['poster_path'] as string | null) ??
                        undefined,
                };
            }
        );
    const a = map('movie', films);
    const b = map('series', series);
    const mixed: AwaitedTitle[] = [];
    for (let i = 0; mixed.length < RESULTS && i < RESULTS; i++)
        [a[i], b[i]].forEach((r) => r && r.titles[0] && mixed.push(r));
    return mixed.slice(0, RESULTS);
}

export interface CalendarSeries {
    /** What the kept answer goes by. */
    key: string;
    title: string;
    year?: number | null;
    tmdbId?: number | null;
}

/** The series' coming episode, asked of TMDB at most twice a day. */
export async function seriesCalendarFacts(
    api: Pick<TmdbApiClient, 'searchTv' | 'getTvDetails'>,
    series: CalendarSeries,
    language: string,
    key: string,
    store: Pick<Storage, 'getItem' | 'setItem'>,
    now = Date.now()
): Promise<CalendarFacts> {
    const known = keptCalendar(store, series.key, now);
    if (known) return known;
    const year = series.year || null;
    const id =
        series.tmdbId ??
        (await api.searchTv(series.title, year, language, key))[0]?.id ??
        (year
            ? (await api.searchTv(series.title, null, language, key))[0]?.id
            : 0);
    const facts = id
        ? calendarFacts(await api.getTvDetails(id, language, key))
        : {};
    keepCalendar(store, series.key, facts, now);
    return facts;
}
