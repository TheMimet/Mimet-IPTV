import {
    extractXtreamCredentialsFromUrl,
    normalizeXtreamServerUrl,
    type Playlist,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';

/** Xtream sources expose live, movie and series catalogs. */
export function isXtreamSource(playlist: PlaylistMeta): boolean {
    return Boolean(playlist.serverUrl) && !playlist.macAddress;
}

/** Xtream sources in the user's source-list order. */
export function sortHomeSources(playlists: PlaylistMeta[]): PlaylistMeta[] {
    return playlists
        .filter(isXtreamSource)
        .sort(
            (a, b) =>
                (a.position ?? Number.MAX_SAFE_INTEGER) -
                (b.position ?? Number.MAX_SAFE_INTEGER)
        );
}

/**
 * An M3U source whose link is an Xtream download URL
 * (`.../get.php?username=..&password=..`) can be added as an Xtream source.
 */
export function xtreamFromM3uSource(
    playlist: PlaylistMeta
): Pick<Playlist, 'serverUrl' | 'username' | 'password'> | null {
    if (playlist.serverUrl || playlist.macAddress || !playlist.url) {
        return null;
    }
    try {
        const url = new URL(playlist.url.trim());
        if (!/\/(?:get|player_api|panel_api)\.php\/?$/i.test(url.pathname)) {
            return null;
        }
        const credentials = extractXtreamCredentialsFromUrl(playlist.url);
        if (!credentials) {
            return null;
        }
        return {
            serverUrl: normalizeXtreamServerUrl(playlist.url),
            username: credentials.username,
            password: credentials.password,
        };
    } catch {
        return null;
    }
}

export type MimetHomeSection = 'live' | 'series' | 'vod';

export interface MimetHomeCard {
    readonly section: MimetHomeSection;
    readonly icon: string;
    readonly labelKey: string;
}

export const MIMET_HOME_CARDS: readonly MimetHomeCard[] = [
    { section: 'live', icon: 'live_tv', labelKey: 'MIMET_HOME.LIVE' },
    { section: 'series', icon: 'video_library', labelKey: 'MIMET_HOME.SERIES' },
    { section: 'vod', icon: 'movie', labelKey: 'MIMET_HOME.MOVIES' },
];

export function mimetHomeSectionLink(
    playlistId: string,
    section: MimetHomeSection
): string[] {
    return ['/workspace', 'xtreams', playlistId, section];
}
