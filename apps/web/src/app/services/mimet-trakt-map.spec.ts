import { TraktIndex, type TraktReply } from '@iptvnator/shared/interfaces';
import {
    TraktLedger,
    traktEpisodeRows,
    traktMovieMatches,
    traktSeriesMatches,
    traktWatchedRow,
} from './mimet-trakt-map';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

const reply: TraktReply = {
    connected: true,
    user: 'demo',
    movies: [
        { t: ['Synthetic Escape', 'Örnek Kaçış'], y: 1994, tm: 278, age: DAY },
    ],
    shows: [
        {
            t: ['Example Valley', 'Örnek Vadi'],
            y: 2003,
            tm: 5000,
            age: 2 * DAY,
            e: { 1: [1, 2], 2: [1] },
        },
    ],
};

describe('Mimet Trakt rows', () => {
    const list = new TraktIndex(reply, NOW);

    it('finds catalog films by TMDB id or by title and year', () => {
        expect(
            traktMovieMatches(list, [
                { xtream_id: 11, title: 'Anything', tmdb_id: 278 },
                { xtream_id: 12, title: 'TR: Örnek Kaçış (1994)' },
                { xtream_id: 13, title: 'Örnek Kaçış', release_year: 2019 },
                { xtream_id: 14, title: 'Unwatched' },
                { title: 'Örnek Kaçış' },
            ])
        ).toEqual([
            { xtreamId: 11, at: NOW - DAY },
            { xtreamId: 12, at: NOW - DAY },
        ]);
    });

    it('turns a watched show into rows for the episodes the provider has', () => {
        const [series] = traktSeriesMatches(list, [
            { series_id: 77, name: 'Örnek Vadi' },
            { series_id: 78, name: 'Other Show' },
        ]);
        expect(series.xtreamId).toBe(77);
        expect(series.fingerprint).toBe('3');
        const rows = traktEpisodeRows(
            {
                episodes: {
                    '1': [
                        { id: '901', episode_num: 1, season: 1 },
                        { id: '902', episode_num: 2, season: 1 },
                        { id: '903', episode_num: 3, season: 1 },
                    ],
                    '2': [{ id: '904', episode_num: 1, season: 2 }],
                } as never,
            },
            series,
            'playlist-1'
        );
        expect(rows.map((r) => r.contentXtreamId)).toEqual([901, 902, 904]);
        expect(rows[0]).toMatchObject({
            contentType: 'episode',
            seriesXtreamId: 77,
            seasonNumber: 1,
            episodeNumber: 1,
            positionSeconds: 1,
            durationSeconds: 1,
            watched: true,
            playlistId: 'playlist-1',
            updatedAt: new Date(NOW - 2 * DAY).toISOString(),
        });
    });

    it('saves a full-progress film row', () => {
        expect(traktWatchedRow('vod', 5, NOW, 'p')).toMatchObject({
            contentXtreamId: 5,
            contentType: 'vod',
            positionSeconds: 1,
            durationSeconds: 1,
            activityAction: 'mark-watched',
            watched: true,
        });
    });

    it('remembers what was taken over, so "mark unwatched" here stays', () => {
        const map = new Map<string, string>();
        const store = {
            getItem: (k: string) => map.get(k) ?? null,
            setItem: (k: string, v: string) => void map.set(k, v),
        };
        const ledger = new TraktLedger(store, 'done');
        ledger.mark('vod:5');
        ledger.mark('series:77', '3');
        ledger.save();
        const again = new TraktLedger(store, 'done');
        expect(again.has('vod:5')).toBe(true);
        expect(again.has('series:77', '3')).toBe(true);
        // Trakt lists a new episode: the series is looked at again.
        expect(again.has('series:77', '4')).toBe(false);
        expect(again.has('vod:6')).toBe(false);
    });
});
