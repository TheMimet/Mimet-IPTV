import { Injectable, inject, signal } from '@angular/core';
import {
    XTREAM_DATA_SOURCE,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { isAndroidApp, postToAndroid } from '@iptvnator/services';
import {
    countEpisodes,
    episodeCountsKey,
    hasNewEpisodes,
    readEpisodeCounts,
    recordCount,
    writeEpisodeCounts,
    type EpisodeCounts,
} from '@iptvnator/shared/interfaces';

/** A series is asked again at most this often. */
const CHECK_EVERY_MS = 6 * 60 * 60_000;
/** Followed series checked per start-screen visit. */
const MAX_SERIES = 15;
const FIRST_DELAY_MS = 5_000;
const GAP_MS = 1_500;

const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(signal.reason);
        });
    });

/** A followed series and the page that shows it. */
export interface FollowedSeries {
    id: string;
    name: string;
    open: string;
}

/** Series ids due a check, oldest check first. */
export function dueSeriesIds(
    ids: readonly string[],
    counts: EpisodeCounts,
    now: number
): string[] {
    return [...new Set(ids)]
        .filter((id) => now - (counts[id]?.checked ?? 0) >= CHECK_EVERY_MS)
        .sort((a, b) => (counts[a]?.checked ?? 0) - (counts[b]?.checked ?? 0))
        .slice(0, MAX_SERIES);
}

/**
 * Mimet "New episode" on the start screen: counts the episodes of followed
 * series (continue watching and My list), one request at a time and each
 * series at most every 6 hours. A series whose count grew since the viewer
 * last opened it gets a badge; its detail page marks it seen.
 */
@Injectable({ providedIn: 'root' })
export class MimetNewEpisodesService {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly api = inject(XtreamApiService);
    private readonly state = signal<{ id: string; counts: EpisodeCounts }>({
        id: '',
        counts: {},
    });
    private run: AbortController | null = null;

    private get store() {
        return typeof localStorage === 'undefined' ? undefined : localStorage;
    }

    isNew(playlistId: string, seriesId: string | number): boolean {
        const state = this.state();
        return (
            state.id === playlistId &&
            hasNewEpisodes(state.counts[String(seriesId)])
        );
    }

    /** Starts (or restarts) the background check for one source. */
    check(playlistId: string | null, seriesIds: readonly string[]): void {
        this.run?.abort();
        this.run = null;
        if (!playlistId) return;
        this.state.set({
            id: playlistId,
            counts: readEpisodeCounts(this.store, episodeCountsKey(playlistId)),
        });
        const due = dueSeriesIds(seriesIds, this.state().counts, Date.now());
        if (due.length === 0) return;
        const run = new AbortController();
        this.run = run;
        void this.walk(playlistId, due, run.signal).catch(() => undefined);
    }

    /**
     * The Android app looks for new episodes a few times a day while it is
     * closed, and tells about them in a notification.
     */
    async follow(
        playlistId: string | null,
        series: readonly FollowedSeries[]
    ): Promise<void> {
        // Empty also means "not loaded yet": what was handed over stays.
        if (!playlistId || series.length === 0 || !isAndroidApp()) return;
        const playlist = await this.dataSource.getPlaylist(playlistId);
        if (!playlist?.serverUrl) return;
        const counts = readEpisodeCounts(
            this.store,
            episodeCountsKey(playlistId)
        );
        const base = playlist.serverUrl.replace(/\/+$/, '');
        postToAndroid(
            'series',
            playlistId,
            series.slice(0, MAX_SERIES).map((entry) => ({
                ...entry,
                url: `${base}/player_api.php?${new URLSearchParams({
                    username: playlist.username ?? '',
                    password: playlist.password ?? '',
                    action: 'get_series_info',
                    series_id: entry.id,
                })}`,
                userAgent: playlist.userAgent?.trim() || undefined,
                count: counts[entry.id]?.n ?? 0,
            }))
        );
    }

    /** Shows the badges again after another device's counts came in. */
    refresh(): void {
        const { id } = this.state();
        if (!id) return;
        const counts = readEpisodeCounts(this.store, episodeCountsKey(id));
        this.state.set({ id, counts });
    }

    stop(): void {
        this.run?.abort();
        this.run = null;
    }

    private async walk(
        playlistId: string,
        ids: string[],
        signal: AbortSignal
    ): Promise<void> {
        const playlist = await this.dataSource.getPlaylist(playlistId);
        if (!playlist?.serverUrl) return;
        const credentials = {
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
            userAgent: playlist.userAgent?.trim() || undefined,
        };
        await wait(FIRST_DELAY_MS, signal);
        for (const id of ids) {
            const info = await this.api
                .getSeriesInfo(credentials, id)
                .catch(() => null);
            if (signal.aborted) return;
            const n = countEpisodes(info?.episodes);
            if (n > 0) {
                const key = episodeCountsKey(playlistId);
                // Re-read: the series page may have marked one seen meanwhile.
                const counts = recordCount(
                    readEpisodeCounts(this.store, key),
                    id,
                    n,
                    Date.now()
                );
                writeEpisodeCounts(this.store, key, counts);
                this.state.set({ id: playlistId, counts });
            }
            await wait(GAP_MS, signal);
        }
    }
}
