import { effect, type Signal } from '@angular/core';
import {
    isAndroidApp,
    sendAndroidWidget,
    type AndroidWidgetEntry,
} from '@iptvnator/services';
import type {
    DashboardDataService,
    DashboardFavoriteItem,
} from '@iptvnator/workspace/dashboard/data-access';
import type { CinemaCard } from './cinema/cinema-card.model';

/** A card as the phone's widget shows it; a tap goes on playing. */
export const widgetEntry = (card: CinemaCard): AndroidWidgetEntry => ({
    id: card.id,
    title: card.title,
    detail: card.badge ?? card.meta ?? '',
    image: card.imageUrl ?? undefined,
    progress: card.progress ?? 0,
    link: card.playLink ?? card.link,
    state: card.playLink ? card.playState : card.state,
});

/** A favorite channel; a tap opens the channel list and plays it. */
export const channelEntry = (
    item: DashboardFavoriteItem
): AndroidWidgetEntry => ({
    id: `live:${item.xtream_id}`,
    title: item.title,
    image: item.poster_url,
    link: ['/workspace', 'xtreams', item.playlist_id, 'live'],
    state: {
        openXtreamLiveItemId: Number(item.xtream_id),
        openXtreamLivePlaylistId: item.playlist_id,
        openXtreamLiveTitle: item.title,
    },
});

/**
 * Keeps the phone's home screen widget in step with the start screen: what
 * goes on, and the favorite channels. Call from an injection context.
 */
export function feedAndroidWidget(
    data: DashboardDataService,
    sourceId: () => string | undefined,
    resume: Signal<readonly CinemaCard[]>
): void {
    if (!isAndroidApp()) return;
    effect(() => {
        // Both lists have to be in: an empty one would clear the widget.
        if (!data.continueWatchingSettled() || !data.globalFavoritesLoaded())
            return;
        const id = sourceId();
        const channels = data
            .globalFavoriteLiveItems()
            .filter((item) => item.playlist_id === id);
        sendAndroidWidget(
            localStorage,
            resume().map(widgetEntry),
            channels.map(channelEntry)
        );
    });
}
