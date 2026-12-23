import {
    seasonWish,
    titleWish,
    type Playlist,
    type Wish,
} from '@iptvnator/shared/interfaces';
import { androidWishList } from './mimet-android-wishes';

describe('awaited titles for the closed Android app', () => {
    const film = titleWish(
        'movie',
        ['Kayıp Harita', 'The Lost Map'],
        { tmdbId: 5, year: 2025 },
        1
    ) as Wish;
    const season = seasonWish('77', 'Örnek Dizi', 3, undefined, 2) as Wish;
    const sources = [
        { _id: 'm3u' },
        { _id: 'stalker', serverUrl: 'http://s.example', macAddress: '00' },
        {
            _id: 'x1',
            serverUrl: 'http://tv.example:8080/',
            username: 'u&1',
            password: 'p',
            userAgent: ' Agent ',
        },
        { _id: 'x2', serverUrl: 'http://two.example' },
    ] as Playlist[];

    it('looks titles up in every Xtream source, a season in the first', () => {
        const list = androidWishList(sources, [film, season], {});
        expect(list.lists.map((row) => `${row.kind} ${row.open}`)).toEqual([
            'movie /workspace/xtreams/x1/vod',
            'series /workspace/xtreams/x1/series',
            'movie /workspace/xtreams/x2/vod',
            'series /workspace/xtreams/x2/series',
        ]);
        expect(list.lists[0].url).toBe(
            'http://tv.example:8080/player_api.php?username=u%261&password=p&action=get_vod_streams'
        );
        expect(list.lists[0].userAgent).toBe('Agent');
        expect(list.titles).toEqual([
            {
                key: 'w:m5',
                kind: 'movie',
                names: ['Kayıp Harita', 'The Lost Map'],
                year: 2025,
                label: 'Kayıp Harita (2025)',
            },
        ]);
        expect(list.seasons).toHaveLength(1);
        expect(list.seasons[0]).toMatchObject({
            key: 'w:n77.3',
            season: 3,
            id: '77',
        });
    });

    it('leaves out what was found already', () => {
        const list = androidWishList(sources, [film, season], {
            [film.key]: { id: '1', title: 'x', at: 1 },
        });
        expect(list.titles).toEqual([]);
        expect(list.seasons).toHaveLength(1);
    });
});
