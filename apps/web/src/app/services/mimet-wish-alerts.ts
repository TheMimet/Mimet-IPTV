import { inject, NgZone } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import {
    isAndroidApp,
    LazySnackBar,
    PlaylistsService,
    postToAndroid,
} from '@iptvnator/services';
import {
    ANDROID_WISHES_EVENT,
    androidWishList,
    MimetWishesService,
    type MimetWishNews,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    onMimetListsChanged,
    wishLabel,
    type Playlist,
} from '@iptvnator/shared/interfaces';

/** After the start screen has read what it needs. */
const START_MS = 45_000;
/** After a title was put on the list. */
const SOON_MS = 8_000;
/** Whether a look is due is asked this often. */
const TICK_MS = 15 * 60_000;

/**
 * Mimet "Gelince haber ver": looks for the awaited titles in the sources
 * every few hours while the app is open and says which have arrived. The
 * Android app also looks while it is closed (MimetWishes.java).
 */
export class MimetWishAlerts {
    private readonly router = inject(Router);
    private readonly zone = inject(NgZone);
    private readonly snack = inject(LazySnackBar);
    private readonly translate = inject(TranslateService);
    private readonly playlists = inject(PlaylistsService);
    private readonly wishes = inject(MimetWishesService);
    private timer?: ReturnType<typeof setTimeout>;
    private running = false;

    start(window: Window): void {
        this.zone.runOutsideAngular(() => {
            this.plan(START_MS);
            onMimetListsChanged(
                (name) => name === 'wishes' && this.plan(SOON_MS)
            );
            window.addEventListener('online', () => this.plan(SOON_MS));
            if (isAndroidApp()) this.shareWithAndroid(window);
        });
    }

    /** Android looks while the app is closed and says what it found then. */
    private shareWithAndroid(window: Window): void {
        const send = async () => {
            const rows = (await firstValueFrom(
                this.playlists.getAllPlaylists()
            )) as Playlist[];
            postToAndroid(
                'wishes',
                androidWishList(rows, this.wishes.wishes(), this.wishes.found())
            );
        };
        window.addEventListener(ANDROID_WISHES_EVENT, (event) =>
            this.wishes.remember((event as CustomEvent).detail)
        );
        onMimetListsChanged(
            (name) => name === 'wishes' && void send().catch(() => undefined)
        );
        void send().catch(() => undefined);
    }

    private plan(delay: number): void {
        if (this.running) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.look(), delay);
    }

    async look(): Promise<void> {
        this.running = true;
        try {
            if (!this.wishes.isDue()) return;
            const rows = (await firstValueFrom(
                this.playlists.getAllPlaylists()
            )) as Playlist[];
            for (const { _id, serverUrl, macAddress } of rows) {
                if (!serverUrl || macAddress) continue;
                const news = await this.wishes.check(_id).catch(() => null);
                for (const item of news ?? [])
                    this.zone.run(() => this.show(_id, item));
            }
        } catch {
            // The next look tries again.
        } finally {
            this.running = false;
            this.plan(TICK_MS);
        }
    }

    private show(playlistId: string, news: MimetWishNews): void {
        const text = this.translate.instant('MIMET_HOME.WISHES_ARRIVED', {
            title: wishLabel(news.wish),
        });
        const open = () => {
            const link = this.wishes.link(playlistId, news) ?? [
                '/workspace',
                'xtreams',
                playlistId,
                'search',
            ];
            void this.router.navigate(link, {
                queryParams: news.found.category ? {} : { q: news.found.title },
            });
        };
        try {
            if (
                'Notification' in window &&
                Notification.permission === 'granted'
            ) {
                const note = new Notification(text, {
                    icon: news.wish.poster,
                    tag: news.wish.key,
                });
                note.onclick = () => {
                    window.focus();
                    this.zone.run(open);
                    note.close();
                };
            }
        } catch {
            // The in-app message below is enough.
        }
        void this.snack
            .open(text, this.translate.instant('MIMET_HOME.OPEN'), {
                duration: 60_000,
            })
            .then((ref) => ref?.onAction().subscribe(open));
    }
}
