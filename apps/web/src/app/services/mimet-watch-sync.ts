import { inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    WatchSync,
    WatchSyncSchedule,
    parseWatchSyncKey,
    watchSyncEndpoint,
    watchSyncAccount,
    type Playlist,
    type WatchSyncAccount,
    type WatchSyncEntry,
} from '@iptvnator/shared/interfaces';
import {
    XTREAM_DATA_SOURCE,
    XtreamStore,
    loadXtreamRecentOperations,
    type IXtreamDataSource,
} from '@iptvnator/portal/xtream/data-access';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import { positionEntries, positionFromEntry } from './mimet-watch-sync-map';

/**
 * Mimet: shares where films and episodes were left with the TV and the
 * other apps of the same Xtream account (watch-sync in shared interfaces).
 * Runs in the background; a failure only waits for the next run.
 */

/** Local positions are compared this often to notice playback. */
const LOOK_MS = 60_000;
/** Background read while the app is open. */
const TICK_MS = 10 * 60_000;
/** No movement for this long after a change: paused or stopped. */
const QUIET_MS = 90_000;

type Reason = 'start' | 'tick' | 'change' | 'flush';

interface Group {
    account: WatchSyncAccount;
    playlists: Playlist[];
}

export class MimetWatchSync {
    private readonly dataSource: IXtreamDataSource = inject(XTREAM_DATA_SOURCE);
    private readonly playlists = inject(PlaylistsService);
    private readonly store = inject(XtreamStore);
    private readonly dashboard = inject(DashboardDataService);
    private readonly sqlite = inject(RuntimeCapabilitiesService)
        .supportsXtreamSqliteDataSource;
    private readonly schedule = new WatchSyncSchedule();
    private readonly clients = new Map<string, WatchSync>();
    private running = false;
    private again: Reason | null = null;
    private fingerprint: string | null = null;
    private accounts: string | null = null;
    private quiet?: ReturnType<typeof setTimeout>;
    private leaving = false;

    start(window: Window) {
        void this.run('start');
        window.setInterval(() => {
            if (!window.document.hidden) void this.run('tick');
        }, TICK_MS);
        window.setInterval(() => void this.look(), LOOK_MS);
        window.document.addEventListener(
            'visibilitychange',
            () => void this.run(window.document.hidden ? 'flush' : 'tick')
        );
        window.addEventListener('pagehide', () => {
            this.leaving = true;
            void this.run('flush');
        });
    }

    private async groups(): Promise<Group[]> {
        const rows = (await firstValueFrom(
            this.playlists.getAllPlaylists()
        )) as Playlist[];
        const groups = new Map<string, Group>();
        for (const playlist of rows) {
            if (!playlist.serverUrl || playlist.macAddress) continue;
            const account = watchSyncAccount(
                playlist.serverUrl,
                playlist.username,
                playlist.password
            );
            if (!account) continue;
            const group = groups.get(account.id) ?? { account, playlists: [] };
            group.playlists.push(playlist);
            groups.set(account.id, group);
        }
        return [...groups.values()];
    }

    private async local(group: Group): Promise<WatchSyncEntry[]> {
        const rows = [];
        for (const playlist of group.playlists)
            rows.push(
                ...(await this.dataSource.getAllPlaybackPositions(playlist._id))
            );
        return positionEntries(rows);
    }

    /** Playback moved since the last look: push now and then, flush once quiet. */
    private async look() {
        try {
            const parts: string[] = [];
            const groups = await this.groups();
            const accounts = groups.map((g) => g.account.id).join(',');
            if (this.accounts !== null && accounts !== this.accounts) {
                // A source added or edited: exchange with it right away.
                this.accounts = accounts;
                void this.run('start');
                return;
            }
            this.accounts = accounts;
            for (const group of groups)
                for (const entry of await this.local(group))
                    parts.push(
                        `${entry.key}:${Math.floor(entry.seconds / 5)}:${entry.watched ? 1 : 0}`
                    );
            const fingerprint = parts.sort().join(',');
            if (fingerprint === this.fingerprint) return;
            const first = this.fingerprint === null;
            this.fingerprint = fingerprint;
            if (first) return;
            void this.run('change');
            if (this.quiet) clearTimeout(this.quiet);
            this.quiet = setTimeout(() => void this.run('flush'), QUIET_MS);
        } catch {
            // The next look tries again.
        }
    }

    private async run(reason: Reason) {
        if (this.running) {
            if (this.again !== 'flush') this.again = reason;
            return;
        }
        const mode = this.schedule.next(reason);
        if (!mode) return;
        this.running = true;
        this.schedule.ran(mode);
        try {
            const groups = await this.groups();
            this.accounts = groups.map((g) => g.account.id).join(',');
            for (const group of groups) {
                const client =
                    this.clients.get(group.account.id) ??
                    new WatchSync(group.account, {
                        endpoint: watchSyncEndpoint(window) ?? undefined,
                        store: window.localStorage,
                        // A push while the window closes must still leave.
                        fetch: (url, init) =>
                            fetch(url, { ...init, keepalive: this.leaving }),
                    });
                this.clients.set(group.account.id, client);
                const entries = await this.local(group);
                await this.describe(group, client.pending(entries));
                const remote = await client.run(entries, mode === 'push');
                if (remote.length) await this.apply(group, remote);
            }
        } catch (error) {
            console.warn('[MimetWatchSync] skipped', (error as Error)?.message);
        } finally {
            this.running = false;
            const again = this.again;
            this.again = null;
            if (again) void this.run(again);
        }
    }

    /** Titles and artwork for what goes up, so the TV can show it. */
    private async describe(group: Group, pending: WatchSyncEntry[]) {
        const playlistId = group.playlists[0]._id;
        const positions = new Map(
            (await this.dataSource.getAllPlaybackPositions(playlistId)).map(
                (p) => [`${p.contentType}:${p.contentXtreamId}`, p]
            )
        );
        for (const entry of pending) {
            const parsed = parseWatchSyncKey(entry.key);
            if (!parsed) continue;
            const id = Number(parsed.id);
            if (parsed.kind === 'movie') {
                const row = await this.dataSource
                    .getContentByXtreamId(id, playlistId, 'movie')
                    .catch(() => null);
                entry.meta = {
                    kind: 'movie',
                    title: row?.title ?? '',
                    poster: row?.poster_url || undefined,
                    backdrop: row?.backdrop_url || undefined,
                };
                continue;
            }
            const position = positions.get(`episode:${id}`);
            const series = position?.seriesXtreamId;
            if (!series) continue;
            const row = await this.dataSource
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

    /** Saves what the others played and puts it in Continue watching. */
    private async apply(group: Group, remote: WatchSyncEntry[]) {
        const playlistId = group.playlists[0]._id;
        const { saveXtreamRecent } = await loadXtreamRecentOperations();
        for (const entry of remote) {
            const position = positionFromEntry(entry, playlistId);
            if (!position) continue;
            await this.dataSource.savePlaybackPosition(playlistId, position);
            if (!entry.seconds && !entry.watched) continue;
            const movie = position.contentType === 'vod';
            await saveXtreamRecent(
                this.dataSource,
                this.sqlite,
                {
                    playlistId,
                    xtreamId: movie
                        ? position.contentXtreamId
                        : (position.seriesXtreamId as number),
                    contentType: movie ? 'movie' : 'series',
                    viewedAt: position.updatedAt,
                },
                () => true
            ).catch(() => false);
        }
        // Continue watching on the home page and the dashboard.
        await this.dashboard
            .reloadGlobalRecentItems()
            .then(() => this.dashboard.reloadPlaybackPositions())
            .catch(() => undefined);
        if (this.store.positionsPlaylistId() === playlistId)
            await this.store
                .loadAllPositions(playlistId)
                .catch(() => undefined);
        this.fingerprint = null;
        void this.look();
    }
}
