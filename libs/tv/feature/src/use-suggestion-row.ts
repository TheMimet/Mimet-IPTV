import { useEffect, useState } from 'preact/hooks';
import { TmdbApiClient, toTmdbLanguage } from '@iptvnator/shared/tmdb';
import { tvLog } from '@iptvnator/tv/data-access';
import { soon } from './launch-work';
import type {
    Kind,
    Media,
    ProviderClient,
    Progress,
    UserData,
} from '@iptvnator/tv/util';
import {
    matchBySearch,
    matchInOnePass,
    titleKey,
    type HomeRow,
} from './home-rows';

/**
 * Mimet: "Bunu sevdiysen" on Home. TMDB's recommendations after the film or
 * series watched last, as far as the source has them. One TMDB search, one
 * recommendation call and the same title matching as the weekly top row;
 * it starts a few seconds after Home settles and is kept for the session.
 */
const START_DELAY_MS = 6000;
const cache = new Map<string, HomeRow | null>();

interface Seed {
    id: string;
    kind: 'movie' | 'tv';
    title: string;
    year?: string;
    tmdbId?: number;
}

export function suggestionSeed(history: Progress[]): Seed | undefined {
    for (const progress of history) {
        const item = progress.item;
        if (item.kind === 'movie')
            return {
                id: item.id,
                kind: 'movie',
                title: item.title,
                year: item.year,
                tmdbId: item.metadata?.tmdbId,
            };
        if (item.kind === 'episode' && item.seriesTitle)
            return {
                id: item.parentId || item.id,
                kind: 'tv',
                title: item.seriesTitle,
                year: item.seriesYear,
                tmdbId: item.parentSeries?.metadata?.tmdbId,
            };
        if (item.kind === 'series')
            return {
                id: item.id,
                kind: 'tv',
                title: item.title,
                year: item.year,
                tmdbId: item.metadata?.tmdbId,
            };
    }
    return undefined;
}

async function seedId(
    api: TmdbApiClient,
    seed: Seed,
    language: string,
    key: string
): Promise<number | undefined> {
    if (seed.tmdbId) return seed.tmdbId;
    const year = Number(String(seed.year || '').slice(0, 4)) || null;
    const results =
        seed.kind === 'movie'
            ? await api.searchMovie(seed.title, year, language, key)
            : await api.searchTv(seed.title, year, language, key);
    return results[0]?.id;
}

async function suggestionRow(
    client: ProviderClient,
    tmdb: UserData['tmdb'],
    seed: Seed,
    watched: Record<string, true>,
    signal: AbortSignal
): Promise<HomeRow | null> {
    const key = tmdb.apiKey.trim();
    const api = new TmdbApiClient(signal);
    const language = toTmdbLanguage(tmdb.language || 'tr');
    const id = await seedId(api, seed, language, key);
    if (!id || signal.aborted) return null;
    const results = (await api.getRecommendations(
        seed.kind,
        id,
        language,
        key
    )) as unknown as Record<string, unknown>[];
    const kind: Kind = seed.kind === 'movie' ? 'movie' : 'series';
    // Matching films needs the film list; never downloaded just for this.
    if (kind === 'movie' && client.listReady?.('movie') === false) return null;
    const wanted = results
        .slice(0, client.eachTitle ? 20 : 8)
        .map((r) => ({
            kind,
            title: String(r['title'] ?? r['name'] ?? ''),
            originalTitle: String(
                r['original_title'] ?? r['original_name'] ?? ''
            ),
            year: String(r['release_date'] ?? r['first_air_date'] ?? '').slice(
                0,
                4
            ),
        }))
        .filter((w) => w.title && !watched[titleKey(w.title)]);
    const items: Media[] = client.eachTitle
        ? await matchInOnePass(client, wanted, signal)
        : await matchBySearch(client, wanted, signal);
    return items.length >= 3
        ? { id: 'suggestions', title: `Bunu sevdiysen: ${seed.title}`, items }
        : null;
}

export function useSuggestionRow(
    client: ProviderClient | undefined,
    sourceId: string,
    active: boolean,
    tmdb: UserData['tmdb'],
    history: Progress[]
): HomeRow | undefined {
    const seed = suggestionSeed(
        history.filter((p) => p.item.sourceId === sourceId)
    );
    const key = JSON.stringify([sourceId, seed?.id, tmdb.enabled, tmdb.apiKey]);
    const [, setRevision] = useState(0);
    useEffect(() => {
        if (
            !client ||
            !active ||
            !seed ||
            !tmdb.enabled ||
            !tmdb.apiKey.trim() ||
            cache.has(key)
        )
            return;
        const abort = new AbortController();
        const watched: Record<string, true> = {};
        history.forEach((p) => {
            watched[titleKey(p.item.seriesTitle || p.item.title)] = true;
        });
        const timer = setTimeout(() => {
            suggestionRow(client, tmdb, seed, watched, abort.signal)
                .then((row) => {
                    if (abort.signal.aborted) return;
                    cache.set(key, row);
                    tvLog().info(
                        'home',
                        row
                            ? `Suggestions: ${row.items.length} title(s)`
                            : 'No suggestions found in the source'
                    );
                    setRevision((n) => n + 1);
                })
                .catch(() => undefined);
        }, soon(START_DELAY_MS));
        return () => {
            clearTimeout(timer);
            abort.abort();
        };
    }, [client, active, key]);
    return cache.get(key) ?? undefined;
}
