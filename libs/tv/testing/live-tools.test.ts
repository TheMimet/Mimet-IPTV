import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    archiveDays,
    backupChannels,
    canCatchUp,
    catchupMedia,
    catchupOf,
    channelBaseName,
    dueSeries,
    followedSeries,
    hasNewEpisodes,
    initialData,
    markSeen,
    moveChannel,
    nowNext,
    orderChannels,
    recordCount,
    type Media,
} from '@iptvnator/tv/util';
import * as shared from '@iptvnator/shared/interfaces';
import {
    cuesToVtt,
    parseSubtitles,
    subtitleSearchUrl,
    subtitleTitle,
} from '@iptvnator/shared/interfaces';
import { searchParams, results } from '../../../apps/phone-link/api/subs.js';

const channel = (id: string, title: string, raw = {}): Media => ({
    id,
    sourceId: 's',
    providerId: id,
    kind: 'live',
    title,
    raw,
});
const H = 3600000;

test('now/next picks the show on air, the next one and progress', () => {
    const shows = [
        { title: 'B', start: 2 * H, end: 3 * H },
        { title: 'A', start: 1 * H, end: 2 * H },
        { title: 'C', start: 3 * H, end: 4 * H },
    ];
    const guide = nowNext(shows, 1.5 * H);
    assert.equal(guide.now?.title, 'A');
    assert.equal(guide.next?.title, 'B');
    assert.equal(guide.progress, 0.5);
    assert.equal(nowNext(shows, 0).now, undefined);
    assert.equal(nowNext(shows, 0).next?.title, 'A');
});

test('catch-up follows tv_archive and its window', () => {
    const plain = channel('1', 'Plain');
    const kept = channel('2', 'Kept', {
        tv_archive: 1,
        tv_archive_duration: '3',
    });
    assert.equal(archiveDays(plain), 0);
    assert.equal(archiveDays(kept), 3);
    const now = 10 * 86400000;
    const aired = { title: 'News', start: now - 2 * H, end: now - H };
    assert.equal(canCatchUp(plain, aired, now), false);
    assert.equal(canCatchUp(kept, aired, now), true);
    assert.equal(
        canCatchUp(kept, { ...aired, start: now - 4 * 86400000 }, now),
        false
    );
    assert.equal(
        canCatchUp(
            kept,
            { title: 'Later', start: now + H, end: now + 2 * H },
            now
        ),
        false
    );
    const media = catchupMedia(kept, aired, now);
    assert.equal(media.kind, 'movie');
    assert.deepEqual(catchupOf(media), {
        channelId: '2',
        streamId: '2',
        start: aired.start,
        end: aired.end,
    });
    // The show on air is replayed up to now.
    const onAir = catchupMedia(
        kept,
        { title: 'Live', start: now - H, end: now + H },
        now
    );
    assert.equal(catchupOf(onAir)?.end, now);
    assert.equal(catchupOf(plain), undefined);
});

test('favorite channels keep the viewer order and move one step', () => {
    const list = [channel('a', 'A'), channel('b', 'B'), channel('c', 'C')];
    assert.deepEqual(
        orderChannels(list, ['c', 'a']).map((c) => c.id),
        ['c', 'a', 'b']
    );
    assert.deepEqual(moveChannel(list, 'c', -1), ['a', 'c', 'b']);
    assert.deepEqual(moveChannel(list, 'a', -1), ['a', 'b', 'c']);
});

test('backup channel: same name, other stream, never the failed one', () => {
    assert.equal(channelBaseName('TR: Kanal Örnek HD'), 'kanal ornek');
    assert.equal(
        channelBaseName('|TR| KANAL ÖRNEK FHD (Yedek)'),
        'kanal ornek'
    );
    assert.equal(channelBaseName('Kanal Örnek +1'), 'kanal ornek +1');
    const failed = channel('1', 'TR: Kanal Örnek HD');
    const found = backupChannels(failed, [
        failed,
        channel('2', 'Kanal Örnek +1'),
        channel('3', 'Başka Kanal'),
        channel('4', 'KANAL ÖRNEK FHD'),
        { ...channel('5', 'Kanal Örnek SD'), sourceId: 'other' },
    ]);
    assert.deepEqual(
        found.map((c) => c.id),
        ['4']
    );
    assert.deepEqual(
        backupChannels(failed, [channel('4', 'Kanal Örnek')], ['4']),
        []
    );
});

test('new episodes: first count is a baseline, more episodes show a badge until opened', () => {
    let counts = recordCount({}, 'x', 10, 1);
    assert.equal(hasNewEpisodes(counts.x), false);
    counts = recordCount(counts, 'x', 12, 2);
    assert.equal(hasNewEpisodes(counts.x), true);
    counts = markSeen(counts, 'x');
    assert.equal(hasNewEpisodes(counts.x), false);
    const series: Media = {
        id: 'x',
        sourceId: 's',
        providerId: '9',
        kind: 'series',
        title: 'Series',
        raw: {},
    };
    const data = {
        ...initialData(),
        favorites: [series, channel('1', 'Ch')],
    };
    assert.deepEqual(
        followedSeries(data, 's').map((m) => m.id),
        ['x']
    );
    assert.deepEqual(dueSeries([series], counts, 3, 6 * H), []);
    assert.equal(dueSeries([series], counts, 6 * H + 3, 6 * H).length, 1);
});

test('subtitles: SRT and VTT parse, shift and search address', () => {
    const srt =
        '\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<font color="red">Merhaba</font>\r\n\r\n2\r\n00:01:02,000 --> 00:01:04,250\r\n<i>İkinci</i>\r\nsatır\r\n';
    const cues = parseSubtitles(srt);
    assert.deepEqual(cues, [
        { start: 1.5, end: 3, text: 'Merhaba' },
        { start: 62, end: 64.25, text: '<i>İkinci</i>\nsatır' },
    ]);
    const vtt = cuesToVtt(cues, 0.5);
    assert.match(vtt, /^WEBVTT/);
    assert.match(vtt, /00:00:02\.000 --> 00:00:03\.500/);
    assert.deepEqual(parseSubtitles(vtt)[0], {
        start: 2,
        end: 3.5,
        text: 'Merhaba',
    });
    assert.equal(
        subtitleTitle('TR: Örnek Film (2019) [Altyazılı] 1080p'),
        'Örnek Film'
    );
    assert.equal(
        subtitleSearchUrl('https://subs.example', {
            title: 'TR: Örnek Dizi',
            kind: 'episode',
            season: 2,
            episode: 5,
        }),
        'https://subs.example?q=%C3%96rnek%20Dizi&type=episode&season=2&episode=5&lang=tr%2Cen'
    );
});

test('subtitle relay builds sorted OpenSubtitles queries and ranks Turkish first', () => {
    const url = new URL(
        'https://relay.example/api/subs?q=%C3%96rnek%20Dizi&type=episode&season=2&episode=5&lang=tr,en'
    );
    assert.equal(
        searchParams(url),
        'episode_number=5&languages=tr%2Cen&query=%C3%B6rnek%20dizi&season_number=2&type=episode'
    );
    const tmdb = new URL(
        'https://relay.example/api/subs?q=X&tmdb=42&type=movie&year=2001'
    );
    assert.equal(
        searchParams(tmdb),
        'languages=tr%2Cen&tmdb_id=42&type=movie&year=2001'
    );
    const items = results(
        {
            data: [
                {
                    attributes: {
                        language: 'en',
                        download_count: 900,
                        files: [{ file_id: 1 }],
                    },
                },
                {
                    attributes: {
                        language: 'tr',
                        download_count: 5,
                        release: 'TR rel',
                        files: [{ file_id: 2 }],
                    },
                },
                {
                    attributes: {
                        language: 'tr',
                        download_count: 50,
                        files: [],
                    },
                },
            ],
        },
        'tr,en'
    );
    assert.deepEqual(
        items.map((i: { id: string }) => i.id),
        ['2', '1']
    );
});

test('shared episode counts: count, badge and seen on the series page', () => {
    assert.equal(shared.countEpisodes({ 1: [{}, {}], 2: [{}] }), 3);
    assert.equal(shared.countEpisodes([{}, {}]), 2);
    assert.equal(shared.countEpisodes(null), 0);
    const memory = new Map<string, string>();
    const store = {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => void memory.set(key, value),
    };
    const key = shared.episodeCountsKey('p1');
    let counts = shared.recordCount({}, 's1', 3, 1);
    counts = shared.recordCount(counts, 's1', 5, 2);
    shared.writeEpisodeCounts(store, key, counts);
    assert.ok(shared.hasNewEpisodes(shared.readEpisodeCounts(store, key).s1));
    shared.seeSeriesEpisodes(store, 'p1', 's1', 5, 3);
    assert.ok(!shared.hasNewEpisodes(shared.readEpisodeCounts(store, key).s1));
    // A series never counted in the background is left alone.
    shared.seeSeriesEpisodes(store, 'p1', 'other', 4, 3);
    assert.equal(shared.readEpisodeCounts(store, key).other, undefined);
});

test('subtitle relay puts the film that was asked for first', () => {
    const entry = (
        id: number,
        title: string,
        release: string,
        language = 'tr'
    ) => ({
        attributes: {
            language,
            release,
            download_count: 1000 - id,
            feature_details: { title },
            files: [{ file_id: id }],
        },
    });
    const ids = (data: unknown[], title: string) =>
        results({ data }, 'tr,en', title).map((i: { id: string }) => i.id);
    // A long title found word for word drops the look-alikes.
    assert.deepEqual(
        ids(
            [
                entry(1, 'Another House', 'Another.House.2020'),
                entry(2, 'The Long Lost House', 'x264', 'en'),
                entry(3, '', 'The.Long.Lost.House.2026.1080p'),
            ],
            'The Long: Lost House'
        ),
        ['2', '3']
    );
    // A short one only moves up; a Turkish name keeps the original film.
    assert.deepEqual(
        ids(
            [
                entry(1, 'Inception', 'Inception.2010'),
                entry(2, 'Başlangıç', 'yerli'),
            ],
            'Baslangic'
        ),
        ['2', '1']
    );
    assert.deepEqual(ids([entry(1, 'Inception', 'x')], 'Başlangıç'), ['1']);
    assert.deepEqual(
        ids(
            [
                entry(1, 'Inception', 'x'),
                entry(2, 'Another', 'Başlangıç kısmı eksik'),
            ],
            'Başlangıç'
        ),
        ['1', '2']
    );
});
