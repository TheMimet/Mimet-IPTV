import { useEffect, useRef } from 'preact/hooks';
import {
    REMOTE_BACKLOG,
    REMOTE_LINK_RELAY,
    listenToRelay,
    openRemote,
    parseRemoteCommand,
    relayEvent,
    relayWay,
    remoteCommandNow,
    remoteDetour,
    remoteLinkTopics,
    sealRemote,
    signInAccount,
    watchSyncEndpoint,
    type RelayWay,
    type RemoteCommand,
    type RemoteLinkTopics,
    type RemoteState,
    type WatchSyncAccount,
} from '@iptvnator/shared/interfaces';
import { tvLog } from '@iptvnator/tv/data-access';
import { tvMediaFor, tvWatchSyncGroups } from '@iptvnator/tv/util';
import { stepChannel } from './channel-keys';
import { firstRoute } from './navigation';
import { trustNextPlay } from './use-stream-guard';
import { playerTracks } from './use-media-tracks';
import type { TvModel } from './use-tv';

/**
 * Mimet: the phone (or the PC) steers this TV: play/pause, seek, dub and
 * subtitle, search, and "open on TV". Commands come sealed through the
 * relay on a topic only devices of the same Xtream account can work out
 * (remote-link in shared interfaces).
 *
 * The free relay counts messages, so the TV answers only while a remote is
 * open (it says hello on opening and every few minutes), and only when
 * something changes, at most every couple of seconds.
 *
 * It listens for every Xtream account it has, not only the active source:
 * the phone cannot know which one is active here.
 */

/** A remote that said nothing for this long is gone; the TV stops reporting. */
const REMOTE_ALIVE_MS = 6 * 60_000;
/** Reports closer together than this are merged into one. */
const REPORT_GAP_MS = 2_000;
/** An answer the network swallowed is sent once more after this. */
const RESEND_MS = 5_000;
/** Relay time (s) of the last command carried out; survives a restart. */
const LAST_KEY = 'mimet:remote-last';

interface Account {
    id: string;
    topics: RemoteLinkTopics;
}

function relayBase(): string {
    try {
        return localStorage.getItem('mimet:remote-relay') || REMOTE_LINK_RELAY;
    } catch {
        return REMOTE_LINK_RELAY;
    }
}

/** The account as the phone may know it: with this server address, or without. */
function remoteAccounts(
    group: ReturnType<typeof tvWatchSyncGroups>[number]
): WatchSyncAccount[] {
    const { username, password } = group.sources[0];
    const signIn = signInAccount(username, password);
    return signIn ? [group.account, signIn] : [group.account];
}

function lastCommand(): number {
    try {
        return Number(localStorage.getItem(LAST_KEY)) || 0;
    } catch {
        return 0;
    }
}

function keepLastCommand(time: number) {
    try {
        localStorage.setItem(LAST_KEY, String(time));
    } catch {
        // A full store: a restart within a minute may repeat "open on TV".
    }
}

export function usePhoneRemote(tv: TvModel, stop: () => void) {
    const latest = useRef({ tv, stop });
    latest.current = { tv, stop };
    const state = useRef({
        seen: [] as string[],
        aliveUntil: 0,
        lastReport: 0,
        timer: undefined as ReturnType<typeof setTimeout> | undefined,
        pending: undefined as
            { command: RemoteCommand; sourceId: string } | undefined,
        lost: '',
        note: '',
    });
    const groups = tvWatchSyncGroups(tv.data);
    const accountIds = groups.map((group) => group.account.id).join(',');
    /** Where the remote that spoke last listens. */
    const topics = useRef<RemoteLinkTopics | null>(null);

    function snapshot(): RemoteState {
        const { tv } = latest.current;
        const player = tv.player.current;
        const video = player ? player.video : null;
        const playing = tv.playing;
        const tracks = playing ? playerTracks.current : undefined;
        const report: RemoteState = {
            view: tv.fullscreen ? 'player' : tv.route.view,
            paused: !video || video.paused,
            position:
                video && isFinite(video.currentTime) ? video.currentTime : 0,
            duration: video && isFinite(video.duration) ? video.duration : 0,
            audio: tracks ? tracks.audio.map((t) => t.label) : [],
            audioIndex: tracks ? tracks.audioIndex : 0,
            text: tracks ? tracks.text.map((t) => t.label) : [],
            textIndex: tracks ? tracks.textIndex : -1,
        };
        if (playing && playing.kind !== 'series')
            report.playing = {
                kind: playing.kind,
                title:
                    playing.kind === 'episode' && playing.seriesTitle
                        ? playing.seriesTitle
                        : playing.title,
                subtitle:
                    playing.kind === 'episode'
                        ? `${playing.season ? `S${playing.season} ` : ''}${playing.episode ? `B${playing.episode} · ` : ''}${playing.title}`
                        : undefined,
                poster: playing.poster,
            };
        if (state.current.note) report.note = state.current.note;
        return report;
    }

    function send() {
        const s = state.current;
        const t = topics.current;
        s.timer = undefined;
        if (!t || Date.now() > s.aliveUntil) return;
        s.lastReport = Date.now();
        const body = sealRemote(t, snapshot());
        s.note = '';
        post(`${relayBase()}/${t.state}`, body, true);
    }

    /** The relay, or around it where it refuses this network. */
    const way = useRef<RelayWay>();
    function post(url: string, body: string, again: boolean) {
        if (!way.current)
            way.current = relayWay(
                relayBase(),
                remoteDetour(window),
                (to, init) => fetch(to, init)
            );
        const failed = (why: string) => {
            tvLog().warn('remote', `Answer to the phone failed: ${why}`);
            if (again) setTimeout(() => post(url, body, false), RESEND_MS);
        };
        way.current.fetch(url, { method: 'POST', body }).then(
            (response) => {
                if (!response.ok) failed(`HTTP ${response.status}`);
            },
            (error) => failed((error as Error)?.message || 'network')
        );
    }

    /** Tells the remote what the TV shows now (merged, at most every 2 s). */
    function report(delay = 600) {
        const s = state.current;
        if (!topics.current || Date.now() > s.aliveUntil || s.timer) return;
        const wait = Math.max(delay, s.lastReport + REPORT_GAP_MS - Date.now());
        s.timer = setTimeout(send, wait);
    }

    function openItem(
        command: Extract<RemoteCommand, { c: 'open' }>,
        sourceId: string
    ) {
        const { tv } = latest.current;
        const active = tv.data.sources.find((s) => s.id === tv.data.activeId);
        if (!active || active.id !== sourceId || !tv.ready) {
            // Opens once its source is connected (the effect below).
            state.current.pending = { command, sourceId };
            if (!active || active.id !== sourceId)
                void tv.switchSource(sourceId);
            return;
        }
        const media = tvMediaFor(active, command.item);
        if (!media) return;
        tvLog().info('remote', `Phone opened a ${command.item.kind}`);
        if (media.kind === 'series') {
            if (tv.fullscreen) latest.current.stop();
            tv.open(media);
        } else {
            trustNextPlay();
            void tv.play(media, '', 'nav:home');
        }
    }

    /** The active source when it is on that account, else its first one. */
    function sourceFor(accountId: string): string {
        const { data } = latest.current.tv;
        const group = tvWatchSyncGroups(data).filter((one) =>
            remoteAccounts(one).some((a) => a.id === accountId)
        )[0];
        const ids = group ? group.sources.map((s) => s.id) : [];
        return ids.indexOf(data.activeId) >= 0 ? data.activeId : ids[0] || '';
    }

    function handle(command: RemoteCommand, accountId: string) {
        const { tv, stop } = latest.current;
        const player = tv.player.current;
        const tracks = playerTracks.current;
        switch (command.c) {
            case 'hello':
                break;
            case 'toggle':
                if (!player) break;
                if (player.video.paused) {
                    if (
                        player.video.ended &&
                        player.item &&
                        player.item.kind !== 'live'
                    )
                        tv.startOver(player.item);
                    else player.resume();
                } else player.pause();
                break;
            case 'seek':
                if (player) player.seek(command.by);
                break;
            case 'channel':
                stepChannel(tv, command.by);
                break;
            case 'seekTo':
                if (player) player.seekTo(command.to);
                break;
            case 'stop':
                if (tv.playing) stop();
                break;
            case 'audio':
                if (tracks) tracks.pickAudio(command.i);
                break;
            case 'text':
                if (tracks) tracks.pickText(command.i);
                break;
            case 'search':
                tv.navigate('search');
                setTimeout(
                    () =>
                        latest.current.tv.setRoute({
                            ...firstRoute(),
                            view: 'search',
                            kind: command.kind,
                            query: command.q,
                        }),
                    0
                );
                break;
            case 'open':
                openItem(command, sourceFor(accountId));
                break;
        }
        report(command.c === 'hello' ? 0 : 900);
    }

    /** One relay line, `age` seconds old. */
    function hear(
        line: string,
        age: number,
        accounts: Account[],
        from: number
    ) {
        const event = relayEvent(line);
        if (!event) return;
        for (const account of accounts) {
            const opened = openRemote(account.topics, event.body);
            if (!opened) continue;
            const s = state.current;
            if (s.seen.indexOf(opened.n) >= 0) return;
            s.seen.push(opened.n);
            if (s.seen.length > 300) s.seen.shift();
            const sent = parseRemoteCommand(opened.p);
            if (!sent) return;
            // Carried out before this start of the app: not once more.
            const done = event.time > 0 && event.time <= from;
            const command = remoteCommandNow(sent, done ? Infinity : age);
            if (Date.now() > s.aliveUntil)
                tvLog().info(
                    'remote',
                    `Phone remote connected (${Math.round(age)} s old)`
                );
            topics.current = account.topics;
            s.aliveUntil = Date.now() + REMOTE_ALIVE_MS;
            if (command.c !== 'hello') keepLastCommand(event.time);
            try {
                handle(command, account.id);
            } catch (error) {
                tvLog().warn(
                    'remote',
                    `Phone command failed: ${(error as Error)?.message || 'error'}`
                );
            }
            return;
        }
    }

    // Listen while the app runs and it has an Xtream account.
    useEffect(() => {
        topics.current = null;
        if (!tv.storageReady || !groups.length || !watchSyncEndpoint(window))
            return;
        if (typeof EventSource === 'undefined') return;
        const accounts: Account[] = [];
        for (const group of groups)
            for (const { id, key } of remoteAccounts(group))
                if (!accounts.some((known) => known.id === id))
                    accounts.push({
                        id,
                        topics: remoteLinkTopics({ id, key }),
                    });
        const from = lastCommand();
        const s = state.current;
        const path = accounts.map((a) => a.topics.commands).join(',');
        const listener = listenToRelay(
            `${relayBase()}/${path}/sse?since=${REMOTE_BACKLOG}`,
            (url) => new EventSource(url),
            {
                line: (line, age) => hear(line, age, accounts, from),
                opened: () => {
                    if (s.lost !== 'none')
                        tvLog().info('remote', 'Listening for the phone');
                    s.lost = 'none';
                },
                lost: (reason) => {
                    // Once per outage, not at every try.
                    if (s.lost !== reason)
                        tvLog().warn('remote', `Relay connection ${reason}`);
                    s.lost = reason;
                },
            }
        );
        const wake = () => {
            if (!document.hidden) listener.wake();
        };
        document.addEventListener('visibilitychange', wake);
        document.addEventListener('webOSRelaunch', wake);
        window.addEventListener('online', wake);
        return () => {
            document.removeEventListener('visibilitychange', wake);
            document.removeEventListener('webOSRelaunch', wake);
            window.removeEventListener('online', wake);
            listener.close();
            topics.current = null;
        };
    }, [tv.storageReady, accountIds]);

    // An "open on TV" that arrived while its source was still connecting.
    useEffect(() => {
        const pending = state.current.pending;
        if (!pending || pending.command.c !== 'open' || !tv.ready) return;
        state.current.pending = undefined;
        // The viewer went to another source meanwhile: leave them there.
        if (tv.data.activeId === pending.sourceId)
            openItem(pending.command, pending.sourceId);
    }, [tv.ready, tv.data.activeId]);

    // What the remote shows: title, pause, seeks and tracks.
    useEffect(() => {
        playerTracks.changed = () => report();
        const video = tv.player.current ? tv.player.current.video : null;
        const events = ['play', 'pause', 'seeked', 'ended', 'loadedmetadata'];
        const changed = () => report();
        if (video) events.forEach((n) => video.addEventListener(n, changed));
        return () => {
            playerTracks.changed = undefined;
            if (video)
                events.forEach((n) => video.removeEventListener(n, changed));
        };
    }, [tv.player.current]);
    const playingId = tv.playing ? tv.playing.id : '';
    useEffect(() => report(), [playingId, tv.fullscreen, tv.route.view]);
}
