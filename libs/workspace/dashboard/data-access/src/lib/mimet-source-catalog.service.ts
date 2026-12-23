import { Injectable, inject } from '@angular/core';
import {
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
    type XtreamContentItem,
    type XtreamCredentials,
} from '@iptvnator/portal/xtream/data-access';

export type MimetCatalogKind = 'movie' | 'series' | 'live';

const CATEGORY_TYPE = {
    movie: 'movies',
    series: 'series',
    live: 'live',
} as const;
/** Titles compared before the screen gets a turn. */
const CHUNK = 2000;

/** Walks a long list without holding up the screen. */
export async function eachInTurns<T>(
    items: readonly T[],
    visit: (item: T) => void,
    signal?: AbortSignal
): Promise<void> {
    for (let index = 0; index < items.length; index++) {
        if (index > 0 && index % CHUNK === 0) {
            await new Promise((done) => setTimeout(done, 0));
            if (signal?.aborted) return;
        }
        visit(items[index]);
    }
}

/** A source's page of one film or series. */
export function mimetTitleLink(
    playlistId: string,
    kind: 'movie' | 'series',
    categoryId: string | number,
    id: string | number
): string[] {
    return [
        '/workspace/xtreams',
        playlistId,
        kind === 'movie' ? 'vod' : 'series',
        String(categoryId),
        String(id),
    ];
}

/**
 * Mimet: the visible films, series or channels of a source, for the tools of
 * the start screen. The desktop app reads its own catalog; the browser and
 * the phone ask the provider, only when the viewer opens such a tool, and
 * the data source keeps the answer for the session.
 */
@Injectable({ providedIn: 'root' })
export class MimetSourceCatalogService {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);

    async credentials(playlistId: string): Promise<XtreamCredentials | null> {
        const playlist = await this.dataSource.getPlaylist(playlistId);
        return playlist?.serverUrl
            ? {
                  serverUrl: playlist.serverUrl,
                  username: playlist.username,
                  password: playlist.password,
                  userAgent: playlist.userAgent?.trim() || undefined,
                  serverTimezone: playlist.serverTimezone,
              }
            : null;
    }

    async categories(
        playlistId: string,
        kind: MimetCatalogKind
    ): Promise<Map<string, XtreamCategoryFromDb>> {
        const rows = await this.dataSource.getAllCategories(
            playlistId,
            CATEGORY_TYPE[kind]
        );
        return new Map(
            rows
                .filter((row) => !row.hidden && !row.locked)
                .map((row) => [String(row.id), row])
        );
    }

    async items(
        playlistId: string,
        kind: MimetCatalogKind,
        categories?: ReadonlyMap<string, XtreamCategoryFromDb>
    ): Promise<XtreamContentItem[]> {
        const visible = categories ?? (await this.categories(playlistId, kind));
        let content = await this.dataSource.getCachedContent(playlistId, kind);
        if (content.length === 0) {
            const credentials = await this.credentials(playlistId);
            if (!credentials) return [];
            content = (await this.dataSource.getContent(
                playlistId,
                credentials,
                kind
            )) as XtreamContentItem[];
        }
        return content.filter((item) => visible.has(String(item.category_id)));
    }

    /** Whether the titles are at hand without asking the provider. */
    isLoaded(playlistId: string, kind: MimetCatalogKind): Promise<boolean> {
        return this.dataSource.hasContent(playlistId, kind);
    }
}
