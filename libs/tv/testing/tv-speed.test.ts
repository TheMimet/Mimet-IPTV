import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import {
    artworkReader,
    artworkWriter,
    pauseTitleWarm,
    playbackState,
    TitleIndex,
} from '@iptvnator/tv/data-access';
import { sizedArtwork, upNextMoment } from '@iptvnator/tv/util';
import { browser } from './dom';

const DAY = 24 * 60 * 60 * 1000;
const signal = () => new AbortController().signal;

function webStorage(t: TestContext, limit = Infinity) {
    const kept = new Map<string, string>();
    const previous = (globalThis as { localStorage?: unknown }).localStorage;
    Object.assign(globalThis, {
        localStorage: {
            get length() {
                return kept.size;
            },
            key: (i: number) => [...kept.keys()][i] ?? null,
            getItem: (k: string) => kept.get(k) ?? null,
            setItem: (k: string, v: string) => {
                const used = [...kept].reduce(
                    (n, [key, value]) => n + (key === k ? 0 : value.length),
                    0
                );
                if (used + v.length > limit)
                    throw new DOMException('full', 'QuotaExceededError');
                kept.set(k, v);
            },
            removeItem: (k: string) => void kept.delete(k),
        },
    });
    t.after(() => Object.assign(globalThis, { localStorage: previous }));
    return kept;
}

const line = (id: number, type = 'Film') =>
    [
        id,
        '4',
        `${type} ${id}`,
        'mkv',
        `https://image.tmdb.org/t/p/w600_and_h900_bestv2/${id}.jpg`,
        '17',
    ].join('\t');
const list = Array.from({ length: 4500 }, (_, i) => line(i + 1)).join('\n');

/** A list the "provider" answers whole; categories are never needed. */
function titles(whole: (type: string, signal: AbortSignal) => unknown) {
    let now = 1_000_000_000_000;
    const make = () =>
        new TitleIndex(
            'src',
            async () => assert.fail('categories one by one'),
            async () => assert.fail('a category alone'),
            async (type, own) => whole(type, own),
            () => now
        );
    return { make, later: (ms: number) => (now += ms) };
}
// Ends as soon as it is done; a busy test machine may need far longer than 2 s.
const until = async (done: () => boolean) => {
    const end = Date.now() + 30_000;
    while (!done() && Date.now() < end) await settle(5);
};
const written = (kept: Map<string, string>, type: string) =>
    until(() => kept.has(`mimet:titles:src:${type}`));
const settle = (ms = 60) => new Promise((done) => setTimeout(done, ms));

test('playback alone never draws the app again', () => {
    const video = { paused: false, ended: false, duration: 100 };
    const changed = playbackState(video as HTMLVideoElement);
    assert.equal(changed(true), true);
    assert.equal(changed(false), true, 'the saved position was restored');
    for (let i = 0; i < 100; i++) assert.equal(changed(false), false);
    video.paused = true;
    assert.equal(changed(false), true);
});

test('the time follows playback by the second, and only when seen', async (t) => {
    const { PlaybackTime } = await import('@iptvnator/tv/feature');
    const dom = browser(t);
    const root = document.body.appendChild(document.createElement('div'));
    const element = document.createElement('video');
    let position = 61.2;
    Object.defineProperties(element, {
        currentTime: { get: () => position },
        duration: { get: () => 3600 },
    });
    const video = { current: element };
    const show = (active: boolean) =>
        act(() => render(h(PlaybackTime, { video, active }), root));
    const play = (to: number) =>
        act(() => {
            position = to;
            element.dispatchEvent(new dom.window.Event('timeupdate'));
        });
    await show(true);
    assert.equal(root.textContent, '1:01 / 60:00');
    await play(62.1);
    assert.equal(root.textContent, '1:02 / 60:00');
    await show(false);
    await play(90);
    assert.equal(root.textContent, '1:02 / 60:00', 'hidden: not drawn');
    await show(true);
    assert.equal(root.textContent, '1:30 / 60:00', 'right when shown again');
    await act(() => render(null, root));
});

test('the up next card moves only near the end', () => {
    const at = (currentTime: number) =>
        upNextMoment({ duration: 2700, currentTime, ended: false });
    assert.equal(at(10), at(1200));
    assert.notEqual(at(2690.5), at(2691.5));
    assert.equal(at(2690.2), at(2690.7));
});

test('posters come no larger than they are shown', () => {
    const at = (size: string) => `https://image.tmdb.org/t/p/${size}/a.jpg`;
    assert.equal(sizedArtwork(at('original'), 185), at('w185'));
    assert.equal(sizedArtwork(at('w600_and_h900_bestv2'), 185), at('w185'));
    assert.equal(sizedArtwork(at('w154'), 185), at('w154'));
    assert.equal(
        sizedArtwork('https://img.invalid/w500/a.jpg', 185),
        'https://img.invalid/w500/a.jpg'
    );
    assert.equal(sizedArtwork(undefined, 185), undefined);
});

test('kept artwork is short and reads back whole', () => {
    const urls = [
        'https://a.invalid/p/1.jpg',
        'https://b.invalid/x/2.jpg',
        'https://a.invalid/p/3.jpg',
        'https://b.invalid/x/4.jpg?v=1',
        'no-slash.jpg',
        ...Array.from(
            { length: 30 },
            (_, i) => `https://h${i % 25}.invalid/${i}.jpg`
        ),
    ];
    const write = artworkWriter();
    const lines = urls.map(write);
    assert.equal(lines[2], '~0/3.jpg');
    const read = artworkReader();
    assert.deepEqual(lines.map(read), urls);
});

test('a start with kept titles downloads nothing for a day', async (t) => {
    const kept = webStorage(t);
    let asked = 0;
    const { make, later } = titles(() => (asked++, list));
    const first = make();
    first.warmLater(() => true, 0);
    await written(kept, 'vod');
    await written(kept, 'series');
    // Done with its own look at the age, before the clock moves on.
    await until(() => first.prepared);
    await settle();
    first.stop();
    assert.equal(asked, 2, 'films and series, once each');

    later(DAY / 2);
    const second = make();
    second.warmLater((type) => type === 'vod', 0);
    await until(() => second.ready('vod') && second.prepared);
    await settle();
    assert.equal(asked, 2, 'kept titles are used as they are');
    assert.equal(second.ready('vod'), true);
    const [found] = await second.search('vod', 'film 4321', signal());
    assert.equal(found.stream_id, '4321');
    assert.equal(
        found.stream_icon,
        'https://image.tmdb.org/t/p/w600_and_h900_bestv2/4321.jpg'
    );
    second.stop();

    const saved = Number(kept.get('mimet:titles:src:vod')?.split('|')[1]);
    later(DAY);
    const third = make();
    third.warmLater((type) => type === 'vod', 0);
    await until(() => asked === 3);
    assert.equal(asked, 3, 'read again after a day');
    third.stop();
    // Still being kept: on a busy machine it ended up in the next test's store.
    const at = (head?: string) => Number(head?.split('|')[1]);
    await until(() => at(kept.get('mimet:titles:src:vod')) > saved);
});

test('reading the list again gives way to playback', async (t) => {
    const kept = webStorage(t);
    t.after(() => pauseTitleWarm(false));
    let own: AbortSignal | undefined;
    let slow = false;
    const { make, later } = titles((_type, given) => {
        if (!slow) return list;
        own = given;
        return new Promise((done) =>
            given.addEventListener('abort', () => done(undefined))
        );
    });
    const first = make();
    await first.warm('vod');
    await written(kept, 'vod');
    later(2 * DAY);
    slow = true;
    const second = make();
    second.warmLater((type) => type === 'vod', 0);
    await until(() => !!own);
    assert.equal(own?.aborted, false);
    pauseTitleWarm(true);
    assert.equal(own?.aborted, true);
    // Searching goes on with the kept titles.
    assert.equal((await second.search('vod', 'film 77', signal())).length, 11);
    second.stop();
});

test('titles are kept without artwork when both do not fit', async (t) => {
    const kept = webStorage(t, 120000);
    const { make } = titles(() => list);
    await make().warm('vod');
    await written(kept, 'vod');
    assert.match(kept.get('mimet:titles:src:vod') ?? '', /\|0$/);
    const next = make();
    const [found] = await next.search('vod', 'film 4321', signal());
    assert.equal(found.stream_icon, undefined);
});

test('channels are searched with one request and never kept', async (t) => {
    const kept = webStorage(t);
    let asked = 0;
    const { make } = titles(
        () => (
            asked++,
            ['5\t1\tNews HD\t\t\t9\t1\t7', '3\t1\tNews FHD\t\t\t8\t0\t'].join(
                '\n'
            )
        )
    );
    const index = make();
    const found = await index.search('live', 'news', signal());
    assert.deepEqual(
        found.map((row) => [
            row.stream_id,
            row.tv_archive,
            row.tv_archive_duration,
        ]),
        [
            ['5', '1', '7'],
            ['3', '0', ''],
        ]
    );
    await index.search('live', 'fhd', signal());
    assert.equal(asked, 1);
    await settle(20);
    assert.equal(kept.size, 0);
});

test('Home builds the rows near the screen and around the focus', async (t) => {
    const { HomeRowStages } = await import('@iptvnator/tv/feature');
    const dom = browser(t);
    const global = globalThis as {
        IntersectionObserver?: unknown;
        getComputedStyle?: unknown;
        requestAnimationFrame?: unknown;
        cancelAnimationFrame?: unknown;
    };
    global.requestAnimationFrame = () => 1;
    global.cancelAnimationFrame = () => undefined;
    global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    let see: (rows: Element[]) => void = () => undefined;
    let watched: Element[] = [];
    global.IntersectionObserver = class {
        constructor(told: (entries: unknown[]) => void) {
            watched = [];
            see = (rows) =>
                told(rows.map((target) => ({ target, isIntersecting: true })));
        }
        observe(row: Element) {
            watched.push(row);
        }
        disconnect() {
            return undefined;
        }
    };
    t.after(() => {
        delete global.IntersectionObserver;
        delete global.getComputedStyle;
        delete global.requestAnimationFrame;
        delete global.cancelAnimationFrame;
    });
    const root = document.body.appendChild(document.createElement('div'));
    const rows = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({
        id,
        title: id,
        cards: () => h('button', { id: `card-${id}` }, id),
    }));
    const show = (list = rows, restoreKey = '') =>
        act(() => render(h(HomeRowStages, { rows: list, restoreKey }), root));
    const built = () =>
        Array.from(root.querySelectorAll('.rail')).map((e) => e.textContent);
    await show();
    assert.deepEqual(built(), ['a', 'b']);
    assert.equal(root.querySelectorAll('h2').length, 7, 'titles keep place');
    await act(() => see(watched.slice(0, 2)));
    assert.deepEqual(built(), ['a', 'b', 'c'], 'one row at a time');
    await act(() => document.getElementById('card-c')?.focus());
    assert.deepEqual(built(), ['a', 'b', 'c', 'd', 'e']);
    // A late row on top does not take the others away.
    await show([
        { id: 'top', title: 'top', cards: () => h('i', { id: 'top' }, 'top') },
        ...rows,
    ]);
    assert.deepEqual(built(), ['top', 'a', 'b', 'c', 'd', 'e']);
    await act(() => render(null, root));
    // Coming back from a title: its row is there for the focus at once.
    await show(rows, JSON.stringify(['home', 'f', 'x']));
    assert.deepEqual(built(), ['a', 'b', 'e', 'f', 'g']);
    await act(() => render(null, root));
});

test('many channel categories are never read one by one', async () => {
    let wholes = 0;
    let single = 0;
    const index = (count: number, answer: () => string | undefined) =>
        new TitleIndex(
            'src',
            async () => Array.from({ length: count }, (_, i) => String(i)),
            async (_type, id) => {
                single++;
                return [{ stream_id: id, name: `Kanal ${id}` }];
            },
            async () => {
                wholes++;
                return answer();
            }
        );
    await assert.rejects(
        index(299, () => undefined).search('live', 'kanal', signal())
    );
    assert.deepEqual([wholes, single], [2, 0]);
    // The second try answers.
    const late = index(299, () => (wholes === 4 ? '7\t1\tKanal 7' : undefined));
    assert.equal((await late.search('live', 'kanal', signal())).length, 1);
    assert.equal(single, 0);
    const few = index(3, () => undefined);
    assert.equal((await few.search('live', 'kanal', signal())).length, 3);
});

test('gathering titles stops when a film opens and starts over afterwards', async (t) => {
    webStorage(t);
    t.after(() => pauseTitleWarm(false));
    const asked: string[] = [];
    const stopped: string[] = [];
    let answers = false;
    const index = new TitleIndex(
        'src',
        async () => ['1', '2', '3', '4', '5'],
        (_type, id, own) =>
            new Promise((done, fail) => {
                asked.push(id);
                if (answers) return done([{ stream_id: id, name: `F ${id}` }]);
                own.addEventListener('abort', () => {
                    stopped.push(id);
                    fail(new DOMException('x', 'AbortError'));
                });
            })
    );
    const warm = index.warm('vod');
    await until(() => asked.length === 3);
    pauseTitleWarm(true);
    await until(() => stopped.length === 3);
    await new Promise((done) => setTimeout(done, 700));
    assert.equal(asked.length, 3, 'nothing is asked beside the film');
    answers = true;
    pauseTitleWarm(false);
    await warm;
    assert.equal((await index.all('vod', signal())).length, 5);
    // Leaving the source ends the work for good.
    answers = false;
    index.forget('vod');
    const again = index.all('vod', signal());
    await until(() => asked.length === 11);
    index.dispose();
    await assert.rejects(again, { name: 'AbortError' });
});
