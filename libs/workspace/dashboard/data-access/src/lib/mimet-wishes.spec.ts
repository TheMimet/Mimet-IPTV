import { TestBed } from '@angular/core/testing';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { seasonWish, titleWish, type Wish } from '@iptvnator/shared/interfaces';
import { MimetSourceCatalogService } from './mimet-source-catalog.service';
import { MimetWishesService } from './mimet-wishes.service';

describe('Gelince haber ver', () => {
    const api = { getStreams: jest.fn(), getSeriesInfo: jest.fn() };
    const catalog = {
        credentials: jest.fn(),
        categories: jest.fn(),
        isLoaded: jest.fn(),
        items: jest.fn(),
    };
    const film = titleWish(
        'movie',
        ['Kayıp Harita'],
        { tmdbId: 5, year: 2025 },
        1
    ) as Wish;

    function create(isElectron: boolean): MimetWishesService {
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: api },
                { provide: MimetSourceCatalogService, useValue: catalog },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron },
                },
            ],
        });
        return TestBed.inject(MimetWishesService);
    }

    beforeEach(() => {
        localStorage.clear();
        jest.resetAllMocks();
        catalog.credentials.mockResolvedValue({ serverUrl: 'http://tv' });
        catalog.categories.mockResolvedValue(
            new Map([[40, { id: 40, xtream_id: 8 }]])
        );
        api.getStreams.mockResolvedValue([
            {
                stream_id: 77,
                category_id: '8',
                name: 'TR | Kayıp Harita (2025) 4K',
            },
        ]);
    });

    it('tells about a title once, with the address of this app', async () => {
        const wishes = create(true);
        expect(wishes.save(film)).toBe(true);
        expect(wishes.isDue()).toBe(true);
        const news = await wishes.check('p');
        expect(news).toHaveLength(1);
        expect(news?.[0].found).toMatchObject({ id: '77', category: '40' });
        expect(wishes.link('p', news![0])).toEqual([
            '/workspace/xtreams',
            'p',
            'vod',
            '40',
            '77',
        ]);
        expect(await wishes.check('p')).toEqual([]);
        expect(wishes.isDue()).toBe(false);
        expect(wishes.found()['w:m5'].id).toBe('77');
    });

    it('finds a season the source did not have', async () => {
        const wishes = create(true);
        const season = seasonWish('9', 'Örnek', 2, undefined, 1) as Wish;
        wishes.save(season);
        api.getSeriesInfo.mockResolvedValue({
            info: { category_id: '8' },
            episodes: { 1: [{}], 2: [] },
        });
        expect(await wishes.check('p')).toEqual([]);
        api.getSeriesInfo.mockResolvedValue({
            info: { category_id: '8' },
            episodes: { 1: [{}], 2: [{}] },
        });
        expect((await wishes.check('p'))?.[0].found.category).toBe('40');
        expect(api.getStreams).not.toHaveBeenCalled();
    });

    it('does not load a whole catalog on a phone unasked', async () => {
        const width = window.innerWidth;
        Object.assign(window, { innerWidth: 400 });
        const wishes = create(false);
        wishes.save(film);
        catalog.isLoaded.mockResolvedValue(false);
        expect(await wishes.check('p')).toBeNull();
        expect(catalog.items).not.toHaveBeenCalled();
        catalog.items.mockResolvedValue([
            { xtream_id: 77, category_id: 8, title: 'Kayıp Harita' },
        ]);
        expect(await wishes.check('p', true)).toHaveLength(1);
        Object.assign(window, { innerWidth: width });
    });

    it('remembers what the closed app has told already', async () => {
        const wishes = create(true);
        wishes.save(film);
        wishes.remember([
            { key: 'w:m5', id: '77', category: '8', title: 'Kayıp Harita' },
            { key: 'w:m6', id: '1' },
            null,
        ]);
        expect(Object.keys(wishes.found())).toEqual(['w:m5']);
        expect(await wishes.check('p')).toEqual([]);
        wishes.drop('w:m5');
        expect(wishes.wishes()).toEqual([]);
        expect(wishes.found()).toEqual({});
    });
});
