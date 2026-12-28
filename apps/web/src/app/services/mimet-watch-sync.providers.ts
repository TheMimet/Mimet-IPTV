import {
    DOCUMENT,
    EnvironmentInjector,
    inject,
    NgZone,
    provideAppInitializer,
    runInInjectionContext,
} from '@angular/core';
import { Router } from '@angular/router';
import { isAndroidApp } from '@iptvnator/services';
import {
    MIMET_BIG_SCREEN_EVENT,
    MIMET_OPEN_ROUTES,
    watchSyncEndpoint,
    type MimetOpenTarget,
} from '@iptvnator/shared/interfaces';

/** Let the first screen settle before the first exchange. */
const START_DELAY_MS = 4000;

/** Mimet: pages opened from the Windows taskbar menu. */
function openTaskbarShortcuts(window: Window, router: Router, zone: NgZone) {
    const open = (target: MimetOpenTarget | null) => {
        const url = target && MIMET_OPEN_ROUTES[target];
        if (url) zone.run(() => void router.navigateByUrl(url));
    };
    window.electron?.onMimetOpen?.((target) => {
        void window.electron.mimetPendingOpen?.().catch(() => null);
        open(target);
    });
    window.setTimeout(() => {
        window.electron
            ?.mimetPendingOpen?.()
            .then(open)
            .catch(() => undefined);
    }, 1500);
}

/** Mimet: the sofa mode, loaded when first asked for (or a gamepad shows up). */
function offerBigScreen(window: Window, injector: EnvironmentInjector) {
    let mode: Promise<{ toggle(): void } | null> | undefined;
    const load = () =>
        (mode ??= import('./mimet-big-screen')
            .then(({ MimetBigScreen }) =>
                runInInjectionContext(injector, () => {
                    window.removeEventListener('keydown', onKey);
                    return new MimetBigScreen(window);
                })
            )
            .catch(() => {
                mode = undefined;
                return null;
            }));
    const toggle = () => void load().then((loaded) => loaded?.toggle());
    const onKey = (event: KeyboardEvent) => {
        if (event.key !== 'F10' || event.repeat) return;
        event.preventDefault();
        toggle();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener(MIMET_BIG_SCREEN_EVENT, toggle);
    window.addEventListener('gamepadconnected', () => void load(), {
        once: true,
    });
}

/**
 * Mimet: continue on the TV or phone where the desktop stopped, and the
 * other way round. Loaded after start-up, outside the first bundle.
 */
export function provideMimetWatchSync() {
    return provideAppInitializer(() => {
        const window = inject(DOCUMENT).defaultView;
        if (!window) return;
        const injector = inject(EnvironmentInjector);
        openTaskbarShortcuts(window, inject(Router), inject(NgZone));
        if (!isAndroidApp()) offerBigScreen(window, injector);
        // Programme reminders work without the sync service too.
        window.setTimeout(() => {
            import('./mimet-reminder-alerts')
                .then(({ MimetReminderAlerts }) =>
                    runInInjectionContext(injector, () =>
                        new MimetReminderAlerts().start(window)
                    )
                )
                .catch(() => undefined);
        }, START_DELAY_MS);
        window.setTimeout(() => {
            import('./mimet-wish-alerts')
                .then(({ MimetWishAlerts }) =>
                    runInInjectionContext(injector, () =>
                        new MimetWishAlerts().start(window)
                    )
                )
                .catch(() => undefined);
        }, START_DELAY_MS);
        window.setTimeout(() => {
            import('./mimet-team-alerts')
                .then(({ MimetTeamAlerts }) =>
                    runInInjectionContext(injector, () =>
                        new MimetTeamAlerts().start()
                    )
                )
                .catch(() => undefined);
        }, START_DELAY_MS);
        window.setTimeout(() => {
            if (!window.electron?.dbMergeXtreamCatalog) return;
            import('./mimet-catalog-refresh')
                .then(({ MimetCatalogRefresh }) =>
                    runInInjectionContext(injector, () =>
                        new MimetCatalogRefresh().start(window)
                    )
                )
                .catch(() => undefined);
        }, START_DELAY_MS);
        window.setTimeout(() => {
            if (!window.electron?.mimetTrashDownload) return;
            import('./mimet-night-downloads')
                .then(({ MimetNightDownloads }) =>
                    runInInjectionContext(injector, () =>
                        new MimetNightDownloads().start(window)
                    )
                )
                .catch(() => undefined);
        }, START_DELAY_MS);
        // Registered early: the app hands over a tapped notification at once.
        if (isAndroidApp()) {
            Promise.all([
                import('./mimet-android-alerts'),
                import('./mimet-reminder-alerts'),
            ])
                .then(([{ MimetAndroidAlerts }, { MimetReminderAlerts }]) =>
                    runInInjectionContext(injector, () =>
                        new MimetAndroidAlerts().start(
                            window,
                            new MimetReminderAlerts()
                        )
                    )
                )
                .catch(() => undefined);
        }
        if (!watchSyncEndpoint(window)) return;
        // Mimet: downloads and recordings share the one connection too.
        if (isAndroidApp() || window.electron) {
            import('./mimet-download-guard')
                .then(({ MimetDownloadGuard }) =>
                    runInInjectionContext(injector, () =>
                        new MimetDownloadGuard().start(window)
                    )
                )
                .catch(() => undefined);
        }
        if (window.electron?.onMimetRecordingAsk) {
            import('./mimet-recording-guard')
                .then(({ MimetRecordingGuard }) =>
                    runInInjectionContext(injector, () =>
                        new MimetRecordingGuard().start(window)
                    )
                )
                .catch(() => undefined);
        }
        window.setTimeout(() => {
            import('./mimet-watch-sync')
                .then(({ MimetWatchSync }) =>
                    runInInjectionContext(injector, () =>
                        new MimetWatchSync().start(window)
                    )
                )
                .catch(() => undefined);
            // Mimet: titles watched on Trakt become watched here too.
            import('./mimet-trakt')
                .then(({ MimetTrakt }) =>
                    runInInjectionContext(injector, () =>
                        new MimetTrakt().start(window)
                    )
                )
                .catch(() => undefined);
        }, START_DELAY_MS);
    });
}
