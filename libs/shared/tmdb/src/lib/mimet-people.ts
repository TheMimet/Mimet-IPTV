/** Mimet: actors and directors for a typed name, shown above search results. */
import type { TmdbApiClient } from './tmdb-api-client';
import { tmdbProfileUrl } from './tmdb-config';

export interface FoundPerson {
    id: number;
    name: string;
    photo: string | null;
    /** A few titles the person is known for, to tell namesakes apart. */
    knownFor: string;
}

export const PEOPLE_MIN_LENGTH = 3;
const MAX_PEOPLE = 6;
const KEPT_ANSWERS = 30;
const kept = new Map<string, FoundPerson[]>();

/** Accents do not count: "penelope" finds Penélope, "yilmaz" finds Yılmaz. */
const words = (text: string) =>
    text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/ı/g, 'i')
        .split(/[\s.'’-]+/)
        .filter(Boolean);

/**
 * True when every typed word starts a word of the name. TMDB also answers
 * with loose matches, which would only be noise above a title search.
 */
export function nameFits(name: string, query: string): boolean {
    const parts = words(name);
    const typed = words(query);
    return (
        typed.length > 0 &&
        typed.every((word) => parts.some((part) => part.startsWith(word)))
    );
}

const answerKey = (query: string, language: string) =>
    `${language}:${words(query).join(' ')}`;

/** The answer already known for this name, without a request. */
export function knownPeople(
    query: string,
    language: string
): FoundPerson[] | undefined {
    return kept.get(answerKey(query, language));
}

/** The best known people of this name; rejects when TMDB cannot be read. */
export async function searchPeople(
    api: Pick<TmdbApiClient, 'searchPerson'>,
    query: string,
    language: string,
    apiKey: string
): Promise<FoundPerson[]> {
    const known = knownPeople(query, language);
    if (known) return known;
    const rows = await api.searchPerson(query.trim(), language, apiKey);
    const people = rows
        .filter(
            (row) =>
                row.id > 0 &&
                !!row.name &&
                // Without a single title there is nothing to open.
                !!row.known_for?.length &&
                (nameFits(row.name, query) ||
                    nameFits(row.original_name ?? '', query))
        )
        .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
        .slice(0, MAX_PEOPLE)
        .map((row) => ({
            id: row.id,
            name: row.name ?? '',
            photo: tmdbProfileUrl(row.profile_path),
            knownFor: (row.known_for ?? [])
                .map((title) => title.title ?? title.name ?? '')
                .filter(Boolean)
                .slice(0, 2)
                .join(', '),
        }));
    if (kept.size >= KEPT_ANSWERS) kept.clear();
    kept.set(answerKey(query, language), people);
    return people;
}
