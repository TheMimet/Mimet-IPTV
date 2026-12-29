import { foldSearchText } from './search-text-fold.util';

describe('foldSearchText', () => {
    it('folds the Turkish dotted capital I onto a plain lower-case i (issue #609)', () => {
        expect(foldSearchText('İnşaat Kanalı')).toBe('inşaat kanali');
        expect(
            foldSearchText('İnşaat Kanalı').includes(foldSearchText('inş'))
        ).toBe(true);
        expect(foldSearchText('İnş')).toBe(foldSearchText('inş'));
    });

    it.each([
        ['Ünlü Şef', 'ünlü şef'],
        ['ÇANAKKALE', 'çanakkale'],
        ['Первый канал HD', 'первый канал hd'],
        ['Ёжик', 'ёжик'],
        ['Йога для всех', 'йога для всех'],
        ['Ελλάδα Σήμερα', 'ελλάδα σήμερα'],
        ['Amélie', 'amélie'],
        ['Straße', 'straße'],
    ])(
        'keeps precomposed letters of other scripts intact: %s',
        (input, expected) => {
            expect(foldSearchText(input)).toBe(expected);
        }
    );

    it.each([
        ['Amélie', 'Amélie'],
        ['İnşaat', 'İnşaat'],
        ['Ёжик', 'Ёжик'],
        ['Йога', 'Йога'],
        ['Ünlü', 'Ünlü'],
        ['Ά', 'Ά'],
    ])(
        'folds canonically equivalent spellings of %s to one string',
        (precomposed, decomposed) => {
            expect(foldSearchText(decomposed)).toBe(
                foldSearchText(precomposed)
            );
        }
    );

    it('stays accent-sensitive, unlike the diacritic-folding SQL index', () => {
        // The renderer filters were accent-sensitive before this helper and
        // stay so: only marks that cannot compose are dropped. Accent-blind
        // matching is the FTS index's own behaviour, not this fold's.
        expect(foldSearchText('Amélie')).not.toBe(foldSearchText('Amelie'));
    });

    it('finds an upper-case Turkish title by its lower-case spelling', () => {
        // Without the Turkish locale "KAPICI" lower-cases to "kapici".
        expect(foldSearchText('KAPICI')).toBe(foldSearchText('Kapıcı'));
        expect(foldSearchText('IŞIK')).toBe(foldSearchText('ışık'));
    });
});
