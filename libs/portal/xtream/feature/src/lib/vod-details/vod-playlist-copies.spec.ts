import { findPlaylistCopies } from './vod-playlist-copies';

const stream = (xtream_id: number, category_id: number, title: string) => ({
    xtream_id,
    category_id,
    title,
});

describe('findPlaylistCopies', () => {
    const request = {
        playlistId: 'p',
        playlistName: 'Playlist',
        contentId: 1,
        title: 'Orbit Road (2026)',
        year: 2026,
        categories: [
            { category_id: 7, category_name: 'Dubbed' },
            { id: 8, name: 'Subtitled' },
        ],
    };

    it('finds the other copies once each, with the category of each', () => {
        const found = findPlaylistCopies({
            ...request,
            streams: [
                stream(1, 7, 'Orbit Road (2026)'),
                stream(2, 8, 'Orbit Road [TR SUB] (2026)'),
                stream(2, 7, 'Orbit Road [TR SUB] (2026)'),
                stream(3, 8, 'Orbit Road (1990)'),
                stream(4, 8, 'Night Ferry (2026)'),
            ],
        });
        expect(
            found.map(({ contentId, categoryName, rawTitle }) => ({
                contentId,
                categoryName,
                rawTitle,
            }))
        ).toEqual([
            {
                contentId: 2,
                categoryName: 'Subtitled',
                rawTitle: 'Orbit Road [TR SUB] (2026)',
            },
        ]);
    });

    it('finds nothing for a film with a single copy', () => {
        expect(
            findPlaylistCopies({
                ...request,
                streams: [stream(1, 7, 'Orbit Road (2026)')],
            })
        ).toEqual([]);
    });
});
