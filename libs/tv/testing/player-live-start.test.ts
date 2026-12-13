import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { NativePlayer } from '@iptvnator/tv/data-access';
import { Media } from '@iptvnator/tv/util';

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
        t.mock.timers.tick(14000);
        assert.deepEqual(errors, []);
        t.mock.timers.tick(1000);
        t.mock.timers.tick(500);
        assert.deepEqual(errors, [], 'tried again as .ts first');
        assert.ok(shown().endsWith('7.ts'), shown());
        t.mock.timers.tick(15500);
        assert.equal(errors.length, 1, 'then the viewer is told');
    } finally {
        player.dispose();
        Object.assign(globalThis, previous);
    }
});
