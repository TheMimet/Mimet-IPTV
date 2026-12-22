import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ProviderTransport,
    titleLines,
    WORKER_SOURCE,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic',
    provider: 'xtream',
    name: 'Test',
    url: 'https://provider.invalid',
    username: 'user ',
    password: 'pass',
};
const films = [
    {
        stream_id: 1,
        name: 'Synthetic\tFilm',
        category_id: '4',
        container_extension: 'mkv',
        stream_icon: 'https://img.invalid/1.jpg',
        added: '17',
    },
    { name: 'No id' },
    { stream_id: 2, title: 'Second', category_id: 5 },
];

/** The worker's own source, run as the TV runs it, against a fake fetch. */
function runWorker(body: string, ok = true, live = false) {
    return new Promise<{ text?: string; error?: string }>((done) => {
        const scope: Record<string, unknown> = {
            postMessage: done,
            fetch: async () => ({
                ok,
                status: ok ? 200 : 500,
                text: async () => body,
            }),
        };
        new Function('self', WORKER_SOURCE)(scope);
        (scope.onmessage as (e: unknown) => void)({
            data: { url: 'https://provider.invalid/x', series: false, live },
        });
    });
}

test('the background worker turns a whole list into title lines', async () => {
    const reply = await runWorker('﻿' + JSON.stringify(films));
    assert.deepEqual(reply.text?.split('\n'), [
        '1\t4\tSynthetic Film\tmkv\thttps://img.invalid/1.jpg\t17',
        '2\t5\tSecond\t\t\t',
    ]);
    assert.equal((await runWorker('<html>', true)).error, 'SyntaxError');
    assert.equal((await runWorker('[]', false)).error, 'Error');
});

test('without the TV service the list is read by the worker with the account', async () => {
    class NoService extends ProviderTransport {
        async request(): Promise<unknown> {
            throw new Error('No TV service');
        }
    }
    const asked: [string, string][] = [];
    const read = titleLines(
        source,
        new NoService('https://backend.invalid'),
        async (url, type) => {
            asked.push([url, type]);
            return 'lines';
        }
    );
    assert.equal(await read('series', new AbortController().signal), 'lines');
    const url = new URL(asked[0][0]);
    assert.equal(url.pathname, '/player_api.php');
    assert.equal(url.searchParams.get('action'), 'get_series');
    assert.equal(url.searchParams.get('username'), 'user');
    assert.equal(url.searchParams.get('category_id'), null);
    assert.equal(asked[0][1], 'series');
    assert.equal(await read('live', new AbortController().signal), 'lines');
    assert.equal(
        new URL(asked[1][0]).searchParams.get('action'),
        'get_live_streams'
    );
    assert.equal(await read('other', new AbortController().signal), undefined);
});

test('the TV service is asked with the account first', async () => {
    const params: Record<string, unknown>[] = [];
    class Service extends ProviderTransport {
        async request(_s: Source, route: string, p: Record<string, unknown>) {
            assert.equal(route, 'titles');
            params.push(p);
            return 'service lines';
        }
    }
    const read = titleLines(
        source,
        new Service('https://backend.invalid'),
        async () => 'worker'
    );
    assert.equal(
        await read('vod', new AbortController().signal),
        'service lines'
    );
    assert.deepEqual(params, [
        { username: 'user', password: 'pass', action: 'get_vod_streams' },
    ]);
});

test('the worker answers newest first, as search results show them', async () => {
    const reply = await runWorker(
        JSON.stringify([
            { stream_id: 1, name: 'Old', added: '5' },
            { stream_id: 2, name: 'New', added: '9' },
            { stream_id: 3, name: 'Old too', added: '5' },
        ])
    );
    assert.deepEqual(
        reply.text?.split('\n').map((line) => line.split('\t')[0]),
        ['2', '1', '3']
    );
});

test('channels keep their order and say whether they can be watched back', async () => {
    const reply = await runWorker(
        JSON.stringify([
            { stream_id: 1, name: 'One', added: '5', tv_archive: 0 },
            {
                stream_id: 2,
                name: 'Two',
                added: '9',
                tv_archive: 1,
                tv_archive_duration: '7',
            },
        ]),
        true,
        true
    );
    assert.deepEqual(reply.text?.split('\n'), [
        '1\t\tOne\t\t\t5\t0\t',
        '2\t\tTwo\t\t\t9\t1\t7',
    ]);
});
