/**
 * Mimet "Ne izlesem?": films of a genre with their Rotten Tomatoes score and
 * length, read through the project's own service (baglan.mimet.uk/api/pick),
 * and the choice among them. The apps keep only what their own source has.
 * No DOM types here: web-backend compiles this lib.
 */
import type { CriticScoresFetch, CriticScoresStorage } from './critic-scores';
import { PHONE_LINK_PAGE } from './phone-link';

export const PICK_ENDPOINT = `${PHONE_LINK_PAGE}/api/pick`;
const ENDPOINT_KEY = 'mimet:pick-endpoint';
const KEEP_MS = 6 * 60 * 60 * 1000;

/** Rotten Tomatoes genre names with their Turkish and English labels. */
export const PICK_GENRES: readonly { id: string; tr: string; en: string }[] = [
    { id: 'action', tr: 'Aksiyon', en: 'Action' },
    { id: 'comedy', tr: 'Komedi', en: 'Comedy' },
    { id: 'drama', tr: 'Dram', en: 'Drama' },
    { id: 'mystery_and_thriller', tr: 'Gerilim', en: 'Thriller' },
    { id: 'sci_fi', tr: 'Bilim kurgu', en: 'Sci-fi' },
    { id: 'horror', tr: 'Korku', en: 'Horror' },
    { id: 'crime', tr: 'Suç', en: 'Crime' },
    { id: 'romance', tr: 'Romantik', en: 'Romance' },
    { id: 'adventure', tr: 'Macera', en: 'Adventure' },
    { id: 'fantasy', tr: 'Fantastik', en: 'Fantasy' },
    { id: 'animation', tr: 'Animasyon', en: 'Animation' },
    { id: 'kids_and_family', tr: 'Aile', en: 'Family' },
    { id: 'history', tr: 'Tarih', en: 'History' },
    { id: 'war', tr: 'Savaş', en: 'War' },
    { id: 'western', tr: 'Kovboy', en: 'Western' },
    { id: 'documentary', tr: 'Belgesel', en: 'Documentary' },
];

export type PickLength = 'any' | 'short' | 'medium' | 'long';
export const PICK_LENGTHS: readonly { id: PickLength; tr: string; en: string }[] =
    [
        { id: 'any', tr: 'Süre farketmez', en: 'Any length' },
        { id: 'short', tr: '100 dakikadan kısa', en: 'Under 100 min' },
        { id: 'medium', tr: '100–130 dakika', en: '100–130 min' },
        { id: 'long', tr: '130 dakikadan uzun', en: 'Over 130 min' },
    ];
/** Lowest critics score to offer; the service lists only fresh films (60+). */
export const PICK_SCORES: readonly number[] = [60, 75, 85, 95];

export interface PickFilm {
    titles: string[];
    year?: number;
    critics: number;
    minutes?: number;
}

export function pickEndpoint(
    storage?: CriticScoresStorage | null,
    automated?: boolean
): string | null {
    let custom: string | null = null;
    try {
        custom = storage?.getItem(ENDPOINT_KEY) || null;
    } catch {
        custom = null;
    }
    // Automated browsers stay off the real service unless pointed at one.
    return custom || (automated ? null : PICK_ENDPOINT);
}

export function parsePickFilms(body: unknown): PickFilm[] {
    const list =
        body && typeof body === 'object'
            ? (body as Record<string, unknown>)['films']
            : null;
    if (!Array.isArray(list)) return [];
    const films: PickFilm[] = [];
    for (const entry of list as Record<string, unknown>[]) {
        const titles = Array.isArray(entry?.['titles'])
            ? (entry['titles'] as unknown[]).filter(
                  (t): t is string => typeof t === 'string' && !!t.trim()
              )
            : [];
        const critics = entry?.['critics'];
        if (!titles.length || typeof critics !== 'number') continue;
        const film: PickFilm = { titles, critics };
        if (typeof entry['year'] === 'number') film.year = entry['year'];
        if (typeof entry['minutes'] === 'number')
            film.minutes = entry['minutes'];
        films.push(film);
    }
    return films;
}

const kept = new Map<string, { at: number; films: PickFilm[] }>();

/** Rejects when the service cannot be read. */
export async function fetchPickFilms(
    genre: string,
    endpoint: string,
    fetchFn: CriticScoresFetch,
    now = Date.now()
): Promise<PickFilm[]> {
    const key = `${endpoint}?genre=${encodeURIComponent(genre)}`;
    const known = kept.get(key);
    if (known && now - known.at < KEEP_MS) return known.films;
    const reply = await fetchFn(key);
    const films = reply.ok ? parsePickFilms(await reply.json()) : [];
    if (!films.length) throw new Error('No film list');
    kept.set(key, { at: now, films });
    return films;
}

/** A film without a known length only fits "any length". */
export function filterPickFilms(
    films: readonly PickFilm[],
    minScore: number,
    length: PickLength
): PickFilm[] {
    return films.filter((film) => {
        if (film.critics < minScore) return false;
        if (length === 'any') return true;
        const m = film.minutes;
        if (!m) return false;
        return length === 'short'
            ? m < 100
            : length === 'medium'
              ? m >= 100 && m <= 130
              : m > 130;
    });
}

/** The same items in a random order. */
export function shuffled<T>(
    items: readonly T[],
    random: () => number = Math.random
): T[] {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        const item = out[i];
        out[i] = out[j];
        out[j] = item;
    }
    return out;
}
