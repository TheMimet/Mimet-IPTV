import { useEffect, useRef } from 'preact/hooks';
import {
    WatchSync,
    WatchSyncSchedule,
    watchSyncEndpoint,
} from '@iptvnator/shared/interfaces';
import {
    applyTvWatchSync,
    tvWatchSyncEntries,
    tvWatchSyncGroups,
    type Media,
    type UserData,
} from '@iptvnator/tv/util';
import { tvLog } from '@iptvnator/tv/data-access';

/** A quiet player this long after a change means paused or stopped. */
const QUIET_MS = 30_000;
/** Background read while the app is open. */
const TICK_MS = 10 * 60_000;
/** The final position needs a moment to be saved after Stop. */
const STOP_SETTLE_MS = 2_500;

type Reason = 'start' | 'tick' | 'change' | 'flush';

/**
 * Mimet: shares where films and episodes were left with the phone and PC
 * apps of the same Xtream account (see watch-sync in shared interfaces).
 * Never blocks the screen: every failure only waits for the next run.
 */
export function useWatchSync(
    data: UserData,
    storageReady: boolean,
    playing: Media | undefined,
    update: (change: (d: UserData) => UserData) => Promise<void>
) {
    const latest = useRef(data);
    latest.current = data;
    const state = useRef({
        schedule: new WatchSyncSchedule(),
        clients: {} as Record<string, WatchSync>,
        running: false,
        again: null as Reason | null,
        quiet: undefined as ReturnType<typeof setTimeout> | undefined,
        fingerprint: null as string | null,
    });

    async function run(reason: Reason) {
        const s = state.current;
        const endpoint = watchSyncEndpoint(window);
        if (!storageReady || !endpoint) return;
        if (s.running) {
            if (s.again !== 'flush') s.again = reason;
            return;
        }
        const mode = s.schedule.next(reason);
        if (!mode) return;
        s.running = true;
        s.schedule.ran(mode);
        try {
            for (const group of tvWatchSyncGroups(latest.current)) {
                const client =
                    s.clients[group.account.id] ||
                    (s.clients[group.account.id] = new WatchSync(
                        group.account,
                        { endpoint, store: window.localStorage }
                    ));
                const remote = await client.run(
                    tvWatchSyncEntries(latest.current, group.sources),
                    mode === 'push'
                );
                if (remote.length) {
                    await update((d) =>
                        applyTvWatchSync(d, group.sources, remote)
                    );
                    tvLog().info(
                        'sync',
                        `Took over ${remote.length} position(s) from other devices`
                    );
                }
            }
        } catch (error) {
            tvLog().warn(
                'sync',
                `Watch sync skipped: ${(error as Error)?.message || 'error'}`
            );
        } finally {
            s.running = false;
            const again = s.again;
            s.again = null;
            if (again) void run(again);
        }
    }

    // First exchange, background reads, and a final push when hidden.
    useEffect(() => {
        if (!storageReady) return;
        void run('start');
        const timer = setInterval(() => {
            if (!document.hidden) void run('tick');
        }, TICK_MS);
        const visibility = () => void run(document.hidden ? 'flush' : 'tick');
        document.addEventListener('visibilitychange', visibility);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', visibility);
        };
    }, [storageReady]);

    // A source added or edited: exchange with its account right away.
    const accounts = tvWatchSyncGroups(data)
        .map((group) => group.account.id)
        .join(',');
    const knownAccounts = useRef<string | null>(null);
    useEffect(() => {
        if (!storageReady) return;
        const before = knownAccounts.current;
        knownAccounts.current = accounts;
        if (before !== null && accounts && before !== accounts)
            void run('start');
    }, [accounts, storageReady]);

    // Positions moved: a steady push now and then, a full one once quiet.
    useEffect(() => {
        if (!storageReady) return;
        const s = state.current;
        const fingerprint = tvWatchSyncGroups(data)
            .map((group) =>
                tvWatchSyncEntries(data, group.sources)
                    .map(
                        (e) =>
                            `${e.key}:${Math.floor(e.seconds / 5)}:${e.watched ? 1 : 0}`
                    )
                    .sort()
                    .join(',')
            )
            .join('|');
        if (fingerprint === s.fingerprint) return;
        const first = s.fingerprint === null;
        s.fingerprint = fingerprint;
        if (first) return;
        void run('change');
        if (s.quiet) clearTimeout(s.quiet);
        s.quiet = setTimeout(() => void run('flush'), QUIET_MS);
    }, [data.positions, storageReady]);

    // Playback stopped: the place it stopped goes up at once.
    const wasPlaying = useRef(false);
    useEffect(() => {
        const vod =
            !!playing &&
            (playing.kind === 'movie' || playing.kind === 'episode');
        if (wasPlaying.current && !playing) {
            const timer = setTimeout(() => void run('flush'), STOP_SETTLE_MS);
            wasPlaying.current = false;
            return () => clearTimeout(timer);
        }
        wasPlaying.current = vod;
        return undefined;
    }, [playing]);
}
