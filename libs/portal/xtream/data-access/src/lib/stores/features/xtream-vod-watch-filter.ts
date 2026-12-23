import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    getPortalPlaybackProgressPercent,
    PortalWatchStateFilter,
    resolvePortalWatchState,
} from '@iptvnator/portal/shared/util/tokens';

/** The furthest position among copies of one film: it is one film to watch. */
export function furthestVodPosition(
    ids: readonly number[],
    positions: ReadonlyMap<string, PlaybackPositionData>
): PlaybackPositionData | undefined {
    let furthest: PlaybackPositionData | undefined;
    for (const id of ids) {
        const position = positions.get(`vod_${id}`);
        if (
            position &&
            (!furthest ||
                getPortalPlaybackProgressPercent(position) >
                    getPortalPlaybackProgressPercent(furthest))
        )
            furthest = position;
    }
    return furthest;
}

/** Provider movie identity is distinct from SQLite row IDs and episode IDs. */
export function filterXtreamVodByWatchState<
    T extends { xtream_id?: number | string; stream_id?: number | string },
>(
    items: T[],
    filter: PortalWatchStateFilter,
    positions: ReadonlyMap<string, PlaybackPositionData>,
    /** Every provider id of the film a card stands for. */
    copyIds: (id: number) => readonly number[] = (id) => [id]
): T[] {
    if (filter === null) return items;
    return items.filter((item) => {
        const id = Number(item.xtream_id ?? item.stream_id);
        return (
            Number.isInteger(id) &&
            id > 0 &&
            resolvePortalWatchState(
                furthestVodPosition(copyIds(id), positions)
            ) === filter
        );
    });
}
