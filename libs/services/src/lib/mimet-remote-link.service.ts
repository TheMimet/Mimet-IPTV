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
    REMOTE_HELLO_TIMEOUT_MS,
    REMOTE_LINK_RELAY,
    openRemote,
    parseRemoteState,
    relayEvent,
    remoteLinkTopics,
    sealRemote,
    watchSyncAccount,
    type Playlist,
    type RemoteCommand,
    type RemoteItem,
    type RemoteLinkTopics,
    type RemoteState,
} from '@iptvnator/shared/interfaces';
import { NotificationService } from './notifications/notification.service';
import { PlaylistsService } from './playlists.service';

/** While the remote screen is open it says hello this often, so the TV keeps reporting. */
const HELLO_EVERY_MS = 4 * 60_000;

export type RemoteLinkStatus =
    /** No Xtream source on this device: nothing to pair by. */
    | 'no-account'
    | 'connecting'
    /** The TV answered. */
    | 'online'
    /** Nothing came back: the TV app is closed or on another source. */
    | 'offline';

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

    private topics: RemoteLinkTopics | null = null;
    private events?: EventSource;
    private hello?: ReturnType<typeof setInterval>;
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

    /** The account to pair by: the first Xtream source on this device. */
    private async findTopics(): Promise<RemoteLinkTopics | null> {
        if (this.topics) return this.topics;
        const rows = (await firstValueFrom(
            this.injector.get(PlaylistsService).getAllPlaylists()
        )) as Playlist[];
        for (const playlist of rows) {
            if (!playlist.serverUrl || playlist.macAddress) continue;
            const account = watchSyncAccount(
                playlist.serverUrl,
                playlist.username,
                playlist.password
            );
            if (account) return (this.topics = remoteLinkTopics(account));
        }
        return null;
    }

    /** Starts listening to the TV (remote screen opened). */
    async connect(): Promise<void> {
        this.listeners++;
        if (this.events) return;
        this.status.set('connecting');
        const topics = await this.findTopics();
        if (!topics) {
            this.status.set('no-account');
            return;
        }
        if (!this.listeners || this.events || !this.window?.EventSource) return;
        const events = new this.window.EventSource(
            `${this.relay()}/${topics.state}/sse`
        );
        this.events = events;
        events.onmessage = (message: MessageEvent) => {
            const event = relayEvent(String(message.data));
            const opened = event && openRemote(topics, event.body);
            const state = opened && parseRemoteState(opened.p);
            if (!state) return;
            this.state.set(state);
            this.stateAt.set(Date.now());
            this.status.set('online');
            if (this.silence) clearTimeout(this.silence);
        };
        events.onopen = () => void this.sayHello();
        // A relay that refuses the connection never opens: say so all the same.
        this.awaitAnswer();
        this.hello = setInterval(() => void this.sayHello(), HELLO_EVERY_MS);
    }

    /** Stops listening (remote screen closed). */
    disconnect(): void {
        this.listeners = Math.max(0, this.listeners - 1);
        if (this.listeners) return;
        this.events?.close();
        this.events = undefined;
        if (this.hello) clearInterval(this.hello);
        if (this.silence) clearTimeout(this.silence);
    }

    private async sayHello() {
        if (this.status() !== 'online') this.status.set('connecting');
        await this.send({ c: 'hello' }, false);
        this.awaitAnswer();
    }

    private awaitAnswer() {
        if (this.silence) clearTimeout(this.silence);
        this.silence = setTimeout(() => {
            if (this.status() === 'connecting') this.status.set('offline');
        }, REMOTE_HELLO_TIMEOUT_MS);
    }

    /** Sends one command; false when the relay refused it. */
    async send(command: RemoteCommand, notify = true): Promise<boolean> {
        const topics = await this.findTopics();
        if (!topics) {
            if (notify) this.notifications.error('MIMET_REMOTE.NO_ACCOUNT');
            return false;
        }
        try {
            const response = await fetch(`${this.relay()}/${topics.commands}`, {
                method: 'POST',
                body: sealRemote(topics, command),
            });
            if (response.ok) return true;
            if (notify)
                this.notifications.error(
                    response.status === 429
                        ? 'MIMET_REMOTE.TOO_FAST'
                        : 'MIMET_REMOTE.SEND_FAILED'
                );
        } catch {
            if (notify) this.notifications.error('MIMET_REMOTE.SEND_FAILED');
        }
        return false;
    }

    /** "Open on TV": the TV plays a film or episode, or shows a series. */
    async openOnTv(item: RemoteItem): Promise<void> {
        if (await this.send({ c: 'open', item }))
            this.notifications.success('MIMET_REMOTE.SENT', {
                title: item.seriesTitle || item.title,
            });
    }
}
