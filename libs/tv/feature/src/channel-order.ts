import {
    FAVORITE_CHANNELS,
    identity,
    moveChannel,
    orderChannels,
    providerIdOf,
    type Media,
    type ProviderClient,
    type Source,
} from '@iptvnator/tv/util';

/**
 * Mimet: "★ Favori kanallarım", the viewer's own channel list in their own
 * order. The order lives in localStorage beside (never inside) favorites,
 * so favorite sync and older versions are untouched.
 */
const KEY = 'mimet:channel-order:';
const listeners: (() => void)[] = [];

export function onChannelOrder(listener: () => void) {
    listeners.push(listener);
    return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
    };
}

function write(sourceId: string, ids: string[]) {
    try {
        localStorage.setItem(KEY + sourceId, JSON.stringify(ids));
    } catch {
        return false;
    }
    listeners.slice().forEach((listener) => listener());
    return true;
}

function read(sourceId: string): string[] {
    try {
        const value = JSON.parse(localStorage.getItem(KEY + sourceId) ?? '[]');
        return Array.isArray(value)
            ? value.filter((id): id is string => typeof id === 'string')
            : [];
    } catch {
        return [];
    }
}

export function favoriteChannels(favorites: Media[], sourceId: string) {
    return orderChannels(
        favorites.filter(
            (item) => item.kind === 'live' && item.sourceId === sourceId
        ),
        read(sourceId)
    );
}

/** Moves a favorite channel; returns false when storage refused it. */
export function moveFavoriteChannel(
    favorites: Media[],
    sourceId: string,
    id: string,
    delta: number
) {
    const ids = moveChannel(favoriteChannels(favorites, sourceId), id, delta);
    return write(sourceId, ids);
}

/** Provider ids in the viewer's order, for the shared sync. */
export function savedChannelIds(source: Source): string[] {
    return read(source.id).map((id) => providerIdOf(id));
}

export function saveChannelIds(source: Source, ids: string[]) {
    return write(
        source.id,
        ids.map((id) => identity(source, 'live', id))
    );
}

/**
 * Answers the favorite channel category itself, so catalog paging, the
 * player's channel keys and "Kanallar" work as for any provider category.
 */
export function withFavoriteChannels(
    client: ProviderClient,
    favorites: () => Media[],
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
        if (kind !== 'live' || category !== FAVORITE_CHANNELS)
            return client.catalog(kind, category, page, query, signal, sort);
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const items = favoriteChannels(favorites(), sourceId);
        // No categories: Live TV keeps the ones it already shows.
        return {
            items: page ? [] : items,
            total: items.length,
            page,
            pageSize: Math.max(1, items.length),
            categories: [],
        };
    };
    return new Proxy(client, {
        get(target, property, receiver) {
            if (property === 'catalog') return catalog;
            const value = Reflect.get(target, property, receiver);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
}
