import {
    fetchPickFilms,
    filterPickFilms,
    isHiddenCategory,
    PICK_GENRES,
    PopularTitleMatcher,
    shuffled,
    type HiddenContent,
    type PickFilm,
    type PickLength,
} from '@iptvnator/shared/interfaces';
import type { Media, ProviderClient, UserData } from '@iptvnator/tv/util';
import { watchState } from '@iptvnator/tv/util';

export interface PickChoice {
    /** Rotten Tomatoes genre, or empty for any. */
    genre: string;
    /** Lowest critics score, or 0 for any. */
    score: number;
    length: PickLength;
}

export interface PickedFilm {
    film: PickFilm;
    media: Media;
}

/** Without a genre, a few of them stand for all. */
const ANY_GENRE = 4;
const matched = new Map<string, PickedFilm[]>();

/** The genre's films the source has. Kept for the session. */
async function filmsInSource(
    client: ProviderClient,
    sourceId: string,
    genre: string,
    endpoint: string,
    hidden: HiddenContent,
    signal: AbortSignal
): Promise<PickedFilm[]> {
    const key = `${sourceId}:${genre}`;
    const known = matched.get(key);
    if (known) return known;
    const films = await fetchPickFilms(genre, endpoint, (url) =>
        fetch(url, { signal })
    );
    const matcher = new PopularTitleMatcher<PickedFilm>(films);
    await client.eachTitle?.('movie', signal, (name, year, media) =>
        matcher.visit(name, year, (index) => {
            const item = media();
            return item.category &&
                isHiddenCategory(hidden, 'movie', item.category)
                ? undefined
                : { film: films[index], media: item };
        })
    );
    if (signal.aborted) return [];
    const found = matcher.results(films.length);
    matched.set(key, found);
    return found;
}

/** A film started or watched is no suggestion. */
export function isUnwatched(data: UserData, item: Media): boolean {
    const known =
        data.positions[item.id] ??
        data.history.find((p) => p.item.id === item.id);
    return !known || watchState(known) === 'unwatched';
}

/** Unwatched films of the source that fit the choice, in a random order. */
export async function pickFilms(
    client: ProviderClient,
    data: UserData,
    choice: PickChoice,
    endpoint: string,
    hidden: HiddenContent,
    signal: AbortSignal
): Promise<PickedFilm[]> {
    const genres = choice.genre
        ? [choice.genre]
        : shuffled(PICK_GENRES.map((g) => g.id)).slice(0, ANY_GENRE);
    const found = new Map<string, PickedFilm>();
    for (const genre of genres) {
        const films = await filmsInSource(
            client,
            data.activeId,
            genre,
            endpoint,
            hidden,
            signal
        );
        const fits = new Set(
            filterPickFilms(
                films.map((p) => p.film),
                choice.score,
                choice.length
            )
        );
        films.forEach((p) => {
            if (fits.has(p.film) && isUnwatched(data, p.media))
                found.set(p.media.id, p);
        });
    }
    return shuffled(Array.from(found.values()));
}
