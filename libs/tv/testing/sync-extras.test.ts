import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    SYNC_SETTING_AUDIO,
    SYNC_SETTING_SUBSIZE,
    SYNC_SETTING_TEXT,
    WatchSync,
    WatchSyncLog,
    openRemote,
    parseRemoteCommand,
    parseRemoteState,
    parseWatchSyncKey,
    relayEvent,
    remoteLinkTopics,
    sealRemote,
    syncLanguage,
    watchSyncAccount,
    watchSyncKeyClass,
    type WatchSyncEntry,
} from '@iptvnator/shared/interfaces';
import {
    applyTvFavorites,
    identity,
    initialData,
    tvFavoriteKeys,
    tvMediaFor,
    type Media,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
// The service's own merge rules (plain files for Vercel, not an Nx library).
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
    incomingItems,
    mergeItems,
    readDoc,
    reply,
    takeWrite,
    validAccount,
} from '../../../apps/phone-link/api/_watch-core.js';

function fakeService(clock: { now: number }) {
    const blobs: Record<string, unknown> = {};
    let writes = 0;
    const fetch = async (url: string, init?: RequestInit) => {
        const now = clock.now;
        let account: string | null;
        let items: unknown[] = [];
        if (init?.method === 'POST') {
            const body = JSON.parse(String(init.body));
            account = body.a;
            items = body.items;
        } else account = new URL(url).searchParams.get('a');
        if (!validAccount(account)) return new Response('{}', { status: 400 });
        const doc = readDoc(JSON.parse(JSON.stringify(blobs[account!] ?? null)));
        if (mergeItems(doc, incomingItems(items, now)) && takeWrite(doc, now)) {
            blobs[account!] = doc;
            writes++;
        }
        return new Response(JSON.stringify(reply(doc, now)), { status: 200 });
    };
    return { fetch, blobs, writes: () => writes };
}

function memoryStore() {
    const map = new Map<string, string>();
    return {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => void map.set(k, v),
    };
}

const SERVER = 'http://iptv.example.test:8080';
const source: Source = {
    id: 'tv-source',
    name: 'Test',
    provider: 'xtream',
    url: `${SERVER}/`,
    username: 'demo',
    password: 'secret',
};
const account = watchSyncAccount(SERVER, 'demo', 'secret')!;

function film(id: string, title: string): Media {
    return {
        id: identity(source, 'movie', id),
        sourceId: source.id,
        providerId: id,
        kind: 'movie',
        title,
        poster: 'http://img.example.test/p.jpg',
        raw: { stream_id: id, container_extension: 'mkv' },
    };
}

/** One device: its own clock, log and ledger, like the TV or the PC. */
function device(service: ReturnType<typeof fakeService>, now: () => number) {
    const store = memoryStore();
    return {
        sync: new WatchSync(account, { fetch: service.fetch, store, now }),
        favorites: new WatchSyncLog('fav', account, store, now),
        settings: new WatchSyncLog('set', account, store, now),
    };
}

test('new keys: favorites and settings are told apart; old apps ignore them', () => {
    assert.equal(watchSyncKeyClass('v:1'), 'position');
    assert.equal(watchSyncKeyClass('fv:1'), 'favorite');
    assert.equal(watchSyncKeyClass('fs:20'), 'favorite');
    assert.equal(watchSyncKeyClass('fl:30'), 'favorite');
    assert.equal(watchSyncKeyClass('p:audio'), 'setting');
    assert.equal(watchSyncKeyClass('x:1'), null);
    // v0.30.0 reads only positions: the new items are skipped there.
    assert.equal(parseWatchSyncKey('fv:1'), null);
    assert.equal(parseWatchSyncKey('p:audio'), null);
    // The service keeps them.
    const items = incomingItems(
        [
            { k: 'fv:1', s: 0, d: 0, w: 1, age: 0 },
            { k: 'p:subsize', s: 0, d: 0, w: 1, age: 0, m: 'm1.x' },
            { k: 'p:Bad', s: 0, d: 0, w: 1, age: 0 },
        ],
        1000
    );
    assert.deepEqual(
        items.map((i: { k: string }) => i.k),
        ['fv:1', 'p:subsize']
    );
});

test('old positions never push favorites out of the service', () => {
    const doc = readDoc(null);
    const now = 10_000_000;
    mergeItems(doc, incomingItems([{ k: 'fv:1', s: 0, d: 0, w: 1, age: 9_000_000 }], now));
    const many = [];
    for (let i = 0; i < 520; i++)
        many.push({ k: `v:${i}`, s: 10, d: 100, w: 0, age: 0 });
    mergeItems(doc, incomingItems(many, now));
    assert.ok(doc.items['fv:1'], 'the old favorite stays');
    assert.equal(
        Object.keys(doc.items).filter((k) => k.startsWith('v:')).length,
        500
    );
});

test('Listem: added on the PC shows on the TV, removed on the TV leaves the PC', async () => {
    const clock = { now: 1_800_000_000_000 };
    const service = fakeService(clock);
    const pc = device(service, () => clock.now);
    const tvClock = () => clock.now - 5 * 60_000;
    const tvDevice = device(service, tvClock);
    let tv: UserData = {
        ...initialData(),
        sources: [source],
        activeId: source.id,
        favorites: [film('100', 'Old TV Favorite')],
    };
    const tvEntries = () => {
        const favorites = tvFavoriteKeys(tv, [source]);
        const entries = tvDevice.favorites.observe(
            favorites.map((f) => ({ key: f.key }))
        );
        entries.forEach((e) => {
            const f = favorites.find((x) => x.key === e.key);
            if (e.watched && f) e.favorite = f.favorite;
        });
        return entries;
    };

    // First sync of both: the union.
    let pcList = new Set<string>(['fv:200']);
    const pcEntries = () =>
        pc.favorites.observe([...pcList].map((key) => ({ key })));
    const pcEntriesWithMeta = () =>
        pcEntries().map((e) =>
            e.key === 'fv:200' && e.watched
                ? { ...e, favorite: { kind: 'movie' as const, title: 'PC Film', ext: 'mp4' } }
                : e
        );
    let got = await pc.sync.run(pcEntriesWithMeta(), true);
    assert.deepEqual(got, []);
    got = await tvDevice.sync.run(tvEntries(), true);
    assert.deepEqual(
        got.map((e) => [e.key, e.watched, e.favorite?.title]),
        [['fv:200', true, 'PC Film']]
    );
    tv = applyTvFavorites(tv, [source], got);
    got.forEach((e) => tvDevice.favorites.accept(e));
    const added = tv.favorites.find((m) => m.providerId === '200')!;
    assert.equal(added.kind, 'movie');
    assert.equal(added.title, 'PC Film');
    assert.equal(added.raw['container_extension'], 'mp4');
    assert.equal(added.id, identity(source, 'movie', '200'));

    clock.now += 60_000;
    got = await pc.sync.run(pcEntries(), true);
    assert.deepEqual(got.map((e) => [e.key, e.watched]), [['fv:100', true]]);
    got.forEach((e) => {
        pc.favorites.accept(e);
        pcList.add(e.key);
    });

    // Nothing bounces back and forth.
    const writes = service.writes();
    clock.now += 60_000;
    assert.deepEqual(await tvDevice.sync.run(tvEntries(), true), []);
    assert.deepEqual(await pc.sync.run(pcEntries(), true), []);
    assert.equal(service.writes(), writes);

    // Removed on the TV.
    clock.now += 60_000;
    tv = { ...tv, favorites: tv.favorites.filter((m) => m.providerId !== '200') };
    await tvDevice.sync.run(tvEntries(), true);
    clock.now += 60_000;
    got = await pc.sync.run(pcEntries(), true);
    assert.deepEqual(got.map((e) => [e.key, e.watched]), [['fv:200', false]]);
    got.forEach((e) => pc.favorites.accept(e));
    pcList = new Set([...pcList].filter((k) => k !== 'fv:200'));
    // The PC's next run does not report it as its own removal again.
    assert.deepEqual(pc.sync.pending(pcEntries()), []);
    // And the TV drops a removal it receives.
    const back = applyTvFavorites(tv, [source], [
        { key: 'fv:100', seconds: 0, duration: 0, watched: false, updated: clock.now },
    ]);
    assert.equal(back.favorites.length, 0);
});

test('settings: a dub chosen on the TV becomes the PC preference, no ping-pong', async () => {
    const clock = { now: 1_800_000_000_000 };
    const service = fakeService(clock);
    const tvDevice = device(service, () => clock.now);
    const pc = device(service, () => clock.now + 120_000);
    // TV already had Turkish dub and English subtitles before the update.
    const tvSettings = (audio: string, text: string, size?: number) => {
        const present = [
            { key: SYNC_SETTING_AUDIO, tag: syncLanguage(audio) },
            { key: SYNC_SETTING_TEXT, tag: syncLanguage(text) },
        ];
        if (size) present.push({ key: SYNC_SETTING_SUBSIZE, tag: String(size) });
        return tvDevice.settings.observe(present, false);
    };
    await tvDevice.sync.run(tvSettings('tr', 'en-US'), true);
    clock.now += 10_000;
    const got = await pc.sync.run([], true);
    const byKey = (list: WatchSyncEntry[]) =>
        Object.fromEntries(list.map((e) => [e.key, e.tag]));
    assert.deepEqual(byKey(got), { 'p:audio': 'tur', 'p:text': 'eng' });
    got.forEach((e) => pc.settings.accept(e));

    // The PC applies it, then sees the same values as its own: nothing goes up.
    const pcPresent = [
        { key: SYNC_SETTING_AUDIO, tag: 'tur' },
        { key: SYNC_SETTING_TEXT, tag: 'eng' },
    ];
    assert.deepEqual(pc.sync.pending(pc.settings.observe(pcPresent, false)), []);

    // A bigger subtitle on the PC reaches the TV.
    clock.now += 60_000;
    const writes = service.writes();
    await pc.sync.run(
        pc.settings.observe(
            [...pcPresent, { key: SYNC_SETTING_SUBSIZE, tag: '48' }],
            false
        ),
        true
    );
    assert.equal(service.writes(), writes + 1);
    clock.now += 10_000;
    const tvGot = await tvDevice.sync.run(tvSettings('tr', 'en'), true);
    assert.deepEqual(byKey(tvGot), { 'p:subsize': '48' });
    // The service never sees the values in clear text.
    assert.doesNotMatch(JSON.stringify(service.blobs), /"tur"|"eng"|"48"/);
});

test('remote: same account, same sealed channel; others can neither read nor steer', () => {
    const a = remoteLinkTopics(account);
    const b = remoteLinkTopics(watchSyncAccount(`${SERVER}/get.php`, 'demo', 'secret')!);
    const other = remoteLinkTopics(watchSyncAccount(SERVER, 'demo', 'nope')!);
    assert.equal(a.commands, b.commands);
    assert.notEqual(a.commands, a.state);
    assert.notEqual(a.commands, other.commands);
    assert.match(a.commands, /^mimet-rc-[a-f0-9]{28}$/);
    const body = sealRemote(a, { c: 'seek', by: 30 });
    assert.doesNotMatch(body, /seek/);
    assert.deepEqual(parseRemoteCommand(openRemote(b, body)!.p), { c: 'seek', by: 30 });
    assert.equal(openRemote(other, body), null);
    // Relay SSE lines: messages only.
    assert.equal(relayEvent('{"event":"keepalive","time":1}'), null);
    assert.deepEqual(relayEvent(JSON.stringify({ event: 'message', id: 'x', time: 5, message: body })), {
        body,
        time: 5,
        id: 'x',
    });
});

test('remote commands are validated', () => {
    assert.equal(parseRemoteCommand({ c: 'rm -rf' }), null);
    assert.deepEqual(parseRemoteCommand({ c: 'channel', by: -1 }), { c: 'channel', by: -1 });
    assert.equal(parseRemoteCommand({ c: 'channel', by: 5 }), null);
    assert.equal(parseRemoteCommand({ c: 'seek', by: 0 }), null);
    assert.deepEqual(parseRemoteCommand({ c: 'seek', by: 99999 }), { c: 'seek', by: 3600 });
    assert.deepEqual(parseRemoteCommand({ c: 'text', i: -1 }), { c: 'text', i: -1 });
    assert.deepEqual(parseRemoteCommand({ c: 'search', q: '  Dune ', kind: 'series' }), {
        c: 'search',
        q: 'Dune',
        kind: 'series',
    });
    assert.equal(parseRemoteCommand({ c: 'search', q: ' ' }), null);
    assert.equal(
        parseRemoteCommand({ c: 'open', item: { kind: 'movie', id: '../x' } }),
        null
    );
    assert.equal(
        parseRemoteCommand({ c: 'open', item: { kind: 'episode', id: '9', title: 'x' } }),
        null,
        'an episode needs its series and season'
    );
    const state = parseRemoteState({
        view: 'player',
        paused: false,
        position: 61,
        duration: 3000,
        audio: ['Türkçe', 'İngilizce'],
        audioIndex: 1,
        text: [],
        textIndex: -1,
        playing: { kind: 'episode', title: 'Dizi', subtitle: 'S1 B2', poster: 'javascript:x' },
    })!;
    assert.equal(state.playing?.poster, undefined);
    assert.equal(state.audioIndex, 1);
});

test('open on TV: films, episodes, series and channels become TV items', () => {
    const movie = tvMediaFor(source, { kind: 'movie', id: '555', title: 'F', ext: 'mkv' })!;
    assert.equal(movie.id, identity(source, 'movie', '555'));
    assert.equal(movie.raw['stream_id'], '555');
    assert.equal(movie.raw['container_extension'], 'mkv');
    const episode = tvMediaFor(source, {
        kind: 'episode',
        id: '9001',
        title: 'Bölüm',
        series: '77',
        season: '2',
        episode: 3,
        ext: 'mp4',
    })!;
    assert.equal(episode.id, identity(source, 'episode', '77:2:9001'));
    assert.equal(episode.parentId, identity(source, 'series', '77'));
    assert.equal(episode.raw['container_extension'], 'mp4');
    const series = tvMediaFor(source, { kind: 'series', id: '77', title: 'S' })!;
    assert.equal(series.raw['series_id'], '77');
    const live = tvMediaFor(source, { kind: 'live', id: '12', title: 'Kanal' })!;
    assert.equal(live.kind, 'live');
    assert.equal(live.raw['stream_id'], '12');
});
