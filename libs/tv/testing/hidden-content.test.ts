import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Catalog, Media, ProviderClient } from '@iptvnator/tv/util';
import { JSDOM } from 'jsdom';
import {
    allCategories,
    hideCategory,
    hideChannel,
    hiddenTotal,
    withHiddenContent,
} from '../feature/src/hidden-content';

const channel = (id: string, category: string): Media => ({
    id: `src:live:${id}`,
    sourceId: 'src',
    providerId: id,
    kind: 'live',
    title: `Channel ${id}`,
    category,
});

function fakeClient(): ProviderClient {
    const categories = [
        { id: 'news', name: 'News' },
        { id: 'kids', name: 'Kids' },
    ];
    return {
        capabilities: {
            live: true,
            movies: true,
            series: true,
            epg: false,
        },
        connect: async () => {
            throw new Error('unused');
        },
        catalog: async (kind, category): Promise<Catalog> => ({
            items: [
                channel('1', 'news'),
                channel('2', 'kids'),
                channel('3', 'news'),
            ]
                .filter((item) => !category || item.category === category)
                .map((item) => ({ ...item, kind })),
            total: 3,
            page: 0,
            categories,
        }),
        categoryList: async () => categories,
        details: async (item) => item,
        episodes: async () => [],
        epg: async () => [],
        resolve: async () => {
            throw new Error('unused');
        },
        dispose: () => undefined,
    };
}

test('hidden categories and channels never reach the lists', async (t) => {
    const dom = new JSDOM('', { url: 'https://tv.example/' });
    const previous = globalThis.window;
    Object.assign(globalThis, { window: dom.window });
    t.after(() => {
        dom.window.close();
        Object.assign(globalThis, { window: previous });
    });
    const signal = new AbortController().signal;
    const client = withHiddenContent(fakeClient(), 'src');

    let page = await client.catalog('live', '', 0, '', signal);
    assert.equal(page.items.length, 3);

    assert.equal(hideCategory('src', 'live', 'kids', true), true);
    assert.equal(hideChannel(channel('3', 'news'), true), true);
    assert.equal(hiddenTotal('src'), 2);

    page = await client.catalog('live', '', 0, '', signal);
    assert.deepEqual(
        page.items.map((item) => item.providerId),
        ['1']
    );
    assert.deepEqual(
        page.categories.map((c) => c.id),
        ['news']
    );
    assert.deepEqual(
        (await client.categoryList!('live', signal)).map((c) => c.id),
        ['news']
    );
    // Settings still lists every category, so a hidden one can come back.
    assert.equal((await allCategories(client, 'live', signal)).length, 2);
    // Films keep their own hidden list.
    page = await client.catalog('movie', '', 0, '', signal);
    assert.equal(page.categories.length, 2);

    hideCategory('src', 'live', 'kids', false);
    hideChannel(channel('3', 'news'), false);
    page = await client.catalog('live', '', 0, '', signal);
    assert.equal(page.items.length, 3);
});
