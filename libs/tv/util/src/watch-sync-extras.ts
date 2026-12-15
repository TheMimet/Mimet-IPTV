import {
    favoriteSyncKey,
    parseFavoriteSyncKey,
    type RemoteItem,
    type WatchSyncEntry,
    type WatchSyncFavoriteMeta,
} from '@iptvnator/shared/interfaces';
import { identity, type Media, type Source, type UserData } from './index';

/**
 * Mimet: the TV's "Listem" (favorites) in the shared sync, and titles the
 * phone asks the TV to open. Only Xtream items take part: their ids are the
 * provider's, the same on every device of the account.
 */

const text = (value: unknown) =>
    value === undefined || value === null ? '' : String(value);

function favoriteKind(kind: Media['kind']): 'movie' | 'series' | 'live' | null {
    return kind === 'movie' || kind === 'series' || kind === 'live'
        ? kind
        : null;
}

/** The TV's favorites of these sources: key + what another device needs. */
export function tvFavoriteKeys(
    data: UserData,
    sources: Source[]
): { key: string; favorite: WatchSyncFavoriteMeta }[] {
    const ids: Record<string, true> = {};
    sources.forEach((source) => (ids[source.id] = true));
    const out: Record<string, { key: string; favorite: WatchSyncFavoriteMeta }> =
        {};
    for (const item of data.favorites) {
        const kind = favoriteKind(item.kind);
        if (!kind || !ids[item.sourceId] || !item.providerId) continue;
        const key = favoriteSyncKey(kind, item.providerId);
        const favorite: WatchSyncFavoriteMeta = { kind, title: item.title };
        if (item.poster) favorite.poster = item.poster;
        const ext = text((item.raw || {})['container_extension']);
        if (kind === 'movie' && ext) favorite.ext = ext;
        out[key] = { key, favorite };
    }
    return Object.keys(out).map((key) => out[key]);
}

/** A film, series or channel this TV may never have listed. */
export function tvMediaFor(source: Source, item: RemoteItem): Media | undefined {
    const raw: Record<string, unknown> = { name: item.title };
    if (item.poster) raw['stream_icon'] = item.poster;
    if (item.kind === 'movie' || item.kind === 'live') {
        raw['stream_id'] = item.id;
        if (item.ext) raw['container_extension'] = item.ext;
        return {
            id: identity(source, item.kind, item.id),
            sourceId: source.id,
            providerId: item.id,
            kind: item.kind,
            title: item.title,
            poster: item.poster,
            raw,
        };
    }
    if (item.kind === 'series') {
        raw['series_id'] = item.id;
        if (item.poster) raw['cover'] = item.poster;
        return {
            id: identity(source, 'series', item.id),
            sourceId: source.id,
            providerId: item.id,
            kind: 'series',
            title: item.title,
            poster: item.poster,
            raw,
        };
    }
    if (!item.series || !item.season) return undefined;
    const episodeRaw: Record<string, unknown> = {
        id: item.id,
        season: item.season,
    };
    if (item.ext) episodeRaw['container_extension'] = item.ext;
    if (item.episode) episodeRaw['episode_num'] = item.episode;
    return {
        id: identity(source, 'episode', `${item.series}:${item.season}:${item.id}`),
        sourceId: source.id,
        providerId: item.id,
        kind: 'episode',
        title: item.title,
        poster: item.poster,
        parentId: identity(source, 'series', item.series),
        seriesTitle: item.seriesTitle,
        season: Number(item.season) || undefined,
        episode: item.episode,
        raw: episodeRaw,
    };
}

/**
 * Adds and removes favorites another device changed. A favorite that is
 * already here keeps its richer local copy.
 */
export function applyTvFavorites(
    data: UserData,
    sources: Source[],
    entries: WatchSyncEntry[]
): UserData {
    const source = sources[0];
    if (!source || !entries.length) return data;
    const ids: Record<string, true> = {};
    sources.forEach((s) => (ids[s.id] = true));
    const keyOf = (item: Media) => {
        const kind = favoriteKind(item.kind);
        return kind && ids[item.sourceId] && item.providerId
            ? favoriteSyncKey(kind, item.providerId)
            : '';
    };
    let favorites = data.favorites;
    for (const entry of entries) {
        const parsed = parseFavoriteSyncKey(entry.key);
        if (!parsed) continue;
        const present = favorites.some((item) => keyOf(item) === entry.key);
        if (!entry.watched) {
            if (present)
                favorites = favorites.filter(
                    (item) => keyOf(item) !== entry.key
                );
            continue;
        }
        if (present) continue;
        const media = tvMediaFor(source, {
            kind: parsed.kind,
            id: parsed.id,
            title: (entry.favorite && entry.favorite.title) || '',
            poster: entry.favorite && entry.favorite.poster,
            ext: entry.favorite && entry.favorite.ext,
        });
        if (media) favorites = [...favorites, media];
    }
    return favorites === data.favorites ? data : { ...data, favorites };
}
