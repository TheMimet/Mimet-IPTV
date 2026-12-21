import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    TraktIndex,
    TraktWatched,
    traktEndpoint,
    type TraktReply,
} from '@iptvnator/shared/interfaces';
import {
    identity,
    initialData,
    positionOf,
    recordProgress,
    seriesAction,
    setTraktLists,
    setWatchState,
    watchState,
    withSeriesContext,
    type Media,
    type Source,
} from '@iptvnator/tv/util';
// The service's own rules, as deployed next to the phone link page.
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
    activityStamp,
    compactList,
    missingTranslations,
    needsRefresh,
    pollState,
    tokenFrom,
    traktReply,
    turkishTitle,
} from '../../../apps/phone-link/api/_trakt-core.js';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();

/** Synthetic Trakt answers, shaped like /sync/watched/movies and /shows. */
const traktMovies = [
    {
        plays: 1,
        last_watched_at: iso(NOW - 2 * DAY),
        movie: {
            title: 'Synthetic Prison Escape',
            year: 1994,
            ids: { trakt: 11, tmdb: 278, imdb: 'tt0000278' },
        },
    },
    {
        plays: 2,
        last_watched_at: iso(NOW - 5 * DAY),
        movie: {
            title: 'Example Dune',
            year: 2021,
            ids: { trakt: 12, tmdb: 999 },
        },
    },
];
const traktShows = [
    {
        plays: 3,
        last_watched_at: iso(NOW - DAY),
        reset_at: null,
        show: {
            title: 'Valley of Examples',
            year: 2003,
            ids: { trakt: 21, tmdb: 5000 },
        },
        seasons: [
            {
                number: 1,
                episodes: [
                    {
                        number: 1,
                        plays: 1,
                        last_watched_at: iso(NOW - 3 * DAY),
                    },
                    { number: 2, plays: 1, last_watched_at: iso(NOW - DAY) },
                ],
            },
        ],
    },
];
const tr = { m11: 'Örnek Esaretin Bedeli', m12: '', s21: 'Örnek Vadisi' };

function reply(): TraktReply {
    const doc = {
        token: { access: 'x', refresh: 'y', expires: NOW + DAY * 5 },
        user: 'demo',
        list: compactList(traktMovies, traktShows, tr),
    };
    return JSON.parse(JSON.stringify(traktReply(doc, NOW)));
}

test('the service turns Trakt answers into a compact list with ages', () => {
    const answer = reply();
    assert.equal(answer.connected, true);
    assert.deepEqual(answer.movies![0].t, [
        'Synthetic Prison Escape',
        'Örnek Esaretin Bedeli',
    ]);
    assert.equal(answer.movies![0].tm, 278);
    assert.equal(answer.movies![0].im, 'tt0000278');
    assert.equal(answer.movies![0].age, 2 * DAY);
    assert.deepEqual(answer.movies![1].t, ['Example Dune']);
    assert.deepEqual(answer.shows![0].e, { 1: [1, 2] });
    assert.deepEqual(traktReply({ token: null }, NOW), { connected: false });
});

test('a rewatch reset hides the episodes watched before it', () => {
    const reset = [{ ...traktShows[0], reset_at: iso(NOW - 2 * DAY) }];
    assert.deepEqual(compactList([], reset, {}).shows[0].e, { 1: [2] });
});

test('service helpers: poll states, tokens, activity, translations', () => {
    assert.equal(pollState(200), 'connected');
    assert.equal(pollState(400), 'pending');
    assert.equal(pollState(429), 'pending');
    assert.equal(pollState(418), 'denied');
    assert.equal(pollState(410), 'expired');
    const token = tokenFrom(
        {
            access_token: 'a',
            refresh_token: 'r',
            created_at: NOW / 1000,
            expires_in: 7 * 86400,
        },
        NOW
    )!;
    assert.equal(token.expires, NOW + 7 * DAY);
    assert.equal(needsRefresh(token, NOW), false);
    assert.equal(needsRefresh(token, NOW + 6.5 * DAY), true);
    assert.equal(tokenFrom({}, NOW), null);
    assert.equal(
        activityStamp({
            movies: { watched_at: 'a' },
            episodes: { watched_at: 'b' },
        }),
        'a|b||'
    );
    assert.deepEqual(
        missingTranslations(traktMovies, traktShows, { m11: 'x' }).map(
            (m: { kind: string; id: number }) => `${m.kind}:${m.id}`
        ),
        ['movies:12', 'shows:21']
    );
    assert.equal(
        turkishTitle([
            { language: 'tr', country: 'cy', title: 'Kıbrıs' },
            { language: 'tr', country: 'tr', title: 'Türkiye' },
        ]),
        'Türkiye'
    );
    assert.equal(turkishTitle(null), '');
});

test('films match by TMDB id, by the Turkish title and by title with a compatible year', () => {
    const list = new TraktIndex(reply(), NOW);
    assert.equal(list.size, 3);
    // Provider sends tmdb_id.
    assert.equal(
        list.movie({ tmdb: '278', titles: ['Anything'] }),
        NOW - 2 * DAY
    );
    // Turkish provider title with tags and a year.
    assert.equal(
        list.movie({ titles: ['TR: Örnek Esaretin Bedeli (1994) [4K]'] }),
        NOW - 2 * DAY
    );
    // Dotless i and capital dotted İ fold like i.
    assert.equal(
        list.movie({ titles: ['ÖRNEK ESARETİN BEDELİ'], year: '1994' }),
        NOW - 2 * DAY
    );
    // Same title, another film (remake years apart): no match.
    assert.equal(list.movie({ titles: ['Example Dune'], year: '1984' }), null);
    assert.equal(list.movie({ titles: ['Example Dune 2021'] }), NOW - 5 * DAY);
    assert.equal(list.movie({ titles: ['Unwatched Film'] }), null);
});

test('episodes match by show and season/episode numbers', () => {
    const list = new TraktIndex(reply(), NOW);
    const show = { titles: ['Örnek Vadisi'] };
    assert.equal(list.episode(show, 1, 2), NOW - DAY);
    assert.equal(list.episode(show, '1', '1'), NOW - DAY);
    assert.equal(list.episode(show, 1, 3), null);
    assert.equal(list.episode(show, 2, 1), null);
    assert.equal(list.episode({ tmdb: 5000, titles: [] }, 1, 1), NOW - DAY);
    assert.deepEqual(list.seasons(show), { 1: [1, 2] });
});

const source: Source = {
    id: 'tv-source',
    name: 'Test',
    provider: 'xtream',
    url: 'http://iptv.example.test:8080/',
    username: 'demo',
    password: 'secret',
};
const film: Media = {
    id: identity(source, 'movie', '501'),
    sourceId: source.id,
    providerId: '501',
    kind: 'movie',
    title: 'Örnek Esaretin Bedeli',
    year: '1994',
    raw: {},
};
const series: Media = {
    id: identity(source, 'series', '77'),
    sourceId: source.id,
    providerId: '77',
    kind: 'series',
    title: 'Örnek Vadisi',
    raw: { tmdb_id: '5000' },
};
const episode = (season: number, number: number): Media =>
    withSeriesContext(
        {
            id: identity(source, 'episode', `77:${season}:${season}0${number}`),
            sourceId: source.id,
            providerId: `${season}0${number}`,
            kind: 'episode',
            title: `Episode ${number}`,
            parentId: series.id,
            seriesTitle: series.title,
            season,
            episode: number,
            raw: {},
        },
        series
    );

test('the TV shows Trakt-watched titles as watched and the next episode follows them', () => {
    setTraktLists({ [source.id]: new TraktIndex(reply(), NOW) });
    try {
        const data = {
            ...initialData(),
            sources: [source],
            activeId: source.id,
        };
        assert.equal(watchState(positionOf(data, film)), 'watched');
        const episodes = [1, 2, 3].map((n) => episode(1, n));
        assert.equal(watchState(positionOf(data, episodes[0])), 'watched');
        assert.equal(watchState(positionOf(data, episodes[2])), 'unwatched');
        const action = seriesAction(series, episodes, data)!;
        assert.equal(action.kind, 'next');
        assert.equal(action.item.id, episodes[2].id);
        // Nothing is stored: the TV's own data stays as it was.
        assert.deepEqual(data.positions, {});
    } finally {
        setTraktLists({});
    }
});

test('playing or un-marking here wins over Trakt', () => {
    setTraktLists({ [source.id]: new TraktIndex(reply(), NOW) });
    try {
        let data = { ...initialData(), sources: [source], activeId: source.id };
        // Rewatching: half way through counts as in progress.
        const playing = recordProgress(data, {
            item: film,
            seconds: 600,
            duration: 6000,
            updated: NOW,
        });
        assert.equal(watchState(positionOf(playing, film)), 'in-progress');
        // Marked unwatched on the TV after Trakt's play.
        data = setWatchState(data, film, 'unwatched', NOW);
        assert.equal(watchState(positionOf(data, film)), 'unwatched');
    } finally {
        setTraktLists({});
    }
});

test('without a Trakt list the TV positions are untouched', () => {
    const data = { ...initialData(), sources: [source], activeId: source.id };
    assert.equal(positionOf(data, film), undefined);
});

function memoryStore() {
    const map = new Map<string, string>();
    return {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => void map.set(k, v),
        map,
    };
}

test('the client connects with a code, keeps the list and reads it at most every 5 minutes', async () => {
    const clock = { now: NOW };
    const calls: string[] = [];
    let polls = 0;
    const fetch = async (
        url: string,
        init?: { method?: string; body?: string }
    ) => {
        const body = init?.body ? JSON.parse(init.body) : null;
        calls.push(body ? body.op : 'get');
        let answer: unknown;
        if (body?.op === 'start')
            answer = {
                code: 'AB12CD34',
                url: 'https://trakt.example.test/activate',
                device: 'dev',
                interval: 5,
                expires: 600,
            };
        else if (body?.op === 'poll')
            answer = {
                state: ++polls < 2 ? 'pending' : 'connected',
                user: 'demo',
            };
        else if (body?.op === 'disconnect') answer = { connected: false };
        else answer = polls >= 2 ? reply() : { connected: false };
        return { ok: true, status: 200, json: async () => answer };
    };
    const store = memoryStore();
    const client = new TraktWatched(
        'a'.repeat(64),
        'https://svc.example.test/api/trakt',
        store,
        {
            fetch,
            now: () => clock.now,
        }
    );
    assert.equal(client.current(), null);
    const code = await client.start();
    assert.equal(code.code, 'AB12CD34');
    assert.equal(await client.poll(code.device), 'pending');
    assert.equal(await client.poll(code.device), 'connected');
    assert.equal(client.connected(), true);
    assert.equal(client.user(), 'demo');
    assert.equal(
        client.current()!.movie({ tmdb: 278, titles: [] }),
        NOW - 2 * DAY
    );
    // Kept: a fresh client (the app restarted) has the list without asking.
    const again = new TraktWatched(
        'a'.repeat(64),
        'https://svc.example.test/api/trakt',
        store,
        { fetch, now: () => clock.now }
    );
    assert.equal(again.current()!.size, 3);
    // Gap between reads.
    const before = calls.length;
    assert.equal(await client.refresh(), false);
    assert.equal(calls.length, before);
    clock.now += 6 * 60_000;
    await client.refresh();
    assert.equal(calls.length, before + 1);
    await client.disconnect();
    assert.equal(client.current(), null);
    assert.equal(new TraktWatched('a'.repeat(64), 'x', store).current(), null);
});

test('the Trakt route sits next to the sync route; tests use their own', () => {
    assert.equal(
        traktEndpoint({ navigator: {} }),
        'https://mimet-baglan.vercel.app/api/trakt'
    );
    assert.equal(traktEndpoint({ navigator: { webdriver: true } }), null);
    const store = memoryStore();
    store.setItem(
        'mimet:watch-sync-endpoint',
        'http://127.0.0.1:4700/api/sync'
    );
    assert.equal(
        traktEndpoint({ localStorage: store }),
        'http://127.0.0.1:4700/api/trakt'
    );
});
