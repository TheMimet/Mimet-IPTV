import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    DirectProviderTransport,
    firstAnswer,
    ProviderRequestError,
    pauseTitleWarm,
    RequestQueue,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

const live = () => new AbortController().signal;
const settle = () => new Promise((done) => setImmediate(done));
/** Tries that answer by hand. */
function tries() {
    const list: {
        signal: AbortSignal;
        done: (v: string) => void;
        fail: (e: Error) => void;
    }[] = [];
    const ask = (signal: AbortSignal) =>
        new Promise<string>((done, fail) => list.push({ signal, done, fail }));
    return { list, ask };
}

test('a silent request is asked again and the silent one is stopped', async () => {
    const { list, ask } = tries();
    const answer = firstAnswer(ask, live(), [5]);
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(list.length, 2);
    list[1].done('second');
    assert.equal(await answer, 'second');
    assert.equal(list[0].signal.aborted, true);
    assert.equal(list[1].signal.aborted, false);
});

test('a slow first answer still counts, and the repeat is stopped', async () => {
    const { list, ask } = tries();
    const answer = firstAnswer(ask, live(), [5]);
    await new Promise((done) => setTimeout(done, 20));
    list[1].fail(new Error('refused'));
    await settle();
    list[0].done('first');
    assert.equal(await answer, 'first');
});

test('a quick failure is told at once; giving up stops every try', async () => {
    const quick = tries();
    const failed = firstAnswer(quick.ask, live(), [1000]);
    quick.list[0].fail(new Error('down'));
    await assert.rejects(failed, /down/);
    const { list, ask } = tries();
    const owner = new AbortController();
    const given = firstAnswer(ask, owner.signal, [5]);
    await new Promise((done) => setTimeout(done, 20));
    owner.abort();
    await assert.rejects(given, { name: 'AbortError' });
    assert.deepEqual(
        list.map((one) => one.signal.aborted),
        [true, true]
    );
});

test('at most two repeats run together, and their places come back', async () => {
    const all = [1, 2, 3].map(() => tries());
    const answers = all.map((t) => firstAnswer(t.ask, live(), [5]));
    await new Promise((done) => setTimeout(done, 30));
    const sent = () => all.reduce((sum, t) => sum + t.list.length, 0);
    assert.equal(sent(), 5);
    all.forEach((t) => t.list[0].done('ok'));
    await Promise.all(answers);
    const { list, ask } = tries();
    const next = firstAnswer(ask, live(), [5]);
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(list.length, 2);
    list[0].done('ok');
    await next;
});

test('the newest waiting request goes first; one given up leaves the queue', async () => {
    const queue = new RequestQueue(1);
    const order: string[] = [];
    let free: () => void = () => undefined;
    const first = queue.run(live(), () => new Promise<void>((d) => (free = d)));
    const gone = new AbortController();
    const runs = [
        queue.run(live(), async () => void order.push('background')),
        queue.run(gone.signal, async () => void order.push('given up')),
        queue.run(live(), async () => void order.push('page')),
    ];
    gone.abort();
    await assert.rejects(runs[1], { name: 'AbortError' });
    free();
    await Promise.all([first, runs[0], runs[2]]);
    assert.deepEqual(order, ['page', 'background']);
    await queue.run(live(), async () => void order.push('later'));
    assert.equal(order.length, 3);
});

test('a provider that leaves one connection unanswered still answers the page', async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const signals: AbortSignal[] = [];
    globalThis.fetch = ((_url: string, init: RequestInit) => {
        signals.push(init.signal as AbortSignal);
        return signals.length === 1
            ? new Promise(() => undefined)
            : Promise.resolve(new Response('[{"category_id":"1"}]'));
    }) as typeof fetch;
    const source = {
        provider: 'xtream',
        url: 'http://x.example',
        username: 'u',
        password: 'p',
    } as Source;
    const transport = new DirectProviderTransport();
    const reply = transport.request(
        source,
        'xtream',
        { action: 'get_vod_categories' },
        live()
    );
    await settle();
    t.mock.timers.tick(4000);
    assert.deepEqual(await reply, [{ category_id: '1' }]);
    assert.equal(signals[0].aborted, true);
    // A refusal is told as before.
    globalThis.fetch = (async () =>
        new Response('', { status: 503 })) as typeof fetch;
    await assert.rejects(
        transport.request(source, 'xtream', { action: 'x' }, live()),
        (error: ProviderRequestError) => error.status === 503
    );
});

test('fewer requests run beside a stream, and all of them go on after it', async (t) => {
    t.after(() => pauseTitleWarm(false));
    const queue = new RequestQueue();
    const free: (() => void)[] = [];
    const ask = () =>
        queue.run(live(), () => new Promise<void>((done) => free.push(done)));
    const settle = () => new Promise((done) => setTimeout(done, 5));
    pauseTitleWarm(true);
    const all = [ask(), ask(), ask(), ask(), ask(), ask()];
    await settle();
    assert.equal(free.length, 2);
    pauseTitleWarm(false);
    free[0]();
    await settle();
    assert.equal(free.length, 5);
    while (free.length < 6) {
        free[1]();
        await settle();
    }
    free.forEach((done) => done());
    await Promise.all(all);
});
