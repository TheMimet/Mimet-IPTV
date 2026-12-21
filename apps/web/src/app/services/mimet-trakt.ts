import { inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PlaylistsService } from '@iptvnator/services';
import {
    TRAKT_CHANGED_EVENT,
    TraktWatched,
    traktEndpoint,
    watchSyncAccount,
    type PlaybackPositionData,
    type Playlist,
    type TraktIndex,
} from '@iptvnator/shared/interfaces';
import {
    XTREAM_DATA_SOURCE,
    XtreamApiService,
    XtreamStore,
    type IXtreamDataSource,
} from '@iptvnator/portal/xtream/data-access';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import {
    TraktLedger,
    traktEpisodeRows,
    traktMovieMatches,
    traktSeriesMatches,
    traktWatchedRow,
    type TraktCatalogRow,
} from './mimet-trakt-map';

/** Background read while the app is open (the client keeps its own gap). */
const TICK_MS = 10 * 60_000;
/** Series details asked per run; the rest follow on the next one. */
const SERIES_PER_RUN = 25;

interface Group {
    accountId: string;
    playlist: Playlist;
}

/**
 * Mimet: films and episodes watched on Trakt become "watched" here. The
 * service next to the phone link page holds the Trakt connection; this
 * reads its list and saves a watched row for each title the catalog has.
 * The rows then reach the TV and the phone through the watch sync.
 */
export class MimetTrakt {
    private readonly dataSource: IXtreamDataSource = inject(XTREAM_DATA_SOURCE);
    private readonly api = inject(XtreamApiService);
    private readonly playlists = inject(PlaylistsService);
    private readonly store = inject(XtreamStore);
    private readonly dashboard = inject(DashboardDataService);
    private readonly clients = new Map<string, TraktWatched>();
    /** Lists already applied in this session, per account. */
    private readonly applied = new Map<string, TraktIndex>();
    private running = false;

    start(window: Window) {
        void this.run(false);
        window.setInterval(() => {
            if (!window.document.hidden) void this.run(false);
        }, TICK_MS);
        window.addEventListener(TRAKT_CHANGED_EVENT, () => void this.run(true));
    }

    private async groups(): Promise<Group[]> {
        const rows = (await firstValueFrom(
            this.playlists.getAllPlaylists()
        )) as Playlist[];
        const seen = new Map<string, Group>();
        for (const playlist of rows) {
            if (!playlist.serverUrl || playlist.macAddress) continue;
            const account = watchSyncAccount(
                playlist.serverUrl,
                playlist.username,
                playlist.password
            );
            if (account && !seen.has(account.id))
                seen.set(account.id, { accountId: account.id, playlist });
        }
        return [...seen.values()];
    }

    private async run(force: boolean) {
        const endpoint = traktEndpoint(window);
        if (!endpoint || this.running) return;
        this.running = true;
        try {
            for (const group of await this.groups()) {
                const client =
                    this.clients.get(group.accountId) ??
                    new TraktWatched(
                        group.accountId,
                        endpoint,
                        window.localStorage
                    );
                this.clients.set(group.accountId, client);
                if (!client.connected() && !force) continue;
                await client.refresh(force).catch(() => false);
                const list = client.current();
                if (!list || this.applied.get(group.accountId) === list)
                    continue;
                const complete = await this.apply(group, list);
                if (complete) this.applied.set(group.accountId, list);
            }
        } catch (error) {
            console.warn('[MimetTrakt] skipped', (error as Error)?.message);
        } finally {
            this.running = false;
        }
    }

    /** The catalog rows of a type: the desktop's cache, else the session's. */
    private async rows(
        playlist: Playlist,
        type: 'movie' | 'series'
    ): Promise<TraktCatalogRow[]> {
        const cached = await this.dataSource
            .getCachedContent(playlist._id, type)
            .catch(() => []);
        if (cached.length) return cached as TraktCatalogRow[];
        const fetched = await this.dataSource
            .getContent(playlist._id, this.credentials(playlist), type)
            .catch(() => []);
        return fetched as unknown as TraktCatalogRow[];
    }

    private credentials(playlist: Playlist) {
        return {
            serverUrl: playlist.serverUrl ?? '',
            username: playlist.username ?? '',
            password: playlist.password ?? '',
            userAgent: playlist.userAgent?.trim() || undefined,
        };
    }

    /** Saves the new watched rows. Answers whether every series was seen. */
    private async apply(group: Group, list: TraktIndex): Promise<boolean> {
        const playlistId = group.playlist._id;
        const ledger = new TraktLedger(
            window.localStorage,
            `mimet:trakt-done:${group.accountId}`
        );
        const existing = new Set(
            (await this.dataSource.getAllPlaybackPositions(playlistId)).map(
                (row) => `${row.contentType}:${row.contentXtreamId}`
            )
        );
        const rows: PlaybackPositionData[] = [];
        const take = (row: PlaybackPositionData) => {
            const key = `${row.contentType}:${row.contentXtreamId}`;
            if (ledger.has(key)) return;
            ledger.mark(key);
            // Played or marked here already: this device's own row stays.
            if (!existing.has(key)) rows.push(row);
        };
        for (const match of traktMovieMatches(
            list,
            await this.rows(group.playlist, 'movie')
        ))
            take(traktWatchedRow('vod', match.xtreamId, match.at, playlistId));
        let asked = 0;
        let complete = true;
        for (const series of traktSeriesMatches(
            list,
            await this.rows(group.playlist, 'series')
        )) {
            const key = `series:${series.xtreamId}`;
            if (ledger.has(key, series.fingerprint)) continue;
            if (asked >= SERIES_PER_RUN) {
                complete = false;
                break;
            }
            asked++;
            const details = await this.api
                .getSeriesInfo(
                    this.credentials(group.playlist),
                    series.xtreamId
                )
                .catch(() => null);
            if (!details) {
                complete = false;
                continue;
            }
            for (const row of traktEpisodeRows(details, series, playlistId))
                take(row);
            ledger.mark(key, series.fingerprint);
        }
        for (const row of rows)
            await this.dataSource.savePlaybackPosition(playlistId, row);
        ledger.save();
        if (rows.length) await this.reload(playlistId);
        return complete;
    }

    /** Watched badges and Continue watching pick up the new rows. */
    private async reload(playlistId: string) {
        await this.dashboard.reloadPlaybackPositions().catch(() => undefined);
        if (this.store.positionsPlaylistId() === playlistId)
            await this.store
                .loadAllPositions(playlistId)
                .catch(() => undefined);
    }
}
