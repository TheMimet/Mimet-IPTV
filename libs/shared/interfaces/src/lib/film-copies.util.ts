import {
    normalizeTitleKeys,
    titleYearsCompatible,
} from './title-normalization.util';

/**
 * Mimet: one film is often listed several times by the same provider: once
 * dubbed, once subtitled, once in 4K, or simply three times over. Lists show
 * it once; the film's page offers the other copies.
 *
 * Kept apart from `normalizeTitleKeys`, whose output is stored in pins.
 */
export interface FilmCopyFields {
    readonly title: string;
    readonly poster?: string | null;
}

interface FilmKey {
    /** Folded name without tags and release year; empty when unreadable. */
    readonly base: string;
    /** As `base`, with a trailing year kept. */
    readonly exact: string;
    readonly year: number | null;
    /** The year stood in brackets, so it cannot be part of the name. */
    readonly sure: boolean;
}

/** "Türkçe Dublaj", "TR Altyazılı", "TrSub": tags outside brackets. */
const TURKISH_TAGS =
    /(^|[^\p{L}\p{N}])(?:(?:(?:t[uü]rk[cç]e|tr)[\s._-]*)?(?:dublaj(?:l[iıİ])?|alt\s?yaz[iıİ](?:l[iıİ])?)|tr[\s._-]*(?:dub|sub)s?)(?![\p{L}\p{N}])/giu;
const BRACKETED_YEAR = /[([{]\s*(19\d{2}|20\d{2})\s*[)\]}]/;

const KEEP_KEYS = 100000;
const keys = new Map<string, FilmKey>();

function filmKey(title: string): FilmKey {
    const known = keys.get(title);
    if (known) return known;
    const parts = normalizeTitleKeys(title.replace(TURKISH_TAGS, '$1 '));
    const bracketed = Number(BRACKETED_YEAR.exec(title)?.[1]) || null;
    const trailing = parts.trailingYear;
    // "Blade Runner 2049", "Wonder Woman 1984 (2020)": the number is the name.
    const inName =
        trailing !== null &&
        (bracketed !== null
            ? trailing !== bracketed
            : trailing > new Date().getFullYear() + 1);
    const key: FilmKey = {
        base: inName ? parts.exact : parts.base,
        exact: parts.exact,
        year: bracketed ?? (inName ? null : trailing),
        sure: bracketed !== null,
    };
    if (keys.size >= KEEP_KEYS) keys.clear();
    keys.set(title, key);
    return key;
}

/** The file name of a poster: the same artwork may come from several hosts. */
function posterFile(poster: string | null | undefined): string {
    if (!poster) return '';
    const path = poster.split(/[?#]/)[0];
    const file = path.slice(path.lastIndexOf('/') + 1);
    return file.length > 8 ? file : '';
}

/** "vahsi orman" and "vahsi orman wildwood": one name holds the other. */
function nameWithin(a: string, b: string): boolean {
    return ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `);
}

/**
 * The items film by film: each group holds the copies of one film, and both
 * groups and copies keep the order of `items`. Films that only share a name
 * stay apart: a different release year always separates them, and a copy
 * without a year joins only when the name belongs to a single film.
 */
export function groupFilmCopies<T>(
    items: readonly T[],
    read: (item: T) => FilmCopyFields
): T[][] {
    /** Positions in `items`, one list per film. */
    const groups: number[][] = [];
    /** Name → bracketed release year → film. */
    const dated = new Map<string, Map<number, number[]>>();
    /** Artwork and year → the films showing it. */
    const posters = new Map<string, { base: string; group: number[] }[]>();
    /** Films known only by a name, or a name and a year that may be part of it. */
    const undated = new Map<string, number[]>();
    const later: { key: FilmKey; at: number }[] = [];
    const start = (at: number): number[] => {
        const group = [at];
        groups.push(group);
        return group;
    };

    items.forEach((item, at) => {
        const { title, poster } = read(item);
        const key = filmKey(title);
        if (!key.base) {
            start(at);
            return;
        }
        if (!key.sure || key.year === null) {
            later.push({ key, at });
            return;
        }
        let years = dated.get(key.base);
        if (!years) dated.set(key.base, (years = new Map()));
        const file = posterFile(poster);
        const artwork = file ? `${file}|${key.year}` : '';
        const showing = posters.get(artwork) ?? [];
        // A dubbed copy may carry only the Turkish name, but the same poster.
        let group =
            years.get(key.year) ??
            showing.find(({ base }) => nameWithin(base, key.base))?.group;
        if (group) group.push(at);
        else group = start(at);
        years.set(key.year, group);
        if (artwork && !showing.some(({ base }) => base === key.base))
            posters.set(artwork, [...showing, { base: key.base, group }]);
    });

    for (const { key, at } of later) {
        // "Wonder Woman 1984" beside "Wonder Woman 1984 (2020)".
        const isName = key.year !== null && dated.has(key.exact);
        const base = isName ? key.exact : key.base;
        const year = isName ? null : key.year;
        const films = new Set(dated.get(base)?.values());
        const slot = `${base}|${year ?? ''}`;
        const group =
            (year !== null
                ? dated.get(base)?.get(year)
                : films.size === 1
                  ? [...films][0]
                  : undefined) ?? undated.get(slot);
        if (group) group.push(at);
        else undated.set(slot, start(at));
    }

    for (const group of groups) group.sort((a, b) => a - b);
    return groups
        .sort((a, b) => a[0] - b[0])
        .map((group) => group.map((at) => items[at]));
}

/** Each film once, by its first copy. */
export function uniqueFilms<T>(
    items: readonly T[],
    read: (item: T) => FilmCopyFields
): T[] {
    return groupFilmCopies(items, read).map(([first]) => first);
}

/** A word every copy of the name must contain as written, to skip the rest. */
function plainWord(title: string): string {
    const { base } = filmKey(title);
    const words = title
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        // "i" is written several ways in Turkish capitals.
        .filter((word) => /^[a-hj-z0-9]{3,}$/.test(word))
        .filter((word) => base.split(' ').includes(word));
    return words.sort((a, b) => b.length - a.length)[0] ?? '';
}

/**
 * Every copy of one film in a list, the film itself included. Looser than
 * {@link groupFilmCopies}, so no copy a list left out is missing here: years
 * may differ by one and an unknown year never rules a copy out.
 */
export function filmCopiesOf<T>(
    film: FilmCopyFields & { readonly year?: number | null },
    items: readonly T[],
    read: (item: T) => FilmCopyFields
): T[] {
    const wanted = filmKey(film.title);
    if (!wanted.base) return [];
    const year = wanted.year ?? film.year ?? null;
    const file = posterFile(film.poster);
    const word = plainWord(film.title);
    return items.filter((item) => {
        const { title, poster } = read(item);
        const sameArtwork = !!file && posterFile(poster) === file;
        if (word && !sameArtwork && !title.toLowerCase().includes(word))
            return false;
        const key = filmKey(title);
        if (!key.base) return false;
        if (sameArtwork && nameWithin(key.base, wanted.base))
            return titleYearsCompatible(key.year, year);
        if (key.exact === wanted.exact)
            return (
                !(key.sure || wanted.sure) ||
                titleYearsCompatible(
                    key.sure ? key.year : null,
                    wanted.sure ? wanted.year : (film.year ?? null)
                )
            );
        return (
            key.base === wanted.base &&
            // A bare trailing year may be the name of another film.
            (key.year !== null && year !== null
                ? titleYearsCompatible(key.year, year)
                : (key.sure || key.year === null) &&
                  (wanted.sure || wanted.year === null))
        );
    });
}
