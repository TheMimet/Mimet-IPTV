import { useEffect, useRef } from 'preact/hooks';
import {
    SYNC_SETTING_AUDIO,
    SYNC_SETTING_SUBSIZE,
    SYNC_SETTING_TEXT,
    WatchSync,
    WatchSyncLog,
    WatchSyncSchedule,
    syncLanguage,
    applyHiddenEntries,
    applyRemoteReminders,
    hiddenSyncKeys,
    reminderSyncKey,
    watchSyncEndpoint,
    watchSyncKeyClass,
    type WatchSyncAccount,
    type WatchSyncEntry,
} from '@iptvnator/shared/interfaces';
import {
    applyTvFavorites,
    applyTvWatchSync,
    tvFavoriteKeys,
    tvWatchSyncEntries,
    tvWatchSyncGroups,
    type Media,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import {
    loadTrackPreferences,
    onTrackPreferences,
    saveTrackPreferences,
    tvLog,
    type TrackPreferences,
} from '@iptvnator/tv/data-access';

/** A quiet player this long after a change means paused or stopped. */
const QUIET_MS = 30_000;
/** Background read while the app is open. */
const TICK_MS = 10 * 60_000;
/** The final position needs a moment to be saved after Stop. */
const STOP_SETTLE_MS = 2_500;
/** Several quick changes (cycling tracks, a few favorites) go up once. */
const SETTLE_MS = 4_000;

import { hiddenOf, onHiddenChange, saveHidden } from './hidden-content';
import { onChannelOrder } from './channel-order';
import { onEpisodeCounts } from './use-new-episodes';
import {
    applyAutoplay,
    applyHome,
    autoplaySetting,
    homeEntries,
} from './watch-sync-home';
import {
    onRemindersChange,
    remindersChanged,
    tvReminders,
} from './use-reminders';

type Logs = {
    favorites: WatchSyncLog;
    settings: WatchSyncLog;
    reminders: WatchSyncLog;
    hidden: WatchSyncLog;
    order: WatchSyncLog;
    episodes: WatchSyncLog;
};

function openLogs(account: WatchSyncAccount): Logs {
    const log = (name: string) =>
        new WatchSyncLog(name, account, window.localStorage);
    return {
        favorites: log('fav'),
        settings: log('set'),
        reminders: log('rem'),
        hidden: log('hid'),
        order: log('ord'),
        episodes: log('epi'),
    };
}

/** Mimet: reminders and hidden categories/channels, as they are now. */
function listEntries(sources: Source[], logs: Logs): WatchSyncEntry[] {
    const reminders = tvReminders();
    const byKey: Record<string, (typeof reminders)[number]> = {};
    reminders.forEach((r) => (byKey[reminderSyncKey(r)] = r));
    const reminderEntries = logs.reminders.observe(
        Object.keys(byKey).map((key) => ({ key }))
    );
    reminderEntries.forEach((entry) => {
        if (entry.watched && byKey[entry.key])
            entry.reminder = byKey[entry.key];
    });
    const hidden: Record<string, true> = {};
    sources.forEach((source) =>
        hiddenSyncKeys(hiddenOf(source.id)).forEach((k) => (hidden[k] = true))
    );
    return reminderEntries.concat(
        logs.hidden.observe(Object.keys(hidden).map((key) => ({ key })))
    );
}

function applyLists(
    sources: Source[],
    reminders: WatchSyncEntry[],
    hidden: WatchSyncEntry[]
) {
    if (
        reminders.length &&
        applyRemoteReminders(window.localStorage, reminders, Date.now())
    )
        remindersChanged();
    if (hidden.length)
        sources.forEach((source) =>
            saveHidden(source.id, applyHiddenEntries(hiddenOf(source.id), hidden))
        );
}

/** Favorites and settings as they are now, with their change times. */
function extraEntries(
    data: UserData,
    sources: Source[],
    logs: Logs
): WatchSyncEntry[] {
    const favorites = tvFavoriteKeys(data, sources);
    const metas: Record<string, (typeof favorites)[number]['favorite']> = {};
    favorites.forEach((f) => (metas[f.key] = f.favorite));
    const entries = logs.favorites.observe(
        favorites.map((f) => ({ key: f.key }))
    );
    entries.forEach((entry) => {
        if (entry.watched && metas[entry.key])
            entry.favorite = metas[entry.key];
    });
    const prefs = loadTrackPreferences();
    const settings: { key: string; tag: string }[] = [];
    const audio = syncLanguage(prefs.audio);
    const text = syncLanguage(prefs.text);
    if (audio && audio !== 'off')
        settings.push({ key: SYNC_SETTING_AUDIO, tag: audio });
    if (text) settings.push({ key: SYNC_SETTING_TEXT, tag: text });
    if (prefs.size)
        settings.push({ key: SYNC_SETTING_SUBSIZE, tag: String(prefs.size) });
    return entries.concat(
        logs.settings.observe(
            settings.concat(autoplaySetting(data, logs.settings)),
            false
        )
    );
}

/** Settings another device changed, saved as this TV's own. */
function applySettings(entries: WatchSyncEntry[]) {
    const change: TrackPreferences = {};
    for (const entry of entries) {
        const value = entry.tag || '';
        if (entry.key === SYNC_SETTING_AUDIO && value) change.audio = value;
        if (entry.key === SYNC_SETTING_TEXT && value) change.text = value;
        const size = Number(value);
        if (entry.key === SYNC_SETTING_SUBSIZE && size >= 10 && size <= 120)
            change.size = Math.round(size);
    }
    if (Object.keys(change).length) saveTrackPreferences(change);
}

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
    update: (change: (d: UserData) => UserData) => Promise<void>,
    view = ''
) {
    const latest = useRef(data);
    latest.current = data;
    const state = useRef({
        schedule: new WatchSyncSchedule(),
        clients: {} as Record<string, WatchSync>,
        logs: {} as Record<string, Logs>,
        applying: false,
        settle: undefined as ReturnType<typeof setTimeout> | undefined,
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
                const logs =
                    s.logs[group.account.id] ||
                    (s.logs[group.account.id] = openLogs(group.account));
                const remote = await client.run(
                    tvWatchSyncEntries(latest.current, group.sources).concat(
                        extraEntries(latest.current, group.sources, logs),
                        listEntries(group.sources, logs),
                        homeEntries(group.sources, logs.order, logs.episodes)
                    ),
                    mode === 'push'
                );
                const of = (kind: string) =>
                    remote.filter((e) => watchSyncKeyClass(e.key) === kind);
                const positions = of('position');
                const favorites = of('favorite');
                const settings = of('setting');
                const reminders = of('reminder');
                const hiddenItems = of('hidden');
                const order = of('order');
                const episodes = of('episodes');
                if (order.length || episodes.length) {
                    s.applying = true;
                    try {
                        applyHome(group.sources, order, episodes);
                    } finally {
                        s.applying = false;
                    }
                    order.forEach((entry) => logs.order.accept(entry));
                    episodes.forEach((entry) => logs.episodes.accept(entry));
                }
                if (reminders.length || hiddenItems.length) {
                    s.applying = true;
                    try {
                        applyLists(group.sources, reminders, hiddenItems);
                    } finally {
                        s.applying = false;
                    }
                    reminders.forEach((entry) => logs.reminders.accept(entry));
                    hiddenItems.forEach((entry) => logs.hidden.accept(entry));
                }
                if (positions.length || favorites.length)
                    await update((d) =>
                        applyTvFavorites(
                            applyTvWatchSync(d, group.sources, positions),
                            group.sources,
                            favorites
                        )
                    );
                favorites.forEach((entry) => logs.favorites.accept(entry));
                if (settings.length) {
                    s.applying = true;
                    try {
                        applySettings(settings);
                    } finally {
                        s.applying = false;
                    }
                    await update((d) => applyAutoplay(d, settings));
                    settings.forEach((entry) => logs.settings.accept(entry));
                }
                if (remote.length)
                    tvLog().info(
                        'sync',
                        `Took over ${positions.length} position(s), ${favorites.length} favorite change(s), ${settings.length} setting(s), ${reminders.length} reminder(s), ${hiddenItems.length} hidden change(s) from other devices`
                    );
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
        // webOS brings a running app back with a relaunch, not always as visible.
        const relaunch = () => void run('tick');
        document.addEventListener('webOSRelaunch', relaunch);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', visibility);
            document.removeEventListener('webOSRelaunch', relaunch);
        };
    }, [storageReady]);

    // Mimet: back on Home, read what the phone or PC played meanwhile
    // (at most once a minute, see WATCH_SYNC_PULL_GAP_MS).
    useEffect(() => {
        if (storageReady && view === 'home') void run('tick');
    }, [view, storageReady]);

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

    // Favorites or a viewing setting changed here: up a moment later.
    function settled() {
        const s = state.current;
        if (s.applying) return;
        if (s.settle) clearTimeout(s.settle);
        s.settle = setTimeout(() => void run('flush'), SETTLE_MS);
    }
    const favoriteKeys = data.favorites.map((item) => item.id).join(',');
    const knownFavorites = useRef<string | null>(null);
    useEffect(() => {
        if (!storageReady) return;
        const before = knownFavorites.current;
        knownFavorites.current = favoriteKeys;
        if (before !== null && before !== favoriteKeys) settled();
    }, [favoriteKeys, storageReady]);
    const autoplay = data.seriesAutoplay !== false;
    const knownAutoplay = useRef<boolean | null>(null);
    useEffect(() => {
        if (!storageReady) return;
        const before = knownAutoplay.current;
        knownAutoplay.current = autoplay;
        if (before !== null && before !== autoplay) settled();
    }, [autoplay, storageReady]);
    useEffect(() => {
        if (!storageReady) return;
        const offs = [
            onTrackPreferences(settled),
            onRemindersChange(settled),
            onHiddenChange(settled),
            onChannelOrder(settled),
            onEpisodeCounts(settled),
        ];
        return () => offs.forEach((off) => off());
    }, [storageReady]);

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
