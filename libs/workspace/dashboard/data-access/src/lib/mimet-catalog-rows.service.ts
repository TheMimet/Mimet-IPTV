import { Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import {
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
    type XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import { newestRowItems, type MimetCatalogRow } from './mimet-catalog-row.util';
import { readMimetPhoneRows } from './mimet-phone-rows';
import { MimetForYouService } from './mimet-for-you.service';
import { MimetPopularRowsService } from './mimet-popular-rows.service';

const MOVIE_ROW_LIMIT = 8;
const SERIES_ROW_LIMIT = 6;
/** Categories smaller than this make a thin row; skip them. */
const MIN_ROW_SIZE = 4;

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
    const items = newestRowItems(
        kind,
        content.filter((item) => visible.has(String(item.category_id)))
    );
    return items.length >= MIN_ROW_SIZE
        ? { key: `newest:${kind}`, kind, title: '', newest: true, items }
        : null;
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
        const items = newestRowItems(
            kind,
            byCategory.get(String(category.id)) ?? []
        );
        if (items.length < MIN_ROW_SIZE) continue;
        rows.push({
            key: `${kind}:${category.id}`,
            kind,
            title: category.name,
            newest: false,
            items,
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
    private readonly popular = inject(MimetPopularRowsService);
    private readonly forYou = inject(MimetForYouService);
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

    constructor() {
        inject(SourceActivityService)
            .catalogAdditions$.pipe(takeUntilDestroyed())
            .subscribe((playlistId) => void this.refresh(playlistId));
    }

    /** Reads the rows again after new titles; the old ones stay until then. */
    private async refresh(playlistId: string): Promise<void> {
        await this.pending.get(playlistId)?.catch(() => undefined);
        this.cache.delete(playlistId);
        if (this.playlistId() !== playlistId) return;
        try {
            const rows = await this.read(playlistId);
            this.cache.set(playlistId, rows);
            if (this.playlistId() === playlistId) this.rows.set(rows);
        } catch (error) {
            console.warn('[MimetHome] Category rows not refreshed', error);
        }
    }

    /**
     * The cached catalog (desktop app). The browser build keeps no catalog
     * cache, so a wide screen asks the provider once. A phone never asks for
     * all of it (see readOnPhone).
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

    /** A phone asks for a few categories instead of the whole catalog. */
    private readOnPhone(
        playlistId: string,
        movies: readonly XtreamCategoryFromDb[],
        series: readonly XtreamCategoryFromDb[]
    ): Promise<MimetCatalogRow[]> {
        return readMimetPhoneRows({
            playlistId,
            movies,
            series,
            load: (kind, id) =>
                this.dataSource.getCategoryContent?.(playlistId, kind, id) ??
                Promise.resolve([]),
            show: (rows) => {
                if (this.playlistId() === playlistId) this.rows.set(rows);
            },
        });
    }

    private async read(playlistId: string): Promise<MimetCatalogRow[]> {
        const [movieCategories, seriesCategories] = await Promise.all([
            this.dataSource.getAllCategories(playlistId, 'movies'),
            this.dataSource.getAllCategories(playlistId, 'series'),
        ]);
        if (
            !this.runtime.isElectron &&
            !this.allowsCatalogRequest() &&
            this.dataSource.getCategoryContent
        ) {
            void this.forYou.shared(
                playlistId,
                movieCategories,
                seriesCategories
            );
            return this.readOnPhone(
                playlistId,
                movieCategories,
                seriesCategories
            );
        }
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
        // In the background: the rows above never wait for it.
        const catalog = { movieCategories, movies, seriesCategories, series };
        void this.popular
            .match(playlistId, catalog)
            .then(() => this.forYou.match(playlistId, catalog));
        const newest = [
            buildMimetNewestRow('movie', movieCategories, movies),
            buildMimetNewestRow('series', seriesCategories, series),
        ].filter((row): row is MimetCatalogRow => row !== null);
        return [...newest, ...interleaveMimetRows(movieRows, seriesRows)];
    }
}
