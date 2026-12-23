import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { groupFilmCopies, uniqueFilms } from '@iptvnator/shared/interfaces';
import type { ContentType } from '../../xtream-state';
import type { XtreamSelectionItem } from './with-selection.models';

/** Mimet: a film list with each film once, and the copies behind each card. */
export interface XtreamFilmList {
    readonly items: XtreamSelectionItem[];
    /** Provider id of a shown film → every copy of it, itself included. */
    readonly copies: ReadonlyMap<number, readonly XtreamSelectionItem[]>;
}

const NO_COPIES: XtreamFilmList['copies'] = new Map();

export const xtreamFilmId = (item: XtreamSelectionItem): number =>
    Number(item.xtream_id ?? item.stream_id);

export const readXtreamFilm = (item: XtreamSelectionItem) => ({
    title: String(item.title ?? item.name ?? ''),
    poster: String(item['poster_url'] ?? item['stream_icon'] ?? ''),
});

/** Shows each film once, at the place of its first copy; other lists as is. */
export function collapseXtreamFilms(
    content: XtreamSelectionItem[],
    contentType: ContentType
): XtreamFilmList {
    if (contentType !== 'vod') return { items: content, copies: NO_COPIES };
    const items: XtreamSelectionItem[] = [];
    const copies = new Map<number, readonly XtreamSelectionItem[]>();
    for (const group of groupFilmCopies(content, readXtreamFilm)) {
        items.push(group[0]);
        if (group.length > 1) copies.set(xtreamFilmId(group[0]), group);
    }
    return { items, copies };
}

/** Every provider id of the film shown under `id`. */
export const xtreamCopyIds = (
    copies: XtreamFilmList['copies'],
    id: number
): readonly number[] => copies.get(id)?.map(xtreamFilmId) ?? [id];

/** Films per category, counting each film once as the list shows it. */
export function countXtreamFilms(
    streams: readonly XtreamSelectionItem[]
): Map<number, number> {
    const categories = new Map<number, XtreamSelectionItem[]>();
    for (const item of streams) {
        const id = Number(item.category_id);
        if (Number.isNaN(id)) continue;
        const list = categories.get(id);
        if (list) list.push(item);
        else categories.set(id, [item]);
    }
    return new Map(
        [...categories].map(([id, list]) => [
            id,
            uniqueFilms(list, readXtreamFilm).length,
        ])
    );
}

/** The copy watched last, so a film resumes whichever copy was playing. */
export function lastWatchedXtreamCopy(
    copies: readonly XtreamSelectionItem[],
    positions: ReadonlyMap<string, PlaybackPositionData>
): XtreamSelectionItem | null {
    let last: XtreamSelectionItem | null = null;
    let lastAt = '';
    for (const copy of copies) {
        const position = positions.get(`vod_${xtreamFilmId(copy)}`);
        if (!position || !(position.positionSeconds > 0)) continue;
        const at = position.updatedAt ?? '';
        if (last && at <= lastAt) continue;
        last = copy;
        lastAt = at;
    }
    return last;
}
