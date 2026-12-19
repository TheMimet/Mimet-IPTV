import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ProviderRequestError,
    RetryingGateway,
    type ProviderGateway,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

const source = { id: 's', provider: 'xtream' } as unknown as Source;

function gateway(failures: unknown[], answer: unknown = ['ok']) {
    let calls = 0;
    const inner: ProviderGateway = {
        async request() {
            const failure = failures[calls++];
            if (failure) throw failure;
            return answer;
        },
        clear: () => undefined,
    };
    return { inner, calls: () => calls };
}

const dropped = () =>
    new ProviderRequestError(502, true, false, false, 'NETWORK');

test('a quick provider drop is asked once more', async () => {
    const g = gateway([dropped()]);
    const retrying = new RetryingGateway(g.inner, 1);
    const value = await retrying.request(
        source,
        'xtream',
        { action: 'get_series_categories' },
        new AbortController().signal
    );
    assert.deepEqual(value, ['ok']);
    assert.equal(g.calls(), 2);
});

test('only once: a second drop is reported', async () => {
    const g = gateway([dropped(), dropped()]);
    await assert.rejects(
        new RetryingGateway(g.inner, 1).request(
            source,
            'xtream',
            {},
            new AbortController().signal
        ),
        ProviderRequestError
    );
    assert.equal(g.calls(), 2);
});

test('a request that hit the deadline is not repeated', async () => {
    const late = new ProviderRequestError(504, true, false, false, 'ETIMEDOUT');
    const g = gateway([late]);
    await assert.rejects(
        new RetryingGateway(g.inner, 1).request(
            source,
            'xtream',
            {},
            new AbortController().signal
        )
    );
    assert.equal(g.calls(), 1);
});

test('a slow failure is not repeated', async () => {
    let now = 0;
    const g = gateway([dropped()]);
    const inner: ProviderGateway = {
        async request(...args) {
            now += 20_000;
            return g.inner.request(...args);
        },
        clear: () => undefined,
    };
    await assert.rejects(
        new RetryingGateway(inner, 1, () => now).request(
            source,
            'xtream',
            {},
            new AbortController().signal
        )
    );
    assert.equal(g.calls(), 1);
});

test('a refused login or a cancelled request is not repeated', async () => {
    const g = gateway([new ProviderRequestError(401, true)]);
    await assert.rejects(
        new RetryingGateway(g.inner, 1).request(
            source,
            'xtream',
            {},
            new AbortController().signal
        )
    );
    assert.equal(g.calls(), 1);
    const abort = new AbortController();
    const h = gateway([dropped()]);
    abort.abort();
    await assert.rejects(
        new RetryingGateway(h.inner, 1).request(
            source,
            'xtream',
            {},
            abort.signal
        )
    );
    assert.equal(h.calls(), 1);
});

test('M3U playlists and title lists are not repeated', async () => {
    const g = gateway([dropped()]);
    await assert.rejects(
        new RetryingGateway(g.inner, 1).request(
            source,
            'parse',
            {},
            new AbortController().signal
        )
    );
    assert.equal(g.calls(), 1);
});
