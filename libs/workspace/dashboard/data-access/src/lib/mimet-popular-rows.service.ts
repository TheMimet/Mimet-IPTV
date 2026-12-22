import { Injectable, signal } from '@angular/core';
import {
    fetchPopularTitles,
    PopularTitleMatcher,
    popularTitlesOverride,
    type PopularTitle,
    type PopularTitles,
} from '@iptvnator/shared/interfaces';
import type {
    XtreamCategoryFromDb,
    XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import {
    MIMET_ROW_ITEM_LIMIT,
    toMimetRowItem,
    type MimetCatalogRow,
} from './mimet-catalog-row.util';

const MIN_ROW_SIZE = 3;
/** Titles compared before the screen gets a turn. */
const CHUNK = 2000;

export interface MimetPopularCatalog {
    readonly movieCategories: readonly XtreamCategoryFromDb[];
    readonly movies: readonly XtreamContentItem[];
    readonly seriesCategories: readonly XtreamCategoryFromDb[];
    readonly series: readonly XtreamContentItem[];
}

/** The popular titles a source has in its visible categories, as one row. */
export async function buildMimetPopularRow(
    kind: 'movie' | 'series',
    popular: readonly PopularTitle[],
    categories: readonly XtreamCategoryFromDb[],
    content: readonly XtreamContentItem[]
): Promise<MimetCatalogRow | null> {
    if (popular.length === 0) return null;
    const visible = new Set(
        categories
            .filter((category) => !category.hidden && !category.locked)
            .map((category) => String(category.id))
    );
    const matcher = new PopularTitleMatcher<XtreamContentItem>(popular);
    for (let index = 0; index < content.length; index++) {
        if (index > 0 && index % CHUNK === 0)
            await new Promise((done) => setTimeout(done, 0));
        const item = content[index];
        matcher.visit(item.title ?? '', item.release_year, () =>
            visible.has(String(item.category_id)) ? item : undefined
        );
    }
    const items = matcher.results(MIMET_ROW_ITEM_LIMIT).map(toMimetRowItem);
    return items.length >= MIN_ROW_SIZE
        ? { key: `popular:${kind}`, kind, title: '', newest: false, items }
        : null;
}

/**
 * Films and series popular on Rotten Tomatoes that the source has, for the
 * Mimet start screen. Matched in the catalog the category rows just read,
 * so it costs no database or provider request of its own.
 */
@Injectable({ providedIn: 'root' })
export class MimetPopularRowsService {
    private readonly byPlaylist = signal<
        ReadonlyMap<string, readonly MimetCatalogRow[]>
    >(new Map());

    rows(playlistId: string | null): readonly MimetCatalogRow[] {
        return (playlistId && this.byPlaylist().get(playlistId)) || [];
    }

    /** Never rejects: without the list the start screen simply has no row. */
    async match(
        playlistId: string,
        catalog: MimetPopularCatalog
    ): Promise<void> {
        try {
            const popular = await this.popular();
            if (!popular) return;
            const rows = [
                await buildMimetPopularRow(
                    'movie',
                    popular.movies,
                    catalog.movieCategories,
                    catalog.movies
                ),
                await buildMimetPopularRow(
                    'series',
                    popular.series,
                    catalog.seriesCategories,
                    catalog.series
                ),
            ].filter((row): row is MimetCatalogRow => row !== null);
            this.byPlaylist.update((all) => new Map(all).set(playlistId, rows));
        } catch (error) {
            console.warn('[MimetHome] Popular rows unavailable', error);
        }
    }

    private async popular(): Promise<PopularTitles | null> {
        let storage: Storage | null = null;
        try {
            storage = window.localStorage;
        } catch {
            /* no storage: the list is simply not kept */
        }
        // Automated browsers stay off the real service unless pointed at one.
        if (navigator.webdriver && !popularTitlesOverride(storage)) return null;
        return fetchPopularTitles((url) => fetch(url), storage);
    }
}
