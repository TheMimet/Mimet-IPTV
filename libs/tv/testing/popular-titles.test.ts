import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    emptyHidden,
    fetchPopularTitles,
    PopularTitleMatcher,
} from '@iptvnator/shared/interfaces';
import { popularRows } from '@iptvnator/tv/feature';
import type { Media, ProviderClient } from '@iptvnator/tv/util';
// The Vercel function is plain JS outside any Nx project.
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
    mergeLists,
    parseBrowsePage,
    titleNames,
    // @ts-expect-error plain JS without type declarations
} from '../../../apps/phone-link/api/popular.js';

const RT = 'https://www.rottentomatoes.com';

function memoryStorage() {
    const data = new Map<string, string>();
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
        removeItem: (key: string) => void data.delete(key),
        data,
    };
}

test('service reads a browse page and skips entries without a title page', () => {
    const page = `<script type="application/ld+json">${JSON.stringify({
        itemListElement: {
            itemListElement: [
                {
                    name: 'Fixture &amp; Film',
                    url: `${RT}/m/fixture_film`,
                    dateCreated: '2024',
                    aggregateRating: { ratingValue: '91' },
                },
                {
                    name: 'Fixture Show',
                    url: `${RT}/tv/fixture_show`,
                    dateCreated: '2022-06-08',
                },
                { name: 'Elsewhere', url: 'https://example.test/m/x' },
            ],
        },
    })}</script>`;
    assert.deepEqual(parseBrowsePage(page), [
        {
            path: 'm/fixture_film',
            title: 'Fixture & Film',
            year: 2024,
            critics: 91,
        },
        { path: 'tv/fixture_show', title: 'Fixture Show', year: 2022 },
    ]);
    assert.deepEqual(parseBrowsePage('<html>changed layout</html>'), []);
});

test('service mixes the lists and drops names that only shorten a title', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((path) => ({ path }));
    assert.deepEqual(mergeLists([a, b], [b, c]), [a, b, c]);
    assert.deepEqual(
        titleNames('Fixture Hero: New Day', [
            'Fixture Hero',
            'Örnek Kahraman: Yeni Gün (film)',
            'The Fixture Hero: New Day',
        ]),
        ['Fixture Hero: New Day', 'Örnek Kahraman: Yeni Gün']
    );
});

test('a popular remake never brings up the old film of the same name', () => {
    const find = (rows: [string, string][]) => {
        const matcher = new PopularTitleMatcher<string>([
            { titles: ['Fixture', 'Örnek Film'], year: 2021 },
        ]);
        rows.forEach(([title, year]) =>
            matcher.visit(title, year, () => title)
        );
        return matcher.results(10);
    };
    assert.deepEqual(find([['Fixture', '1984']]), []);
    assert.deepEqual(find([['Fixture (1984)', '']]), []);
    assert.deepEqual(find([['Fixture 1984', '']]), []);
    assert.deepEqual(find([['TR: Fixture 2021', '']]), ['TR: Fixture 2021']);
    assert.deepEqual(find([['ÖRNEK FİLM', '']]), ['ÖRNEK FİLM']);
    assert.deepEqual(
        find([
            ['Fixture', ''],
            ['Fixture (2021) [4K]', ''],
        ]),
        ['Fixture (2021) [4K]'],
        'a stated year beats an unknown one'
    );
});

test('the list is kept, and an old one stands in for a failing service', async () => {
    const storage = memoryStorage();
    const body = { movies: [{ titles: ['Fixture'], year: 2024 }], series: [] };
    let calls = 0;
    const answer = async () => {
        calls++;
        return { ok: true, json: async () => body };
    };
    assert.deepEqual(await fetchPopularTitles(answer, storage), body);
    assert.deepEqual(await fetchPopularTitles(answer, storage), body);
    assert.equal(calls, 1);
    const [key] = Array.from(storage.data.keys());
    const age = (ms: number) =>
        storage.setItem(
            key,
            JSON.stringify({ at: Date.now() - ms, list: body })
        );
    const fail = async () => ({ ok: false, json: async () => ({}) });
    age(24 * 3600 * 1000);
    assert.deepEqual(await fetchPopularTitles(fail, storage), body);
    age(30 * 24 * 3600 * 1000);
    assert.equal(await fetchPopularTitles(fail, storage), null);
});

test('Home gets a film and a series row in order of popularity', async () => {
    const names = ['Fixture C', 'Fixture A', 'Other', 'Fixture B'];
    const client = {
        eachTitle: async (
            kind: string,
            _signal: AbortSignal,
            visit: (t: string, y: string, m: () => Media) => void
        ) =>
            (kind === 'movie' ? names : names.slice(0, 2)).forEach((title) =>
                visit(title, '', () => ({ id: title, title }) as Media)
            ),
    } as unknown as ProviderClient;
    const titles = ['A', 'B', 'C', 'D'].map((n) => ({
        titles: [`Fixture ${n}`],
    }));
    const rows = await popularRows(
        client,
        emptyHidden(),
        { movies: titles, series: titles },
        new AbortController().signal
    );
    // Two series are too few for a row.
    assert.deepEqual(
        rows.map((row) => [row.id, row.items.map((item) => item.title)]),
        [['popular:movie', ['Fixture A', 'Fixture B', 'Fixture C']]]
    );
    const hidden = emptyHidden();
    hidden.categories.movie.push('7');
    const filtered = await popularRows(
        {
            eachTitle: async (
                _kind: string,
                _signal: AbortSignal,
                visit: (t: string, y: string, m: () => Media) => void
            ) =>
                names.forEach((title) =>
                    visit(
                        title,
                        '',
                        () => ({ id: title, title, category: '7' }) as Media
                    )
                ),
        } as unknown as ProviderClient,
        hidden,
        { movies: titles, series: [] },
        new AbortController().signal
    );
    assert.deepEqual(filtered, [], 'hidden categories stay hidden');
});
