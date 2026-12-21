import {
    DOCUMENT,
    EnvironmentInjector,
    inject,
    provideAppInitializer,
    runInInjectionContext,
} from '@angular/core';
import { watchSyncEndpoint } from '@iptvnator/shared/interfaces';

/** Let the first screen settle before the first exchange. */
const START_DELAY_MS = 4000;

/**
 * Mimet: continue on the TV or phone where the desktop stopped, and the
 * other way round. Loaded after start-up, outside the first bundle.
 */
export function provideMimetWatchSync() {
    return provideAppInitializer(() => {
        const window = inject(DOCUMENT).defaultView;
        if (!window) return;
        const injector = inject(EnvironmentInjector);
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
        if (!watchSyncEndpoint(window)) return;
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
