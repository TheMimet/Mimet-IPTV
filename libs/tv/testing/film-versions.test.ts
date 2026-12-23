import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createProvider,
    ProviderTransport,
    ResidentLists,
} from '@iptvnator/tv/data-access';
import type { Media, Source } from '@iptvnator/tv/util';
import { MemoryStore, NOW } from './catalog-fixtures';

const source: Source = {
    id: 'xtream',
    provider: 'xtream',
    name: 'Test',
    url: 'https://provider.invalid',
    username: 'user',
    password: 'password',
};
const film = (id: number, name: string, category = '1') => ({
    stream_id: id,
    name,
    category_id: category,
    added: String(1700000000 + id),
});
const signal = new AbortController().signal;

function client(movies: ReturnType<typeof film>[], requests: string[] = []) {
    const store = new MemoryStore();
    store.save('vod', { rows: movies, savedAt: NOW }, source);
    class Transport extends ProviderTransport {
        async request(
            _source: Source,
            _route: 'xtream' | 'stalker' | 'parse' | 'titles',
            params: Record<string, string | number>
        ) {
            requests.push(String(params.action));
            if (params.action === 'get_vod_categories')
                return [
                    { category_id: '1', category_name: 'Subtitled' },
                    { category_id: '2', category_name: 'Dubbed' },
                ];
            return [];
        }
    }
    return createProvider(
        source,
        new Transport('https://backend.invalid'),
        async () => undefined,
        { store, resident: new ResidentLists(), now: () => NOW }
    );
}
const names = (items: Media[]) => items.map((m) => m.title);

const movies = [
    film(1, 'Orbit Road (1990)'),
    film(2, 'Orbit Road [TR SUB] (2026)'),
    film(3, 'Night Ferry (2026)'),
    film(4, 'Orbit Road [TR SUB] (2026)'),
    film(5, 'Orbit Road - 4K - TrDub (2026)', '2'),
];

test('newest films show each film once; a remake keeps its own card', async () => {
    const page = await client(movies).catalog(
        'movie',
        '',
        0,
        '',
        signal,
        'recent'
    );
    assert.deepEqual(names(page.items), [
        'Orbit Road - 4K - TrDub (2026)',
        'Night Ferry (2026)',
        'Orbit Road (1990)',
    ]);
    assert.equal(page.total, 3);
});

test('a film offers its other versions without another request', async () => {
    const requests: string[] = [];
    const provider = client(movies, requests);
    const page = await provider.catalog('movie', '', 0, '', signal, 'recent');
    const asked = requests.length;
    const versions = await provider.versions?.(page.items[0], signal);
    assert.deepEqual(
        versions?.map((v) => [v.providerId, v.categoryName]),
        [
            ['2', 'Subtitled'],
            ['4', 'Subtitled'],
            ['5', 'Dubbed'],
        ]
    );
    assert.equal(requests.length, asked);
    assert.equal((await provider.versions?.(page.items[1], signal))?.length, 1);
});

test('pages of a large list never repeat a name', async () => {
    const many = Array.from({ length: 6000 }, (_, i) =>
        film(i + 1, `Film ${i % 2000} (2026)`)
    );
    const provider = client(many);
    const seen: string[] = [];
    for (let page = 0; page < 3; page++)
        seen.push(
            ...names(
                (
                    await provider.catalog(
                        'movie',
                        '',
                        page,
                        '',
                        signal,
                        'recent'
                    )
                ).items
            )
        );
    assert.equal(new Set(seen).size, 180);
});
