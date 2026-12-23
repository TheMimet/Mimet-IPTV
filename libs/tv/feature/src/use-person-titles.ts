import { useEffect, useState } from 'preact/hooks';
import {
    isHiddenCategory,
    PopularTitleMatcher,
    type HiddenContent,
} from '@iptvnator/shared/interfaces';
import type { ActorFilmographyCredit } from '@iptvnator/shared/tmdb';
import type { Media, ProviderClient } from '@iptvnator/tv/util';
import { hiddenOf } from './hidden-content';

const LIMIT = 40;
const cache = new Map<string, Media[]>();

/** The films and series of a person the source has, newest first. */
export async function personTitles(
    client: ProviderClient,
    credits: ActorFilmographyCredit[],
    hidden: HiddenContent,
    signal: AbortSignal
): Promise<Media[]> {
    const found = new Map<ActorFilmographyCredit, Media>();
    for (const kind of ['movie', 'series'] as const) {
        const wanted = credits.filter(
            (c) => (c.mediaType === 'movie') === (kind === 'movie')
        );
        if (!wanted.length || !client.eachTitle) continue;
        const matcher = new PopularTitleMatcher<{
            credit: ActorFilmographyCredit;
            media: Media;
        }>(
            wanted.map((c) => ({
                titles: [c.title].concat(c.originalTitle ?? []),
                year: c.year ?? undefined,
            }))
        );
        await client.eachTitle(kind, signal, (title, year, media) =>
            matcher.visit(title, year, (index) => {
                const item = media();
                return item.category &&
                    isHiddenCategory(hidden, kind, item.category)
                    ? undefined
                    : { credit: wanted[index], media: item };
            })
        );
        matcher
            .results(wanted.length)
            .forEach(({ credit, media }) => found.set(credit, media));
    }
    const items: Media[] = [];
    credits.forEach((credit) => {
        const media = found.get(credit);
        if (media && !items.some((item) => item.id === media.id))
            items.push(media);
    });
    return items.slice(0, LIMIT);
}

/**
 * Mimet: what the source has of this person, for the row above the
 * filmography. Undefined while it is looked up, or when the source cannot
 * be read as a whole.
 */
export function usePersonTitles(
    client: ProviderClient | undefined,
    sourceId: string,
    personId: number | undefined,
    credits: ActorFilmographyCredit[]
): Media[] | undefined {
    const key = `${sourceId}:${personId}`;
    const [, setRevision] = useState(0);
    useEffect(() => {
        if (!client?.eachTitle || !credits.length || cache.has(key)) return;
        const abort = new AbortController();
        personTitles(client, credits, hiddenOf(sourceId), abort.signal)
            .then((items) => {
                if (abort.signal.aborted) return;
                cache.set(key, items);
                setRevision((n) => n + 1);
            })
            .catch(() => undefined);
        return () => abort.abort();
    }, [client, key, credits]);
    return cache.get(key);
}
