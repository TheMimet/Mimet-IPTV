import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import {
    parseWatchSyncKey,
    saveWatchSeconds,
    type WatchStatsKind,
    type WatchStatsStore,
    type WatchSyncEntry,
} from '@iptvnator/shared/interfaces';

/** A look may be late by this much and still count fully. */
const SLACK_SECONDS = 30;

/**
 * Mimet watch statistics on the desktop and phone: between two looks at
 * the saved film/episode positions, the distance a title moved forward is
 * time watched (never more than the time between the looks, so a jump
 * forward in the timeline does not count as hours).
 */
export class MimetWatchStatsTracker {
    private seen: Map<string, number> | null = null;
    private at = 0;

    constructor(private readonly store: WatchStatsStore) {}

    /** Seconds watched per title key since the last look. */
    progress(entries: WatchSyncEntry[], now: number): Map<string, number> {
        const before = this.seen;
        const window = (now - this.at) / 1000 + SLACK_SECONDS;
        this.seen = new Map(entries.map((e) => [e.key, e.seconds]));
        this.at = now;
        const out = new Map<string, number>();
        if (!before) return out;
        for (const entry of entries) {
            const known = before.has(entry.key);
            // A title new since the last look counts only if played meanwhile.
            if (!known && now - entry.updated > window * 1000) continue;
            const moved = entry.seconds - (before.get(entry.key) ?? 0);
            if (moved > 0) out.set(entry.key, Math.min(moved, window));
        }
        return out;
    }

    async record(
        entries: WatchSyncEntry[],
        title: (key: string) => Promise<[WatchStatsKind, string]>,
        now = Date.now()
    ) {
        for (const [key, seconds] of this.progress(entries, now)) {
            const [kind, name] = await title(key).catch(
                () => ['movie', ''] as [WatchStatsKind, string]
            );
            saveWatchSeconds(this.store, kind, name, seconds, now);
        }
    }
}

/** The film, or the series of an episode, a sync key stands for. */
export async function watchStatsTitle(
    dataSource: IXtreamDataSource,
    playlistId: string,
    key: string
): Promise<[WatchStatsKind, string]> {
    const parsed = parseWatchSyncKey(key);
    const id = Number(parsed?.id);
    if (parsed?.kind === 'movie') {
        const row = await dataSource
            .getContentByXtreamId(id, playlistId, 'movie')
            .catch(() => null);
        return ['movie', row?.title ?? ''];
    }
    const position = (
        await dataSource.getAllPlaybackPositions(playlistId)
    ).find((p) => p.contentType === 'episode' && p.contentXtreamId === id);
    const row = position?.seriesXtreamId
        ? await dataSource
              .getContentByXtreamId(
                  position.seriesXtreamId,
                  playlistId,
                  'series'
              )
              .catch(() => null)
        : null;
    return ['episode', row?.title ?? ''];
}
