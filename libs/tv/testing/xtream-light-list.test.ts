import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createProvider,
    ProviderTransport,
    ResidentLists,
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
            _route: 'xtream' | 'stalker' | 'parse',
            params: Record<string, string | number>
        ) {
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
