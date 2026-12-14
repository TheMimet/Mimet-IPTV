import { Injectable, inject } from '@angular/core';
import {
    XTREAM_DATA_SOURCE,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { getXtreamVodInfo } from '@iptvnator/shared/interfaces';

/** What the start-screen billboard adds to a featured title. */
export interface MimetBillboardDetails {
    readonly backdropUrl: string | null;
    readonly plot: string | null;
    readonly year: number | null;
    readonly genres: readonly string[];
}

interface ProviderInfo {
    readonly backdrop_path?: unknown;
    readonly plot?: unknown;
    readonly description?: unknown;
    readonly genre?: unknown;
    readonly releasedate?: unknown;
    readonly releaseDate?: unknown;
}

function firstText(...values: unknown[]): string | null {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return null;
}

/** Normalizes a provider `info` block into billboard details. */
export function toMimetBillboardDetails(
    info: ProviderInfo | null | undefined
): MimetBillboardDetails | null {
    if (!info) return null;
    const backdrops = Array.isArray(info.backdrop_path)
        ? info.backdrop_path
        : [info.backdrop_path];
    const backdropUrl = firstText(...backdrops);
    const date = firstText(info.releasedate, info.releaseDate);
    const year = date ? Number.parseInt(date.slice(0, 4), 10) : NaN;
    const genre = firstText(info.genre);
    return {
        backdropUrl:
            backdropUrl && /^https?:\/\//i.test(backdropUrl)
                ? backdropUrl
                : null,
        plot: firstText(info.plot, info.description),
        year: Number.isFinite(year) && year > 1900 ? year : null,
        genres: genre
            ? genre
                  .split(/[,/|]/)
                  .map((part) => part.trim())
                  .filter(Boolean)
                  .slice(0, 3)
            : [],
    };
}

/**
 * Fetches the provider's details (wide backdrop, plot, year, genres) for
 * the title the billboard features, one request per title and session.
 * A failure is remembered as "no details" so it is never retried in a loop.
 */
@Injectable({ providedIn: 'root' })
export class MimetBillboardDetailsService {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly api = inject(XtreamApiService);
    private readonly cache = new Map<
        string,
        Promise<MimetBillboardDetails | null>
    >();

    get(
        playlistId: string,
        kind: 'movie' | 'series',
        xtreamId: number | string
    ): Promise<MimetBillboardDetails | null> {
        const key = `${playlistId}:${kind}:${xtreamId}`;
        let request = this.cache.get(key);
        if (!request) {
            request = this.load(playlistId, kind, xtreamId).catch(() => null);
            this.cache.set(key, request);
        }
        return request;
    }

    private async load(
        playlistId: string,
        kind: 'movie' | 'series',
        xtreamId: number | string
    ): Promise<MimetBillboardDetails | null> {
        const playlist = await this.dataSource.getPlaylist(playlistId);
        if (!playlist?.serverUrl) return null;
        const credentials = {
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
            userAgent: playlist.userAgent?.trim() || undefined,
        };
        if (kind === 'movie') {
            const details = await this.api.getVodInfo(credentials, xtreamId);
            return toMimetBillboardDetails(getXtreamVodInfo(details));
        }
        const details = await this.api.getSeriesInfo(credentials, xtreamId);
        return toMimetBillboardDetails(details?.info ?? null);
    }
}
