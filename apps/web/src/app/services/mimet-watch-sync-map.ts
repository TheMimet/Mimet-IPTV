import {
    parseWatchSyncKey,
    playbackTimestamp,
    watchSyncKey,
    type PlaybackPositionData,
    type WatchSyncEntry,
} from '@iptvnator/shared/interfaces';

/**
 * Mimet: how the desktop and mobile apps' Xtream playback positions map to
 * the shared watch sync (libs/shared/interfaces/src/lib/watch-sync.ts).
 */

const WATCHED_SHARE = 0.9;

export function positionKey(position: PlaybackPositionData): string {
    return watchSyncKey(
        position.contentType === 'vod' ? 'movie' : 'episode',
        position.contentXtreamId
    );
}

export function positionEntry(position: PlaybackPositionData): WatchSyncEntry {
    const seconds = Math.max(0, Number(position.positionSeconds) || 0);
    const duration = Math.max(0, Number(position.durationSeconds) || 0);
    return {
        key: positionKey(position),
        seconds,
        duration,
        watched:
            position.watched === true ||
            (duration > 0 && seconds / duration >= WATCHED_SHARE),
        updated: playbackTimestamp(position.updatedAt),
    };
}

/** The newest row per title: one account can back several playlists. */
export function positionEntries(
    positions: readonly PlaybackPositionData[]
): WatchSyncEntry[] {
    const byKey = new Map<string, WatchSyncEntry>();
    for (const position of positions) {
        if (!Number.isFinite(Number(position.contentXtreamId))) continue;
        const entry = positionEntry(position);
        const known = byKey.get(entry.key);
        if (!known || known.updated < entry.updated)
            byKey.set(entry.key, entry);
    }
    return [...byKey.values()];
}

/**
 * What another device played, as a position this app saves. The time it was
 * played travels as nativeCheckpointAt, so a newer local position wins.
 * Null when an episode arrived without its series.
 */
export function positionFromEntry(
    entry: WatchSyncEntry,
    playlistId: string
): PlaybackPositionData | null {
    const parsed = parseWatchSyncKey(entry.key);
    const id = Number(parsed?.id);
    if (!parsed || !Number.isFinite(id)) return null;
    const duration = entry.duration || undefined;
    const seconds =
        entry.watched && duration
            ? Math.max(entry.seconds, duration)
            : entry.seconds;
    const playedAt = new Date(entry.updated).toISOString();
    const position: PlaybackPositionData = {
        contentXtreamId: id,
        contentType: parsed.kind === 'movie' ? 'vod' : 'episode',
        positionSeconds: Math.round(seconds),
        durationSeconds: duration ? Math.round(duration) : undefined,
        playlistId,
        updatedAt: playedAt,
        nativeCheckpointAt: playedAt,
    };
    if (entry.watched) position.watched = true;
    if (parsed.kind === 'episode') {
        const series = Number(entry.meta?.series);
        if (!Number.isFinite(series) || series <= 0) return null;
        position.seriesXtreamId = series;
        const season = Number(entry.meta?.season);
        if (Number.isFinite(season)) position.seasonNumber = season;
        if (entry.meta?.episode) position.episodeNumber = entry.meta.episode;
    }
    return position;
}
