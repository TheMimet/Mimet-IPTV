import { knownPeople, nameFits, searchPeople } from './mimet-people';

const row = (id: number, name: string, extra = {}) => ({
    id,
    name,
    popularity: id,
    known_for: [{ title: 'First Film' }, { name: 'A Series' }, { title: 'X' }],
    ...extra,
});

describe('people search', () => {
    it.each([
        ['Florence Pugh', 'florence pugh', true],
        ['Florence Pugh', 'pugh flo', true],
        ['Penélope Cruz', 'penelope', true],
        ['Cem Yılmaz', 'cem yilmaz', true],
        ['İlker Kaleli', 'ilker', true],
        ['Florence Pugh', 'florence welch', false],
        ['Florence Pugh', 'lorence', false],
        ['Florence Pugh', ' ', false],
    ])('%s for "%s": %s', (name, query, fits) => {
        expect(nameFits(name, query)).toBe(fits);
    });

    it('keeps fitting people with titles, best known first, and asks once', async () => {
        const searchPerson = jest
            .fn()
            .mockResolvedValue([
                row(1, 'Ada Small'),
                row(2, 'Ada Known', { profile_path: '/a.jpg' }),
                row(3, 'Someone Else'),
                row(4, 'Ada Untitled', { known_for: [] }),
            ]);
        const people = await searchPeople(
            { searchPerson },
            ' Ada ',
            'tr-TR',
            'k'
        );

        expect(people.map((p) => p.name)).toEqual(['Ada Known', 'Ada Small']);
        expect(people[0].knownFor).toBe('First Film, A Series');
        expect(people[0].photo).toContain('/a.jpg');
        expect(people[1].photo).toBeNull();
        await searchPeople({ searchPerson }, 'ada', 'tr-TR', 'k');
        expect(searchPerson).toHaveBeenCalledTimes(1);
        expect(knownPeople('ada', 'en-US')).toBeUndefined();
    });

    it('does not keep a failed answer', async () => {
        const searchPerson = jest
            .fn()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue([row(5, 'Bora Test')]);
        await expect(
            searchPeople({ searchPerson }, 'bora', 'tr-TR', 'k')
        ).rejects.toThrow();
        expect(
            await searchPeople({ searchPerson }, 'bora', 'tr-TR', 'k')
        ).toHaveLength(1);
    });
});
