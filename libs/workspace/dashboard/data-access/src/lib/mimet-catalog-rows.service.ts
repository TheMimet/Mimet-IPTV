import { Injectable, inject, signal } from '@angular/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
    type XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';

/** One title on a category row of the Mimet start screen. */
export interface MimetCatalogRowItem {
    readonly xtreamId: number;
    readonly categoryId: number | string;
    readonly title: string;
    readonly posterUrl: string | null;
    readonly rating: string | null;
    readonly addedAt: number;
}

/** A provider category shown as one horizontal row. */
export interface MimetCatalogRow {
    readonly key: string;
    readonly kind: 'movie' | 'series';
    /** Category name; empty for the "newest titles" rows. */
    readonly title: string;
    /** The newest titles of the whole catalog rather than one category. */
    readonly newest: boolean;
    readonly items: readonly MimetCatalogRowItem[];
}

export const MIMET_ROW_ITEM_LIMIT = 24;
const MOVIE_ROW_LIMIT = 8;
const SERIES_ROW_LIMIT = 6;
/** Categories smaller than this make a thin row; skip them. */
const MIN_ROW_SIZE = 4;

function toRowItem(item: XtreamContentItem): MimetCatalogRowItem {
    return {
        xtreamId: item.xtream_id,
        categoryId: item.category_id,
        title: item.title,
        posterUrl: item.poster_url || null,
        rating: item.rating || null,
        addedAt: addedSeconds(item.added),
    };
}

function newestFirst(items: readonly XtreamContentItem[]): XtreamContentItem[] {
    return [...items].sort(
        (a, b) => addedSeconds(b.added) - addedSeconds(a.added)
    );
}

/** The newest titles of the visible categories, as one row. */
export function buildMimetNewestRow(
    kind: 'movie' | 'series',
    categories: readonly XtreamCategoryFromDb[],
    content: readonly XtreamContentItem[]
): MimetCatalogRow | null {
    const visible = new Set(
        categories
            .filter((category) => !category.hidden && !category.locked)
            .map((category) => String(category.id))
    );
    const items = newestFirst(
        content.filter((item) => visible.has(String(item.category_id)))
    )
        .slice(0, MIMET_ROW_ITEM_LIMIT)
        .map(toRowItem);
    return items.length >= MIN_ROW_SIZE
        ? { key: `newest:${kind}`, kind, title: '', newest: true, items }
        : null;
}

function addedSeconds(value: string | null | undefined): number {
    const seconds = Number(value);
    return Number.isFinite(seconds) ? seconds : 0;
}

/**
 * Groups cached catalog items into rows by their category, in the user's
 * category order. Hidden or locked categories never make a row, and the
 * newest titles of each category lead.
 */
export function buildMimetCatalogRows(
    kind: 'movie' | 'series',
    categories: readonly XtreamCategoryFromDb[],
    content: readonly XtreamContentItem[],
    rowLimit: number
): MimetCatalogRow[] {
    const byCategory = new Map<string, XtreamContentItem[]>();
    for (const item of content) {
        const key = String(item.category_id);
        const list = byCategory.get(key);
        if (list) list.push(item);
        else byCategory.set(key, [item]);
    }
    const rows: MimetCatalogRow[] = [];
    for (const category of categories) {
        if (rows.length >= rowLimit) break;
        if (category.hidden || category.locked) continue;
        const items = byCategory.get(String(category.id)) ?? [];
        if (items.length < MIN_ROW_SIZE) continue;
        rows.push({
            key: `${kind}:${category.id}`,
            kind,
            title: category.name,
            newest: false,
            items: newestFirst(items)
                .slice(0, MIMET_ROW_ITEM_LIMIT)
                .map(toRowItem),
        });
    }
    return rows;
}

/** Movie and series rows alternate, so both kinds show near the top. */
export function interleaveMimetRows(
    movies: readonly MimetCatalogRow[],
    series: readonly MimetCatalogRow[]
): MimetCatalogRow[] {
    const rows: MimetCatalogRow[] = [];
    const length = Math.max(movies.length, series.length);
    for (let index = 0; index < length; index++) {
        if (movies[index]) rows.push(movies[index]);
        if (series[index]) rows.push(series[index]);
    }
    return rows;
}

/**
 * Category rows for the Mimet start screen, read from the local catalog
 * cache only (no provider request). Loaded once per source and session;
 * a failure leaves the rows empty instead of blocking the screen.
 */
@Injectable({ providedIn: 'root' })
export class MimetCatalogRowsService {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly cache = new Map<string, MimetCatalogRow[]>();
    private readonly pending = new Map<string, Promise<MimetCatalogRow[]>>();

    readonly rows = signal<MimetCatalogRow[]>([]);
    readonly playlistId = signal<string | null>(null);

    async load(playlistId: string | null): Promise<void> {
        this.playlistId.set(playlistId);
        if (!playlistId) {
            this.rows.set([]);
            return;
        }
        const cached = this.cache.get(playlistId);
        if (cached) {
            this.rows.set(cached);
            return;
        }
        this.rows.set([]);
        let request = this.pending.get(playlistId);
        if (!request) {
            request = this.read(playlistId);
            this.pending.set(playlistId, request);
        }
        try {
            const rows = await request;
            this.cache.set(playlistId, rows);
            if (this.playlistId() === playlistId) this.rows.set(rows);
        } catch (error) {
            console.warn('[MimetHome] Category rows unavailable', error);
        } finally {
            this.pending.delete(playlistId);
        }
    }

    /** Forget cached rows, e.g. after the catalog was refreshed. */
    invalidate(playlistId: string): void {
        this.cache.delete(playlistId);
    }

    /**
     * The cached catalog (desktop app). The browser build keeps no catalog
     * cache, so a wide screen asks the provider once; a phone never does,
     * to keep its start screen light.
     */
    private async content(
        playlistId: string,
        type: 'movie' | 'series'
    ): Promise<XtreamContentItem[]> {
        const cached = await this.dataSource.getCachedContent(playlistId, type);
        if (cached.length > 0 || !this.allowsCatalogRequest()) return cached;
        const playlist = await this.dataSource.getPlaylist(playlistId);
        if (!playlist?.serverUrl) return [];
        const items = await this.dataSource.getContent(
            playlistId,
            {
                serverUrl: playlist.serverUrl,
                username: playlist.username,
                password: playlist.password,
            },
            type
        );
        return items as XtreamContentItem[];
    }

    private allowsCatalogRequest(): boolean {
        return (
            !this.runtime.isElectron &&
            typeof window !== 'undefined' &&
            window.innerWidth >= 900
        );
    }

    private async read(playlistId: string): Promise<MimetCatalogRow[]> {
        const [movieCategories, seriesCategories] = await Promise.all([
            this.dataSource.getAllCategories(playlistId, 'movies'),
            this.dataSource.getAllCategories(playlistId, 'series'),
        ]);
        const movies = await this.content(playlistId, 'movie');
        const movieRows = buildMimetCatalogRows(
            'movie',
            movieCategories,
            movies,
            MOVIE_ROW_LIMIT
        );
        const series = await this.content(playlistId, 'series');
        const seriesRows = buildMimetCatalogRows(
            'series',
            seriesCategories,
            series,
            SERIES_ROW_LIMIT
        );
        const newest = [
            buildMimetNewestRow('movie', movieCategories, movies),
            buildMimetNewestRow('series', seriesCategories, series),
        ].filter((row): row is MimetCatalogRow => row !== null);
        return [...newest, ...interleaveMimetRows(movieRows, seriesRows)];
    }
}
