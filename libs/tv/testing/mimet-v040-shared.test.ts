import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    addWish,
    applyRemoteWishes,
    calendarDate,
    calendarFacts,
    calendarRows,
    filterPickFilms,
    keepCalendar,
    keptCalendar,
    MatchFinder,
    matchDayEnd,
    nextSeason,
    parseMatchTitle,
    parsePickFilms,
    readFoundWishes,
    readWishes,
    removeWish,
    seasonWish,
    sportsChannels,
    takeNewFinds,
    titleWish,
    titleWishes,
    watchSyncKeyClass,
    wishFromSync,
    wishLabel,
    wishMeta,
    WishTitleMatcher,
    type Wish,
} from '@iptvnator/shared/interfaces';
// The Vercel functions are plain JS outside any Nx project.
// eslint-disable-next-line @nx/enforce-module-boundaries, @typescript-eslint/ban-ts-comment
// @ts-expect-error plain JS without type declarations
import { incomingItems } from '../../../apps/phone-link/api/_watch-core.js';
// eslint-disable-next-line @nx/enforce-module-boundaries, @typescript-eslint/ban-ts-comment
// @ts-expect-error plain JS without type declarations
import * as pick from '../../../apps/phone-link/api/pick.js';

function memory() {
    const data = new Map<string, string>();
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
    };
}
const at = (hour: number, minute = 0, day = 23) =>
    new Date(2026, 11, day, hour, minute).getTime();

test('a wish has one key everywhere and the service accepts it', () => {
    const film = titleWish(
        'movie',
        ['Örnek Film', 'Fixture Film', 'Örnek Film'],
        { tmdbId: 42, year: 2026 },
        1
    ) as Wish;
    const typed = titleWish('series', ['Örnek Dizi'], {}, 1) as Wish;
    const again = titleWish('series', ['ornek dizi'], {}, 9) as Wish;
    const season = seasonWish('77', 'Örnek Dizi', 3, undefined, 1) as Wish;
    assert.equal(film.key, 'w:m42');
    assert.deepEqual(film.titles, ['Örnek Film', 'Fixture Film']);
    assert.equal(typed.key, again.key);
    assert.equal(season.key, 'w:n77.3');
    assert.equal(wishLabel(season), 'Örnek Dizi · 3. sezon');
    assert.equal(wishLabel(film), 'Örnek Film (2026)');
    assert.equal(titleWish('movie', ['  '], {}, 1), null);
    for (const wish of [film, typed, season]) {
        assert.equal(watchSyncKeyClass(wish.key), 'wish');
        assert.equal(
            incomingItems([{ k: wish.key, w: 1, age: 0 }], 5).length,
            1
        );
        assert.deepEqual(
            wishFromSync(
                wish.key,
                JSON.parse(JSON.stringify(wishMeta(wish))),
                1
            ),
            wish
        );
    }
    assert.equal(watchSyncKeyClass('w:x1'), null);
    assert.equal(incomingItems([{ k: 'w:x1', w: 1, age: 0 }], 5).length, 0);
    assert.equal(nextSeason([1, 4, 2]), 5);
});

test('a find is news once on a device and forgotten with its wish', () => {
    const store = memory();
    const film = titleWish('movie', ['Fixture'], { year: 2026 }, 1) as Wish;
    const other = titleWish('movie', ['Other'], {}, 2) as Wish;
    addWish(store, film);
    addWish(store, other);
    assert.deepEqual(
        readWishes(store).map((w) => w.key),
        [other.key, film.key]
    );
    const matcher = new WishTitleMatcher(
        titleWishes(readWishes(store), 'movie')
    );
    for (const [id, title, year] of [
        ['1', 'Fixture', '1990'],
        ['2', 'TR: FIXTURE [4K]', '2026'],
        ['3', 'Something', ''],
    ])
        matcher.visit(title, year, () => ({ id, title, category: '9' }));
    const finds = matcher.results();
    assert.deepEqual(Object.keys(finds), [film.key]);
    const news = takeNewFinds(store, finds, 50);
    assert.deepEqual(
        news.map((n) => [n.wish.key, n.found.id, n.found.category]),
        [[film.key, '2', '9']]
    );
    assert.deepEqual(takeNewFinds(store, finds, 60), []);
    // A look that could not read the source keeps what is known.
    assert.deepEqual(takeNewFinds(store, {}, 70), []);
    assert.equal(readFoundWishes(store)[film.key].at, 50);
    removeWish(store, film.key);
    assert.deepEqual(readFoundWishes(store), {});
    assert.deepEqual(
        applyRemoteWishes(store, [
            { key: other.key, watched: false },
            { key: film.key, watched: true, wish: film },
        ]),
        true
    );
    assert.deepEqual(readWishes(store), [film]);
    assert.equal(
        applyRemoteWishes(store, [
            { key: film.key, watched: true, wish: film },
        ]),
        false
    );
});

test('a match is told from the other sports programmes', () => {
    const pair = (title: string) => {
        const m = parseMatchTitle(title);
        return m && [m.home, m.away, m.league ?? '', !!m.live];
    };
    assert.deepEqual(pair('Süper Lig: Kuzeyspor - Güneyspor (Canlı)'), [
        'Kuzeyspor',
        'Güneyspor',
        'Süper Lig',
        true,
    ]);
    assert.deepEqual(pair('Kuzey SK vs Güney FK'), [
        'Kuzey SK',
        'Güney FK',
        '',
        false,
    ]);
    assert.deepEqual(pair('Premier League - North City - South United'), [
        'North City',
        'South United',
        'Premier League',
        false,
    ]);
    assert.deepEqual(pair('Süper Lig | Kuzeyspor – Güneyspor | 17. Hafta'), [
        'Kuzeyspor',
        'Güneyspor',
        'Süper Lig',
        false,
    ]);
    assert.deepEqual(pair('Canlı: Basketbol Ligi, Kuzey Efe - Güney Beko'), [
        'Kuzey Efe',
        'Güney Beko',
        'Basketbol Ligi',
        true,
    ]);
    for (const title of [
        'Spor Haberleri',
        'Futbol - Haftanın Golleri',
        'Kuzeyspor - Güneyspor (Tekrar)',
        'Kuzeyspor - Güneyspor Maç Özeti',
        'SUPER LIG: KUZEYSPOR - BANT -',
        'Kuzeyspor - Güneyspor (Bant)',
        'Formula 1 - Katar Grand Prix',
        'Tenis - Wimbledon',
        'Stüdyo Futbol - 5. Bölüm',
        'Futbol Klasikleri: Kuzeyspor Efsaneleri',
        'Maç Sonu',
        '',
    ])
        assert.equal(pair(title), null, title);
});

test('one row per match: channels joined, over and tomorrow left out', () => {
    const finder = new MatchFinder<string>(at(19));
    const match = (title: string, start: number, minutes = 120) => ({
        title,
        start,
        end: start + minutes * 60000,
    });
    assert.equal(
        finder.add('A', [
            match('Kuzeyspor - Güneyspor', at(12)),
            match('Doğuspor - Batıspor (Canlı)', at(21)),
            match('Kuzey SK - Güney SK', at(1, 0, 24)),
            match('Yarın FK - Öbürgün FK', at(20, 0, 24)),
            match('Kısa FK - Az FK', at(22), 20),
        ]),
        2
    );
    finder.add('B', [
        match('Süper Lig: Doğuspor - Batıspor', at(21, 5)),
        match('Doğuspor - Batıspor', at(23, 45)),
    ]);
    assert.deepEqual(
        finder.list().map((m) => [m.home, m.league ?? '', m.channels]),
        [
            ['Doğuspor', 'Süper Lig', ['A', 'B']],
            ['Kuzey SK', '', ['A']],
        ]
    );
    assert.equal(matchDayEnd(at(2)), at(4));
    assert.equal(matchDayEnd(at(19)), at(4, 0, 24));
});

test('night repeats are left out, foreign night matches stay', () => {
    // Fixed instants: 24 December in Türkiye, whatever the device's zone.
    const tr = (hour: number, minute = 0) =>
        Date.UTC(2026, 11, 24, hour - 3, minute);
    const match = (title: string, start: number) => ({
        title,
        start,
        end: start + 120 * 60000,
    });
    const finder = new MatchFinder<string>(tr(19));
    finder.add('Spor', [
        match('Kuzeyspor - Güneyspor', tr(19)),
        match('North City - South United', tr(21)),
        match('Doğuspor - Batı SK', tr(24)),
        match('North City - South United', tr(24, 30)),
        match('Kuzeyspor - Güneyspor', tr(24, 45)),
        match('East Town - West Town', tr(24, 50)),
        match('Dağspor - Ovaspor (Canlı)', tr(24, 55)),
    ]);
    finder.add(
        'Genel',
        [
            match('Doğuspor - Batı SK', tr(20, 30)),
            match('Ayşe Örnek - Tatlı Sohbet', tr(22)),
        ],
        'TR: A Haber HD'
    );
    assert.deepEqual(
        finder.list().map((m) => [m.home, m.start]),
        [
            ['Kuzeyspor', tr(19)],
            ['Doğuspor', tr(20, 30)],
            ['North City', tr(21)],
            ['East Town', tr(24, 50)],
            ['Dağspor', tr(24, 55)],
        ]
    );
    // "3 Bant" is billiards, not a recording.
    assert.ok(parseMatchTitle('3 Bant Bilardo Kupası: Kuzey Efe - Güney Can'));
});

test('sports channels: Turkish ones first, one copy of each', () => {
    const channel = (name: string, category: string) => ({ name, category });
    assert.deepEqual(
        sportsChannels([
            channel('Fixture News', 'NEWS'),
            channel('Sport One HD', 'UK SPORT'),
            channel('TR: Örnek Spor 1 FHD', 'TR SPOR'),
            channel('TR: Örnek Spor 1 HD', 'TR SPOR'),
            channel('TR: A Haber HD', 'TR HABER'),
            channel('Örnek Spor', 'TR ULUSAL'),
        ]).map((c) => c.name),
        ['TR: Örnek Spor 1 FHD', 'Örnek Spor', 'TR: A Haber HD', 'Sport One HD']
    );
});

test('the calendar sorts coming episodes and drops ended series', () => {
    const now = at(20);
    const facts = calendarFacts({
        status: 'Returning Series',
        next_episode_to_air: {
            air_date: '2026-12-24',
            season_number: 2,
            episode_number: 5,
            name: '5. Bölüm',
        },
        last_episode_to_air: { air_date: '2026-12-17', name: 'Dönüş' },
    });
    assert.deepEqual(facts.next, { date: '2026-12-24', season: 2, episode: 5 });
    assert.equal(facts.last?.name, 'Dönüş');
    const day = (date: string) => ({ date, season: 1, episode: 1 });
    const { coming, waiting } = calendarRows(
        [
            { item: 'late', next: day('2026-12-30') },
            { item: 'ended', ended: true },
            { item: 'past', next: day('2026-12-20') },
            { item: 'today', next: day('2026-12-23') },
            { item: 'none' },
        ],
        now
    );
    assert.deepEqual(
        [coming.map((r) => r.item), waiting.map((r) => r.item)],
        [
            ['today', 'late'],
            ['past', 'none'],
        ]
    );
    assert.equal(calendarDate('2026-12-23', now), 'Bugün');
    assert.equal(calendarDate('2026-12-24', now), 'Yarın');
    assert.match(calendarDate('2026-12-28', now), /^5 gün sonra · 28 Aralık/);
    const store = memory();
    keepCalendar(store, '1', facts, now);
    assert.deepEqual(keptCalendar(store, '1', now + 1000), facts);
    assert.equal(keptCalendar(store, '1', now + 13 * 3600000), undefined);
});

test('films are filtered by score and length, unknown lengths left out', () => {
    const films = parsePickFilms({
        films: [
            { titles: ['A'], critics: 97, minutes: 95 },
            { titles: ['B'], critics: 80, minutes: 120 },
            { titles: ['C'], critics: 99 },
            { titles: [], critics: 99 },
            { titles: ['D'] },
        ],
    });
    const names = (
        score: number,
        length: 'any' | 'short' | 'medium' | 'long'
    ) => filterPickFilms(films, score, length).map((f) => f.titles[0]);
    assert.deepEqual(names(60, 'any'), ['A', 'B', 'C']);
    assert.deepEqual(names(85, 'any'), ['A', 'C']);
    assert.deepEqual(names(60, 'short'), ['A']);
    assert.deepEqual(names(60, 'medium'), ['B']);
    assert.deepEqual(names(60, 'long'), []);
});

test('the pick service merges the lists and reads lengths', async () => {
    const film = (path: string, critics?: number) => ({
        path,
        title: path,
        critics,
    });
    assert.deepEqual(
        pick
            .mergeFilms([
                [film('m/a', 90), film('m/none')],
                [film('m/b', 80), film('m/a', 90), film('tv/x', 90)],
            ])
            .map((f: { path: string }) => f.path),
        ['m/a', 'm/b']
    );
    const row = (minutes: string, tr: string) => ({
        rt: { value: 'm/a' },
        tr: { value: tr },
        minutes: { value: minutes },
    });
    const facts = pick.readFacts(
        JSON.stringify({
            results: { bindings: [row('133', 'Ad'), row('5', 'Ad')] },
        })
    );
    assert.deepEqual(facts.get('m/a'), { names: ['Ad'], minutes: 133 });
    assert.equal(pick.browseAddresses('comedy').length, 8);
    const refused = await pick.GET({ url: 'https://x.test/api/pick?genre=no' });
    assert.equal(refused.status, 400);
});
