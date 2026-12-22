import { inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import {
    connectionsInUse,
    dueNightSeries,
    emptyNightState,
    isNight,
    NIGHT_QUEUE_LIMIT,
    noteNightEpisodes,
    readNightDownloads,
    type NightDownloadState,
    type NightEpisodeRef,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import {
    DownloadsService,
    PlaylistsService,
    type DownloadItem,
} from '@iptvnator/services';
import {
    XTREAM_DATA_SOURCE,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { positionEntry } from './mimet-watch-sync-map';

const STATE_KEY = 'mimet:night-downloads:state';
const TICK_MS = 5 * 60_000;
const GAP_MS = 1_500;
/** Series somebody watched this recently are followed. */
const FOLLOWED_MS = 90 * 24 * 3600_000;
/** The credits may still run when an episode counts as watched. */
const SETTLED_MS = 30 * 60_000;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * Mimet: downloads new episodes of followed series at night, one at a time,
 * and only while nobody watches on the account: a second stream could get
 * the subscription blocked. When somebody starts watching, it pauses.
 */
export class MimetNightDownloads {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly api = inject(XtreamApiService);
    private readonly playlists = inject(PlaylistsService);
    private readonly downloads = inject(DownloadsService);
    private readonly translate = inject(TranslateService);
    private running = false;

    start(window: Window): void {
        if (!window.electron?.mimetTrashDownload) return;
        window.setInterval(() => void this.tick(), TICK_MS);
    }

    async tick(now = new Date()): Promise<void> {
        const settings = readNightDownloads(localStorage);
        if (this.running || !settings.on) return;
        this.running = true;
        try {
            await this.downloads.loadDownloads();
            if (settings.remove) await this.removeWatched(now.getTime());
            const night = isNight(now);
            if (await this.steer(night)) return;
            if (!night || this.downloads.activeCount() > 0) return;
            const playlists = await this.sources();
            await this.look(playlists, now.getTime());
            await this.startNext(playlists);
        } catch (error) {
            console.warn('[MimetNight] skipped', (error as Error)?.message);
        } finally {
            this.running = false;
        }
    }

    private read(): NightDownloadState {
        try {
            return {
                ...emptyNightState(),
                ...JSON.parse(localStorage.getItem(STATE_KEY) ?? '{}'),
            };
        } catch {
            return emptyNightState();
        }
    }

    private save(state: NightDownloadState): void {
        localStorage.setItem(STATE_KEY, JSON.stringify(state));
    }

    private async sources(): Promise<Playlist[]> {
        const all = (await firstValueFrom(
            this.playlists.getAllPlaylists()
        )) as Playlist[];
        return all.filter((p) => p.serverUrl && !p.macAddress);
    }

    private credentials(playlist: Playlist) {
        return {
            serverUrl: playlist.serverUrl as string,
            username: playlist.username as string,
            password: playlist.password as string,
            userAgent: playlist.userAgent?.trim() || undefined,
        };
    }

    /** Streams in use on the account, counting a download of ours. */
    private async inUse(playlist: Playlist | undefined) {
        if (!playlist) return null;
        return connectionsInUse(
            await this.api
                .getAccountInfo(this.credentials(playlist))
                .catch(() => null)
        );
    }

    /** Pauses or resumes a download of ours; true while there is one. */
    private async steer(night: boolean): Promise<boolean> {
        const state = this.read();
        const mine = this.downloads
            .downloads()
            .filter(
                (item) =>
                    String(item.id) in state.mine &&
                    (item.status === 'downloading' ||
                        item.status === 'queued' ||
                        (item.status === 'paused' && state.mine[item.id]))
            );
        if (mine.length === 0) return false;
        const playlists = await this.sources();
        for (const item of mine) {
            const used = await this.inUse(
                playlists.find((p) => p._id === item.playlistId)
            );
            if (item.status === 'paused') {
                if (!night || used !== 0) continue;
                if ((await this.downloads.resumeDownload(item.id)).success)
                    state.mine[item.id] = false;
            } else if (!night || (used !== null && used > 1)) {
                if ((await this.downloads.pauseDownload(item.id)).success)
                    state.mine[item.id] = true;
            }
        }
        this.save(state);
        return true;
    }

    /** Series ids in progress or on My list. */
    private async followed(playlistId: string, now: number) {
        const ids = new Set<string>();
        for (const position of await this.dataSource.getAllPlaybackPositions(
            playlistId
        )) {
            if (
                position.seriesXtreamId &&
                now - positionEntry(position).updated < FOLLOWED_MS
            )
                ids.add(String(position.seriesXtreamId));
        }
        for (const item of await this.dataSource
            .getFavorites(playlistId)
            .catch(() => []))
            if (item.type === 'series') ids.add(String(item.xtream_id));
        return [...ids];
    }

    private async look(playlists: Playlist[], now: number): Promise<void> {
        const byKey = new Map<string, { playlist: Playlist; id: string }>();
        for (const playlist of playlists)
            for (const id of await this.followed(playlist._id, now))
                byKey.set(`${playlist._id}:${id}`, { playlist, id });
        for (const key of dueNightSeries([...byKey.keys()], this.read(), now)) {
            const entry = byKey.get(key);
            if (!entry || this.read().queue.length >= NIGHT_QUEUE_LIMIT) break;
            const info = await this.series(entry.playlist, entry.id);
            const ids = this.episodes(info).map(([, e]) => String(e.id));
            this.save(
                noteNightEpisodes(
                    this.read(),
                    entry.playlist._id,
                    entry.id,
                    ids,
                    now
                )
            );
            await wait(GAP_MS);
        }
    }

    private series(playlist: Playlist, seriesId: string) {
        return this.api
            .getSeriesInfo(this.credentials(playlist), seriesId)
            .catch(() => null);
    }

    private episodes(info: Awaited<ReturnType<typeof this.series>>) {
        const block = info?.episodes;
        if (!block || typeof block !== 'object') return [];
        return Object.entries(block).flatMap(([season, list]) =>
            Array.isArray(list)
                ? list.map((episode) => [season, episode] as const)
                : []
        );
    }

    private async startNext(playlists: Playlist[]): Promise<void> {
        const state = this.read();
        const next = state.queue[0];
        if (!next) return;
        const playlist = playlists.find((p) => p._id === next.playlistId);
        if (playlist && (await this.inUse(playlist)) !== 0) return;
        state.queue = state.queue.slice(1);
        this.save(state);
        const item = playlist && (await this.download(playlist, next));
        if (!item) return;
        const after = this.read();
        after.mine[item.id] = false;
        this.save(after);
    }

    private async download(
        playlist: Playlist,
        next: NightEpisodeRef
    ): Promise<DownloadItem | undefined> {
        const info = await this.series(playlist, next.seriesId);
        const found = this.episodes(info).find(
            ([, episode]) => String(episode.id) === next.episodeId
        );
        if (!info || !found) return undefined;
        const {
            createXtreamSeriesDownloadAdapter,
            createXtreamSeriesDownloadMetadataContext,
        } = await import('@iptvnator/portal/xtream/feature');
        const id = Number(next.episodeId);
        // Something the person downloaded already stays theirs.
        if (this.downloads.getDownloadByContent(id, playlist._id, 'episode'))
            return undefined;
        const candidate = createXtreamSeriesDownloadAdapter({
            playlistId: playlist._id,
            seriesId: Number(next.seriesId),
            title: info.info?.name ?? '',
            ...this.credentials(playlist),
            referrer: playlist.referrer,
            origin: playlist.origin,
            metadataContext: createXtreamSeriesDownloadMetadataContext(
                info.info,
                this.translate.currentLang || 'tr'
            ),
        }).createCandidate(found[1], found[0]);
        if (!candidate) return undefined;
        const result = await this.downloads.startDownload(
            await candidate.prepare()
        );
        if (!result.success) return undefined;
        await this.downloads.loadDownloads();
        return this.downloads.getDownloadByContent(id, playlist._id, 'episode');
    }

    /** Only episodes downloaded here, and into the recycle bin. */
    private async removeWatched(now: number): Promise<void> {
        const state = this.read();
        const done = this.downloads
            .downloads()
            .filter(
                (item) =>
                    String(item.id) in state.mine && item.status === 'completed'
            );
        for (const playlistId of new Set(done.map((d) => d.playlistId))) {
            const watched = new Set(
                (await this.dataSource.getAllPlaybackPositions(playlistId))
                    .filter((position) => {
                        const entry = positionEntry(position);
                        return (
                            position.contentType === 'episode' &&
                            entry.watched &&
                            now - entry.updated > SETTLED_MS
                        );
                    })
                    .map((position) => Number(position.contentXtreamId))
            );
            for (const item of done) {
                if (
                    item.playlistId !== playlistId ||
                    !watched.has(item.xtreamId)
                )
                    continue;
                if (await window.electron.mimetTrashDownload?.(item.id))
                    delete state.mine[item.id];
            }
        }
        this.save(state);
    }
}
