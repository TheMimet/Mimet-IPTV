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
    REMOTE_HELLO_EVERY_MS,
    REMOTE_HELLO_TIMEOUT_MS,
    REMOTE_LINK_RELAY,
    listenToRelay,
    openRemote,
    parseRemoteState,
    relayEvent,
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
                line: (line) => this.hear(line),
                opened: () => void this.sayHello(),
            }
        );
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
        this.stopWaiting();
    }

    private readonly wake = () => {
        if (!this.window?.document.hidden) this.events?.wake();
    };

    private hear(line: string): void {
        const event = relayEvent(line);
        if (!event) return;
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
            return;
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

    /** 200, the relay's refusal, or 0 when it was not reached. */
    private async post(
        topics: RemoteLinkTopics,
        command: RemoteCommand
    ): Promise<number> {
        try {
            const response = await fetch(`${this.relay()}/${topics.commands}`, {
                method: 'POST',
                body: sealRemote(topics, command),
            });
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
