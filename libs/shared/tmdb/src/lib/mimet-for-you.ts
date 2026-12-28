import { titleKey, type ForYouTitle } from '@iptvnator/shared/interfaces';
import type { TmdbApiClient } from './tmdb-api-client';

/** Mimet "Bu hafta senin için": what TMDB recommends after recent titles. */

/** The titles watched last; each costs one or two requests a week. */
export const FOR_YOU_SEEDS = 8;
/** Enough to find ten in a source that has only some of them. */
const CANDIDATES = 80;

export interface ForYouSeed {
    kind: ForYouTitle['kind'];
    title: string;
    year?: string | number | null;
    tmdbId?: number;
}

type Api = Pick<
    TmdbApiClient,
    'searchMovie' | 'searchTv' | 'getRecommendations'
>;

/** Different titles only, newest first. */
export function forYouSeeds(history: ForYouSeed[]): ForYouSeed[] {
    const seen = new Set<string>();
    return history
        .filter((seed) => {
            const key = `${seed.kind}:${titleKey(seed.title)}`;
            if (!titleKey(seed.title) || seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .slice(0, FOR_YOU_SEEDS);
}

/**
 * Best first: a title recommended after several of the seeds, or high up
 * after a recent one, leads. Nothing watched comes back.
 */
export async function forYouCandidates(
    api: Api,
    history: ForYouSeed[],
    language: string,
    apiKey: string
): Promise<ForYouTitle[]> {
    const watched = new Set(history.map((seed) => titleKey(seed.title)));
    const scores = new Map<string, { score: number; title: ForYouTitle }>();
    const seeds = forYouSeeds(history);
    let failed = 0;
    for (let index = 0; index < seeds.length; index++) {
        const seed = seeds[index];
        const type = seed.kind === 'movie' ? 'movie' : 'tv';
        try {
            const id =
                seed.tmdbId || (await findSeed(api, seed, language, apiKey));
            if (!id) continue;
            const results = await api.getRecommendations(
                type,
                id,
                language,
                apiKey
            );
            results.forEach((result, rank) => {
                const row = result as unknown as Record<string, unknown>;
                const title = toTitle(seed.kind, row);
                if (
                    !title ||
                    title.titles.some((name) => watched.has(titleKey(name)))
                )
                    return;
                const key = `${type}:${String(row['id'])}`;
                const known = scores.get(key) ?? { score: 0, title };
                known.score +=
                    (1 - index / (seeds.length * 2)) * (1 - rank / 40);
                scores.set(key, known);
            });
        } catch {
            failed++;
        }
    }
    // A list from half the answers would stay for the whole week.
    if (failed * 2 > seeds.length) return [];
    return Array.from(scores.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, CANDIDATES)
        .map((entry) => entry.title);
}

async function findSeed(
    api: Api,
    seed: ForYouSeed,
    language: string,
    apiKey: string
): Promise<number | undefined> {
    const year = Number(String(seed.year || '').slice(0, 4)) || null;
    // Provider names carry tags that TMDB's search does not understand.
    const name = titleKey(seed.title);
    const results =
        seed.kind === 'movie'
            ? await api.searchMovie(name, year, language, apiKey)
            : await api.searchTv(name, year, language, apiKey);
    return results[0]?.id;
}

function toTitle(
    kind: ForYouTitle['kind'],
    row: Record<string, unknown>
): ForYouTitle | null {
    const titles = [
        row['title'] ?? row['name'],
        row['original_title'] ?? row['original_name'],
    ].filter(
        (name, index, all): name is string =>
            typeof name === 'string' && !!name && all.indexOf(name) === index
    );
    // Names without any Latin letter match nothing.
    if (!titles.some((name) => titleKey(name))) return null;
    const year = Number(
        String(row['release_date'] ?? row['first_air_date'] ?? '').slice(0, 4)
    );
    const title: ForYouTitle = { kind, titles };
    if (year) title.year = year;
    if (typeof row['poster_path'] === 'string')
        title.poster = row['poster_path'];
    return title;
}
