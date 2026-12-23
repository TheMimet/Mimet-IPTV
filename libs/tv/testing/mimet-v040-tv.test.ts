import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    emptyHidden,
    readWishes,
    titleWish,
    watchSyncAccount,
    WatchSyncLog,
    type Wish,
} from '@iptvnator/shared/interfaces';
import {
    applySyncedLists,
    listEntries,
    pickFilms,
    seriesFacts,
} from '@iptvnator/tv/feature';
import {
    initialData,
    type Media,
    type ProviderClient,
    type UserData,
} from '@iptvnator/tv/util';

const memory = () => {
    const data = new Map<string, string>();
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
        removeItem: (key: string) => void data.delete(key),
    } as unknown as Storage;
};
const film = (id: string, title: string): Media =>
    ({ id, title, kind: 'movie', sourceId: 'a', raw: {} }) as unknown as Media;

test('Ne izlesem? offers unwatched films of the source that fit', async (t) => {
    const asked: string[] = [];
    const before = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
        asked.push(String(url));
        return {
            ok: true,
            json: async () => ({
                films: [
                    { titles: ['One'], critics: 90, minutes: 90 },
                    { titles: ['Two', 'İki'], critics: 90, minutes: 95 },
                    { titles: ['Seen'], critics: 90, minutes: 95 },
                    { titles: ['Weak'], critics: 61, minutes: 95 },
                    { titles: ['Absent'], critics: 99, minutes: 95 },
                ],
            }),
        };
    }) as unknown as typeof fetch;
    t.after(() => (globalThis.fetch = before));
    let walks = 0;
    const client = {
        eachTitle: async (
            _kind: string,
            _signal: AbortSignal,
            visit: (t: string, y: string, m: () => Media) => void
        ) => {
            walks++;
            ['One', 'TR: İki', 'Seen', 'Weak'].forEach((name) =>
                visit(name, '', () => film(name, name))
            );
        },
    } as unknown as ProviderClient;
    const data: UserData = {
        ...initialData(),
        activeId: 'a',
        positions: {
            Seen: {
                item: film('Seen', 'Seen'),
                seconds: 900,
                duration: 5000,
                updated: 1,
            },
        },
    };
    const run = (score: number) =>
        pickFilms(
            client,
            data,
            { genre: 'comedy', score, length: 'short' },
            'https://pick.invalid',
            emptyHidden(),
            new AbortController().signal
        ).then((list) => list.map((p) => p.media.title).sort());
    assert.deepEqual(await run(75), ['One', 'TR: İki']);
    assert.deepEqual(await run(60), ['One', 'TR: İki', 'Weak']);
    assert.deepEqual(asked, ['https://pick.invalid?genre=comedy']);
    assert.equal(walks, 1, 'another choice needs no new walk');
});

test('a series date is asked once and by year first', async (t) => {
    const asked: string[] = [];
    const before = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
        const { pathname, searchParams } = new URL(url);
        asked.push(pathname + (searchParams.get('first_air_date_year') ?? ''));
        return {
            ok: true,
            json: async () =>
                pathname.endsWith('/search/tv')
                    ? {
                          results: searchParams.has('first_air_date_year')
                              ? []
                              : [{ id: 7 }],
                      }
                    : {
                          status: 'Returning Series',
                          next_episode_to_air: {
                              air_date: '2026-12-28',
                              season_number: 1,
                              episode_number: 9,
                          },
                      },
        };
    }) as unknown as typeof fetch;
    t.after(() => (globalThis.fetch = before));
    const store = memory();
    const series = {
        ...film('s', 'Örnek Dizi'),
        kind: 'series',
        year: '2025-01-01',
    } as Media;
    const tmdb = { enabled: true, apiKey: 'fixture', language: 'tr' };
    const signal = new AbortController().signal;
    const facts = await seriesFacts(series, tmdb, signal, store);
    assert.equal(facts.next?.date, '2026-12-28');
    await seriesFacts(series, tmdb, signal, store);
    assert.deepEqual(
        asked.map((path) => path.replace('/3', '')),
        ['/search/tv2025', '/search/tv', '/tv/7']
    );
});

test('awaited titles travel between the devices of an account', (t) => {
    const account = watchSyncAccount('http://p.invalid', 'u', 'p');
    assert.ok(account);
    const before = (globalThis as { window?: unknown }).window;
    t.after(() => Object.assign(globalThis, { window: before }));
    const device = () => {
        const localStorage = memory();
        const log = (name: string) =>
            new WatchSyncLog(name, account, localStorage);
        return {
            localStorage,
            logs: {
                reminders: log('rem'),
                hidden: log('hid'),
                wishes: log('wis'),
            },
        };
    };
    const [tv, phone] = [device(), device()];
    const wish = titleWish('movie', ['Örnek'], { tmdbId: 5 }, 1) as Wish;
    Object.assign(globalThis, { window: { localStorage: phone.localStorage } });
    phone.localStorage.setItem('mimet:wishes', JSON.stringify([wish]));
    const sent = listEntries([], phone.logs);
    assert.deepEqual(
        sent.map((e) => [e.key, e.watched, e.wish?.titles[0]]),
        [['w:m5', true, 'Örnek']]
    );
    Object.assign(globalThis, { window: { localStorage: tv.localStorage } });
    const none = { reminders: [], hidden: [] };
    applySyncedLists([], tv.logs, { ...none, wishes: sent });
    assert.deepEqual(
        readWishes(tv.localStorage).map((w) => w.key),
        ['w:m5']
    );
    applySyncedLists([], tv.logs, {
        ...none,
        wishes: [{ ...sent[0], watched: false }],
    });
    assert.deepEqual(readWishes(tv.localStorage), []);
});
