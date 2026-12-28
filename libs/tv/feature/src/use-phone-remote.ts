import { useEffect, useRef } from 'preact/hooks';
import {
    REMOTE_LINK_RELAY,
    openRemote,
    parseRemoteCommand,
    relayEvent,
    remoteLinkTopics,
    sealRemote,
    watchSyncAccount,
    watchSyncEndpoint,
    type RemoteCommand,
    type RemoteLinkTopics,
    type RemoteState,
} from '@iptvnator/shared/interfaces';
import { tvLog } from '@iptvnator/tv/data-access';
import { tvMediaFor } from '@iptvnator/tv/util';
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
 */

/** A remote that said nothing for this long is gone; the TV stops reporting. */
const REMOTE_ALIVE_MS = 6 * 60_000;
/** Reports closer together than this are merged into one. */
const REPORT_GAP_MS = 2_000;
/** A relay that refused or dropped the connection is tried again after this. */
const REOPEN_MS = 60_000;

type Source = EventSource;

function relayBase(): string {
    try {
        return localStorage.getItem('mimet:remote-relay') || REMOTE_LINK_RELAY;
    } catch {
        return REMOTE_LINK_RELAY;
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
        pending: undefined as RemoteCommand | undefined,
        note: '',
    });
    const source = tv.data.sources.find((s) => s.id === tv.data.activeId);
    const account =
        source && source.provider === 'xtream'
            ? watchSyncAccount(source.url, source.username, source.password)
            : null;
    const accountId = account ? account.id : '';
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
        fetch(`${relayBase()}/${t.state}`, { method: 'POST', body }).catch(
            () => undefined
        );
    }

    /** Tells the remote what the TV shows now (merged, at most every 2 s). */
    function report(delay = 600) {
        const s = state.current;
        if (!topics.current || Date.now() > s.aliveUntil || s.timer) return;
        const wait = Math.max(delay, s.lastReport + REPORT_GAP_MS - Date.now());
        s.timer = setTimeout(send, wait);
    }

    function openItem(command: Extract<RemoteCommand, { c: 'open' }>) {
        const { tv } = latest.current;
        const active = tv.data.sources.find((s) => s.id === tv.data.activeId);
        if (!active || !tv.ready) {
            state.current.pending = command;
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

    function handle(command: RemoteCommand) {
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
                openItem(command);
                break;
        }
        report(command.c === 'hello' ? 0 : 900);
    }

    // Listen while the app runs and the active source is an Xtream account.
    useEffect(() => {
        topics.current = null;
        if (!tv.storageReady || !account || !watchSyncEndpoint(window)) return;
        if (typeof EventSource === 'undefined') return;
        const t = remoteLinkTopics(account);
        topics.current = t;
        let events: Source | undefined;
        let reopen: ReturnType<typeof setTimeout> | undefined;
        let closed = false;
        const open = () => {
            reopen = undefined;
            if (closed) return;
            events = new EventSource(`${relayBase()}/${t.commands}/sse`);
            events.onmessage = (message: MessageEvent) => {
                const event = relayEvent(String(message.data));
                if (!event) return;
                const opened = openRemote(t, event.body);
                if (!opened) return;
                const s = state.current;
                if (s.seen.indexOf(opened.n) >= 0) return;
                s.seen.push(opened.n);
                if (s.seen.length > 50) s.seen.shift();
                const command = parseRemoteCommand(opened.p);
                if (!command) return;
                s.aliveUntil = Date.now() + REMOTE_ALIVE_MS;
                try {
                    handle(command);
                } catch (error) {
                    tvLog().warn(
                        'remote',
                        `Phone command failed: ${(error as Error)?.message || 'error'}`
                    );
                }
            };
            events.onerror = () => {
                // A refused relay closes for good; a dropped one retries itself.
                if (events && events.readyState === 2 && !reopen && !closed)
                    reopen = setTimeout(open, REOPEN_MS);
            };
        };
        open();
        return () => {
            closed = true;
            if (reopen) clearTimeout(reopen);
            if (events) events.close();
            topics.current = null;
        };
    }, [tv.storageReady, accountId]);

    // An "open on TV" that arrived while the source was still connecting.
    useEffect(() => {
        const pending = state.current.pending;
        if (pending && pending.c === 'open' && tv.ready) {
            state.current.pending = undefined;
            openItem(pending);
        }
    }, [tv.ready]);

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
