import type { Media, UserData } from './index';
import { seriesForEpisode } from './series-context';

/**
 * Mimet "Yeni bölüm": how many episodes each followed series had when it
 * was last checked, and how many the viewer has already seen listed.
 */
export interface EpisodeCount {
    /** Episodes the provider lists now. */
    n: number;
    /** Episodes listed when the viewer last opened the series. */
    seen: number;
    /** Last check, epoch ms. */
    checked: number;
}
export type EpisodeCounts = Record<string, EpisodeCount>;

/** Saved series and the series of recently watched episodes, newest first. */
export function followedSeries(data: UserData, sourceId: string, limit = 15) {
    const found: Media[] = [];
    const add = (item?: Media) => {
        if (
            item &&
            item.kind === 'series' &&
            item.sourceId === sourceId &&
            !found.some((known) => known.id === item.id)
        )
            found.push(item);
    };
    [...data.history]
        .sort((a, b) => b.updated - a.updated)
        .forEach((progress) => add(seriesForEpisode(progress.item)));
    [...data.favorites].reverse().forEach((item) => add(item));
    return found.slice(0, limit);
}

/** Records a fresh count; the first count of a series is never "new". */
export function recordCount(
    counts: EpisodeCounts,
    id: string,
    n: number,
    now: number
): EpisodeCounts {
    const known = counts[id];
    return {
        ...counts,
        [id]: { n, seen: known ? Math.min(known.seen, n) : n, checked: now },
    };
}

export const hasNewEpisodes = (entry?: EpisodeCount) =>
    !!entry && entry.n > entry.seen;

export function markSeen(counts: EpisodeCounts, id: string): EpisodeCounts {
    const known = counts[id];
    return known && known.seen !== known.n
        ? { ...counts, [id]: { ...known, seen: known.n } }
        : counts;
}

/** Series due a check, oldest check first. */
export function dueSeries(
    series: Media[],
    counts: EpisodeCounts,
    now: number,
    everyMs: number
) {
    return series
        .filter((item) => !(now - (counts[item.id]?.checked ?? 0) < everyMs))
        .sort(
            (a, b) =>
                (counts[a.id]?.checked ?? 0) - (counts[b.id]?.checked ?? 0)
        );
}
