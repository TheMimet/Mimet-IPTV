import { hasRecap, loadRecap, recapBreakDays } from './mimet-recap';
import type { TmdbSeasonDetails } from './tmdb.types';

const DAY = 86_400_000;

function season(
    language: string,
    count: number,
    empty: number[] = []
): TmdbSeasonDetails {
    return {
        episodes: Array.from({ length: count }, (_, i) => ({
            episode_number: i + 1,
            name: `${language} ${i + 1}`,
            overview: empty.includes(i + 1) ? '' : `${language} text ${i + 1}`,
        })),
    } as TmdbSeasonDetails;
}

describe('mimet recap', () => {
    it('counts a break only from two weeks on', () => {
        const now = 100 * DAY;
        expect(recapBreakDays(now - 13 * DAY, now)).toBeNull();
        expect(recapBreakDays(now - 23.5 * DAY, now)).toBe(23);
        expect(recapBreakDays(undefined, now)).toBeNull();
        expect(recapBreakDays(now + DAY, now)).toBeNull();
    });

    it('has nothing to tell before the first episode', () => {
        expect(hasRecap(1, 1)).toBe(false);
        expect(hasRecap(1, 2)).toBe(true);
        expect(hasRecap(2, 1)).toBe(true);
        // Specials come before everything.
        expect(hasRecap(0, 5)).toBe(false);
    });

    it('never tells the episode to be watched or a later one', async () => {
        const read = jest.fn(async (_id: number, _s: number, lang: string) =>
            season(lang, 10)
        );
        const parts = await loadRecap(
            { tmdbId: 1, season: 1, episode: 6 },
            read,
            'tr-TR'
        );
        expect(parts.map((p) => p.episode)).toEqual([3, 4, 5]);
        expect(parts[0].text).toBe('tr-TR text 3');
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('reaches back into the season before', async () => {
        const parts = await loadRecap(
            { tmdbId: 1, season: 2, episode: 2 },
            async (_id, number, lang) => season(lang, number === 1 ? 8 : 6),
            'tr-TR'
        );
        expect(parts.map((p) => [p.season, p.episode])).toEqual([
            [1, 7],
            [1, 8],
            [2, 1],
        ]);
    });

    it('fills missing Turkish texts in English and drops empty ones', async () => {
        const parts = await loadRecap(
            { tmdbId: 1, season: 1, episode: 4 },
            async (_id, _s, lang) =>
                season(lang, 5, lang === 'tr-TR' ? [1, 2] : [1]),
            'tr-TR'
        );
        expect(parts.map((p) => p.text)).toEqual([
            'en-US text 2',
            'tr-TR text 3',
        ]);
    });

    it('is empty when TMDB does not answer', async () => {
        expect(
            await loadRecap(
                { tmdbId: 1, season: 1, episode: 4 },
                async () => null,
                'tr-TR'
            )
        ).toEqual([]);
    });
});
