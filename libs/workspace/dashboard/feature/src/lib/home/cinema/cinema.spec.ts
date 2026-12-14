import { cinemaCardOrigin, cinemaRowPages } from './cinema-row.component';
import {
    billboardTitleRef,
    nextBillboardIndex,
    withBillboardDetails,
} from './cinema-billboard.component';
import { cinemaCardHue, cinemaCardInitials } from './cinema-card.model';
import type { DashboardHeroSlide } from '../../rails/dashboard-hero.utils';

describe('cinemaRowPages', () => {
    it('is one page when everything fits', () => {
        expect(cinemaRowPages(0, 1000, 900)).toEqual({ count: 1, index: 0 });
    });

    it('counts pages and marks the last one at the end', () => {
        expect(cinemaRowPages(0, 1000, 2500)).toEqual({ count: 3, index: 0 });
        expect(cinemaRowPages(1000, 1000, 2500)).toEqual({
            count: 3,
            index: 1,
        });
        expect(cinemaRowPages(1500, 1000, 2500)).toEqual({
            count: 3,
            index: 2,
        });
    });
});

describe('cinemaCardOrigin', () => {
    const slider = { left: 0, right: 1000 };
    it('grows edge cards inwards', () => {
        expect(cinemaCardOrigin({ left: 10, right: 160 }, slider)).toBe('left');
        expect(cinemaCardOrigin({ left: 840, right: 990 }, slider)).toBe(
            'right'
        );
        expect(cinemaCardOrigin({ left: 400, right: 550 }, slider)).toBe(
            'center'
        );
    });
});

describe('billboardTitleRef', () => {
    it('reads movie and series detail links', () => {
        expect(
            billboardTitleRef(['/workspace', 'xtreams', 'p1', 'vod', '5', '42'])
        ).toEqual({ playlistId: 'p1', kind: 'movie', xtreamId: '42' });
        expect(
            billboardTitleRef(['/workspace/xtreams', 'p1', 'series', '7', '9'])
        ).toEqual({ playlistId: 'p1', kind: 'series', xtreamId: '9' });
    });

    it('ignores live and incomplete links', () => {
        expect(
            billboardTitleRef(['/workspace', 'xtreams', 'p1', 'live'])
        ).toBeNull();
        expect(
            billboardTitleRef(['/workspace', 'global-favorites'])
        ).toBeNull();
        expect(billboardTitleRef(undefined)).toBeNull();
    });
});

describe('withBillboardDetails', () => {
    const slide = {
        id: 's',
        backdropSource: 'poster',
        hasBackdrop: false,
        backdropUrl: 'https://example.test/poster.jpg',
        description: null,
        year: null,
        genres: [],
    } as unknown as DashboardHeroSlide;

    it('swaps a poster wash for the provider backdrop and fills gaps', () => {
        const merged = withBillboardDetails(slide, {
            backdropUrl: 'https://example.test/wide.jpg',
            plot: 'Plot',
            year: 2020,
            genres: ['Drama'],
        });
        expect(merged.backdropUrl).toBe('https://example.test/wide.jpg');
        expect(merged.backdropSource).toBe('backdrop');
        expect(merged.description).toBe('Plot');
        expect(merged.year).toBe(2020);
        expect(merged.genres).toEqual(['Drama']);
    });

    it('keeps the slide without details', () => {
        expect(withBillboardDetails(slide, null)).toBe(slide);
    });
});

describe('helpers', () => {
    it('wraps the billboard index', () => {
        expect(nextBillboardIndex(2, 3)).toBe(0);
        expect(nextBillboardIndex(0, 0)).toBe(0);
    });

    it('gives stable placeholder art', () => {
        expect(cinemaCardHue('Synthetic')).toBe(cinemaCardHue('Synthetic'));
        expect(cinemaCardInitials('the synthetic title')).toBe('TS');
    });
});
