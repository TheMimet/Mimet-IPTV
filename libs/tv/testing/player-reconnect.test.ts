import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { NativePlayer } from '@iptvnator/tv/data-access';
import { Media } from '@iptvnator/tv/util';

test('a stream that drops mid-playback reopens at the same place before showing an error', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const dom = new JSDOM('<video></video>');
    const previous = {
        document: globalThis.document,
        window: globalThis.window,
    };
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
    });
    const video = dom.window.document.querySelector('video');
    assert.ok(video);
    let loads = 0;
    Object.defineProperties(video, {
        paused: { value: false },
        currentSrc: { get: () => video.src },
        load: { value: () => void loads++ },
        play: { value: async () => undefined },
        pause: { value: () => undefined },
        duration: { value: 3600, configurable: true },
        readyState: { value: 4 },
        currentTime: { value: 0, writable: true },
    });
    const errors: string[] = [];
    const player = new NativePlayer(
        video,
        async () => undefined,
        (m) => errors.push(m),
        () => undefined
    );
    const item: Media = {
        id: 'm',
        sourceId: 's',
        providerId: '1',
        kind: 'movie',
        title: 'Movie',
        raw: {},
    };
    try {
        await player.play(item, { url: 'https://cdn.invalid/movie.mkv' }, 0);
        video.dispatchEvent(new dom.window.Event('playing'));
        video.currentTime = 104;
        const before = loads;
        for (let drop = 1; drop <= 3; drop++) {
            // One drop can report itself more than once.
            for (let report = 0; report < 4; report++)
                video.dispatchEvent(new dom.window.Event('error'));
            assert.deepEqual(errors, [], `drop ${drop} is silent`);
            t.mock.timers.tick(2000);
            assert.equal(loads, before + drop);
            assert.ok(video.src.endsWith('/movie.mkv'));
            video.dispatchEvent(new dom.window.Event('playing'));
            video.dispatchEvent(new dom.window.Event('seeked'));
            assert.equal(video.currentTime, 104);
        }
        // A fourth drop within five minutes is shown.
        video.dispatchEvent(new dom.window.Event('error'));
        assert.equal(errors.length, 1);
    } finally {
        player.dispose();
        Object.assign(globalThis, previous);
    }
});

test('a stream that never played retries twice, then shows its error', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const dom = new JSDOM('<video></video>');
    const previous = {
        document: globalThis.document,
        window: globalThis.window,
    };
    Object.assign(globalThis, {
        document: dom.window.document,
        window: dom.window,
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
    try {
        await player.play(
            {
                id: 'l',
                sourceId: 's',
                providerId: '2',
                kind: 'live',
                title: 'Live',
                raw: {},
            },
            { url: 'https://cdn.invalid/live.ts' },
            0
        );
        // A provider that allows one connection may refuse while the last
        // stream is still closing: two quiet retries, then the error.
        for (let retry = 1; retry <= 2; retry++) {
            video.dispatchEvent(new dom.window.Event('error'));
            assert.deepEqual(errors, [], `retry ${retry} is silent`);
            t.mock.timers.tick(2500);
        }
        video.dispatchEvent(new dom.window.Event('error'));
        assert.equal(errors.length, 1);
    } finally {
        player.dispose();
        Object.assign(globalThis, previous);
    }
});

test('a live channel whose HLS is refused is tried once as MPEG-TS', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const dom = new JSDOM('<video></video>', { url: 'http://localhost/' });
    const previous = {
        document: globalThis.document,
        window: globalThis.window,
        localStorage: globalThis.localStorage,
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
    try {
        await player.play(
            {
                id: 'l',
                sourceId: 's',
                providerId: '7',
                kind: 'live',
                title: 'Live',
                raw: {},
            },
            { url: 'http://p.invalid:8080/live/u/p/7.m3u8' },
            0
        );
        // HLS goes through <source>; its rejection reaches the player.
        video
            .querySelector('source')
            ?.dispatchEvent(new dom.window.Event('error'));
        assert.deepEqual(errors, []);
        t.mock.timers.tick(300);
        assert.equal(video.src, 'http://p.invalid:8080/live/u/p/7.ts');
        for (let retry = 1; retry <= 2; retry++) {
            video.dispatchEvent(new dom.window.Event('error'));
            assert.deepEqual(errors, []);
            t.mock.timers.tick(2500);
            assert.equal(video.src, 'http://p.invalid:8080/live/u/p/7.ts');
        }
        video.dispatchEvent(new dom.window.Event('error'));
        assert.equal(errors.length, 1);
    } finally {
        player.dispose();
        Object.assign(globalThis, previous);
    }
});
