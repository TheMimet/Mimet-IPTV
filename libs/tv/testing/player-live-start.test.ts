import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { NativePlayer } from '@iptvnator/tv/data-access';
import { Media } from '@iptvnator/tv/util';

const film: Media = {
    id: 'm',
    sourceId: 's',
    providerId: '9',
    kind: 'movie',
    title: 'Film',
    raw: {},
};

/** A film on a TV that stays silent; `ready` is the engine's readyState. */
async function silentFilm(t: TestContext, ready = 0) {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const dom = new JSDOM('<video></video>', {
        url: 'https://tv.invalid/',
        pretendToBeVisual: true,
    });
    const names = ['document', 'window', 'localStorage'] as const;
    const scope = globalThis as unknown as Record<string, unknown>;
    const previous = names.map((name) => scope[name]);
    Object.assign(scope, {
        document: dom.window.document,
        window: dom.window,
        localStorage: dom.window.localStorage,
    });
    const video = dom.window.document.querySelector(
        'video'
    ) as HTMLVideoElement;
    const state = { loads: 0, paused: false };
    Object.defineProperties(video, {
        load: { value: () => state.loads++ },
        play: { value: async () => void (state.paused = false) },
        pause: { value: () => void (state.paused = true) },
        paused: { get: () => state.paused },
        readyState: { get: () => ready },
    });
    const errors: string[] = [];
    const player = new NativePlayer(
        video,
        async () => undefined,
        (m) => errors.push(m),
        () => undefined
    );
    t.after(() => {
        player.dispose();
        names.forEach((name, i) => (scope[name] = previous[i]));
    });
    await player.play(film, { url: 'https://p.invalid/movie/u/p/9.mkv' }, 0);
    state.loads = 0;
    return {
        player,
        state,
        errors,
        tick: (ms: number) => t.mock.timers.tick(ms),
    };
}

test('a silent film is opened twice more, then the viewer is told', async (t) => {
    const { state, errors, tick } = await silentFilm(t);
    tick(9_999);
    assert.equal(state.loads, 0);
    tick(1);
    tick(1_000);
    assert.equal(state.loads, 1);
    assert.deepEqual(errors, []);
    tick(25_000);
    tick(1_000);
    assert.equal(state.loads, 2);
    assert.deepEqual(errors, []);
    tick(30_000);
    assert.equal(state.loads, 2);
    assert.equal(errors.length, 1);
});

test('a film the TV already has is not opened again while it buffers', async (t) => {
    const { state, tick } = await silentFilm(t, 1);
    tick(12_000);
    assert.equal(state.loads, 0);
});

test('a paused or closed film is left alone', async (t) => {
    const { player, state, errors, tick } = await silentFilm(t);
    player.pause();
    tick(40_000);
    assert.equal(state.loads, 0);
    player.stop();
    state.loads = 0;
    tick(40_000);
    assert.equal(state.loads, 0);
    assert.deepEqual(errors, []);
});

// On the owner's TV a live channel sometimes loaded forever with no error.
test('a live channel that neither plays nor fails is tried as .ts, then reported', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const dom = new JSDOM('<video></video>', { url: 'https://tv.invalid/' });
    const previous = {
        document: globalThis.document,
        window: globalThis.window,
        localStorage: (globalThis as { localStorage?: unknown }).localStorage,
    };
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
        localStorage: dom.window.localStorage,
    });
    const video = dom.window.document.querySelector('video');
    assert.ok(video);
    Object.defineProperties(video, {
        load: { value: () => undefined },
        play: { value: async () => undefined },
        pause: { value: () => undefined },
    });
    const errors: string[] = [];
    const player = new NativePlayer(
        video,
        async () => undefined,
        (m) => errors.push(m),
        () => undefined
    );
    const item: Media = {
        id: 'l',
        sourceId: 's',
        providerId: '7',
        kind: 'live',
        title: 'Channel',
        raw: {},
    };
    const shown = () =>
        video.querySelector('source')?.getAttribute('src') ??
        video.getAttribute('src') ??
        '';
    try {
        await player.play(
            item,
            { url: 'https://provider.invalid/live/u/p/7.m3u8' },
            0
        );
        assert.ok(shown().endsWith('7.m3u8'));
        t.mock.timers.tick(9000);
        assert.deepEqual(errors, []);
        t.mock.timers.tick(1000);
        t.mock.timers.tick(500);
        assert.deepEqual(errors, [], 'tried again as .ts first');
        assert.ok(shown().endsWith('7.ts'), shown());
        t.mock.timers.tick(10500);
        assert.equal(errors.length, 1, 'then the viewer is told');
    } finally {
        player.dispose();
        Object.assign(globalThis, previous);
    }
});
