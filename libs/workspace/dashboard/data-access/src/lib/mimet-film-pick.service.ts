import { Injectable, inject } from '@angular/core';
import {
    XTREAM_DATA_SOURCE,
    type XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import {
    fetchPickFilms,
    filterPickFilms,
    PICK_GENRES,
    pickEndpoint,
    PopularTitleMatcher,
    shuffled,
    type PickFilm,
    type PickLength,
} from '@iptvnator/shared/interfaces';
import {
    eachInTurns,
    MimetSourceCatalogService,
} from './mimet-source-catalog.service';

export interface MimetPickChoice {
    /** Rotten Tomatoes genre, or empty for any. */
    readonly genre: string;
    /** Lowest critics score, or 0 for any. */
    readonly score: number;
    readonly length: PickLength;
}

export interface MimetPickedFilm {
    readonly film: PickFilm;
    readonly item: XtreamContentItem;
}

/** Without a genre, a few of them stand for all. */
const ANY_GENRE = 4;
/** A film opened by mistake is still unwatched. */
const STARTED_SECONDS = 60;

/**
 * Mimet "Ne izlesem?": unwatched films of the source that fit a genre, a
 * Rotten Tomatoes score and a length.
 */
@Injectable({ providedIn: 'root' })
export class MimetFilmPickService {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly catalog = inject(MimetSourceCatalogService);
    /** The genre's films a source has, kept for the session. */
    private readonly matched = new Map<string, MimetPickedFilm[]>();

    /** The fitting films in a random order. */
    async pick(
        playlistId: string,
        choice: MimetPickChoice,
        signal: AbortSignal
    ): Promise<MimetPickedFilm[]> {
        const genres = choice.genre
            ? [choice.genre]
            : shuffled(PICK_GENRES.map((genre) => genre.id)).slice(
                  0,
                  ANY_GENRE
              );
        const started = await this.startedFilms(playlistId);
        const found = new Map<number, MimetPickedFilm>();
        for (const genre of genres) {
            const films = await this.inSource(playlistId, genre, signal);
            const fits = new Set(
                filterPickFilms(
                    films.map((picked) => picked.film),
                    choice.score,
                    choice.length
                )
            );
            for (const picked of films)
                if (
                    fits.has(picked.film) &&
                    !started.has(picked.item.xtream_id)
                )
                    found.set(picked.item.xtream_id, picked);
        }
        return shuffled([...found.values()]);
    }

    private async startedFilms(playlistId: string): Promise<Set<number>> {
        const rows = await this.dataSource.getAllPlaybackPositions(playlistId);
        return new Set(
            rows
                .filter(
                    (row) =>
                        row.contentType === 'vod' &&
                        (row.watched || row.positionSeconds >= STARTED_SECONDS)
                )
                .map((row) => row.contentXtreamId)
        );
    }

    private async inSource(
        playlistId: string,
        genre: string,
        signal: AbortSignal
    ): Promise<MimetPickedFilm[]> {
        const key = `${playlistId}:${genre}`;
        const known = this.matched.get(key);
        if (known) return known;
        const endpoint = pickEndpoint(window.localStorage, navigator.webdriver);
        if (!endpoint) return [];
        const [films, items] = await Promise.all([
            fetchPickFilms(genre, endpoint, (url) => fetch(url, { signal })),
            this.catalog.items(playlistId, 'movie'),
        ]);
        const matcher = new PopularTitleMatcher<MimetPickedFilm>(films);
        await eachInTurns(
            items,
            (item) =>
                matcher.visit(
                    item.title ?? item.name ?? '',
                    item.release_year,
                    (index) => ({ film: films[index], item })
                ),
            signal
        );
        signal.throwIfAborted();
        const found = matcher.results(films.length);
        // An empty catalog may still be importing: look again next time.
        if (items.length > 0) this.matched.set(key, found);
        return found;
    }
}
