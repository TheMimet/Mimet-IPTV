import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { emptyHidden } from '@iptvnator/shared/interfaces';
import type { TvModel } from '@iptvnator/tv/feature';
import type { Media, ProviderClient } from '@iptvnator/tv/util';
import { browser } from './dom';

const film = (n: number, title: string, category = '1') =>
    ({ id: `m${n}`, title, category, kind: 'movie' }) as Media;

test('newest titles come from the kept list and stop after a row', async () => {
    const { newestRows } = await import('@iptvnator/tv/feature');
    let visited = 0;
    const list = [
        film(0, 'Aynı Film (2025)'),
        film(1, 'Aynı Film (2025) 4K', '1'),
        film(2, 'Gizli', '9'),
    ].concat(Array.from({ length: 500 }, (_, n) => film(n + 3, `Film ${n}`)));
    const client = {
        listReady: (kind: string) => kind !== 'movie',
        categoryList: async () => [
            { id: '1', name: 'Yeni' },
            { id: '9', name: 'Adult 18+' },
        ],
        eachTitle: async (
            _kind: string,
            _signal: AbortSignal,
            visit: (t: string, y: string, m: () => Media) => boolean | void
        ) => {
            for (const item of list) {
                visited++;
                if (visit(item.title, '', () => item) === false) return;
            }
        },
        catalog: async () => ({
            items: [film(1, 'Dizi A'), film(2, 'Dizi B'), film(3, 'Dizi C')],
            categories: [],
        }),
    } as unknown as ProviderClient;
    const rows = await newestRows(
        client,
        emptyHidden(),
        new AbortController().signal
    );
    assert.deepEqual(
        rows.map((row) => row.id),
        ['newest:movie', 'newest:series']
    );
    assert.equal(rows[0].items.length, 12);
    assert.ok(!rows[0].items.some((item) => item.title === 'Gizli'));
    assert.ok(visited < 20, `${visited} titles looked at`);
});

test('coloured keys: favorite, guide, subtitle and dub', async (t) => {
    const { useColourKeys } = await import('@iptvnator/tv/feature');
    const dom = browser(t);
    const calls: string[] = [];
    const movie = film(1, 'Film');
    const live = { ...film(2, 'Kanal'), kind: 'live' } as Media;
    let tv = {
        fullscreen: true,
        playing: movie,
        route: { view: 'detail' },
        favorite: (item: Media) => calls.push(`fav ${item.id}`),
    } as unknown as TvModel;
    const root = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(root);
    const Keys = () => {
        useColourKeys(tv, {
            blocked: false,
            guide: () => calls.push('guide'),
            subtitle: () => calls.push('subtitle'),
            audio: () => calls.push('audio'),
            reveal: () => calls.push('reveal'),
        });
        return null;
    };
    const press = (keyCode: number) => {
        const event = new dom.window.KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(event, 'keyCode', { value: keyCode });
        dom.window.document.body.dispatchEvent(event);
    };
    await act(() => render(h(Keys, {}), root));
    [403, 404, 405, 406, 13].forEach(press);
    assert.deepEqual(calls.splice(0), [
        'fav m1',
        'reveal',
        'subtitle',
        'reveal',
        'audio',
        'reveal',
    ]);
    tv = { ...tv, playing: live, route: { view: 'live' } } as TvModel;
    await act(() => render(h(Keys, {}), root));
    [404, 405].forEach(press);
    assert.deepEqual(calls.splice(0), ['guide']);
    await act(() => render(null, root));
});
