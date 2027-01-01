import { Source, ProviderClient } from '@iptvnator/tv/util';
import { ProviderTransport } from './transport';
import type { ProviderGateway } from './gateway';
import { catalogFingerprint } from './catalog-cache';
import { defaultCatalogCache } from './catalog-store';
import { XtreamProvider } from './xtream';
import { StalkerProvider } from './stalker';
import { M3uProvider } from './m3u';
export * from './storage';
export * from './player';
export { lunaCall, hasLunaBus } from './luna';
export { ProviderTransport };
export {
    CATALOG_REFRESH_MS,
    InvalidCatalogError,
    ResidentLists,
    catalogFingerprint,
    pruneCatalogs,
    type CatalogCache,
    type CatalogEntry,
    type CatalogStore,
} from './catalog-cache';
export { CatalogLists } from './catalog-lists';
export { episodeExtension } from './xtream-rows';
export { IndexedDbCatalogStore, pruneStoredCatalogs } from './catalog-store';
export { describeError, exceedsSizeLimit, failureOf } from './failure-reason';
export {
    isTvLogEntry,
    startTvLog,
    TV_LOG_LIMIT,
    TvLog,
    tvLog,
    type TvLogEntry,
    type TvLogLevel,
} from './tv-log';
export { LoggedGateway } from './logged-gateway';
export { RetryingGateway, passingFailure } from './retry-gateway';
export { readDeviceServiceLog } from './device-log';
export { XtreamAccountError } from '@iptvnator/portal/xtream/client';
export {
    PROVIDER_CLIENT_TIMEOUT_MS,
    ProviderRequestError,
    ProviderUnavailableError,
    type ProviderGateway,
    type ProviderRoute,
} from './gateway';
export {
    DirectProviderTransport,
    STALKER_NEEDS_SERVER,
} from './direct-transport';
export {
    DEVICE_SERVICE_UNAVAILABLE,
    DeviceServiceTransport,
    webOsDeviceServiceUri,
    WebOsDeviceService,
    type DeviceService,
    type DeviceServiceLocator,
} from './device-service';
export {
    createProviderGateway,
    DeviceOrDirectGateway,
    deviceServiceLocator,
    loggedProviderGateway,
    providerGatewayMode,
    serviceRuntimeTooOld,
    type ProviderGatewayMode,
} from './provider-gateway';
export function createProvider(
    source: Source,
    transport: ProviderGateway,
    save: (s: Source) => Promise<void>,
    /** Defaults to the TV's stored lists where IndexedDB is available. */
    cache = defaultCatalogCache()
): ProviderClient {
    // Only the opened source's whole lists stay in memory, whatever its provider.
    cache?.resident.retain(new Map([[source.id, catalogFingerprint(source)]]));
    if (source.provider === 'xtream')
        return new XtreamProvider(source, transport, cache);
    if (source.provider === 'stalker')
        return new StalkerProvider(source, transport, save);
    return new M3uProvider(source, transport, cache);
}

export { StalkerSession } from './stalker-session';
export { stalkerEpisodes } from './stalker-series';
export { probeDirect } from './direct-probe';
export { TvMetadata, checkTmdbKey } from './tmdb';
export {
    findFilmographyTitle,
    type FilmographyMatch,
} from './filmography-search';
export * from './backend';
export * from './pairing';
export * from './phone-link-pairing';
export { storedMediaPoster } from './stored-artwork';
export { findParentSeries } from './parent-series';

export * from './library';
export * from './library-sources';
export * from './favorites-projection';
export * from './favorites-refs';
export * from './favorites-sync';
export * from './favorites-scope';
export * from './favorites-server';
export * from './favorites-import';

export { hydrateStalkerFavorite } from './favorites-stalker';
export {
    audioChoices,
    currentAudio,
    languageLabel,
    loadTrackPreferences,
    onTrackPreferences,
    type TrackPreferences,
    readFileTracks,
    directTracks,
    fetchRange,
    type RangeLoader,
    sameLanguage,
    saveTrackPreferences,
    selectAudio,
    selectText,
    textChoices,
    type FileTracks,
    type TrackChoice,
} from './media-tracks';
export * from './subtitle-size';
export {
    launchLogUpload,
    logReport,
    logUploadStatus,
    saveLogUpload,
    sendLogNow,
    startLogUpload,
} from './log-upload';
export {
    checkStorageSize,
    storageEstimate,
    storageIsTiny,
} from './storage-estimate';
export {
    ASK_AGAIN_MS,
    firstAnswer,
    MOST_AT_ONCE,
    RequestQueue,
} from './steady-requests';
export { titleLines, WORKER_SOURCE } from './title-lines';
export { UNPLAYABLE } from './live-format';
export {
    PROVIDER_REFUSED,
    REFUSED_WAITS_MS,
    TV_CANNOT_PLAY,
    undecodable,
} from './film-refusal';
export * from './account-health';
export {
    awaitedWork,
    breather,
    launch,
    noteInput,
    pause,
    REST_MS,
} from './background-work';
export { pauseTitleWarm, streamOpen } from './beside-playback';
export { TitleIndex } from './xtream-titles';
export { playbackState } from './playback-state';
export { artworkReader, artworkWriter } from './title-artwork';
export {
    oneConnection,
    prepareTracks,
    preparedTracks,
} from './prepared-tracks';
