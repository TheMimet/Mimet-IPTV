import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ACCOUNT_WAIT_MS,
    KNOWN_ACCOUNT_WAIT_MS,
    accountWait,
    markAccountExpired,
    saveAccountFacts,
} from '@iptvnator/tv/data-access';
import {
    isNameless,
    KEEP_ROW_MS,
    mergeKeptRows,
    namedFrom,
    readKeptRows,
    saveKeptRows,
    withNames,
} from '@iptvnator/tv/feature';
import { revealNearest } from '@iptvnator/tv/ui';
import {
    applyTvWatchSync,
    initialData,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

const store = new Map<string, string>();
const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
} as Storage;
Object.assign(globalThis, {
    localStorage: storage,
    window: { localStorage: storage },
});

const film = (id: string, category = '1', title = `Film ${id}`): Media => ({
    id: JSON.stringify(['s', 'xtream', 'movie', id]),
    sourceId: 's',
    providerId: id,
    kind: 'movie',
    title,
    category,
    raw: { stream_id: id, container_extension: 'mkv', plot: 'long text' },
});
const row = (id: string, ...items: Media[]) => ({ id, title: id, items });

test('a known account holds the connection for a moment only', () => {
    assert.equal(accountWait('known'), ACCOUNT_WAIT_MS);
    saveAccountFacts('known', { user_info: { max_connections: '1' } });
    assert.equal(accountWait('known'), KNOWN_ACCOUNT_WAIT_MS);
    markAccountExpired('known');
    assert.equal(accountWait('known'), ACCOUNT_WAIT_MS);
});

test('rows of the last visit come back slim and without hidden categories', () => {
    const rows = [
        row('a', film('1'), film('2', '9')),
        row('b', film('3', '9')),
    ];
    saveKeptRows('s', rows, rows, 1000, storage);
    const kept = readKeptRows('s', 2000, storage);
    assert.deepEqual(
        kept.map((r) => [r.id, r.items.length]),
        [
            ['a', 2],
            ['b', 1],
        ]
    );
    assert.deepEqual(kept[0].items[0].raw, {
        stream_id: '1',
        container_extension: 'mkv',
    });
    store.set(
        'mimet:hidden:s',
        JSON.stringify({ categories: { movie: ['9'] }, channels: [] })
    );
    assert.deepEqual(
        readKeptRows('s', 2000, storage).map((r) => [r.id, r.items.length]),
        [['a', 1]]
    );
    store.delete('mimet:hidden:s');
    assert.equal(readKeptRows('s', 1000 + KEEP_ROW_MS, storage).length, 0);
});

test('a row nothing renewed keeps its age, a damaged store shows nothing', () => {
    const old = { ...row('old', film('1')), at: 5 };
    const fresh = row('new', film('2'));
    saveKeptRows('s', [old, fresh], [fresh], 100, storage);
    assert.deepEqual(
        readKeptRows('s', 100, storage).map((r) => r.at),
        [5, 100]
    );
    store.set('mimet:home-rows:s', '{"v":1,"rows":"x"}');
    assert.deepEqual(readKeptRows('s', 100, storage), []);
});

test('live rows take the place of kept ones; new rows follow their neighbour', () => {
    const kept = [
        row('a', film('1')),
        row('b', film('2')),
        row('c', film('3')),
    ];
    const live = [
        row('a', film('9')),
        row('x', film('8')),
        row('c', film('7')),
    ];
    const merged = mergeKeptRows(kept, live);
    assert.deepEqual(
        merged.map((r) => [r.id, r.items[0].providerId]),
        [
            ['a', '9'],
            ['x', '8'],
            ['b', '2'],
            ['c', '7'],
        ]
    );
    assert.equal(mergeKeptRows([], live), live);
});

test('a film synced without its name gets it from the provider', () => {
    const source = {
        id: 's',
        provider: 'xtream',
        name: 'x',
        url: 'https://provider.invalid',
        username: 'u',
        password: 'p',
    } as Source;
    const data = applyTvWatchSync(
        { ...initialData(), sources: [source], activeId: 's' },
        [source],
        [
            {
                key: 'v:77',
                seconds: 60,
                duration: 600,
                watched: false,
                updated: 5,
            },
        ]
    );
    const item = data.history[0]?.item;
    assert.ok(item && isNameless(item));
    const named = namedFrom(item, {
        ...item,
        poster: 'https://img.invalid/77.jpg',
        raw: {
            details: {
                movie_data: { name: 'Örnek Film', container_extension: 'mp4' },
            },
        },
    });
    assert.ok(named);
    const next = withNames(data, { [item.id]: named });
    assert.equal(next.history[0].item.title, 'Örnek Film');
    assert.equal(next.history[0].item.raw['container_extension'], 'mp4');
    assert.equal(
        next.positions[item.id].item.poster,
        'https://img.invalid/77.jpg'
    );
    assert.equal(namedFrom(item, item), undefined);
});

test('old engines scroll only as far as the focused element needs', () => {
    const body = {};
    const box = {
        scrollTop: 100,
        scrollHeight: 2000,
        clientHeight: 500,
        clientTop: 0,
        parentElement: body,
        getBoundingClientRect: () => ({ top: 0 }),
    };
    Object.assign(globalThis, {
        document: { body },
        getComputedStyle: () => ({ overflowY: 'auto' }),
    });
    const at = (top: number, height = 50) =>
        ({
            parentElement: box,
            getBoundingClientRect: () => ({
                top,
                height,
                bottom: top + height,
            }),
        }) as unknown as Element;
    revealNearest(at(200));
    assert.equal(box.scrollTop, 100);
    revealNearest(at(480));
    assert.equal(box.scrollTop, 130);
    revealNearest(at(-40));
    assert.equal(box.scrollTop, 90);
});
