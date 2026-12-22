import {
    SYNC_CHANNEL_ORDER,
    SYNC_SETTING_AUTOPLAY,
    channelOrderIds,
    channelOrderTag,
    mergeSharedCount,
    sharedCounts,
    type EpisodeCounts,
    type WatchSyncEntry,
    type WatchSyncLog,
} from '@iptvnator/shared/interfaces';
import {
    identity,
    providerIdOf,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import { saveChannelIds, savedChannelIds } from './channel-order';
import { episodeCountsOf, saveEpisodeCounts } from './use-new-episodes';

/**
 * Mimet: the order of "Favori kanallarım", the episodes seen of followed
 * series and the autoplay choice, shared with the phone and the PC.
 */
export function homeEntries(
    sources: Source[],
    order: WatchSyncLog,
    episodes: WatchSyncLog
): WatchSyncEntry[] {
    let tag = '';
    const all: EpisodeCounts = {};
    for (const source of sources) {
        tag = tag || channelOrderTag(savedChannelIds(source));
        const counts = episodeCountsOf(source.id);
        for (const key of Object.keys(counts)) {
            const id = providerIdOf(key);
            if (!/^\d{1,12}$/.test(id)) continue;
            if (!all[id] || counts[key].checked > all[id].checked)
                all[id] = counts[key];
        }
    }
    return order
        .observe(tag ? [{ key: SYNC_CHANNEL_ORDER, tag }] : [], false)
        .concat(
            episodes.observe(
                sharedCounts(all).map((item) => ({
                    key: `n:${item.id}`,
                    tag: item.tag,
                })),
                false
            )
        );
}

export function applyHome(
    sources: Source[],
    order: WatchSyncEntry[],
    episodes: WatchSyncEntry[]
) {
    const ids = channelOrderIds(order.length ? order[0].tag : '');
    for (const source of sources) {
        if (ids.length) saveChannelIds(source, ids);
        if (!episodes.length) continue;
        let counts = episodeCountsOf(source.id);
        for (const entry of episodes)
            counts = mergeSharedCount(
                counts,
                identity(source, 'series', entry.key.slice(2)),
                entry.tag
            );
        saveEpisodeCounts(source.id, counts);
    }
}

/** Travels once it is not the usual one, and from then on. */
export function autoplaySetting(data: UserData, log: WatchSyncLog) {
    const on = data.seriesAutoplay !== false;
    return on && !log.knows(SYNC_SETTING_AUTOPLAY)
        ? []
        : [{ key: SYNC_SETTING_AUTOPLAY, tag: on ? '1' : '0' }];
}

export function applyAutoplay(
    data: UserData,
    settings: WatchSyncEntry[]
): UserData {
    const entry = settings.filter((e) => e.key === SYNC_SETTING_AUTOPLAY)[0];
    if (!entry || (entry.tag !== '0' && entry.tag !== '1')) return data;
    const seriesAutoplay = entry.tag === '1';
    return seriesAutoplay === (data.seriesAutoplay !== false)
        ? data
        : { ...data, seriesAutoplay };
}
