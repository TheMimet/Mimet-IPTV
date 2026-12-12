import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { h, render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { useHomeShowcase } from '@iptvnator/tv/feature';
import type { Media, ProviderClient } from '@iptvnator/tv/util';

// v0.27.3 to v0.27.6 froze the owner's TV: the showcase handed out a fresh
// copy of its title on every render, and the metadata lookup keyed on that
// identity reran, set state and rendered again, endlessly.
test('the Home showcase keeps one object per title, so lookups keyed on it settle', async () => {
    const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
    const previous = { document: globalThis.document, window: globalThis.window };
    Object.assign(globalThis, { document: dom.window.document, window: dom.window });
    const film = { id: 'f1', kind: 'movie', title: 'Film', raw: {} } as Media;
    const home = [film];
    const client = {
        details: async (item: Media) => ({ ...item, backdrop: 'b.jpg' }),
    } as unknown as ProviderClient;
    let lookups = 0;
    function Probe() {
        const showcase = useHomeShowcase(client, true, [], home);
        const [, setLooked] = useState(0);
        useEffect(() => {
            if (!showcase.item) return;
            lookups++;
            // Like useMetadata: a lookup that answers at once sets state.
            void Promise.resolve().then(() => setLooked((n) => n + 1));
        }, [showcase.item]);
        return null;
    }
    const root = document.getElementById('root')!;
    try {
        await act(async () => {
            render(h(Probe, {}), root);
        });
        for (let i = 0; i < 20; i++)
            await act(async () => {
                await new Promise((done) => setTimeout(done, 0));
            });
        assert.ok(lookups <= 3, `lookups settled (${lookups})`);
    } finally {
        render(null, root);
        Object.assign(globalThis, previous);
    }
});
