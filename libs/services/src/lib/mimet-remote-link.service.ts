import {
    DOCUMENT,
    Injectable,
    Injector,
    computed,
    inject,
    signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
    REMOTE_DETOUR_TOPICS,
    REMOTE_HELLO_EVERY_MS,
    REMOTE_HELLO_TIMEOUT_MS,
    REMOTE_LINK_RELAY,
    listenToRelay,
    openRemote,
    parseRemoteState,
    relayEvent,
    remoteDetour,
    remoteLinkTopics,
    sealRemote,
    signInAccount,
    watchSyncAccount,
    type Playlist,
    type RemoteCommand,
    type RemoteItem,
    type RemoteLinkTopics,
    type RelayListener,
    type RemoteState,
} from '@iptvnator/shared/interfaces';
import { NotificationService } from './notifications/notification.service';
import { PlaylistsService } from './playlists.service';

/** No answer yet: hello is said again after these, then at the usual pace. */
const HELLO_AGAIN_MS = [20_000, 60_000];

/** A relay connection that is not up by then: the detour is tried as well. */
const STREAM_LATE_MS = 4_000;
/** A relay that does not take a message by then is passed over... */
const DIRECT_TIMEOUT_MS = 6_000;
/** ...for this long. */
const DIRECT_REST_MS = 5 * 60_000;
const DETOUR_TIMEOUT_MS = 12_000;
/** The detour is asked this often while the TV is expected to speak. */
const DETOUR_EVERY_MS = 2_500;
const DETOUR_IDLE_MS = 15_000;
const DETOUR_BUSY_MS = 60_000;

interface RemoteAccount {
    topics: RemoteLinkTopics;
    /** This device's sources on the account. */
    playlistIds: string[];
}

export type RemoteLinkStatus =
    /** No Xtream source on this device: nothing to pair by. */
    | 'no-account'
    | 'connecting'
    /** The TV answered. */
    | 'online'
    /** Nothing came back: the TV app is closed, or its network is down. */
    | 'offline'
    /** This device cannot reach the relay, so nothing is known of the TV. */
    | 'no-relay';

/**
 * Mimet: this app as the TV's remote, and "open on TV". Talks to the TV
 * app of the same Xtream account through sealed relay messages
 * (remote-link in shared interfaces). Nothing to set up: the account is
 * the pairing.
 */
@Injectable({ providedIn: 'root' })
export class MimetRemoteLinkService {
    // Looked up on first use: detail pages inject this service eagerly.
    private readonly injector = inject(Injector);
    private get notifications() {
        return this.injector.get(NotificationService);
    }
    private readonly window = inject(DOCUMENT).defaultView;

    readonly status = signal<RemoteLinkStatus>('connecting');
    readonly state = signal<RemoteState | null>(null);
    /** When `state` arrived (this device's clock), to move the time bar. */
    readonly stateAt = signal(0);
    readonly busy = computed(() => this.status() === 'connecting');

    /** The source the TV answered on; until then this device's first one. */
    readonly playlistId = signal('');

    private accounts: RemoteAccount[] = [];
    /** The account the TV answered on. */
    private answered?: RemoteAccount;
    private events?: RelayListener;
    private hello?: ReturnType<typeof setTimeout>;
    private unanswered = 0;
    private silence?: ReturnType<typeof setTimeout>;
    private listeners = 0;
    /** The relay's stream came up at least once. */
    private streamed = false;
    /** The TV's last answer came over that stream. */
    private streamHears = false;
    private late?: ReturnType<typeof setTimeout>;
    /** Messages skip the relay's own address until then. */
    private directRestsUntil = 0;
    /** Reading the TV's answers through the detour, and why. */
    private detour = '';
    private poll?: ReturnType<typeof setTimeout>;
    private polling = false;
    private expectUntil = 0;
    /** Relay time (s) of the newest answer read there. */
    private newest = 0;
    private readonly heard = new Set<string>();

    private relay(): string {
        try {
            return (
                this.window?.localStorage.getItem('mimet:remote-relay') ||
                REMOTE_LINK_RELAY
            );
        } catch {
            return REMOTE_LINK_RELAY;
        }
    }

    /**
     * Every Xtream account on this device. The TV may be on any of them, so
     * the remote asks on all and keeps to the one the TV answers on. Each is
     * tried with and without its server address, which may differ on the TV.
     */
    private async findAccounts(): Promise<RemoteAccount[]> {
        const rows = (await firstValueFrom(
            this.injector.get(PlaylistsService).getAllPlaylists()
        )) as Playlist[];
        const found = new Map<string, RemoteAccount>();
        for (const playlist of rows) {
            if (!playlist.serverUrl || playlist.macAddress) continue;
            const { serverUrl, username, password } = playlist;
            for (const account of [
                watchSyncAccount(serverUrl, username, password),
                signInAccount(username, password),
            ]) {
                if (!account) continue;
                const known = found.get(account.id);
                if (known) known.playlistIds.push(playlist._id);
                else
                    found.set(account.id, {
                        topics: remoteLinkTopics(account),
                        playlistIds: [playlist._id],
                    });
            }
        }
        return (this.accounts = [...found.values()]);
    }

    /** Starts listening to the TV (remote screen opened). */
    async connect(): Promise<void> {
        this.listeners++;
        if (this.events) return;
        this.status.set('connecting');
        this.answered = undefined;
        this.unanswered = 0;
        const accounts = await this.findAccounts();
        if (!accounts.length) {
            this.status.set('no-account');
            return;
        }
        this.playlistId.set(accounts[0].playlistIds[0]);
        const EventSource = this.window?.EventSource;
        if (!this.listeners || this.events || !EventSource) return;
        const path = accounts.map(({ topics }) => topics.state).join(',');
        this.events = listenToRelay(
            `${this.relay()}/${path}/sse`,
            (url) => new EventSource(url),
            {
                line: (line) => {
                    // The relay itself reaches this device: no detour needed.
                    if (!this.hear(line)) return;
                    this.streamHears = true;
                    this.leaveDetour();
                },
                opened: () => {
                    this.streamed = true;
                    void this.sayHello();
                },
            }
        );
        this.streamed = this.streamHears = false;
        this.late = setTimeout(() => {
            if (this.streamed) return;
            this.takeDetour('no-stream');
            void this.sayHello();
        }, STREAM_LATE_MS);
        this.window?.document.addEventListener('visibilitychange', this.wake);
        // A relay that refuses the connection never opens: say so all the same.
        this.awaitAnswer();
    }

    /** Stops listening (remote screen closed). */
    disconnect(): void {
        this.listeners = Math.max(0, this.listeners - 1);
        if (this.listeners) return;
        this.window?.document.removeEventListener(
            'visibilitychange',
            this.wake
        );
        this.events?.close();
        this.events = undefined;
        if (this.hello) clearTimeout(this.hello);
        if (this.late) clearTimeout(this.late);
        this.leaveDetour();
        this.stopWaiting();
    }

    private readonly wake = () => {
        if (this.window?.document.hidden) return;
        this.events?.wake();
        this.expectAnswer();
    };

    /** True when the line came from the TV. */
    private hear(line: string): boolean {
        const event = relayEvent(line);
        if (!event) return false;
        for (const account of this.accounts) {
            const opened = openRemote(account.topics, event.body);
            const state = opened && parseRemoteState(opened.p);
            if (!state) continue;
            this.answered = account;
            if (!account.playlistIds.includes(this.playlistId()))
                this.playlistId.set(account.playlistIds[0]);
            this.unanswered = 0;
            this.state.set(state);
            this.stateAt.set(Date.now());
            this.status.set('online');
            this.stopWaiting();
            return true;
        }
        return false;
    }

    /** Reads the TV's answers through Mimet's own service as well. */
    private takeDetour(why: string): void {
        if (
            !this.events ||
            this.detour ||
            !remoteDetour(this.window ?? undefined)
        )
            return;
        this.detour = why;
        this.newest = 0;
        this.expectAnswer();
    }

    private leaveDetour(): void {
        this.detour = '';
        if (this.poll) clearTimeout(this.poll);
        this.poll = undefined;
    }

    /** The TV is about to speak: the detour is asked at the quick pace. */
    private expectAnswer(): void {
        this.expectUntil = Date.now() + DETOUR_BUSY_MS;
        if (!this.detour || this.polling) return;
        this.planPoll(DETOUR_EVERY_MS / 2);
    }

    private planPoll(after: number): void {
        if (this.poll) clearTimeout(this.poll);
        this.poll = setTimeout(() => void this.readDetour(), after);
    }

    private async readDetour(): Promise<void> {
        const base = remoteDetour(this.window ?? undefined);
        if (!base || !this.detour || this.window?.document.hidden) return;
        this.polling = true;
        const topics = this.accounts
            .map((account) => account.topics.state)
            .slice(0, REMOTE_DETOUR_TOPICS);
        // The relay files messages a moment late; repeats are dropped below.
        const since = this.newest ? Math.max(1, this.newest - 5) : '30s';
        try {
            const response = await this.ask(
                `${base}?t=${topics.join(',')}&since=${since}&why=${this.detour}`,
                {},
                DETOUR_TIMEOUT_MS
            );
            const lines = response.ok
                ? (await response.text()).split('\n')
                : [];
            for (const line of lines) {
                const event = relayEvent(line);
                if (!event || !this.detour || this.heard.has(event.id))
                    continue;
                this.heard.add(event.id);
                this.newest = Math.max(this.newest, event.time);
                this.hear(line);
            }
        } catch {
            // Asked again below.
        }
        this.polling = false;
        if (!this.detour) return;
        const busy =
            this.status() === 'online' || Date.now() < this.expectUntil;
        this.planPoll(busy ? DETOUR_EVERY_MS : DETOUR_IDLE_MS);
    }

    /** `fetch` that gives up: a blocked address may never answer. */
    private async ask(
        url: string,
        init: RequestInit,
        timeout: number
    ): Promise<Response> {
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), timeout);
        try {
            return await fetch(url, { ...init, signal: abort.signal });
        } finally {
            clearTimeout(timer);
        }
    }

    private planHello(): void {
        if (this.hello) clearTimeout(this.hello);
        this.hello = setTimeout(
            () => void this.sayHello(),
            this.status() === 'online'
                ? REMOTE_HELLO_EVERY_MS
                : (HELLO_AGAIN_MS[this.unanswered++] ?? REMOTE_HELLO_EVERY_MS)
        );
    }

    private async sayHello(): Promise<void> {
        this.planHello();
        const sent = await this.send({ c: 'hello' }, false);
        if (!this.events) return;
        // The listener's own connection may still bring an answer.
        if (!sent && this.status() !== 'online') this.status.set('no-relay');
        else if (sent && this.status() === 'no-relay')
            this.status.set('connecting');
        this.stopWaiting();
        this.awaitAnswer();
    }

    /** The TV answers every message; one that stays silent is gone. */
    private awaitAnswer(): void {
        if (this.silence) return;
        this.silence = setTimeout(() => {
            this.silence = undefined;
            const before = this.status();
            // Sent, but nothing came back: the answer may be stuck on its way.
            this.streamHears = false;
            this.takeDetour('silent');
            if (before !== 'connecting' && before !== 'online') return;
            this.status.set('offline');
            if (before === 'online') this.planHello();
        }, REMOTE_HELLO_TIMEOUT_MS);
    }

    private stopWaiting(): void {
        if (this.silence) clearTimeout(this.silence);
        this.silence = undefined;
    }

    /**
     * Sends one command; false when the relay refused it. It goes to the
     * account of `playlistId`, or else to the one the TV answered on; a
     * hello nobody answered yet goes to all.
     */
    async send(
        command: RemoteCommand,
        notify = true,
        playlistId = ''
    ): Promise<boolean> {
        if (!this.accounts.length || playlistId) await this.findAccounts();
        const { accounts } = this;
        if (!accounts.length) {
            if (notify) this.notifications.error('MIMET_REMOTE.NO_ACCOUNT');
            return false;
        }
        const owner = playlistId
            ? accounts.find((a) => a.playlistIds.includes(playlistId))
            : undefined;
        const to =
            command.c === 'hello' && !this.answered
                ? accounts
                : [owner ?? this.answered ?? accounts[0]];
        const results = await Promise.all(
            to.map(({ topics }) => this.post(topics, command))
        );
        if (results.includes(200)) {
            if (this.events) this.awaitAnswer();
            return true;
        }
        if (notify)
            this.notifications.error(
                results.includes(429)
                    ? 'MIMET_REMOTE.TOO_FAST'
                    : 'MIMET_REMOTE.SEND_FAILED'
            );
        return false;
    }

    /**
     * 200, the relay's refusal, or 0 when it was not reached. What the relay
     * does not take goes through the detour; the TV drops a repeat.
     */
    private async post(
        topics: RemoteLinkTopics,
        command: RemoteCommand
    ): Promise<number> {
        const init = { method: 'POST', body: sealRemote(topics, command) };
        const detour = remoteDetour(this.window ?? undefined);
        let status = 0;
        if (!detour || Date.now() >= this.directRestsUntil) {
            status = await this.deliver(
                `${this.relay()}/${topics.commands}`,
                init,
                DIRECT_TIMEOUT_MS
            );
            if (status === 200) {
                this.expectAnswer();
                return 200;
            }
            this.directRestsUntil = Date.now() + DIRECT_REST_MS;
            this.directStatus = status;
        }
        if (!detour) return status;
        const why = `direct-${this.directStatus}`;
        const around = await this.deliver(
            `${detour}?t=${topics.commands}&why=${why}`,
            init,
            DETOUR_TIMEOUT_MS
        );
        if (around === 200) {
            if (!this.streamHears) this.takeDetour(why);
            this.expectAnswer();
        }
        return around === 200 ? 200 : this.directStatus;
    }
    /** How the relay last refused a message. */
    private directStatus = 0;

    private async deliver(
        url: string,
        init: RequestInit,
        timeout: number
    ): Promise<number> {
        try {
            const response = await this.ask(url, init, timeout);
            return response.ok ? 200 : response.status;
        } catch {
            return 0;
        }
    }

    /** "Open on TV": the TV plays a film or episode, or shows a series. */
    async openOnTv(item: RemoteItem, playlistId = ''): Promise<void> {
        if (await this.send({ c: 'open', item }, true, playlistId))
            this.notifications.success('MIMET_REMOTE.SENT', {
                title: item.seriesTitle || item.title,
            });
    }
}
