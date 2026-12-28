import type { TmdbSeasonDetails } from './tmdb.types';

/** Mimet "Önceki bölümlerde ne oldu?": what happened before one episode. */

/** Offered by itself after a break this long. */
export const RECAP_BREAK_DAYS = 14;
const DAY_MS = 86_400_000;
/** The last episodes say enough; more would not be a short recap. */
const RECAP_EPISODES = 3;

/** The episode to be played next: nothing of it, or later, may be told. */
export interface RecapPoint {
    tmdbId: number;
    /** TMDB's season number. */
    season: number;
    episode: number;
}

export interface RecapPart {
    season: number;
    episode: number;
    title: string;
    text: string;
}

export type SeasonReader = (
    tmdbId: number,
    season: number,
    language: string
) => Promise<TmdbSeasonDetails | null>;

/** Whole days since the series was last watched, when that was long ago. */
export function recapBreakDays(
    lastWatched: number | undefined,
    now: number
): number | null {
    if (!lastWatched || lastWatched > now) return null;
    const days = Math.floor((now - lastWatched) / DAY_MS);
    return days >= RECAP_BREAK_DAYS ? days : null;
}

/** Whether anything comes before the episode at all. */
export function hasRecap(season: number, episode: number): boolean {
    return season > 1 || (season === 1 && episode > 1);
}

/** One season's episodes before the given one, in order. */
async function partsBefore(
    point: RecapPoint,
    season: number,
    read: SeasonReader,
    language: string
): Promise<RecapPart[]> {
    const english = language.toLowerCase().startsWith('en');
    const wanted = (details: TmdbSeasonDetails | null) =>
        (details?.episodes ?? [])
            .filter(
                (episode) =>
                    season < point.season ||
                    episode.episode_number < point.episode
            )
            .sort((a, b) => a.episode_number - b.episode_number)
            .slice(-RECAP_EPISODES);
    const own = wanted(await read(point.tmdbId, season, language));
    const missing = !own.length || own.some((e) => !e.overview?.trim());
    const other =
        missing && !english
            ? wanted(await read(point.tmdbId, season, 'en-US'))
            : [];
    return (own.length ? own : other)
        .map((episode) => {
            const spare = other.find(
                (e) => e.episode_number === episode.episode_number
            );
            return {
                season,
                episode: episode.episode_number,
                title: episode.name?.trim() || spare?.name?.trim() || '',
                text: episode.overview?.trim() || spare?.overview?.trim() || '',
            };
        })
        .filter((part) => part.text);
}

/**
 * The last episodes before the given one, oldest first. Reaches back into
 * the season before when the new one has just begun.
 */
export async function loadRecap(
    point: RecapPoint,
    read: SeasonReader,
    language: string
): Promise<RecapPart[]> {
    let parts: RecapPart[] = [];
    if (point.episode > 1)
        parts = await partsBefore(point, point.season, read, language);
    if (parts.length < RECAP_EPISODES && point.season > 1)
        parts = [
            ...(await partsBefore(point, point.season - 1, read, language)),
            ...parts,
        ].slice(-RECAP_EPISODES);
    return parts;
}
