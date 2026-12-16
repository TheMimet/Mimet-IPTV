import {
    hiddenCount,
    isHiddenCategory,
    isHiddenChannel,
    readHidden,
    withHiddenCategory,
    withHiddenChannel,
    writeHidden,
    type HiddenContent,
    type HiddenKind,
} from '@iptvnator/shared/interfaces';
import type { Media, ProviderClient } from '@iptvnator/tv/util';

/**
 * Mimet: categories and channels the viewer hid never reach the lists.
 * Kept per source in localStorage (`mimet:hidden:<source id>`) and shared
 * with the PC and phone through the watch sync (use-watch-sync).
 */
const NAMES = 'mimet:hidden-names:';
const listeners: (() => void)[] = [];

export function hiddenOf(sourceId: string): HiddenContent {
    return readHidden(window.localStorage, sourceId);
}

export function onHiddenChange(listener: () => void) {
    listeners.push(listener);
    return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
    };
}

function changed() {
    listeners.slice().forEach((listener) => listener());
}

/** Saves and tells the lists; false when TV storage refused it. */
export function saveHidden(sourceId: string, hidden: HiddenContent): boolean {
    const ok = writeHidden(window.localStorage, sourceId, hidden);
    if (ok) changed();
    return ok;
}

/** Channel names, so Settings can list hidden channels without the provider. */
export function hiddenChannelNames(sourceId: string): Record<string, string> {
    try {
        const value = JSON.parse(window.localStorage.getItem(NAMES + sourceId) || '{}');
        return value && typeof value === 'object' ? value : {};
    } catch {
        return {};
    }
}

export function hideChannel(item: Media, hide: boolean): boolean {
    const id = item.providerId || '';
    if (!id) return false;
    if (hide) {
        const names = hiddenChannelNames(item.sourceId);
        names[id] = item.title;
        try {
            window.localStorage.setItem(NAMES + item.sourceId, JSON.stringify(names));
        } catch {
            // The list still hides it; Settings shows the number instead.
        }
    }
    return saveHidden(
        item.sourceId,
        withHiddenChannel(hiddenOf(item.sourceId), id, hide)
    );
}

export function hideCategory(
    sourceId: string,
    kind: HiddenKind,
    id: string,
    hide: boolean
): boolean {
    return saveHidden(
        sourceId,
        withHiddenCategory(hiddenOf(sourceId), kind, id, hide)
    );
}

export function hiddenTotal(sourceId: string) {
    return hiddenCount(hiddenOf(sourceId));
}

function visible(hidden: HiddenContent, kind: string, item: Media) {
    if (item.category && isHiddenCategory(hidden, kind, item.category))
        return false;
    return !(kind === 'live' && isHiddenChannel(hidden, item.providerId));
}

/**
 * Leaves hidden categories out of every category list and their titles
 * (and hidden channels) out of every page. Paging keeps the provider's
 * totals, so a page may simply show fewer items.
 */
export function withHiddenContent(
    client: ProviderClient,
    sourceId: string
): ProviderClient {
    const catalog: ProviderClient['catalog'] = async (
        kind,
        category,
        page,
        query,
        signal,
        sort
    ) => {
        const hidden = hiddenOf(sourceId);
        if (!hiddenCount(hidden))
            return client.catalog(kind, category, page, query, signal, sort);
        // Without the whole list the provider opens its first category:
        // make that the first one still shown.
        if (
            !category &&
            !query &&
            kind !== 'live' &&
            client.categoryList &&
            client.listReady?.(kind) === false
        ) {
            const first = (await client.categoryList(kind, signal)).find(
                (c) => !isHiddenCategory(hidden, kind, c.id)
            );
            if (first) category = first.id;
        }
        const result = await client.catalog(
            kind,
            category,
            page,
            query,
            signal,
            sort
        );
        return {
            ...result,
            pageSize: result.pageSize || 60,
            items: result.items.filter((item) => visible(hidden, kind, item)),
            categories: result.categories.filter(
                (c) => !isHiddenCategory(hidden, kind, c.id)
            ),
        };
    };
    const categoryList: ProviderClient['categoryList'] = client.categoryList
        ? async (kind, signal) =>
              (await client.categoryList!(kind, signal)).filter(
                  (c) => !isHiddenCategory(hiddenOf(sourceId), kind, c.id)
              )
        : undefined;
    return new Proxy(client, {
        get(target, property, receiver) {
            if (property === 'catalog') return catalog;
            if (property === 'categoryList') return categoryList;
            if (property === 'allCategories')
                return client.categoryList
                    ? client.categoryList.bind(client)
                    : undefined;
            const value = Reflect.get(target, property, receiver);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
}

/** Every category of a kind, hidden ones included (Settings). */
export async function allCategories(
    client: ProviderClient,
    kind: HiddenKind,
    signal: AbortSignal
): Promise<{ id: string; name: string }[]> {
    const direct = (
        client as unknown as {
            allCategories?: ProviderClient['categoryList'];
        }
    ).allCategories;
    if (direct) return direct(kind, signal);
    const result = await client.catalog(kind, '', 0, '', signal);
    return result.categories;
}
