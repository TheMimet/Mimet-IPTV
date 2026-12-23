import { useEffect, useState } from 'preact/hooks';
import {
    knownPeople,
    PEOPLE_MIN_LENGTH,
    searchPeople,
    TmdbApiClient,
    toTmdbLanguage,
    type FoundPerson,
} from '@iptvnator/shared/tmdb';
import { HorizontalRail } from '@iptvnator/tv/ui';
import { PersonAvatar } from './person-avatar';
import type { TvModel } from './use-tv';

/** Typing with the remote is slow: ask once the letters stop coming. */
const TYPING_PAUSE_MS = 600;

/** The people of the typed name; none while the search is for channels. */
export function useSearchPeople(tv: TvModel): FoundPerson[] {
    const query = tv.route.kind === 'live' ? '' : tv.route.query;
    const { tmdb } = tv.data;
    const key = tmdb.enabled ? tmdb.apiKey.trim() : '';
    const language = toTmdbLanguage(tmdb.language || 'tr');
    const name = query.trim();
    const wanted = !!key && name.length >= PEOPLE_MIN_LENGTH;
    const [, setRevision] = useState(0);
    // Read at once, so Back finds the row and its focus where they were.
    const known = wanted ? knownPeople(name, language) : undefined;
    const missing = wanted && !known;
    useEffect(() => {
        if (!missing) return;
        const abort = new AbortController();
        const timer = setTimeout(() => {
            searchPeople(new TmdbApiClient(abort.signal), name, language, key)
                .then(() => {
                    if (!abort.signal.aborted) setRevision((n) => n + 1);
                })
                // The titles below do not depend on this row.
                .catch(() => undefined);
        }, TYPING_PAUSE_MS);
        return () => {
            clearTimeout(timer);
            abort.abort();
        };
    }, [missing, name, language, key]);
    return known ?? [];
}

/** Mimet: actors and directors of the typed name, above the found titles. */
export function SearchPeople({
    people,
    open,
}: {
    people: FoundPerson[];
    open: TvModel['openPerson'];
}) {
    if (!people.length) return null;
    return (
        <section class="search-people" aria-label="Oyuncular">
            <h2>Oyuncular</h2>
            <HorizontalRail label="Oyuncular">
                <ul class="people-list" data-tv-horizontal>
                    {people.map((person) => (
                        <li key={person.id}>
                            <button
                                class="person-chip"
                                data-focus={`person:${person.id}`}
                                aria-label={`${person.name}: filmleri ve dizileri`}
                                onClick={() =>
                                    open({
                                        tmdbId: person.id,
                                        name: person.name,
                                    })
                                }
                            >
                                <PersonAvatar
                                    name={person.name}
                                    photo={person.photo}
                                />
                                <span>
                                    <strong>{person.name}</strong>
                                    <small>{person.knownFor}</small>
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            </HorizontalRail>
        </section>
    );
}
