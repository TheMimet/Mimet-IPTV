import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { NativePlayer, preparedTracks } from '@iptvnator/tv/data-access';
import type { Media, Progress } from '@iptvnator/tv/util';

const film: Media = {
    id: 'm',
    sourceId: 's',
    providerId: '9',
    kind: 'movie',
    title: 'Film',
    raw: {},
};
const settle = (ms = 5) => new Promise((done) => setTimeout(done, ms));

/** A TV and an account with `connections` allowed; `log` is what happened in order. */
function tv(t: TestContext, connections: number) {
    const dom = new JSDOM('<video></video>', { url: 'https://tv.invalid/' });
    const names = ['document', 'window', 'localStorage', 'fetch'] as const;
    const scope = globalThis as unknown as Record<string, unknown>;
    const previous = names.map((name) => scope[name]);
    const log: string[] = [];
    const net = { status: 206, signal: undefined as AbortSignal | undefined };
    Object.assign(scope, {
        document: dom.window.document,
        window: dom.window,
        localStorage: dom.window.localStorage,
        fetch: async (_url: string, init: RequestInit) => {
            net.signal = init.signal ?? undefined;
            log.push(`read, video ${video.hasAttribute('src')}`);
            return {
                status: net.status,
                arrayBuffer: async () => new ArrayBuffer(64),
            };
        },
    });
    dom.window.localStorage.setItem(
        'mimet:account:s',
        JSON.stringify({
            expires: null,
            maxConnections: connections,
            checkedAt: 1,
        })
    );
    const video = dom.window.document.querySelector(
        'video'
    ) as HTMLVideoElement;
    const state = { paused: true, hidden: false };
    Object.defineProperty(dom.window.document, 'hidden', {
        get: () => state.hidden,
    });
    Object.defineProperties(video, {
        load: {
            value: () =>
                log.push(video.hasAttribute('src') ? 'open' : 'let go'),
        },
        play: { value: async () => void (state.paused = false) },
        pause: { value: () => void (state.paused = true) },
        paused: { get: () => state.paused },
        readyState: { get: () => (video.hasAttribute('src') ? 4 : 0) },
        currentSrc: { get: () => video.src },
        duration: { get: () => 3600 },
        seekable: {
            get: () => ({ length: 1, start: () => 0, end: () => 3600 }),
        },
        currentTime: { value: 0, writable: true },
    });
    const saved: Progress[] = [];
    const player = new NativePlayer(
        video,
        async (progress) => void saved.push(progress),
        () => undefined,
        () => undefined
    );
    t.after(() => {
        player.dispose();
        names.forEach((name, i) => (scope[name] = previous[i]));
    });
    const emit = (name: string) =>
        video.dispatchEvent(new dom.window.Event(name));
    const show = (hidden: boolean) => {
        state.hidden = hidden;
        dom.window.document.dispatchEvent(
            new dom.window.Event('visibilitychange')
        );
    };
    return { player, video, state, saved, log, net, emit, show };
}
const url = (name: string) => `https://p.invalid/movie/u/p/${name}.mkv`;

test('with one connection the track names are read before the film opens', async (t) => {
    const f = tv(t, 1);
    await f.player.play(film, { url: url('1') }, 0);
    assert.deepEqual(f.log, ['let go', 'read, video false', 'open']);
    assert.ok(preparedTracks(url('1')));
    assert.ok(f.net.signal?.aborted, 'the connection is closed');
});

test('a server that would send the whole film is stopped and the film opens', async (t) => {
    const f = tv(t, 1);
    f.net.status = 200;
    await f.player.play(film, { url: url('2') }, 0);
    assert.ok(f.net.signal?.aborted);
    assert.equal(f.log[f.log.length - 1], 'open');
    assert.equal(preparedTracks(url('2')), undefined);
});

test('with more connections the film opens at once', async (t) => {
    const f = tv(t, 2);
    await f.player.play(film, { url: url('3') }, 0);
    assert.deepEqual(f.log, ['let go', 'open']);
});

test('the stream is let go in the background and comes back at its place', async (t) => {
    const f = tv(t, 2);
    await f.player.play(film, { url: url('4') }, 0);
    f.emit('playing');
    f.video.currentTime = 1200;
    f.show(true);
    assert.ok(!f.video.hasAttribute('src'));
    assert.equal(f.saved[f.saved.length - 1].seconds, 1200);
    // The empty player must not count as the start of the film.
    f.video.currentTime = 0;
    f.player.persist();
    assert.equal(f.saved[f.saved.length - 1].seconds, 1200);
    f.show(false);
    await settle();
    assert.equal(f.video.src, url('4'));
    f.emit('playing');
    f.emit('seeked');
    assert.equal(f.video.currentTime, 1200);
});

test('a film the viewer paused opens again only when they play it', async (t) => {
    const f = tv(t, 2);
    await f.player.play(film, { url: url('5') }, 0);
    f.emit('playing');
    f.player.pause();
    f.show(true);
    f.show(false);
    await settle();
    assert.ok(!f.video.hasAttribute('src'));
    f.player.toggle();
    await settle();
    assert.equal(f.video.src, url('5'));
});

test('a film that ended stays, so the next episode can follow', async (t) => {
    const f = tv(t, 2);
    await f.player.play(film, { url: url('6') }, 0);
    f.emit('playing');
    Object.defineProperty(f.video, 'ended', { value: true });
    f.emit('ended');
    f.show(true);
    assert.equal(f.video.src, url('6'));
});
