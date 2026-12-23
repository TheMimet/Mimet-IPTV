import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    WatchSync,
    WatchSyncLog,
    watchSyncAccount,
} from '@iptvnator/shared/interfaces';
import { identity, type Source } from '@iptvnator/tv/util';
// The service's own merge rules (plain files for Vercel, not an Nx library).
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
    incomingItems,
    mergeItems,
    readDoc,
    reply,
} from '../../../apps/phone-link/api/_watch-core.js';

test('channel order and episode counts travel between two devices', async () => {
    const account = watchSyncAccount('http://demo.test', 'demo', 'demo');
    assert.ok(account);
    let doc = readDoc(null);
    const service = async (_url: string, init?: RequestInit) => {
        if (init?.body) {
            const body = JSON.parse(String(init.body));
            mergeItems(doc, incomingItems(body.items, Date.now()));
            doc = readDoc(JSON.parse(JSON.stringify(doc)));
        }
        return new Response(JSON.stringify(reply(doc, Date.now())));
    };
    const device = () => {
        const kept = new Map<string, string>();
        const store = {
            getItem: (key: string) => kept.get(key) ?? null,
            setItem: (key: string, value: string) => void kept.set(key, value),
        };
        return {
            log: new WatchSyncLog('x', account, store),
            sync: new WatchSync(account, {
                endpoint: 'http://sync.test',
                store,
                fetch: service,
            }),
        };
    };
    const order = Array.from({ length: 300 }, (_, i) => 100000 + i).join(',');
    const tv = device();
    const phone = device();
    const state = [
        { key: 'o:live', tag: order },
        { key: 'n:77', tag: '12/12' },
    ];
    await tv.sync.run(tv.log.observe(state, false), true);
    const got = await phone.sync.run([], true);
    assert.deepEqual(
        got.map((e) => [e.key, e.tag]).sort(),
        state.map((e) => [e.key, e.tag]).sort()
    );
    got.forEach((e) => phone.log.accept(e));
    assert.equal(phone.sync.pending(phone.log.observe(state, false)).length, 0);
    // The phone's own list from before the first exchange must not win.
    const old = device();
    const mine = old.log.observe([{ key: 'o:live', tag: '1,2' }], false);
    const taken = await old.sync.run(mine, true);
    assert.equal(taken.find((e) => e.key === 'o:live')?.tag, order);
});

test('the TV keeps the shared channel order and seen episodes', async () => {
    const kept: Record<string, string> = {};
    const before = (globalThis as { localStorage?: Storage }).localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) => kept[key] ?? null,
            setItem: (key: string, value: string) => void (kept[key] = value),
        },
    });
    try {
        const { applySyncedHome, syncedHomeEntries } = await import(
            '@iptvnator/tv/feature'
        );
        const source = { id: 's', provider: 'xtream' } as Source;
        const entry = (key: string, tag: string) =>
            ({ key, tag, watched: true, seconds: 0, duration: 0, updated: 1 });
        applySyncedHome([source], [entry('o:live', '5,3')], [entry('n:9', '4/2')]);
        const account = watchSyncAccount('http://demo.test', 'demo', 'demo');
        assert.ok(account);
        const log = (name: string) =>
            new WatchSyncLog(name, account, globalThis.localStorage);
        assert.deepEqual(
            syncedHomeEntries([source], log('ord'), log('epi')).map((e) => [
                e.key,
                e.tag,
            ]),
            [
                ['o:live', '5,3'],
                ['n:9', '4/2'],
            ]
        );
        assert.equal(
            JSON.parse(kept['mimet:channel-order:s'])[0],
            identity(source, 'live', '5')
        );
    } finally {
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: before,
        });
    }
});
