import { inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
    USER_DATA_STORAGE,
} from '@iptvnator/services';
import {
    WatchSync,
    WatchSyncLog,
    WatchSyncSchedule,
    watchSyncKeyClass,
    watchSyncEndpoint,
    watchSyncAccount,
    wishSyncEntries,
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
import {
    DashboardDataService,
    MimetNewEpisodesService,
} from '@iptvnator/workspace/dashboard/data-access';
import { UnifiedFavoritesDataService } from '@iptvnator/portal/shared/data-access';
import {
    applyEpisodes,
    applyOrder,
    episodeEntries,
    orderEntries,
} from './mimet-sync-home';
import { describePositions } from './mimet-watch-sync-titles';
import { positionEntries, positionFromEntry } from './mimet-watch-sync-map';
import { MimetWatchStatsTracker, watchStatsTitle } from './mimet-watch-stats';
import {
    applyFavorites,
    applySettings,
    favoriteEntries,
    settingEntries,
    type SettingsAccess,
} from './mimet-watch-sync-extras';
import {
    applyHiddenToPlaylists,
    applyReminderEntries,
    applyWishEntries,
    hiddenEntries,
    reminderEntries,
} from './mimet-sync-lists';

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
/** The phone player's last position needs a moment to be saved. */
const NATIVE_SETTLE_MS = 5_000;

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
    private readonly settingsStore = inject(SettingsStore);
    private readonly db = inject(DatabaseService);
    private readonly userData = inject(USER_DATA_STORAGE);
    private readonly favorites = inject(UnifiedFavoritesDataService);
    private readonly newEpisodes = inject(MimetNewEpisodesService);
    private readonly settings: SettingsAccess = {
        home: {
            read: () => ({
                seriesAutoplay: this.settingsStore.seriesAutoplay?.(),
                dashboardRails: this.settingsStore.dashboardRails?.(),
            }),
            save: (change) => this.settingsStore.updateSettings(change),
        },
        extraOptions: () => this.settingsStore.embeddedMpvExtraOptions?.(),
        saveExtraOptions: (value) =>
            this.settingsStore.updateSettings({
                embeddedMpvExtraOptions: value,
            }),
    };
    private readonly schedule = new WatchSyncSchedule();
    private readonly clients = new Map<string, WatchSync>();
    private readonly stats = new Map<string, MimetWatchStatsTracker>();
    private readonly logs = new Map<
        string,
        {
            favorites: WatchSyncLog;
            settings: WatchSyncLog;
            reminders: WatchSyncLog;
            hidden: WatchSyncLog;
            order: WatchSyncLog;
            episodes: WatchSyncLog;
            wishes: WatchSyncLog;
        }
    >();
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
        // Mimet: the phone's built-in player hands back where it stopped
        // only when it closes; send that at once instead of minutes later.
        const handedBack = () =>
            window.setTimeout(() => void this.run('flush'), NATIVE_SETTLE_MS);
        for (const name of ['result', 'checkpoint'])
            window.addEventListener(
                `iptvnator:android-playback-${name}`,
                handedBack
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

    private logsFor(group: Group) {
        let logs = this.logs.get(group.account.id);
        if (!logs) {
            const log = (name: string) =>
                new WatchSyncLog(name, group.account, window.localStorage);
            logs = {
                favorites: log('fav'),
                settings: log('set'),
                reminders: log('rem'),
                hidden: log('hid'),
                order: log('ord'),
                episodes: log('epi'),
                wishes: log('wis'),
            };
            this.logs.set(group.account.id, logs);
        }
        return logs;
    }

    /** Favorites and viewing settings, with when they last changed here. */
    private async extras(group: Group): Promise<WatchSyncEntry[]> {
        const logs = this.logsFor(group);
        const favorites: WatchSyncEntry[] = await favoriteEntries(
            this.dataSource,
            group.playlists,
            logs.favorites
        ).catch(() => []);
        const hidden = await hiddenEntries(
            this.dataSource,
            group.playlists,
            logs.hidden
        ).catch(() => []);
        const order = await orderEntries(
            this.favorites,
            group.playlists,
            logs.order
        ).catch(() => []);
        return favorites.concat(
            order,
            episodeEntries(window.localStorage, group.playlists, logs.episodes),
            settingEntries(window.localStorage, this.settings, logs.settings),
            reminderEntries(logs.reminders),
            wishSyncEntries(window.localStorage, logs.wishes),
            hidden
        );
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
            let extrasChanged = false;
            for (const group of groups) {
                const local = await this.local(group);
                await this.countWatched(group, local);
                for (const entry of local)
                    parts.push(
                        `${entry.key}:${Math.floor(entry.seconds / 5)}:${entry.watched ? 1 : 0}`
                    );
                // Favorites and settings: the log notices what changed.
                const extras = await this.extras(group);
                if (this.clients.get(group.account.id)?.pending(extras).length)
                    extrasChanged = true;
            }
            if (extrasChanged) void this.run('flush');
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
                const positions = await this.local(group);
                await describePositions(
                    this.dataSource,
                    group.playlists[0]._id,
                    client.pending(positions)
                );
                const entries = positions.concat(await this.extras(group));
                const remote = await client.run(entries, mode === 'push');
                const of = (kind: string) =>
                    remote.filter((e) => watchSyncKeyClass(e.key) === kind);
                const moved = of('position');
                if (moved.length) await this.apply(group, moved);
                await this.applyExtras(group, of('favorite'), of('setting'));
                await this.applyLists(group, of('reminder'), of('hidden'));
                const wishes = of('wish');
                applyWishEntries(wishes);
                const { wishes: log } = this.logsFor(group);
                wishes.forEach((entry) => log.accept(entry));
                await this.applyHome(group, of('order'), of('episodes'));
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

    /** Mimet watch statistics: what played since the last look. */
    private async countWatched(group: Group, local: WatchSyncEntry[]) {
        const tracker =
            this.stats.get(group.account.id) ??
            new MimetWatchStatsTracker(window.localStorage);
        this.stats.set(group.account.id, tracker);
        const playlistId = group.playlists[0]._id;
        await tracker.record(local, (key) =>
            watchStatsTitle(this.dataSource, playlistId, key)
        );
    }

    private async applyExtras(
        group: Group,
        favorites: WatchSyncEntry[],
        settings: WatchSyncEntry[]
    ) {
        const logs = this.logsFor(group);
        if (favorites.length) {
            const changed = await applyFavorites(
                this.dataSource,
                this.sqlite,
                group.playlists[0]._id,
                favorites
            );
            favorites.forEach((entry) => logs.favorites.accept(entry));
            if (changed)
                await this.dashboard
                    .reloadGlobalFavorites()
                    .catch(() => undefined);
        }
        if (settings.length) {
            await applySettings(window.localStorage, this.settings, settings);
            settings.forEach((entry) => logs.settings.accept(entry));
        }
    }

    /** Reminders and hidden categories/channels another device changed. */
    private async applyLists(
        group: Group,
        reminders: WatchSyncEntry[],
        hidden: WatchSyncEntry[]
    ) {
        const logs = this.logsFor(group);
        applyReminderEntries(reminders);
        reminders.forEach((entry) => logs.reminders.accept(entry));
        if (!hidden.length) return;
        const reload = await applyHiddenToPlaylists(
            {
                dataSource: this.dataSource,
                db: this.db,
                sqlite: this.sqlite,
                storage: this.userData,
            },
            group.playlists,
            hidden
        ).catch(() => false);
        hidden.forEach((entry) => logs.hidden.accept(entry));
        const current = this.store.currentPlaylist()?.id;
        if (reload && group.playlists.some((p) => p._id === current))
            await this.store
                .reloadCategories(
                    () => this.store.currentPlaylist()?.id === current
                )
                .catch(() => undefined);
    }

    /** Channel order and the episodes seen, as another device has them. */
    private async applyHome(
        group: Group,
        order: WatchSyncEntry[],
        episodes: WatchSyncEntry[]
    ) {
        const logs = this.logsFor(group);
        await applyOrder(this.favorites, group.playlists, order);
        order.forEach((entry) => logs.order.accept(entry));
        applyEpisodes(window.localStorage, group.playlists, episodes);
        episodes.forEach((entry) => logs.episodes.accept(entry));
        if (episodes.length) this.newEpisodes.refresh();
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
