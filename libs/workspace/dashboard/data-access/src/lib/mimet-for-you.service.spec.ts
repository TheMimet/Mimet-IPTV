import { TestBed } from '@angular/core/testing';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { TmdbApiService, TmdbRuntimeService } from '@iptvnator/services';
import {
    readForYou,
    readSharedValue,
    SYNC_SETTING_FOR_YOU,
    writeSharedValue,
} from '@iptvnator/shared/interfaces';
import { DashboardDataService } from './dashboard-data.service';
import { MimetForYouService } from './mimet-for-you.service';

const category = (id: number, xtream_id: number, hidden = false) =>
    ({ id, xtream_id, hidden, locked: false, name: 'Örnek' }) as never;
const film = (n: number, category_id: number) =>
    ({
        xtream_id: 100 + n,
        category_id,
        title: `Örnek Film ${n}`,
        release_year: 2020,
    }) as never;

describe('MimetForYouService', () => {
    const getRecommendations = jest.fn();
    const playlist = {
        serverUrl: 'http://ornek.test:8080',
        username: 'u',
        password: 'p',
    };

    function create(enabled = true): MimetForYouService {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: { getPlaylist: async () => playlist },
                },
                { provide: TmdbApiService, useValue: { getRecommendations } },
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => enabled,
                        language: () => 'tr-TR',
                        apiKey: () => 'k',
                    },
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        globalRecentLoaded: () => true,
                        globalRecentVodItems: () => [
                            {
                                playlist_id: 'p1',
                                type: 'movie',
                                title: 'İzlenen',
                                tmdb_id: 5,
                            },
                        ],
                    },
                },
            ],
        });
        return TestBed.inject(MimetForYouService);
    }

    beforeEach(() => {
        localStorage.clear();
        getRecommendations.mockReset().mockResolvedValue(
            [1, 2, 3, 4, 5].map((n) => ({
                id: n,
                title: `Örnek Film ${n}`,
                release_date: '2020-05-05',
                poster_path: `/${n}.jpg`,
            }))
        );
    });

    const catalog = {
        movieCategories: [category(1, 71), category(2, 72, true)],
        movies: [film(1, 1), film(2, 1), film(3, 1), film(4, 2)],
        seriesCategories: [],
        series: [],
    };

    it('shows what the source has, without hidden categories', async () => {
        const service = create();
        await service.match('p1', catalog);
        expect(service.rows('p1').map((row) => row.items[0].xtreamId)).toEqual([
            101, 102, 103,
        ]);
        // The provider's own category number, not the database's.
        expect(readForYou(localStorage)?.titles[0].place).toEqual({
            id: '101',
            category: '71',
        });
    });

    it('a phone shows the list of another device, without a catalog or key', async () => {
        await create().match('p1', catalog);
        const list = readSharedValue(localStorage, SYNC_SETTING_FOR_YOU);
        localStorage.clear();

        const phone = create(false);
        await phone.shared('p1', [category(71, 71)], []);
        expect(phone.rows('p1')).toEqual([]);
        writeSharedValue(localStorage, SYNC_SETTING_FOR_YOU, list);
        await new Promise((done) => setTimeout(done));
        const items = phone.rows('p1').map((row) => row.items[0]);
        expect(items.map((item) => item.xtreamId)).toEqual([101, 102, 103]);
        expect(items[0].categoryId).toBe(71);
        expect(items[0].posterUrl).toContain('/1.jpg');
    });

    it('never uses the places of another source', async () => {
        await create().match('p1', catalog);
        playlist.username = 'someone-else';
        const phone = create(false);
        await phone.shared('p1', [category(71, 71)], []);
        playlist.username = 'u';
        expect(phone.rows('p1')).toEqual([]);
    });
});
