import { DOCUMENT, inject, Injectable, Injector, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import {
    isAndroidApp,
    type MimetGuardYield,
    type MimetStreamGuard,
} from '@iptvnator/services';
import {
    guardListener,
    relayWay,
    remoteDetour,
    REMOTE_LINK_RELAY,
    StreamGuard,
    streamGuardTopics,
    streamGuardUsage,
    watchSyncAccount,
    watchSyncEndpoint,
    type PlaylistMeta,
    type RelayWay,
    type StreamGuardAnswer,
    type StreamGuardHolder,
    type StreamGuardUse,
} from '@iptvnator/shared/interfaces';

type LocalUse = {
    guard: StreamGuard;
    use: Omit<StreamGuardUse, 'device'>;
    yielded: MimetGuardYield;
};

/** What gave way here closes its connection within this. */
const CLOSE_MS = 800;

/** Whether the address carries this source's sign-in. */
export function streamBelongsTo(url: string, source: PlaylistMeta): boolean {
    if (!source.serverUrl || source.macAddress) return false;
    if (!source.username || !source.password) return false;
    for (const encode of [encodeURIComponent, String]) {
        const user = encode(source.username);
        const password = encode(source.password);
        if (url.includes(`/${user}/${password}/`)) return true;
        if (
            url.includes(`username=${user}&`) &&
            url.includes(`password=${password}`)
        )
            return true;
    }
    return false;
}

/**
 * Mimet: one stream at a time on the PC and the phone. The app's own
 * players, downloads and recordings count as one user of the account;
 * other devices are asked through StreamGuard (shared interfaces).
 */
@Injectable({ providedIn: 'root' })
export class MimetStreamGuardService implements MimetStreamGuard {
    private readonly window = inject(DOCUMENT).defaultView;
    private readonly injector = inject(Injector);
    private readonly sources = inject(Store).selectSignal(
        selectAllPlaylistsMeta
    );
    private readonly guards = new Map<string, StreamGuard>();
    private way?: RelayWay;
    private readonly uses = signal<readonly LocalUse[]>([]);
    /** Set by the download guard, which is loaded later. */
    parked: (downloadId: number) => void = () => undefined;

    constructor() {
        this.window?.addEventListener('pagehide', () => {
            for (const guard of this.guards.values()) {
                const last = guard.leave();
                if (last)
                    navigator.sendBeacon?.(
                        this.way?.beacon(last.url) ?? last.url,
                        last.body
                    );
            }
        });
    }

    /** What streams in this app on the address's account. */
    local(streamUrl: string): readonly LocalUse[] {
        const guard = this.guardOf(streamUrl);
        return this.uses().filter((use) => use.guard === guard);
    }

    /** A player is open here (not a download or a recording). */
    playing(streamUrl: string): boolean {
        return this.local(streamUrl).some(
            ({ use }) => use.kind !== 'download' && use.kind !== 'record'
        );
    }

    open(streamUrl: string): boolean {
        const guard = this.guardOf(streamUrl);
        return !guard || (guard.holding && !this.background(streamUrl));
    }

    single(streamUrl: string): boolean {
        return this.guardOf(streamUrl)?.single ?? false;
    }

    async check(streamUrl: string): Promise<StreamGuardAnswer> {
        const own = this.background(streamUrl);
        if (own)
            return { state: 'busy', by: { ...own.use, device: 'pc', id: '' } };
        return this.guardOf(streamUrl)?.check() ?? { state: 'free' };
    }

    async take(streamUrl: string, from: StreamGuardHolder): Promise<boolean> {
        if (from.id) return this.guardOf(streamUrl)?.take(from) ?? true;
        const own = this.background(streamUrl);
        if (own) {
            this.drop(own);
            own.yielded(undefined);
            await new Promise((done) => setTimeout(done, CLOSE_MS));
        }
        return true;
    }

    hold(
        streamUrl: string,
        use: Omit<StreamGuardUse, 'device'>,
        yielded: MimetGuardYield
    ): () => void {
        const guard = this.guardOf(streamUrl);
        if (!guard) return () => undefined;
        const entry: LocalUse = { guard, use, yielded };
        const others = this.local(streamUrl);
        this.uses.update((all) => [...all, entry]);
        this.announce(guard);
        // Opening a film here closes what another player here had open.
        if (guard.single)
            for (const other of others) {
                this.drop(other);
                other.yielded(undefined);
            }
        return () => this.drop(entry);
    }

    async downloadMustWait(streamUrl: string): Promise<boolean> {
        const guard = this.guardOf(streamUrl);
        if (!guard) return false;
        // The phone's download service waits for its own player.
        if (this.playing(streamUrl)) return guard.single && !isAndroidApp();
        if (this.background(streamUrl)?.use.kind === 'record') return true;
        if (guard.holding) return false;
        return (await guard.check()).state !== 'free';
    }

    park(downloadId: number): void {
        this.parked(downloadId);
    }

    /** Nothing but a download of ours streams; for work that waits. */
    async idle(streamUrl: string): Promise<boolean> {
        const guard = this.guardOf(streamUrl);
        if (!guard) return true;
        const uses = this.local(streamUrl);
        return uses.length
            ? !guard.single || uses.every((u) => u.use.kind === 'download')
            : guard.idle();
    }

    /**
     * A recording or download of this app that a player here has to end
     * first. The phone's download service gives way by itself.
     */
    private background(streamUrl: string): LocalUse | undefined {
        return this.single(streamUrl)
            ? this.local(streamUrl).find(
                  ({ use }) =>
                      use.kind === 'record' ||
                      (use.kind === 'download' && !isAndroidApp())
              )
            : undefined;
    }

    private drop(entry: LocalUse): void {
        if (!this.uses().includes(entry)) return;
        this.uses.update((all) => all.filter((use) => use !== entry));
        this.announce(entry.guard);
    }

    /** The newest use here speaks for this device; the last one ends it. */
    private announce(guard: StreamGuard): void {
        const uses = this.uses().filter((use) => use.guard === guard);
        const last = uses[uses.length - 1];
        if (!last) return guard.release();
        guard.hold({ ...last.use, device: this.device }, (by) => {
            const mine = this.uses().filter((use) => use.guard === guard);
            this.uses.update((all) => all.filter((u) => u.guard !== guard));
            for (const use of mine) use.yielded(by);
        });
    }

    private get device() {
        return isAndroidApp() ? 'phone' : 'pc';
    }

    private guardOf(streamUrl: string): StreamGuard | undefined {
        const window = this.window;
        if (!window || !/^https?:/i.test(streamUrl)) return undefined;
        // Automated browsers stay off the real relay (as the watch sync).
        if (!watchSyncEndpoint(window)) return undefined;
        const source = this.sources().find((item) =>
            streamBelongsTo(streamUrl, item)
        );
        const account =
            source &&
            watchSyncAccount(
                source.serverUrl,
                source.username,
                source.password
            );
        if (!source || !account) return undefined;
        let guard = this.guards.get(account.id);
        if (!guard) {
            const relay =
                window.localStorage.getItem('mimet:remote-relay') ||
                REMOTE_LINK_RELAY;
            this.way ??= relayWay(relay, remoteDetour(window), (url, init) =>
                window.fetch(url, init)
            );
            guard = new StreamGuard({
                topics: streamGuardTopics(account),
                device: this.device,
                relay,
                store: window.localStorage,
                fetch: this.way.fetch,
                listen: guardListener((url) => new EventSource(url)),
                usage: () => this.usage(source),
            });
            this.guards.set(account.id, guard);
        }
        return guard;
    }

    private async usage(source: PlaylistMeta) {
        return streamGuardUsage(
            await this.injector.get(XtreamApiService).getAccountInfo(
                {
                    serverUrl: source.serverUrl as string,
                    username: source.username as string,
                    password: source.password as string,
                    userAgent: source.userAgent?.trim() || undefined,
                },
                { suppressErrorLog: true }
            )
        );
    }
}
