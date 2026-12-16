import type { Media, UserData } from './index';
import { seriesForEpisode } from './series-context';
import type { EpisodeCounts } from '@iptvnator/shared/interfaces';

export type { EpisodeCount, EpisodeCounts } from '@iptvnator/shared/interfaces';
export {
    hasNewEpisodes,
    markSeen,
    recordCount,
} from '@iptvnator/shared/interfaces';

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
