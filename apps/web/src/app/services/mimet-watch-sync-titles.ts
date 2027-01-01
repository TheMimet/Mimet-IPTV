import {
    parseWatchSyncKey,
    type WatchSyncEntry,
} from '@iptvnator/shared/interfaces';
import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';

/** Titles and artwork for what goes up, so the TV can show it. */
export async function describePositions(
    dataSource: IXtreamDataSource,
    playlistId: string,
    pending: WatchSyncEntry[]
): Promise<void> {
    const positions = new Map(
        (await dataSource.getAllPlaybackPositions(playlistId)).map((p) => [
            `${p.contentType}:${p.contentXtreamId}`,
            p,
        ])
    );
    for (const entry of pending) {
        const parsed = parseWatchSyncKey(entry.key);
        if (!parsed) continue;
        const id = Number(parsed.id);
        if (parsed.kind === 'movie') {
            const row = await dataSource
                .getContentByXtreamId(id, playlistId, 'movie')
                .catch(() => null);
            // Without a name the TV would show an empty card: it keeps or
            // looks up its own.
            if (!row?.title) continue;
            entry.meta = {
                kind: 'movie',
                title: row.title,
                poster: row.poster_url || undefined,
                backdrop: row.backdrop_url || undefined,
            };
            continue;
        }
        const position = positions.get(`episode:${id}`);
        const series = position?.seriesXtreamId;
        if (!series) continue;
        const row = await dataSource
            .getContentByXtreamId(series, playlistId, 'series')
            .catch(() => null);
        entry.meta = {
            kind: 'episode',
            title: position.episodeNumber
                ? `${position.episodeNumber}. Bölüm`
                : (row?.title ?? ''),
            poster: row?.poster_url || undefined,
            backdrop: row?.backdrop_url || undefined,
            series: String(series),
            seriesTitle: row?.title || undefined,
            season: String(position.seasonNumber ?? 1),
            episode: position.episodeNumber,
        };
    }
}
