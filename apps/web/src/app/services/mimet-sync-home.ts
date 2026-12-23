import {
    SYNC_CHANNEL_ORDER,
    SYNC_SETTING_AUTOPLAY,
    SYNC_SETTING_RAILS,
    channelOrderIds,
    channelOrderTag,
    dashboardRailsFromTag,
    dashboardRailsTag,
    episodeCountsKey,
    mergeSharedCount,
    readEpisodeCounts,
    sharedCounts,
    writeEpisodeCounts,
    type EpisodeCounts,
    type Playlist,
    type Settings,
    type WatchSyncEntry,
    type WatchSyncLog,
} from '@iptvnator/shared/interfaces';
import {
    withXtreamChannelOrder,
    xtreamChannelOrder,
} from '@iptvnator/portal/shared/data-access';

/**
 * Mimet: the order of the favorite channels, the episodes seen of followed
 * series, and the start screen choices, shared with the TV and the other apps.
 */
export interface ChannelOrderStore {
    getSavedOrder(): Promise<string[]>;
    saveOrder(order: string[]): Promise<void>;
}

export interface HomeSettings {
    read(): Pick<Settings, 'seriesAutoplay' | 'dashboardRails'>;
    save(
        change: Partial<Pick<Settings, 'seriesAutoplay' | 'dashboardRails'>>
    ): Promise<void>;
}

export async function orderEntries(
    favorites: ChannelOrderStore,
    playlists: Playlist[],
    log: WatchSyncLog
): Promise<WatchSyncEntry[]> {
    const order = await favorites.getSavedOrder();
    for (const playlist of playlists) {
        const tag = channelOrderTag(xtreamChannelOrder(order, playlist._id));
        if (tag) return log.observe([{ key: SYNC_CHANNEL_ORDER, tag }], false);
    }
    return log.observe([], false);
}

export async function applyOrder(
    favorites: ChannelOrderStore,
    playlists: Playlist[],
    entries: WatchSyncEntry[]
): Promise<void> {
    const ids = channelOrderIds(entries[0]?.tag);
    if (!ids.length) return;
    let order = await favorites.getSavedOrder();
    for (const playlist of playlists)
        order = withXtreamChannelOrder(order, playlist._id, ids);
    await favorites.saveOrder(order);
}

export function episodeEntries(
    storage: Storage,
    playlists: Playlist[],
    log: WatchSyncLog
): WatchSyncEntry[] {
    const all: EpisodeCounts = {};
    for (const playlist of playlists) {
        const counts = readEpisodeCounts(
            storage,
            episodeCountsKey(playlist._id)
        );
        for (const id of Object.keys(counts))
            if (!all[id] || counts[id].checked > all[id].checked)
                all[id] = counts[id];
    }
    return log.observe(
        sharedCounts(all).map(({ id, tag }) => ({ key: `n:${id}`, tag })),
        false
    );
}

export function applyEpisodes(
    storage: Storage,
    playlists: Playlist[],
    entries: WatchSyncEntry[]
): void {
    if (!entries.length) return;
    for (const playlist of playlists) {
        const key = episodeCountsKey(playlist._id);
        let counts = readEpisodeCounts(storage, key);
        for (const entry of entries)
            counts = mergeSharedCount(counts, entry.key.slice(2), entry.tag);
        writeEpisodeCounts(storage, key, counts);
    }
}

/** A choice travels once it is not the usual one, and from then on. */
export function homeSettings(
    settings: HomeSettings,
    log: WatchSyncLog
): { key: string; tag: string }[] {
    const { seriesAutoplay, dashboardRails } = settings.read();
    const autoplay = seriesAutoplay === false ? '0' : '1';
    const rails = dashboardRailsTag(dashboardRails);
    return [
        { key: SYNC_SETTING_AUTOPLAY, tag: autoplay, usual: '1' },
        { key: SYNC_SETTING_RAILS, tag: rails, usual: dashboardRailsTag() },
    ]
        .filter(({ key, tag, usual }) => tag !== usual || log.knows(key))
        .map(({ key, tag }) => ({ key, tag }));
}

export async function applyHomeSettings(
    settings: HomeSettings,
    entries: WatchSyncEntry[]
): Promise<void> {
    const now = settings.read();
    for (const { key, tag } of entries) {
        if (key === SYNC_SETTING_AUTOPLAY && (tag === '0' || tag === '1')) {
            if ((now.seriesAutoplay !== false) !== (tag === '1'))
                await settings.save({ seriesAutoplay: tag === '1' });
        }
        if (key === SYNC_SETTING_RAILS && tag) {
            if (dashboardRailsTag(now.dashboardRails) !== tag)
                await settings.save({
                    dashboardRails: dashboardRailsFromTag(
                        tag,
                        now.dashboardRails
                    ),
                });
        }
    }
}
