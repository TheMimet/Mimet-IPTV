import {
    readXtreamFilm,
    type XtreamSelectionItem,
} from '@iptvnator/portal/xtream/data-access';
import { toVodSourceCandidate } from '@iptvnator/portal/shared/data-access';
import {
    filmCopiesOf,
    releaseTagYear,
    type VodSourceCandidate,
} from '@iptvnator/shared/interfaces';

interface CopyCategory {
    readonly id?: string | number;
    readonly category_id?: string | number;
    readonly name?: string;
    readonly category_name?: string;
}

export interface PlaylistCopiesRequest {
    readonly playlistId: string;
    readonly playlistName: string;
    readonly contentId: number;
    readonly title: string;
    readonly poster?: string | null;
    readonly year: number | null;
    readonly streams: readonly XtreamSelectionItem[];
    readonly categories: readonly CopyCategory[];
}

const contentIdOf = (item: XtreamSelectionItem) =>
    Number(item.xtream_id ?? item.stream_id ?? item.id);

/**
 * Mimet: the other copies of a film in the playlist on screen. Lists show a
 * film once, so its dubbed, subtitled or 4K copies are reached from here. Read
 * from the loaded catalog, which every build has.
 */
export function findPlaylistCopies(
    request: PlaylistCopiesRequest
): VodSourceCandidate[] {
    const names = new Map(
        request.categories.map((category) => [
            String(category.category_id ?? category.id),
            category.name ?? category.category_name ?? '',
        ])
    );
    const seen = new Set([request.contentId]);
    const copies: VodSourceCandidate[] = [];
    for (const item of filmCopiesOf(request, request.streams, readXtreamFilm)) {
        const xtreamId = contentIdOf(item);
        // One stream can sit in several categories; it is one copy.
        if (!(xtreamId > 0) || seen.has(xtreamId)) continue;
        seen.add(xtreamId);
        const { title, poster } = readXtreamFilm(item);
        const category = names.get(String(item.category_id)) ?? '';
        copies.push({
            ...toVodSourceCandidate({
                playlistId: request.playlistId,
                playlistName: request.playlistName,
                categoryId: Number(item.category_id),
                xtreamId,
                title,
                posterUrl: poster || null,
                matchConfidence: 'exact',
                year: releaseTagYear(title),
                categoryNames: category ? [category] : [],
            }),
            categoryName: category || null,
        });
    }
    return copies;
}

/** This playlist's copies first, then the ones other playlists hold. */
export function withCopies(
    copies: readonly VodSourceCandidate[],
    discovered: readonly VodSourceCandidate[]
): VodSourceCandidate[] {
    const ids = new Set(copies.map((copy) => copy.id));
    return [...copies, ...discovered.filter(({ id }) => !ids.has(id))];
}
