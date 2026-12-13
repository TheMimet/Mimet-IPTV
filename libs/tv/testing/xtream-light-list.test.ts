import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    checkStorageSize,
    createProvider,
    ProviderTransport,
    ResidentLists,
    storageIsTiny,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';
import { MemoryStore, NOW } from './catalog-fixtures';

const source: Source = {
    id: 'xtream-light',
    provider: 'xtream',
    name: 'Test',
    url: 'https://provider.invalid',
    username: 'user',
    password: 'password',
};
const rows = Array.from({ length: 40 }, (_, i) => ({
    stream_id: i + 1,
    name: `Movie ${i}`,
    category_id: i % 2 ? '2' : '1',
    added: String(1700000000 + i),
}));

// The owner's film list does not fit on the TV and took 8 s to download at
// every start: once that is known, pages ask for one category only.
test('a list that did not fit on the TV is read one category at a time', async (t) => {
    const data = new Map<string, string>();
    const previous = (globalThis as { localStorage?: unknown }).localStorage;
    Object.assign(globalThis, {
        localStorage: {
            getItem: (k: string) => data.get(k) ?? null,
            setItem: (k: string, v: string) => void data.set(k, v),
            removeItem: (k: string) => void data.delete(k),
        },
    });
    t.after(() => Object.assign(globalThis, { localStorage: previous }));
    const asked: Record<string, string | number>[] = [];
    class Transport extends ProviderTransport {
        async request(
            _source: Source,
            _route: 'xtream' | 'stalker' | 'parse' | 'titles',
            params: Record<string, string | number>
        ) {
            // Without the TV service, titles come a category at a time.
            if (_route === 'titles') throw new Error('No TV service');
            asked.push(params);
            if (params.action === 'get_vod_streams')
                return params.category_id
                    ? rows.filter((r) => r.category_id === params.category_id)
                    : rows;
            if (params.action === 'get_vod_categories')
                return [
                    { category_id: '1', category_name: 'One' },
                    { category_id: '2', category_name: 'Two' },
                ];
            return [];
        }
    }
    const client = createProvider(
        source,
        new Transport('https://backend.invalid'),
        async () => undefined,
        {
            store: new MemoryStore(),
            resident: new ResidentLists(),
            now: () => NOW,
        }
    );
    assert.equal(client.listReady?.('movie'), true);
    data.set(`mimet:list-unsaved:${source.id}:vod`, '1');
    assert.equal(client.listReady?.('movie'), false);
    assert.deepEqual(
        (
            await client.categoryList?.('movie', new AbortController().signal)
        )?.map((c) => c.name),
        ['One', 'Two']
    );
    const signal = new AbortController().signal;
    const two = await client.catalog('movie', '2', 0, '', signal);
    assert.equal(two.total, 20);
    assert.ok(two.items.every((item) => item.category === '2'));
    const all = await client.catalog('movie', '', 0, '', signal);
    assert.ok(all.items.every((item) => item.category === '1'));
    const streams = asked.filter((p) => p.action === 'get_vod_streams');
    assert.deepEqual(
        streams.map((p) => p.category_id),
        ['2', '1'],
        'the whole list is never asked for'
    );
});

test('a TV with very little storage reads lists one category at a time from the start', async (t) => {
    const nav = globalThis.navigator as unknown as Record<string, unknown>;
    Object.defineProperty(nav, 'webkitTemporaryStorage', {
        configurable: true,
        value: {
            queryUsageAndQuota: (done: (u: number, q: number) => void) =>
                done(0, 13.8 * 1024 * 1024),
        },
    });
    const storage = Object.getOwnPropertyDescriptor(nav, 'storage');
    Object.defineProperty(nav, 'storage', {
        configurable: true,
        value: undefined,
    });
    t.after(async () => {
        delete nav['webkitTemporaryStorage'];
        if (storage) Object.defineProperty(nav, 'storage', storage);
        else delete nav['storage'];
        await checkStorageSize();
    });
    await checkStorageSize();
    assert.equal(storageIsTiny(), true);
    const asked: string[] = [];
    class Transport extends ProviderTransport {
        async request(
            _source: Source,
            _route: 'xtream' | 'stalker' | 'parse' | 'titles',
            params: Record<string, string | number>
        ) {
            // Without the TV service, titles come a category at a time.
            if (_route === 'titles') throw new Error('No TV service');
            asked.push(`${params.action}:${params.category_id ?? ''}`);
            if (String(params.action).endsWith('_categories'))
                return [{ category_id: '1', category_name: 'One' }];
            return [
                'get_vod_streams',
                'get_series',
                'get_live_streams',
            ].includes(String(params.action))
                ? rows
                : [];
        }
    }
    const client = createProvider(
        { ...source, id: 'tiny' },
        new Transport('https://backend.invalid'),
        async () => undefined,
        {
            store: new MemoryStore(),
            resident: new ResidentLists(),
            now: () => NOW,
        }
    );
    assert.equal(client.listReady?.('movie'), false);
    await client.catalog('movie', '', 0, '', new AbortController().signal);
    assert.deepEqual(
        asked.filter((a) => a.startsWith('get_vod_streams')),
        ['get_vod_streams:1']
    );
    // Series are get_series, not get_series_streams: that broke series and Home.
    const series = await client.catalog(
        'series',
        '',
        0,
        '',
        new AbortController().signal
    );
    assert.ok(series.items.length > 0);
    const live = await client.catalog(
        'live',
        '',
        0,
        '',
        new AbortController().signal
    );
    assert.ok(live.items.length > 0);
    assert.ok(asked.includes('get_series:1'));
    assert.ok(asked.includes('get_live_streams:1'));
    assert.ok(!asked.some((a) => a.startsWith('get_series_streams')));
    // This week's popular titles are matched without any whole list.
    const titles: string[] = [];
    await client.eachTitle?.('series', new AbortController().signal, (t) => {
        titles.push(t);
    });
    assert.equal(titles.length, rows.length);
    // A search cancelled by the next one leaves the gathering running.
    const first = new AbortController();
    const cancelled = client.catalog('movie', '', 0, 'movie 3', first.signal);
    first.abort();
    await assert.rejects(cancelled);
    const found = await client.catalog(
        'movie',
        '',
        0,
        'movie 3',
        new AbortController().signal
    );
    assert.ok(found.total > 0);
    assert.ok(
        !asked.some((a) => /^get_(vod_streams|series|live_streams):$/.test(a)),
        'no whole list is ever asked for'
    );
});

test('a search without the whole list gathers titles a category at a time and keeps them', async (t) => {
    const data = new Map<string, string>();
    const previous = (globalThis as { localStorage?: unknown }).localStorage;
    Object.assign(globalThis, {
        localStorage: {
            getItem: (k: string) => data.get(k) ?? null,
            setItem: (k: string, v: string) => void data.set(k, v),
            removeItem: (k: string) => void data.delete(k),
        },
    });
    t.after(() => Object.assign(globalThis, { localStorage: previous }));
    const search = { ...source, id: 'search' };
    data.set(`mimet:list-unsaved:${search.id}:vod`, String(NOW));
    const asked: string[] = [];
    class Transport extends ProviderTransport {
        async request(
            _source: Source,
            _route: 'xtream' | 'stalker' | 'parse' | 'titles',
            params: Record<string, string | number>
        ) {
            // Without the TV service, titles come a category at a time.
            if (_route === 'titles') throw new Error('No TV service');
            asked.push(`${params.action}:${params.category_id ?? ''}`);
            if (params.action === 'get_vod_categories')
                return [
                    { category_id: '1', category_name: 'One' },
                    { category_id: '2', category_name: 'Two' },
                ];
            if (params.action !== 'get_vod_streams') return [];
            const art = rows.map((r) => ({
                ...r,
                stream_icon: `https://img.invalid/${r.stream_id}.jpg`,
            }));
            return params.category_id
                ? art.filter((r) => r.category_id === params.category_id)
                : art;
        }
    }
    const make = () =>
        createProvider(
            search,
            new Transport('https://backend.invalid'),
            async () => undefined,
            {
                store: new MemoryStore(),
                resident: new ResidentLists(),
                now: () => NOW,
            }
        );
    const signal = new AbortController().signal;
    const found = await make().catalog('movie', '', 0, 'movie 1', signal);
    // Movie 1 and Movie 10-19.
    assert.equal(found.total, 11);
    assert.ok(
        found.items.every((item) => !!item.poster),
        'artwork arrives'
    );
    const whole = () => asked.filter((a) => a === 'get_vod_streams:').length;
    const pieces = () =>
        asked.filter((a) => /^get_vod_streams:\d/.test(a)).length;
    // The whole film list in one answer froze the owner's TV for 18 s.
    assert.equal(whole(), 0);
    const gathered = pieces();
    // A new start reads the kept titles: no downloads again.
    const again = await make().catalog('movie', '', 0, 'movie 2', signal);
    assert.equal(again.total, 11);
    assert.equal(whole(), 0);
    assert.ok(pieces() <= gathered + 4, 'only artwork for the shown page');
});
