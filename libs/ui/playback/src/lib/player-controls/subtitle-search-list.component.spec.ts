import { subtitleRequestFor } from './subtitle-search-list.component';

describe('subtitleRequestFor', () => {
    it('asks for a film with its year', () => {
        expect(subtitleRequestFor({ primary: 'Sample Film (2020)' })).toEqual({
            title: 'Sample Film (2020)',
            kind: 'movie',
            year: '2020',
        });
    });

    it('asks for an episode from the S01E03 line', () => {
        expect(
            subtitleRequestFor({
                primary: 'Sample Series',
                secondary: 'S02E05',
            })
        ).toEqual({
            title: 'Sample Series',
            kind: 'episode',
            season: 2,
            episode: 5,
        });
    });
});
