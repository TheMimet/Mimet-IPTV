import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    checkStorageSize,
    createProvider,
    ProviderTransport,
    ResidentLists,
    storageIsTiny,
} from '@iptvnator/tv/data-access';
import {
    checkWishes,
    loadMatches,
    matchInOnePass,
    personTitles,
    pickSurprise,
    popularRows,
    tvWishesDue,
} from '@iptvnator/tv/feature';
import {
    addWish,
    emptyHidden,
    seasonWish,
    titleWish,
    type Wish,
} from '@iptvnator/shared/interfaces';
import type { Kind, Source } from '@iptvnator/tv/util';
import { MemoryStore, NOW } from './catalog-fixtures';

/**
 * Every screen as the owner's LG TV uses it (13.8 MB storage, so no whole
 * list is kept): Home, films, series, live channels, search, details,
 * episodes and playback addresses. A real Xtream provider answers only its
 * own actions; v0.27.10 asked for one that does not exist and broke series
 * and live TV.
 */
const ACTIONS = new Set([
    'get_account_info',
    'get_vod_categories',
    'get_series_categories',
    'get_live_categories',
    'get_vod_streams',
    'get_series',
    'get_live_streams',
    'get_vod_info',
    'get_series_info',
    'get_short_epg',
]);
const categories = ['10', '11', '12'].map((id) => ({
    category_id: id,
    category_name: id === '12' ? 'TR SPOR' : `Category ${id}`,
}));
const make = (kind: string, count: number) =>
    Array.from({ length: count }, (_, i) => ({
        [kind === 'series' ? 'series_id' : 'stream_id']: i + 1,
        name: `${kind} title ${i + 1}`,
        category_id: categories[i % 3].category_id,
        container_extension: 'mkv',
        added: String(1700000000 + i),
        cover: `https://img.invalid/${kind}/${i}.jpg`,
    }));
/** Channels 3 and 6 show the same match in an hour, 9 only news. */
const guide = (channel: number) => {
    const title =
        channel === 3 || channel === 6
            ? 'Örnek Lig: Kuzeyspor - Güneyspor (Canlı)'
            : channel === 9
              ? 'Spor Haberleri'
              : '';
    const start = Math.floor(Date.now() / 1000) + 60;
    return title
        ? [
              {
                  id: '1',
                  title: Buffer.from(title).toString('base64'),
                  description: '',
                  start_timestamp: String(start),
                  stop_timestamp: String(start + 7200),
              },
          ]
        : [];
};
const source = (): Source => ({
    id: 'owner-tv',
    provider: 'xtream',
    name: 'Test',
    url: 'https://provider.invalid',
    username: 'user',
    password: 'password',
});
const lists: Record<string, Record<string, unknown>[]> = {
    get_vod_streams: [
        ...make('vod', 300),
        // Three copies of one film, two of them side by side.
        ...['Orbit Road', 'Orbit Road [TR SUB]', 'Orbit Road - TrDub'].map(
            (name, i) => ({
                stream_id: 901 + i,
                name: `${name} (2026)`,
                category_id: i < 2 ? '10' : '11',
                container_extension: 'mkv',
                added: String(1700000500 + i),
            })
        ),
    ],
    get_series: make('series', 200),
    get_live_streams: make('live', 200),
};

for (const service of [true, false])
    test(`every screen works on the owner TV without any whole list${service ? '' : ', without the TV service'}`, async (t) => {
        const nav = globalThis.navigator as unknown as Record<string, unknown>;
        const storage = Object.getOwnPropertyDescriptor(nav, 'storage');
        Object.defineProperty(nav, 'storage', {
            configurable: true,
            value: undefined,
        });
        Object.defineProperty(nav, 'webkitTemporaryStorage', {
            configurable: true,
            value: {
                queryUsageAndQuota: (done: (u: number, q: number) => void) =>
                    done(0, 13.8 * 1024 * 1024),
            },
        });
        const kept = new Map<string, string>();
        const previous = (globalThis as { localStorage?: unknown })
            .localStorage;
        const localStorage = {
            getItem: (k: string) => kept.get(k) ?? null,
            setItem: (k: string, v: string) => void kept.set(k, v),
            removeItem: (k: string) => void kept.delete(k),
        };
        const previousWindow = (globalThis as { window?: unknown }).window;
        Object.assign(globalThis, { localStorage, window: { localStorage } });
        t.after(async () => {
            Object.assign(globalThis, {
                localStorage: previous,
                window: previousWindow,
            });
            delete nav['webkitTemporaryStorage'];
            if (storage) Object.defineProperty(nav, 'storage', storage);
            else delete nav['storage'];
            await checkStorageSize();
        });
        await checkStorageSize();
        assert.equal(storageIsTiny(), true);

        const asked: string[] = [];
        const titles: string[] = [];
        class Provider extends ProviderTransport {
            async request(
                _source: Source,
                route: 'xtream' | 'stalker' | 'parse' | 'titles',
                params: Record<string, string | number>
            ) {
                const action = String(params.action ?? 'get_account_info');
                if (route === 'titles') {
                    // The TV service reduces a whole list to title lines itself.
                    titles.push(action);
                    if (!service)
                        throw new Error('Title lines need the TV service');
                    return lists[action]
                        .map((r) =>
                            [
                                r.stream_id ?? r.series_id,
                                r.category_id,
                                r.name,
                                r.container_extension,
                                r.cover,
                                r.added,
                            ].join('\t')
                        )
                        .join('\n');
                }
                asked.push(`${action}:${params.category_id ?? ''}`);
                // A real provider answers an unknown action with no list.
                if (!ACTIONS.has(action)) return { user_info: { auth: 0 } };
                if (action === 'get_account_info')
                    return {
                        user_info: {
                            auth: 1,
                            status: 'Active',
                            allowed_output_formats: ['m3u8', 'ts'],
                        },
                        server_info: {},
                    };
                if (action.endsWith('_categories')) return categories;
                if (action === 'get_vod_info')
                    return {
                        info: { plot: 'Plot' },
                        movie_data: {
                            stream_id: params.vod_id,
                            container_extension: 'mkv',
                        },
                    };
                if (action === 'get_series_info')
                    return {
                        info: { plot: 'Plot' },
                        episodes: {
                            '1': [
                                {
                                    id: '501',
                                    episode_num: 1,
                                    title: 'Pilot',
                                    container_extension: 'mp4',
                                },
                            ],
                        },
                    };
                if (action === 'get_short_epg')
                    return { epg_listings: guide(Number(params.stream_id)) };
                const all = lists[action];
                return params.category_id
                    ? all.filter((r) => r.category_id === params.category_id)
                    : all;
            }
        }
        const client = createProvider(
            source(),
            new Provider('https://backend.invalid'),
            async () => undefined,
            {
                store: new MemoryStore(),
                resident: new ResidentLists(),
                now: () => NOW,
            }
        );
        const signal = new AbortController().signal;
        await client.connect(signal);
        assert.equal(client.titlesReady?.('movie'), false, 'not gathered yet');

        // One card per film; its copies come from the category on screen.
        const newest = await client.catalog('movie', '10', 0, '', signal);
        const orbit = newest.items.filter((m) => /Orbit/.test(m.title));
        assert.equal(orbit.length, 1);
        const before = asked.length;
        const copies = await client.versions?.(orbit[0], signal);
        assert.deepEqual(
            copies?.map((m) => m.providerId),
            ['901', '902']
        );
        assert.equal(asked.length, before, 'copies ask the provider nothing');

        for (const kind of ['movie', 'series', 'live'] as Kind[]) {
            assert.equal(client.listReady?.(kind), false, kind);
            // The page as it opens, a chosen category and its second page.
            const first = await client.catalog(kind, '', 0, '', signal);
            assert.ok(first.items.length > 0, `${kind} opens`);
            assert.equal(first.categories.length, 3, `${kind} categories`);
            const chosen = await client.catalog(kind, '11', 0, '', signal);
            assert.ok(
                chosen.items.every((item) => item.category === '11'),
                `${kind} category`
            );
            const more = await client.catalog(kind, '10', 1, '', signal);
            assert.ok(more.items.length > 0, `${kind} second page`);
            // Search.
            const found = await client.catalog(kind, '', 0, 'title 7', signal);
            assert.ok(
                found.items.some((item) => item.title.endsWith('title 7')),
                `${kind} search`
            );
            if (service && kind !== 'live')
                assert.ok(
                    found.items.every((item) => !!item.poster),
                    `${kind} search shows artwork`
                );
            // Details, episodes and the address the player opens.
            const item = first.items[0];
            if (kind === 'series') {
                const episodes = await client.episodes(item, signal);
                assert.equal(episodes.length, 1);
                const play = await client.resolve(episodes[0], signal);
                assert.match(play.url, /\/series\/.+\/501\.mp4$/);
            } else {
                const detail =
                    kind === 'movie'
                        ? await client.details(item, signal)
                        : item;
                const play = await client.resolve(detail, signal);
                assert.match(
                    play.url,
                    kind === 'live' ? /\/1\.m3u8$/ : /\/movie\/.+\.mkv$/
                );
            }
        }
        // Home: this week's popular series matched, and "Ne izlesem?".
        const matched = await matchInOnePass(
            client,
            [{ kind: 'series', title: 'series title 4' }],
            signal
        );
        assert.equal(matched.length, 1);
        // Rotten Tomatoes rows: the titles gathered for search are enough.
        for (const kind of ['movie', 'series'] as Kind[])
            assert.equal(client.titlesReady?.(kind), true, `${kind} titles`);
        const popular = await popularRows(
            client,
            emptyHidden(),
            {
                movies: [3, 5, 8].map((n) => ({ titles: [`vod title ${n}`] })),
                series: [2, 4, 6].map((n) => ({
                    titles: [`series title ${n}`],
                })),
            },
            signal
        );
        assert.deepEqual(
            popular.map((row) => row.items.length),
            [3, 3]
        );
        const surprise = await pickSurprise(client, [], [], [], signal);
        assert.ok(surprise, 'Ne izlesem? finds a title');

        // "Bugünkü maçlar": sports channels only, one row for the match.
        let shown = 0;
        const today = await loadMatches(
            client,
            emptyHidden(),
            signal,
            () => shown++
        );
        assert.ok(today.total > 0 && today.total <= 45, `${today.total} read`);
        assert.equal(shown, today.done, 'the list fills as channels answer');
        assert.deepEqual(
            today.matches.map((m) => [m.home, m.away, m.league]),
            [['Kuzeyspor', 'Güneyspor', 'Örnek Lig']]
        );
        assert.deepEqual(
            today.matches[0].channels.map((c) => c.providerId).sort(),
            ['3', '6']
        );
        // "Oyuncu sayfası": what the source has of a person.
        const credit = (title: string, mediaType: 'movie' | 'tv') => ({
            tmdbId: 1,
            mediaType,
            title,
            year: null,
            posterUrl: null,
            character: null,
            crewJob: null,
        });
        const owned = await personTitles(
            client,
            [
                credit('series title 9', 'tv'),
                credit('Not here', 'movie'),
                credit('vod title 12', 'movie'),
            ],
            emptyHidden(),
            signal
        );
        assert.deepEqual(
            owned.map((item) => item.title),
            ['series title 9', 'vod title 12']
        );
        // "Gelince haber ver": a film, a season that is there and one not.
        for (const wish of [
            titleWish('movie', ['vod title 20'], {}, 1),
            titleWish('movie', ['Not here yet'], {}, 1),
            seasonWish('5', 'series title 5', 1, undefined, 1),
            seasonWish('5', 'series title 5', 2, undefined, 1),
        ])
            addWish(localStorage, wish as Wish);
        const news = await checkWishes(client, source(), signal);
        assert.deepEqual(
            news.map(({ wish, found }) => [wish.titles[0], found.id]).sort(),
            [
                ['series title 5', '5'],
                ['vod title 20', '20'],
            ]
        );
        assert.deepEqual(await checkWishes(client, source(), signal), []);
        assert.equal(tvWishesDue(Date.now()), false);

        assert.deepEqual(
            asked.filter((a) => !ACTIONS.has(a.split(':')[0])),
            [],
            'only real Xtream actions'
        );
        assert.deepEqual(
            asked.filter((a) =>
                /^get_(vod_streams|series|live_streams):$/.test(a)
            ),
            [],
            'no whole list is ever downloaded'
        );
        // Films and series searched once each through the service; live never.
        assert.deepEqual(titles, ['get_vod_streams', 'get_series']);
        client.dispose?.();
    });

test('when categories fail, a page reports it instead of downloading the whole list', async (t) => {
    const nav = globalThis.navigator as unknown as Record<string, unknown>;
    const storage = Object.getOwnPropertyDescriptor(nav, 'storage');
    Object.defineProperty(nav, 'storage', {
        configurable: true,
        value: undefined,
    });
    Object.defineProperty(nav, 'webkitTemporaryStorage', {
        configurable: true,
        value: {
            queryUsageAndQuota: (done: (u: number, q: number) => void) =>
                done(0, 13.8 * 1024 * 1024),
        },
    });
    t.after(async () => {
        delete nav['webkitTemporaryStorage'];
        if (storage) Object.defineProperty(nav, 'storage', storage);
        else delete nav['storage'];
        await checkStorageSize();
    });
    await checkStorageSize();
    const asked: string[] = [];
    class Failing extends ProviderTransport {
        async request(
            _source: Source,
            _route: 'xtream' | 'stalker' | 'parse',
            params: Record<string, string | number>
        ): Promise<unknown> {
            asked.push(`${params.action}:${params.category_id ?? ''}`);
            if (String(params.action).endsWith('_categories'))
                throw new Error('timeout');
            return lists.get_vod_streams;
        }
    }
    const client = createProvider(
        { ...source(), id: 'no-categories' },
        new Failing('https://backend.invalid'),
        async () => undefined,
        {
            store: new MemoryStore(),
            resident: new ResidentLists(),
            now: () => NOW,
        }
    );
    await assert.rejects(
        client.catalog('movie', '', 0, '', new AbortController().signal)
    );
    assert.ok(!asked.includes('get_vod_streams:'));
});
