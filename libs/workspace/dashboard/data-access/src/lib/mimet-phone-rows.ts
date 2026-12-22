import type {
    XtreamCategoryFromDb,
    XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import {
    addedSeconds,
    MIMET_ROW_ITEM_LIMIT,
    toMimetRowItem,
    type MimetCatalogRow,
    type MimetCatalogRowItem,
} from './mimet-catalog-row.util';

/**
 * Mimet: poster rows on the phone's start screen. The whole catalog is far
 * too heavy for a phone, so only the first few categories are asked for,
 * one after the other, and kept for some hours.
 */
export const PHONE_ROWS_PER_KIND = 4;
/** Empty or thin categories are passed over, but not forever. */
const TRIES_PER_KIND = 7;
const MIN_ROW_SIZE = 4;
const KEEP_MS = 6 * 60 * 60_000;
const STORAGE_KEY = 'mimet:phone-rows:';

type Kind = 'movie' | 'series';

interface StoredRow {
    readonly at: number;
    readonly items: readonly MimetCatalogRowItem[];
}

export interface MimetPhoneRowsRequest {
    readonly playlistId: string;
    readonly movies: readonly XtreamCategoryFromDb[];
    readonly series: readonly XtreamCategoryFromDb[];
    readonly load: (kind: Kind, id: number) => Promise<XtreamContentItem[]>;
    /** Called as rows arrive, so the first ones show at once. */
    readonly show: (rows: MimetCatalogRow[]) => void;
    readonly storage?: Storage | null;
    readonly now?: number;
}

/** A poster as wide as a phone card needs; TMDB serves several sizes. */
export function phonePoster(url: string | null): string | null {
    return (
        url?.replace(
            /(image\.tmdb\.org\/t\/p\/)(?:original|w\d+(?:_and_h\d+[^/]*)?)\//,
            '$1w342/'
        ) ?? null
    );
}

function phoneStorage(): Storage | null {
    try {
        return window.localStorage;
    } catch {
        return null;
    }
}

function readStored(
    storage: Storage | null,
    key: string
): Record<string, StoredRow> {
    try {
        const value = JSON.parse(storage?.getItem(key) ?? '{}');
        return value && typeof value === 'object' ? value : {};
    } catch {
        return {};
    }
}

/** Movie and series rows in turn; an unreachable provider ends it early. */
export async function readMimetPhoneRows(
    request: MimetPhoneRowsRequest
): Promise<MimetCatalogRow[]> {
    const storage =
        request.storage === undefined ? phoneStorage() : request.storage;
    const now = request.now ?? Date.now();
    const key = STORAGE_KEY + request.playlistId;
    const stored = readStored(storage, key);
    const kept: Record<string, StoredRow> = {};
    const rows: MimetCatalogRow[] = [];
    const visible = (list: readonly XtreamCategoryFromDb[]) =>
        list
            .filter((category) => !category.hidden && !category.locked)
            .slice(0, TRIES_PER_KIND);
    const queues = {
        movie: visible(request.movies),
        series: visible(request.series),
    };
    let failed = false;

    const next = async (kind: Kind): Promise<void> => {
        while (queues[kind].length > 0) {
            const category = queues[kind].shift() as XtreamCategoryFromDb;
            const id = `${kind}:${category.id}`;
            const old = stored[id];
            let row: StoredRow | undefined =
                old && Array.isArray(old.items) ? old : undefined;
            if (!failed && (!row || now - row.at > KEEP_MS)) {
                try {
                    const content = await request.load(kind, category.id);
                    row = { at: now, items: phoneItems(content) };
                } catch {
                    // Yesterday's rows are better than none.
                    failed = true;
                }
            }
            if (!row) continue;
            kept[id] = row;
            if (row.items.length < MIN_ROW_SIZE) continue;
            rows.push({
                key: id,
                kind,
                title: category.name,
                newest: false,
                items: row.items,
            });
            request.show([...rows]);
            return;
        }
    };
    for (let turn = 0; turn < PHONE_ROWS_PER_KIND; turn++) {
        await next('movie');
        await next('series');
    }
    try {
        storage?.setItem(key, JSON.stringify(kept));
    } catch {
        // Full storage: the rows are asked again next time.
    }
    if (failed && rows.length === 0) throw new Error('No rows');
    return rows;
}

function phoneItems(
    content: readonly XtreamContentItem[]
): MimetCatalogRowItem[] {
    return [...content]
        .sort((a, b) => addedSeconds(b.added) - addedSeconds(a.added))
        .slice(0, MIMET_ROW_ITEM_LIMIT)
        .map(toMimetRowItem)
        .map((item) => ({ ...item, posterUrl: phonePoster(item.posterUrl) }));
}
