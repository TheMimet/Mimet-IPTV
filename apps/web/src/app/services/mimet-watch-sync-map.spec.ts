import { positionEntries, positionFromEntry } from './mimet-watch-sync-map';

describe('Mimet watch sync positions', () => {
    it('keeps the newest row per title and marks 90 percent as watched', () => {
        const entries = positionEntries([
            {
                contentXtreamId: 7,
                contentType: 'vod',
                positionSeconds: 100,
                durationSeconds: 1000,
                updatedAt: '2026-12-15 10:00:00',
            },
            {
                contentXtreamId: 7,
                contentType: 'vod',
                positionSeconds: 950,
                durationSeconds: 1000,
                updatedAt: '2026-12-15T11:00:00.000Z',
            },
            {
                contentXtreamId: 9,
                contentType: 'episode',
                seriesXtreamId: 3,
                positionSeconds: 1200,
                durationSeconds: 2700,
                updatedAt: '2026-12-15T09:00:00.000Z',
            },
        ]);
        expect(entries).toHaveLength(2);
        const film = entries.find((e) => e.key === 'v:7');
        expect(film).toMatchObject({ seconds: 950, watched: true });
        // SQLite writes UTC without a zone.
        expect(entries.find((e) => e.key === 'e:9')?.updated).toBe(
            Date.parse('2026-12-15T09:00:00.000Z')
        );
    });

    it('turns an episode from the TV into a position with its series', () => {
        const updated = Date.parse('2026-12-15T12:00:00.000Z');
        expect(
            positionFromEntry(
                {
                    key: 'e:9',
                    seconds: 1200,
                    duration: 2700,
                    watched: false,
                    updated,
                    meta: {
                        kind: 'episode',
                        title: 'Episode 3',
                        series: '3',
                        season: '2',
                        episode: 3,
                    },
                },
                'playlist-1'
            )
        ).toEqual({
            contentXtreamId: 9,
            contentType: 'episode',
            seriesXtreamId: 3,
            seasonNumber: 2,
            episodeNumber: 3,
            positionSeconds: 1200,
            durationSeconds: 2700,
            playlistId: 'playlist-1',
            updatedAt: '2026-12-15T12:00:00.000Z',
            nativeCheckpointAt: '2026-12-15T12:00:00.000Z',
        });
        // Without its series an episode cannot be placed.
        expect(
            positionFromEntry(
                {
                    key: 'e:9',
                    seconds: 5,
                    duration: 0,
                    watched: false,
                    updated,
                },
                'playlist-1'
            )
        ).toBeNull();
    });
});
