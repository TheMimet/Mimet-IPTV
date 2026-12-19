import type { Source } from '@iptvnator/tv/util';
import { ProviderRequestError, type ProviderGateway } from './gateway';
import type { ProviderRoute } from './gateway';

/** A failure this quick is a dropped connection, not a slow panel. */
export const RETRY_QUICK_FAILURE_MS = 12_000;
export const RETRY_DELAY_MS = 2_000;

/** Provider answers that often pass on their own: a gateway or network drop. */
export function passingFailure(error: unknown) {
    return (
        error instanceof ProviderRequestError &&
        error.upstream &&
        (error.status === 502 ||
            error.status === 503 ||
            error.status === 504 ||
            (error.status >= 520 && error.status <= 524)) &&
        error.code !== 'ETIMEDOUT'
    );
}

function wait(ms: number, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const stop = () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', stop);
            resolve();
        }, ms);
        signal.addEventListener('abort', stop);
    });
}

/**
 * Mimet: asks once more, 2 s later, when the provider dropped a read
 * quickly (502 "couldn't connect", a Cloudflare 52x). The owner's panel
 * does this now and then (2026-12-19: series categories 502 after 3.4 s),
 * and one such drop left a page without its list. A request that ran into
 * the deadline is not repeated: that would double a long wait.
 */
export class RetryingGateway implements ProviderGateway {
    constructor(
        readonly inner: ProviderGateway,
        private readonly delayMs = RETRY_DELAY_MS,
        private readonly now: () => number = Date.now
    ) {}
    async request(
        source: Source,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint?: string
    ): Promise<unknown> {
        const started = this.now();
        try {
            return await this.inner.request(
                source,
                route,
                params,
                signal,
                endpoint
            );
        } catch (error) {
            if (
                signal.aborted ||
                (route !== 'xtream' && route !== 'stalker') ||
                !passingFailure(error) ||
                this.now() - started > RETRY_QUICK_FAILURE_MS
            )
                throw error;
            await wait(this.delayMs, signal);
            return this.inner.request(source, route, params, signal, endpoint);
        }
    }
    clear() {
        this.inner.clear();
    }
    assertCarries(route: ProviderRoute) {
        this.inner.assertCarries?.(route);
    }
}
