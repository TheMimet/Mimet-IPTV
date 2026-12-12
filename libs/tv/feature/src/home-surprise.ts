import type { Media, ProviderClient } from '@iptvnator/tv/util';
import type { HomeRow } from './home-rows';

const watchable = (item: Media) =>
    item.kind === 'movie' || item.kind === 'series';

/**
 * "Ne izlesem?": a random film or series from the Home rows, or else from a
 * random page of the film list. Titles in progress are left out: those
 * already have their own row.
 *
 * Home has no rotating showcase any more: the owner's TV froze on it, and
 * stability comes first (2026-12-12).
 */
export async function pickSurprise(
    client: ProviderClient | undefined,
    rows: HomeRow[],
    home: Media[],
    inProgress: string[],
    signal: AbortSignal
): Promise<Media | undefined> {
    const skip = new Set(inProgress);
    const pick = (items: Media[]) => {
        const pool = items.filter(
            (item) => watchable(item) && !skip.has(item.id)
        );
        return pool[Math.floor(Math.random() * pool.length)];
    };
    const fromRows = pick(
        rows
            .reduce<Media[]>((all, row) => all.concat(row.items), [])
            .concat(home)
    );
    if (fromRows || !client?.capabilities.movies) return fromRows;
    const first = await client.catalog('movie', '', 0, '', signal);
    const pages = Math.ceil(first.total / 60);
    const page = Math.floor(Math.random() * pages);
    if (page === 0) return pick(first.items);
    return pick((await client.catalog('movie', '', page, '', signal)).items);
}
