import { InjectionToken, Type } from '@angular/core';

/**
 * Optional row shown above a movie or series catalog (Mimet-IPTV: "Continue
 * watching"). Receives `playlistId` and `contentType` inputs.
 */
export const PORTAL_CATALOG_TOP_ROW_COMPONENT = new InjectionToken<
    (() => Promise<Type<unknown>>) | null
>('PORTAL_CATALOG_TOP_ROW_COMPONENT', {
    factory: () => null,
});
