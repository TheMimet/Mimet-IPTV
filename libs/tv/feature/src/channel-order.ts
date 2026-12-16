import {
    FAVORITE_CHANNELS,
    moveChannel,
    orderChannels,
    type Media,
    type ProviderClient,
} from '@iptvnator/tv/util';

/**
 * Mimet: "★ Favori kanallarım", the viewer's own channel list in their own
 * order. The order lives in localStorage beside (never inside) favorites,
 * so favorite sync and older versions are untouched.
 */
const KEY = 'mimet:channel-order:';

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
    try {
        localStorage.setItem(KEY + sourceId, JSON.stringify(ids));
        return true;
    } catch {
        return false;
    }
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
