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
 * The built-in provider service of this platform, if its package ships one.
 * Another shell (for example Android TV) adds its locator here.
 */
export function deviceServiceLocator(): DeviceServiceLocator | undefined {
    if (hasLunaBus()) return (webOs ??= new WebOsDeviceService());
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

/**
 * The TV service first; when it does not start at all, Xtream and M3U requests
 * go from the app itself, which webOS lets read other sites. Stalker still
 * needs the service or a home server.
 */
export class DeviceOrDirectGateway implements ProviderGateway {
    private direct?: DirectProviderTransport;
    constructor(
        private readonly device: ProviderGateway,
        private readonly fallback = () => new DirectProviderTransport()
    ) {}
    async request(
        source: Source,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint?: string
    ): Promise<unknown> {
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
                signal.aborted ||
                !(error instanceof ProviderUnavailableError)
            )
                throw error;
            tvLog().warn(
                'service',
                'The TV service did not start; this app now requests the source itself'
            );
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
    return new LoggedGateway(
        createProviderGateway(settings),
        providerGatewayMode(settings)
    );
}
