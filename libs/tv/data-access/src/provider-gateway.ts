import type { Source, UserData } from '@iptvnator/tv/util';
import {
    DeviceServiceLocator,
    DeviceServiceTransport,
    WebOsDeviceService,
} from './device-service';
import { DirectProviderTransport } from './direct-transport';
import {
    ProviderUnavailableError,
    type ProviderGateway,
    type ProviderRoute,
} from './gateway';
import { RetryingGateway } from './retry-gateway';
import { LoggedGateway } from './logged-gateway';
import { hasLunaBus } from './luna';
import { ProviderTransport } from './transport';
import { tvLog } from './tv-log';

/**
 * - `server`: the home server the user configured; never replaced silently.
 * - `device`: the provider service built into this TV's app package.
 * - `direct`: the TV app requests providers itself (no Stalker).
 */
export type ProviderGatewayMode = 'server' | 'device' | 'direct';
type GatewaySettings = Pick<UserData, 'backend' | 'backendToken'>;

let webOs: WebOsDeviceService | undefined;

/**
 * Mimet: webOS 3 and 4 (Chromium 38 to 53) run JS services on Node 0.12,
 * which cannot load this service; asking it only cost the owner's TV 15 s.
 */
export function serviceRuntimeTooOld(
    agent = typeof navigator === 'undefined' ? '' : navigator.userAgent
) {
    const chrome = /Chrome\/(\d+)/.exec(agent);
    return !!chrome && Number(chrome[1]) < 68;
}

/**
 * The built-in provider service of this platform, if its package ships one.
 * Another shell (for example Android TV) adds its locator here.
 */
export function deviceServiceLocator(): DeviceServiceLocator | undefined {
    if (hasLunaBus() && !serviceRuntimeTooOld())
        return (webOs ??= new WebOsDeviceService());
    return undefined;
}

export function providerGatewayMode(
    settings: GatewaySettings
): ProviderGatewayMode {
    if (settings.backend) return 'server';
    return deviceServiceLocator() ? 'device' : 'direct';
}

export function createProviderGateway(
    settings: GatewaySettings
): ProviderGateway {
    if (settings.backend)
        return new ProviderTransport(settings.backend, settings.backendToken);
    const locator = deviceServiceLocator();
    return locator
        ? new DeviceOrDirectGateway(new DeviceServiceTransport(locator))
        : new DirectProviderTransport();
}

const SERVICE_FAILED_KEY = 'mimet:tv-service-failed-at';
/** How long direct requests are used before the service is tried again. */
const SERVICE_RETRY_MS = 7 * 24 * 3600 * 1000;

/**
 * The TV service first; when it does not start at all, Xtream and M3U requests
 * go from the app itself, which webOS lets read other sites. Stalker still
 * needs the service or a home server.
 */
export class DeviceOrDirectGateway implements ProviderGateway {
    private direct?: DirectProviderTransport;
    constructor(
        private readonly device: ProviderGateway,
        private readonly fallback = () => new DirectProviderTransport(),
        private readonly memory:
            | Pick<Storage, 'getItem' | 'setItem'>
            | undefined = typeof localStorage === 'undefined'
            ? undefined
            : localStorage,
        private readonly now = () => Date.now()
    ) {
        // A service that failed recently is not waited for at every launch.
        const failed = Number(this.read() || 0);
        if (failed && this.now() - failed < SERVICE_RETRY_MS)
            this.direct = this.fallback();
    }
    private read() {
        try {
            return this.memory?.getItem(SERVICE_FAILED_KEY);
        } catch {
            return null;
        }
    }
    private remember() {
        try {
            this.memory?.setItem(SERVICE_FAILED_KEY, String(this.now()));
        } catch {
            /* Storage full: the next launch waits once more. */
        }
    }
    async request(
        source: Source,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint?: string
    ): Promise<unknown> {
        if (this.direct && route === 'titles')
            throw new Error('Title lines need the TV service');
        if (this.direct && route !== 'stalker')
            return this.direct.request(source, route, params, signal, endpoint);
        try {
            return await this.device.request(
                source,
                route,
                params,
                signal,
                endpoint
            );
        } catch (error) {
            if (
                route === 'stalker' ||
                route === 'titles' ||
                signal.aborted ||
                !(error instanceof ProviderUnavailableError)
            )
                throw error;
            tvLog().warn(
                'service',
                'The TV service did not start; this app now requests the source itself'
            );
            this.remember();
            this.direct ??= this.fallback();
            return this.direct.request(source, route, params, signal, endpoint);
        }
    }
    clear() {
        this.device.clear();
        this.direct?.clear();
    }
}

/** {@link createProviderGateway} with every request recorded in the TV log. */
export function loggedProviderGateway(settings: GatewaySettings) {
    // Each attempt is logged; a quick provider drop is asked once more.
    return new RetryingGateway(
        new LoggedGateway(
            createProviderGateway(settings),
            providerGatewayMode(settings)
        )
    );
}
