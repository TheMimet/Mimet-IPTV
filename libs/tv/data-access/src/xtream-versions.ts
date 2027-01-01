import {
    filmCopiesOf,
    uniqueFilms,
    type FilmCopyFields,
} from '@iptvnator/shared/interfaces';
import { text, type Media } from '@iptvnator/tv/util';
import { categoryChoices } from './xtream-rows';
import { pause } from './background-work';

type Row = Record<string, unknown>;

/** Reading every name closely costs the owner's TV about 0.2 ms each. */
const CLOSE_READ_LIMIT = 2000;
/** Titles looked at before the remote and the screen get a turn. */
const SLICE = 1500;

const readFilm = (raw: Row): FilmCopyFields => ({
    title: text(raw.name ?? raw.title),
    poster: text(raw.stream_icon ?? raw.cover),
});

/**
 * Mimet: each film once, at the place of its first copy. A category is read
 * closely (dubbed, subtitled and 4K copies are one film); in a list of
 * thousands only copies with the very same name are joined.
 */
export function filmsOnce(films: Row[]): Row[] {
    if (films.length <= CLOSE_READ_LIMIT) return uniqueFilms(films, readFilm);
    const seen = new Set<string>();
    return films.filter((raw) => {
        const name = readFilm(raw).title.toLowerCase();
        if (!name) return true;
        if (seen.has(name)) return false;
        seen.add(name);
        return true;
    });
}

/** Every copy of a film among titles already on the TV; one per stream. */
export async function filmVersions(
    item: Media,
    titles: Row[] | undefined,
    categories: unknown,
    signal: AbortSignal
): Promise<{ raw: Row; category?: string }[]> {
    if (item.kind !== 'movie' || !titles) return [];
    const year = Number(/(?:19|20)\d\d/.exec(item.year ?? '')?.[0]) || null;
    const film = { title: item.title, poster: item.poster, year };
    const seen = new Set<string>();
    const names = categoryChoices(categories);
    const found: { raw: Row; category?: string }[] = [];
    for (let at = 0; at < titles.length; at += SLICE) {
        if (at) await pause(signal);
        filmCopiesOf(film, titles.slice(at, at + SLICE), readFilm).forEach(
            (raw) => {
                const id = text(raw.stream_id ?? raw.id);
                if (!id || seen.has(id)) return;
                seen.add(id);
                const at = names.find((c) => c.id === text(raw.category_id));
                found.push({ raw, category: at?.name });
            }
        );
    }
    return found;
}
