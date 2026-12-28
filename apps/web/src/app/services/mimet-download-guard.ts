import { effect, inject, NgZone, untracked } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
    DownloadsService,
    isAndroidApp,
    LazySnackBar,
    type DownloadItem,
} from '@iptvnator/services';
import { MimetStreamGuardService } from './mimet-stream-guard';

const PARKED_KEY = 'mimet:guard-parked';
const LOOK_MS = 2 * 60_000;
/** The next episode or channel may follow at once. */
const QUIET_MS = 15_000;

const running = (item: DownloadItem) =>
    item.status === 'downloading' || item.status === 'queued';

/**
 * Mimet: a download is a stream too, and gives way by itself. It pauses
 * while anything plays on the account, here or on another device, and goes
 * on once the account is free.
 */
export class MimetDownloadGuard {
    private readonly guard = inject(MimetStreamGuardService);
    private readonly downloads = inject(DownloadsService);
    private readonly snack = inject(LazySnackBar);
    private readonly translate = inject(TranslateService);
    private readonly zone = inject(NgZone);
    private release?: () => void;
    private busy = false;
    private again = false;

    constructor() {
        this.guard.parked = (id) => this.park(id);
        effect(() => {
            this.downloads.downloads().map((item) => {
                if (running(item)) this.guard.playing(item.url);
            });
            untracked(() => void this.steer());
        });
    }

    start(window: Window): void {
        this.zone.runOutsideAngular(() =>
            window.setInterval(() => void this.resume(), LOOK_MS)
        );
    }

    private read(): number[] {
        try {
            const value = JSON.parse(localStorage.getItem(PARKED_KEY) ?? '[]');
            return Array.isArray(value) ? value.map(Number) : [];
        } catch {
            return [];
        }
    }

    private save(ids: readonly number[]): void {
        try {
            localStorage.setItem(PARKED_KEY, JSON.stringify(ids));
        } catch {
            // Then the viewer resumes the download.
        }
    }

    private park(id: number): void {
        const ids = this.read();
        if (!ids.includes(id)) this.save([...ids, id]);
        void this.snack.open(
            this.translate.instant('MIMET.GUARD.DOWNLOAD_WAITS'),
            undefined,
            { duration: 6000 }
        );
    }

    /** Announces running downloads, or puts them off. */
    private async steer(): Promise<void> {
        if (this.busy) {
            this.again = true;
            return;
        }
        this.busy = true;
        try {
            do {
                this.again = false;
                await this.look();
            } while (this.again);
        } finally {
            this.busy = false;
        }
    }

    private async look(): Promise<void> {
        const items = this.downloads.downloads().filter(running);
        const first = items[0];
        if (!first) {
            this.release?.();
            this.release = undefined;
            return;
        }
        if (await this.guard.downloadMustWait(first.url)) {
            await this.pause();
            return;
        }
        // The phone's player speaks for its downloads while it is open.
        if (this.release || this.guard.playing(first.url)) return;
        this.release = this.guard.hold(
            first.url,
            { kind: 'download', title: first.title },
            () => {
                this.release = undefined;
                // The phone's service waits for the phone's own player.
                if (!isAndroidApp() || !this.guard.playing(first.url))
                    void this.pause();
            }
        );
    }

    private async pause(): Promise<void> {
        this.release?.();
        this.release = undefined;
        for (const item of this.downloads.downloads().filter(running))
            if ((await this.downloads.pauseDownload(item.id)).success)
                this.park(item.id);
    }

    /** Goes on with what was put off once nobody streams. */
    async resume(): Promise<void> {
        const ids = this.read();
        if (!ids.length) return;
        const waiting = this.downloads
            .downloads()
            .filter(
                (item) => ids.includes(item.id) && item.status === 'paused'
            );
        const first = waiting[0];
        if (!first) return this.save([]);
        if (!(await this.guard.idle(first.url))) return;
        await new Promise((done) => setTimeout(done, QUIET_MS));
        if (!(await this.guard.idle(first.url))) return;
        this.save([]);
        for (const item of waiting)
            await this.downloads.resumeDownload(item.id);
    }
}
