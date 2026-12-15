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
        if (!window || !watchSyncEndpoint(window)) return;
        const injector = inject(EnvironmentInjector);
        window.setTimeout(() => {
            import('./mimet-watch-sync')
                .then(({ MimetWatchSync }) =>
                    runInInjectionContext(injector, () =>
                        new MimetWatchSync().start(window)
                    )
                )
                .catch(() => undefined);
        }, START_DELAY_MS);
    });
}
