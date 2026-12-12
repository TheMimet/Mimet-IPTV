import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    channelTarget,
    launchSource,
    launchTmdbKey,
    matchTitle,
    rowCategories,
    showSkipIntro,
    titleKey,
} from '@iptvnator/tv/feature';
import type { Media } from '@iptvnator/tv/util';

const media = (id: string, title: string, extra: Partial<Media> = {}) =>
    ({
        id,
        sourceId: 's',
        providerId: id,
        kind: 'movie',
        title,
        raw: {},
        ...extra,
    }) as Media;

test('Home rows skip adult and catch-all categories', () => {
    const rows = rowCategories(
        [
            { id: '1', name: 'Action' },
            { id: '2', name: 'XXX Adult' },
            { id: '3', name: 'All' },
            { id: '4', name: 'Yetişkin +18' },
            { id: '5', name: 'Comedy' },
            { id: '6', name: 'Drama' },
        ],
        2
    );
    assert.deepEqual(
        rows.map((c) => c.name),
        ['Action', 'Comedy']
    );
});

test('trending titles match provider titles despite prefixes and accents', () => {
    assert.equal(titleKey('TR: Example Film (2024) [4K]'), 'example film');
    assert.equal(titleKey('Örnek Dizi'), 'ornek dizi');
    const list = [
        media('a', 'EN | Example Film', { year: '2019' }),
        media('b', 'Example Film', { year: '2024' }),
        media('c', 'Another'),
    ];
    assert.equal(
        matchTitle({ title: 'Example Film', year: '2024' }, list)?.id,
        'b'
    );
    assert.equal(matchTitle({ title: 'Missing' }, list), undefined);
    assert.equal(
        matchTitle({ title: 'Yerel Ad', originalTitle: 'Another' }, list)?.id,
        'c'
    );
});

test('intro skip shows only early in long episodes', () => {
    const episode = media('e', 'Episode', { kind: 'episode' });
    assert.equal(showSkipIntro(episode, 30, 2400), true);
    assert.equal(showSkipIntro(episode, 1, 2400), false);
    assert.equal(showSkipIntro(episode, 300, 2400), false);
    assert.equal(showSkipIntro(episode, 30, 300), false);
    assert.equal(showSkipIntro(media('m', 'Film'), 30, 6000), false);
});

test('channel keys step through the list and pick typed numbers', () => {
    const list = ['a', 'b', 'c'].map((id) => media(id, id, { kind: 'live' }));
    assert.equal(channelTarget(list, list[2], 1)?.id, 'a');
    assert.equal(channelTarget(list, list[0], -1)?.id, 'c');
    assert.equal(channelTarget(list, list[0], { number: 2 })?.id, 'b');
    assert.equal(channelTarget(list, list[0], { number: 9 }), undefined);
    assert.equal(channelTarget([], list[0], 1), undefined);
});

test('launch parameters carry a source and a TMDB key', () => {
    const params = JSON.stringify({
        xtream: {
            url: 'http://iptv.example:8080/',
            username: 'user',
            password: 'pass',
        },
        tmdb: ' key123 ',
    });
    assert.equal(launchSource(params)?.url, 'http://iptv.example:8080/');
    assert.equal(launchTmdbKey(params), 'key123');
    assert.equal(launchTmdbKey('{"tmdb":""}'), null);
    assert.equal(launchSource('{"tmdb":"k"}'), null);
});

test('trending titles are matched in one walk through the downloaded list', async () => {
    const { matchInOnePass } = await import('@iptvnator/tv/feature');
    const rows = [
        { title: 'TR | Fjord (2026)', year: '2026' },
        { title: 'Dune: Part Two [4K]', year: '2024' },
        { title: 'Dune: Part Two', year: '2023' },
        { title: 'Something Else', year: '2020' },
    ];
    let walks = 0;
    const client = {
        eachTitle: async (
            _kind: string,
            _signal: AbortSignal,
            visit: (t: string, y: string, m: () => Media) => boolean | void
        ) => {
            walks++;
            rows.forEach((r, i) =>
                visit(r.title, r.year, () => media(`m${i}`, r.title, { year: r.year }))
            );
        },
    } as unknown as Parameters<typeof matchInOnePass>[0];
    const items = await matchInOnePass(
        client,
        [
            { kind: 'movie', title: 'Dune: Part Two', year: '2024' },
            { kind: 'movie', title: 'Fjord', year: '2026' },
            { kind: 'movie', title: 'Missing', year: '2025' },
        ],
        new AbortController().signal
    );
    assert.deepEqual(items.map((m) => m.id), ['m1', 'm0']);
    assert.equal(walks, 1, 'series had nothing to look for');
});

test('a Settings start is recognised from the launch parameters', async () => {
    const { launchStartsInSettings } = await import('@iptvnator/tv/feature');
    assert.equal(launchStartsInSettings('{"start":"settings"}'), true);
    assert.equal(launchStartsInSettings('{"tmdb":"k"}'), false);
    assert.equal(launchStartsInSettings(''), false);
});
