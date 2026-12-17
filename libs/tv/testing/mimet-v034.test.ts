import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    channelNumberAction,
    daysLeft,
    healthWarnings,
    remoteDigit,
} from '@iptvnator/tv/feature';
import {
    addWatchSeconds,
    readWatchStats,
    saveWatchSeconds,
    statsDay,
    watchDuration,
    watchWeek,
    type WatchStats,
} from '@iptvnator/shared/interfaces';

const DAY = 24 * 60 * 60 * 1000;

test('remote digits come from the top row and the number pad', () => {
    assert.equal(remoteDigit(48), 0);
    assert.equal(remoteDigit(57), 9);
    assert.equal(remoteDigit(97), 1);
    assert.equal(remoteDigit(37), -1);
    assert.equal(remoteDigit(33), -1);
});

test('a typed channel number switches, waits for more, or is missing', () => {
    assert.equal(channelNumberAction('0', 40, false), 'previous');
    assert.equal(channelNumberAction('00', 40, false), 'previous');
    assert.equal(channelNumberAction('12', 40, false), 'switch');
    assert.equal(channelNumberAction('40', 40, false), 'switch');
    assert.equal(channelNumberAction('41', 40, true), 'load');
    assert.equal(channelNumberAction('41', 40, false), 'missing');
    assert.equal(channelNumberAction('007', 40, false), 'switch');
});

test('expiry warns within a week and when expired', () => {
    const now = Date.UTC(2026, 11, 17, 12);
    const at = (days: number) => ({
        expires: now + days * DAY,
        checkedAt: now,
    });
    assert.deepEqual(healthWarnings(at(30), 0, now), []);
    assert.deepEqual(
        healthWarnings({ expires: null, checkedAt: now }, 0, now),
        []
    );
    assert.equal(healthWarnings(at(5), 0, now)[0].kind, 'expiring');
    assert.match(healthWarnings(at(5), 0, now)[0].text, /5 gün kaldı/);
    assert.match(healthWarnings(at(0.5), 0, now)[0].text, /bugün bitiyor/);
    assert.equal(healthWarnings(at(-1), 0, now)[0].kind, 'expired');
    assert.equal(
        healthWarnings(
            { expires: null, expired: true, checkedAt: now },
            0,
            now
        )[0].kind,
        'expired'
    );
    assert.equal(daysLeft(now + 6.2 * DAY, now), 7);
});

test('many dead channels warn, a few do not', () => {
    const now = Date.now();
    assert.deepEqual(healthWarnings(undefined, 4, now), []);
    const warning = healthWarnings(undefined, 5, now);
    assert.equal(warning[0].kind, 'dead');
    assert.match(warning[0].text, /5 kanal/);
});

test('watch statistics add up per day, kind and title', () => {
    const now = new Date(2026, 11, 17, 21, 0).getTime(); // a Thursday
    let stats: WatchStats = {};
    stats = addWatchSeconds(stats, 'episode', 'Dizi A', 1800, now);
    stats = addWatchSeconds(stats, 'episode', 'Dizi A', 1800, now);
    stats = addWatchSeconds(stats, 'movie', 'Film B', 5400, now - DAY);
    stats = addWatchSeconds(stats, 'live', 'Kanal C', 600, now);
    const week = watchWeek(stats, now);
    assert.equal(week.start, statsDay(new Date(2026, 11, 14, 12).getTime()));
    assert.equal(week.episode, 3600);
    assert.equal(week.movie, 5400);
    assert.equal(week.total, 9600);
    assert.equal(week.days[3].seconds, 4200);
    assert.equal(week.top[0].title, 'Film B');
    assert.equal(week.top[1].title, 'Dizi A');
    assert.equal(watchWeek(stats, now, 1).total, 0);
});

test('watch statistics forget old days and keep titles for two weeks', () => {
    const now = new Date(2026, 11, 17, 21, 0).getTime();
    let stats: WatchStats = {};
    stats = addWatchSeconds(stats, 'movie', 'Eski', 60, now - 70 * DAY);
    stats = addWatchSeconds(stats, 'movie', 'Orta', 60, now - 20 * DAY);
    stats = addWatchSeconds(stats, 'movie', 'Yeni', 60, now);
    const days = Object.keys(stats).sort();
    assert.equal(days.length, 2);
    assert.equal(stats[days[0]].titles, undefined);
    assert.ok(stats[days[1]].titles?.['Yeni']);
});

test('watch statistics survive a full or broken store', () => {
    const broken = {
        getItem: () => '{not json',
        setItem: () => {
            throw new Error('QuotaExceededError');
        },
    };
    assert.deepEqual(readWatchStats(broken), {});
    saveWatchSeconds(broken, 'movie', 'X', 30, Date.now());
    assert.equal(watchDuration(0), '0 dk');
    assert.equal(watchDuration(3600), '1 sa');
    assert.equal(watchDuration(12000), '3 sa 20 dk');
});
