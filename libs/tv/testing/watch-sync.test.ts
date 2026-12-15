import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    WatchSync,
    WatchSyncSchedule,
    WATCH_SYNC_PUSH_GAP_MS,
    watchSyncAccount,
    watchSyncServer,
    type WatchSyncEntry,
} from '@iptvnator/shared/interfaces';
import {
    applyTvWatchSync,
    identity,
    initialData,
    recordProgress,
    resumeSeconds,
    tvWatchSyncEntries,
    tvWatchSyncGroups,
    type Media,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import { episodeExtension } from '@iptvnator/tv/data-access';
// The service's own merge rules, as deployed next to the phone link page
// (plain files for Vercel, not an Nx library).
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
    incomingItems,
    mergeItems,
    readDoc,
    reply,
    takeWrite,
    validAccount,
} from '../../../apps/phone-link/public/api/_watch-core.js';

/** The /api/sync handler on an in-memory blob, with its own clock. */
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
        const doc = readDoc(
            JSON.parse(JSON.stringify(blobs[account!] ?? null))
        );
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

function tvEpisode(): Media {
    return {
        id: identity(source, 'episode', '77:2:9001'),
        sourceId: source.id,
        providerId: '9001',
        kind: 'episode',
        title: 'Episode 3',
        parentId: identity(source, 'series', '77'),
        seriesTitle: 'Synthetic Series',
        season: 2,
        episode: 3,
        poster: 'http://img.example.test/s.jpg',
        raw: { id: '9001', container_extension: 'mkv' },
    };
}

test('the same account is found from differently typed addresses', () => {
    assert.equal(
        watchSyncServer('http://IPTV.example.test:8080/get.php?x=1'),
        'iptv.example.test:8080'
    );
    assert.equal(watchSyncServer('iptv.example.test'), 'iptv.example.test:80');
    const a = watchSyncAccount(`${SERVER}/`, 'demo', 'secret')!;
    const b = watchSyncAccount(
        'HTTP://iptv.example.test:8080/player_api.php',
        ' demo ',
        'secret'
    )!;
    assert.equal(a.id, b.id);
    assert.match(a.id, /^[a-f0-9]{64}$/);
    assert.notEqual(a.id, watchSyncAccount(SERVER, 'demo', 'other')!.id);
    assert.equal(watchSyncAccount(SERVER, '', 'secret'), null);
});

test('an episode stopped at minute 20 on the TV resumes there on the phone, with skewed clocks', async () => {
    const clock = { now: 1_800_000_000_000 };
    const service = fakeService(clock);
    const account = watchSyncAccount(SERVER, 'demo', 'secret')!;

    // TV: the clock runs 7 minutes behind.
    const tvClock = () => clock.now - 7 * 60_000;
    let tv: UserData = {
        ...initialData(),
        sources: [source],
        activeId: source.id,
    };
    tv = recordProgress(tv, {
        item: tvEpisode(),
        seconds: 1200,
        duration: 2700,
        updated: tvClock(),
    });
    const [group] = tvWatchSyncGroups(tv);
    assert.equal(group.account.id, account.id);
    const tvSync = new WatchSync(group.account, {
        fetch: service.fetch,
        store: memoryStore(),
        now: tvClock,
    });
    assert.deepEqual(
        await tvSync.run(tvWatchSyncEntries(tv, group.sources), true),
        []
    );
    assert.equal(service.writes(), 1);
    // The service sees ids and positions, never the title in clear text.
    assert.doesNotMatch(JSON.stringify(service.blobs), /Synthetic Series/);

    // Phone, 30 s later, clock 3 minutes ahead, has never seen the series.
    clock.now += 30_000;
    const phoneClock = () => clock.now + 3 * 60_000;
    const phone = new WatchSync(account, {
        fetch: service.fetch,
        store: memoryStore(),
        now: phoneClock,
    });
    const taken = await phone.run([], false);
    assert.equal(taken.length, 1);
    const [entry] = taken;
    assert.equal(entry.key, 'e:9001');
    assert.equal(entry.seconds, 1200);
    assert.equal(entry.meta?.series, '77');
    assert.equal(entry.meta?.season, '2');
    assert.equal(entry.meta?.seriesTitle, 'Synthetic Series');
    // Played 30 s ago on the phone's own clock.
    assert.equal(phoneClock() - entry.updated, 30_000);
    // A second read brings nothing new.
    assert.deepEqual(await phone.run([], false), []);
});

test('a film finished on the PC shows as watched on a TV that never opened it', async () => {
    const clock = { now: 1_800_000_000_000 };
    const service = fakeService(clock);
    const account = watchSyncAccount(SERVER, 'demo', 'secret')!;
    const pc = new WatchSync(account, {
        fetch: service.fetch,
        store: memoryStore(),
        now: () => clock.now,
    });
    const film: WatchSyncEntry = {
        key: 'v:555',
        seconds: 6000,
        duration: 6100,
        watched: true,
        updated: clock.now - 1000,
        meta: { kind: 'movie', title: 'Synthetic Film' },
    };
    const episode: WatchSyncEntry = {
        key: 'e:9001',
        seconds: 600,
        duration: 2700,
        watched: false,
        updated: clock.now - 500,
        meta: {
            kind: 'episode',
            title: '3. Bölüm',
            series: '77',
            season: '2',
            episode: 3,
        },
    };
    await pc.run([film, episode], true);

    clock.now += 10_000;
    let tv: UserData = {
        ...initialData(),
        sources: [source],
        activeId: source.id,
    };
    const [group] = tvWatchSyncGroups(tv);
    const tvSync = new WatchSync(group.account, {
        fetch: service.fetch,
        store: memoryStore(),
        now: () => clock.now,
    });
    const taken = await tvSync.run(
        tvWatchSyncEntries(tv, group.sources),
        false
    );
    tv = applyTvWatchSync(tv, group.sources, taken);
    const filmId = identity(source, 'movie', '555');
    assert.equal(tv.positions[filmId].watched, true);
    assert.equal(tv.positions[filmId].item.title, 'Synthetic Film');
    const episodeId = identity(source, 'episode', '77:2:9001');
    const progress = tv.positions[episodeId];
    assert.equal(resumeSeconds(progress), 600);
    assert.equal(progress.item.parentId, identity(source, 'series', '77'));
    // Same identity as the TV's own episode list, so it merges with it.
    assert.equal(progress.item.id, tvEpisode().id);
    // What came down is not sent straight back up.
    assert.equal(
        tvSync.pending(tvWatchSyncEntries(tv, group.sources)).length,
        0
    );
});

test('a newer position here is never replaced by an older one from elsewhere', async () => {
    const clock = { now: 1_800_000_000_000 };
    const service = fakeService(clock);
    const account = watchSyncAccount(SERVER, 'demo', 'secret')!;
    const other = new WatchSync(account, {
        fetch: service.fetch,
        store: memoryStore(),
        now: () => clock.now,
    });
    await other.run(
        [
            {
                key: 'e:9001',
                seconds: 300,
                duration: 2700,
                watched: false,
                updated: clock.now - 60_000,
            },
        ],
        true
    );
    let tv: UserData = {
        ...initialData(),
        sources: [source],
        activeId: source.id,
    };
    tv = recordProgress(tv, {
        item: tvEpisode(),
        seconds: 1500,
        duration: 2700,
        updated: clock.now - 1000,
    });
    const [group] = tvWatchSyncGroups(tv);
    const tvSync = new WatchSync(group.account, {
        fetch: service.fetch,
        store: memoryStore(),
        now: () => clock.now,
    });
    const taken = await tvSync.run(tvWatchSyncEntries(tv, group.sources), true);
    assert.deepEqual(taken, []);
    // And the service now holds the newer TV position.
    const reader = new WatchSync(account, {
        fetch: service.fetch,
        store: memoryStore(),
        now: () => clock.now,
    });
    const [latest] = await reader.run([], false);
    assert.equal(latest.seconds, 1500);
});

test('steady pushes stay rare; a stop pushes at once', () => {
    let now = 0;
    const schedule = new WatchSyncSchedule(() => now);
    assert.equal(schedule.next('start'), 'push');
    schedule.ran('push');
    now += 60_000;
    assert.equal(schedule.next('change'), null);
    assert.equal(schedule.next('flush'), 'push');
    now += WATCH_SYNC_PUSH_GAP_MS;
    assert.equal(schedule.next('change'), 'push');
});

test('the service refuses writes past its monthly allowance', () => {
    const doc = readDoc(null);
    const now = Date.UTC(2026, 11, 15);
    for (let i = 0; i < 1200; i++) assert.equal(takeWrite(doc, now), true);
    assert.equal(takeWrite(doc, now), false);
    assert.equal(takeWrite(doc, Date.UTC(2027, 0, 1)), true);
    assert.equal(validAccount('nope'), false);
});

test('a synced episode without a file extension borrows it from its series list', async () => {
    const synced: Media = { ...tvEpisode(), raw: { id: '9001' } };
    const asked: string[] = [];
    const ext = await episodeExtension(
        {
            async episodes(series: Media) {
                asked.push(series.providerId);
                return [
                    {
                        ...tvEpisode(),
                        providerId: '9000',
                        raw: { container_extension: 'mp4' },
                    },
                    { ...tvEpisode(), raw: { container_extension: 'mkv' } },
                ];
            },
        },
        synced,
        new AbortController().signal
    );
    assert.equal(ext, 'mkv');
    assert.deepEqual(asked, ['77']);
    // Its own extension needs no request.
    assert.equal(
        await episodeExtension(
            { episodes: async () => assert.fail('no request') },
            tvEpisode(),
            new AbortController().signal
        ),
        'mkv'
    );
});
