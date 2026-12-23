import type { XtreamContentItem } from '@iptvnator/portal/xtream/data-access';
import { uniqueFilms } from '@iptvnator/shared/interfaces';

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

export function addedSeconds(value: string | null | undefined): number {
    const seconds = Number(value);
    return Number.isFinite(seconds) ? seconds : 0;
}

/** Providers list a film up to a dozen times; look this far for a full row. */
const COPIES_LOOKED_THROUGH = 20;

/** The newest titles of a row; copies of one film take one place. */
export function newestRowItems(
    kind: 'movie' | 'series',
    content: readonly XtreamContentItem[]
): MimetCatalogRowItem[] {
    const newest = [...content]
        .sort((a, b) => addedSeconds(b.added) - addedSeconds(a.added))
        .slice(0, MIMET_ROW_ITEM_LIMIT * COPIES_LOOKED_THROUGH);
    const shown =
        kind === 'movie'
            ? uniqueFilms(newest, (item) => ({
                  title: item.title,
                  poster: item.poster_url,
              }))
            : newest;
    return shown.slice(0, MIMET_ROW_ITEM_LIMIT).map(toMimetRowItem);
}

export function toMimetRowItem(item: XtreamContentItem): MimetCatalogRowItem {
    return {
        xtreamId: item.xtream_id,
        categoryId: item.category_id,
        title: item.title,
        posterUrl: item.poster_url || null,
        rating: item.rating || null,
        addedAt: addedSeconds(item.added),
    };
}
