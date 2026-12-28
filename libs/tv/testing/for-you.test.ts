import test from 'node:test';
import assert from 'node:assert/strict';
import {
    forYouRow,
    forYouWeek,
    pickForYou,
    readForYou,
    sharedValueTags,
    type ForYouTitle,
} from '@iptvnator/shared/interfaces';
import { forYouCandidates, type ForYouSeed } from '@iptvnator/shared/tmdb';

const DAY = 86_400_000;
const monday = new Date(2026, 11, 28, 12).getTime();

function store() {
    const data: Record<string, string> = {};
    return {
        getItem: (k: string) => data[k] ?? null,
        setItem: (k: string, v: string) => void (data[k] = v),
        removeItem: (k: string) => void delete data[k],
    };
}
interface Row {
    kind: 'movie' | 'series';
    name: string;
    id: string;
}
const rows = (kind: Row['kind'], count: number, from = 1): Row[] =>
    Array.from({ length: count }, (_, i) => ({
        kind,
        name: `TR: Örnek ${kind} ${from + i} (2020)`,
        id: `${kind}${from + i}`,
    }));
const wanted = (kind: Row['kind'], count: number, from = 1): ForYouTitle[] =>
    Array.from({ length: count }, (_, i) => ({
        kind,
        titles: [`Örnek ${kind} ${from + i}`],
        year: 2020,
        poster: '/p.jpg',
    }));
const source = (list: Row[], candidates: () => ForYouTitle[]) => ({
    tag: 'abc',
    read: async (
        kind: string,
        visit: (n: string, y: unknown, item: () => Row) => void
    ) =>
        list
            .filter((row) => row.kind === kind)
            .forEach((row) => visit(row.name, '', () => row)),
    place: (row: Row) => ({ id: row.id, category: '7' }),
    candidates: async () => candidates(),
});

test('a week runs from Monday to Sunday, over the new year too', () => {
    assert.equal(forYouWeek(monday), '2026-W53');
    assert.equal(forYouWeek(monday - DAY), '2026-W52');
    assert.equal(forYouWeek(monday + 6 * DAY), '2026-W53');
    assert.equal(forYouWeek(monday + 7 * DAY), '2027-W01');
});

test('ten titles, kept for the week and found by name elsewhere', async () => {
    const s = store();
    let asked = 0;
    const candidates = () => {
        asked++;
        return wanted('movie', 12).concat(wanted('series', 5));
    };
    const all = rows('movie', 30).concat(rows('series', 30));
    const first = await forYouRow(s, monday, source(all, candidates));
    assert.equal(first.length, 10);
    assert.equal(first.filter((m) => m.item.kind === 'series').length, 3);
    const kept = readForYou(s);
    assert.equal(kept?.source, 'abc');
    assert.equal(kept?.titles[0].place.id, 'movie1');
    assert.equal(kept?.titles[0].poster, '/p.jpg');

    // The same list, for the rest of the week and on another device.
    const again = await forYouRow(
        s,
        monday + 5 * DAY,
        source(all.slice().reverse(), candidates)
    );
    assert.deepEqual(
        again.map((m) => m.item.id),
        first.map((m) => m.item.id)
    );
    assert.equal(asked, 1);
});

test('next week brings others first, and nothing blanks the row offline', async () => {
    const s = store();
    const all = rows('movie', 40);
    await forYouRow(
        s,
        monday,
        source(all, () => wanted('movie', 10))
    );
    const next = await forYouRow(
        s,
        monday + 7 * DAY,
        source(all, () => wanted('movie', 20))
    );
    assert.equal(next[0].item.id, 'movie11');
    const offline = await forYouRow(
        s,
        monday + 14 * DAY,
        source(all, () => [])
    );
    assert.equal(offline.length, 10);
    assert.equal(readForYou(s)?.week, '2027-W01');
});

test('the longest list still fits one sync value', async () => {
    const s = store();
    const long = Array.from({ length: 10 }, (_, i) => ({
        kind: 'movie' as const,
        titles: [`${i} ${'uzun ad '.repeat(20)}`, `${i} ${'long '.repeat(40)}`],
        year: 2020,
        poster: `/${'x'.repeat(27)}.jpg`,
    }));
    const list = long.map((t, i) => ({
        kind: 'movie' as const,
        name: t.titles[0],
        id: `123456${i}`,
    }));
    await forYouRow(
        s,
        monday,
        source(list, () => long)
    );
    assert.ok(sharedValueTags(s)[0].tag.length <= 2400);
});

test('one kind fills up when the other has nothing', () => {
    const picked = pickForYou(
        wanted('movie', 12).map((title) => ({ title, item: title })),
        null
    );
    assert.equal(picked.length, 10);
});

test('several seeds agreeing lead, and nothing watched comes back', async () => {
    const calls: string[] = [];
    const result = (id: number, title: string) =>
        ({ id, title, release_date: '2020-01-01' }) as never;
    const api = {
        searchMovie: async (name: string) => {
            calls.push(name);
            return [{ id: 2 }] as never;
        },
        searchTv: async () => [],
        getRecommendations: async (_type: string, id: number) =>
            id === 1
                ? [
                      result(10, 'Tek'),
                      result(11, 'Ortak'),
                      result(12, 'İzlenen'),
                  ]
                : [result(11, 'Ortak'), result(13, 'Diğer')],
    };
    const history: ForYouSeed[] = [
        { kind: 'movie', title: 'İzlenen', tmdbId: 1 },
        { kind: 'movie', title: 'TR: Başka Film (2019)', year: 2019 },
        { kind: 'movie', title: 'İzlenen [4K]' },
    ];
    const found = await forYouCandidates(api, history, 'tr-TR', 'k');
    assert.deepEqual(
        found.map((t) => t.titles[0]),
        ['Ortak', 'Tek', 'Diğer']
    );
    assert.deepEqual(calls, ['baska film']);
});

test('an unreachable TMDB makes no list at all', async () => {
    const down = async () => {
        throw new Error('offline');
    };
    const api = { searchMovie: down, searchTv: down, getRecommendations: down };
    assert.deepEqual(
        await forYouCandidates(
            api,
            [{ kind: 'movie', title: 'A', tmdbId: 1 }],
            'tr-TR',
            'k'
        ),
        []
    );
});
