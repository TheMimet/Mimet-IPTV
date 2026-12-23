import {
    filmCopiesOf,
    groupFilmCopies,
    uniqueFilms,
    type FilmCopyFields,
} from './film-copies.util';

const read = (item: FilmCopyFields) => item;
const film = (title: string, poster?: string): FilmCopyFields => ({
    title,
    poster,
});
const titles = (...names: string[]) =>
    groupFilmCopies(
        names.map((name) => film(name)),
        read
    ).map((group) => group.map(({ title }) => title));

describe('groupFilmCopies', () => {
    it('shows identical entries once, in list order', () => {
        expect(
            titles(
                'Orbit Road [TR SUB] (2026)',
                'Night Ferry (2026)',
                'Orbit Road [TR SUB] (2026)',
                'Orbit Road [TR SUB] (2026)'
            )
        ).toEqual([
            Array(3).fill('Orbit Road [TR SUB] (2026)'),
            ['Night Ferry (2026)'],
        ]);
    });

    it.each([
        'Orbit Road - 4K - TrSub (2026)',
        'Orbit Road [TR DUB] (2026)',
        'Orbit Road Türkçe Dublaj (2026)',
        'ORBIT ROAD TR ALTYAZILI (2026)',
        'Orbit Road Altyazılı 1080p (2026)',
        'TR| Orbit Road (2026)',
        'Orbit Road',
        'Orbit Road 2026',
    ])('joins the version "%s"', (version) => {
        expect(titles('Orbit Road (2026)', version)).toHaveLength(1);
        expect(titles(version, 'Orbit Road (2026)')).toHaveLength(1);
    });

    it('keeps films apart that only share a name', () => {
        expect(titles('Dune (1984)', 'Dune (2021)')).toHaveLength(2);
        // Which of the two a copy without a year belongs to is unknown.
        expect(titles('Dune', 'Dune (1984)', 'Dune (2021)')).toHaveLength(3);
        expect(titles('Rocky II (1979)', 'Rocky (1976)')).toHaveLength(2);
    });

    it('reads a number that belongs to the name as the name', () => {
        expect(titles('Blade Runner 2049', 'Blade Runner')).toHaveLength(2);
        expect(titles('Wonder Woman 1984', 'Wonder Woman')).toHaveLength(2);
        expect(
            titles('Wonder Woman 1984', 'Wonder Woman 1984 (2020)')
        ).toHaveLength(1);
        expect(titles('1917', '1917 (2019)')).toHaveLength(1);
    });

    it('never joins entries without a readable name', () => {
        expect(titles('', '', '[TR]', '[TR]')).toHaveLength(4);
    });

    it('joins a Turkish-only name through the same poster', () => {
        const items = [
            film(
                'Uzak Yol - Far Road (2026)',
                'http://a.test/w600/abcdefghi.jpg'
            ),
            film('Uzak Yol (2026)', 'http://b.test/w200/abcdefghi.jpg'),
            film('Başka Film (2026)', 'http://b.test/w200/abcdefghi.jpg'),
        ];
        expect(uniqueFilms(items, read)).toEqual([items[0], items[2]]);
        expect(filmCopiesOf(items[1], items, read)).toEqual(items.slice(0, 2));
    });
});

describe('filmCopiesOf', () => {
    const list = [
        'Orbit Road [TR SUB] (2026)',
        'Orbit Road - 4K - TrDub (2026)',
        'Orbit Road (1990)',
        'Orbit Road',
        'Orbit Road 2 (2026)',
        'Night Ferry (2026)',
    ].map((title) => film(title));

    it('finds every version of the film, and no other film', () => {
        expect(filmCopiesOf(list[0], list, read)).toEqual([
            list[0],
            list[1],
            list[3],
        ]);
    });

    it('uses the known release year of a title without one', () => {
        expect(filmCopiesOf({ ...list[3], year: 1990 }, list, read)).toEqual([
            list[2],
            list[3],
        ]);
    });

    it('offers every copy a list joined', () => {
        for (const group of groupFilmCopies(list, read))
            for (const copy of group)
                expect(filmCopiesOf(copy, list, read)).toEqual(
                    expect.arrayContaining(group)
                );
    });

    it('does not offer another film whose name ends in a year', () => {
        const items = ['Wonder Woman', 'Wonder Woman 1984'].map((t) => film(t));
        expect(filmCopiesOf(items[0], items, read)).toEqual([items[0]]);
        expect(filmCopiesOf(items[1], items, read)).toEqual([items[1]]);
    });
});
