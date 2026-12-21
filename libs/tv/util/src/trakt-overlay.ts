import type { TraktIndex, TraktLookup } from '@iptvnator/shared/interfaces';
import type { Media, Progress, UserData } from './index';
import { watchState } from './watch-state';

/**
 * Mimet: what was watched on Trakt, laid over the TV's own positions.
 * Nothing is saved: un-ticking a title on Trakt takes it off again, and a
 * title played or marked here wins over Trakt once it is newer.
 */
let lists: Record<string, TraktIndex> = {};

/** The current Trakt list per source id (set by the Trakt hook). */
export function setTraktLists(next: Record<string, TraktIndex>) {
    lists = next;
}

function tmdbOf(item: Media | undefined): unknown {
    if (!item) return undefined;
    const raw = item.raw || {};
    const details =
        (raw['details'] as { info?: Record<string, unknown> }) || {};
    return (
        item.metadata?.tmdbId ||
        raw['tmdb_id'] ||
        raw['tmdb'] ||
        (details.info && (details.info['tmdb_id'] || details.info['tmdb']))
    );
}

function lookup(item: Media): TraktLookup {
    const raw = item.raw || {};
    return {
        tmdb: tmdbOf(item),
        titles: [item.title, raw['o_name'], raw['original_name'], raw['name']],
        year: item.year || item.metadata?.year,
    };
}

function seriesLookup(episode: Media): TraktLookup {
    const parent = episode.parentSeries;
    const raw = (parent && parent.raw) || {};
    return {
        tmdb: tmdbOf(parent),
        titles: [
            episode.seriesTitle,
            parent && parent.title,
            raw['o_name'],
            raw['original_name'],
        ],
        year: episode.seriesYear || (parent && parent.year),
    };
}

/** When Trakt says this film or episode was watched (device clock), or null. */
export function traktWatchedAt(item: Media): number | null {
    const list = lists[item.sourceId];
    if (!list) return null;
    if (item.kind === 'movie') return list.movie(lookup(item));
    if (item.kind === 'episode' && item.season !== undefined)
        return list.episode(seriesLookup(item), item.season, item.episode);
    return null;
}

/**
 * The position screens show for a title: the TV's own, unless Trakt says
 * it was watched and nothing here says otherwise more recently.
 */
export function positionOf(data: UserData, item: Media): Progress | undefined {
    const own = data.positions[item.id];
    if (own && watchState(own) !== 'unwatched') return own;
    const at = traktWatchedAt(item);
    if (at === null) return own;
    // Marked unwatched (or reset) here after Trakt's play: the TV wins.
    if (own && (own.revision || own.reset) && own.updated >= at) return own;
    return {
        item: own?.item ?? item,
        seconds: own?.seconds ?? 0,
        duration: own?.duration ?? 0,
        updated: at,
        watched: true,
        revision: own?.revision,
    };
}
