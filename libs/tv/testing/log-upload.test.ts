import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    launchLogUpload,
    logUploadStatus,
    saveLogUpload,
    startLogUpload,
    TvLog,
} from '@iptvnator/tv/data-access';

const memory = () => {
    const data = new Map<string, string>();
    return {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, v),
        removeItem: (k: string) => void data.delete(k),
    };
};

test('log uploads are configured from launch parameters only when complete', () => {
    assert.deepEqual(
        launchLogUpload('{"logs":{"repo":"owner/logs","token":"t0"}}'),
        { repo: 'owner/logs', token: 't0' }
    );
    assert.equal(
        launchLogUpload('{"logs":{"repo":"owner","token":"t0"}}'),
        null
    );
    assert.equal(launchLogUpload('{"logs":{"repo":"owner/logs"}}'), null);
    assert.equal(launchLogUpload('{"tmdb":"k"}'), null);
    assert.equal(launchLogUpload('not json'), null);
});

test('a problem uploads the new, scrubbed entries once, without the token', async (t) => {
    t.mock.timers.enable({
        apis: ['setTimeout', 'setInterval', 'Date'],
        now: 1_000_000,
    });
    const store = memory();
    const log = new TvLog();
    const sent: { url: string; init: RequestInit }[] = [];
    const send = async (url: string, init: RequestInit) => {
        sent.push({ url, init });
        return { ok: true, status: 201 };
    };
    const uploads = startLogUpload('9.9.9', log, store, send);
    log.info('player', 'Opening movie');
    t.mock.timers.tick(30_000);
    assert.equal(sent.length, 0, 'nothing is sent before it is turned on');
    saveLogUpload({ repo: 'owner/logs', token: 'secret-token-1' }, store);
    log.error(
        'player',
        'Playback error 4 from http://example.test/u/p/1.mkv?password=hunter2'
    );
    t.mock.timers.tick(60_000);
    await uploads.uploadNow();
    assert.equal(sent.length, 1);
    assert.match(
        sent[0].url,
        /^https:\/\/api\.github\.com\/repos\/owner\/logs\/contents\/tv\//
    );
    const body = JSON.parse(String(sent[0].init.body)) as { content: string };
    const text = Buffer.from(body.content, 'base64').toString('utf8');
    assert.match(text, /Mimet-IPTV TV 9\.9\.9/);
    assert.match(text, /ERROR \[player\] Playback error 4/);
    assert.doesNotMatch(text, /hunter2|example\.test|secret-token/);
    assert.doesNotMatch(String(sent[0].init.body), /secret-token/);
    // Already sent entries are not sent again.
    await uploads.uploadNow();
    assert.equal(sent.length, 1);
});

test('a failed upload is shown in Diagnostics and in the log', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const store = memory();
    saveLogUpload({ repo: 'owner/logs', token: 't' }, store);
    const log = new TvLog();
    const uploads = startLogUpload('9.9.9', log, store, async () => {
        throw new Error('timed out');
    });
    log.error('player', 'Playback error 4');
    await uploads.uploadNow();
    assert.equal(logUploadStatus(), 'Failed (timed out)');
    assert.match(
        log.list().at(-1)?.text ?? '',
        /Log upload failed \(timed out\)/
    );
});

test('a stall note does not start an upload of its own', async (t) => {
    t.mock.timers.enable({
        apis: ['setTimeout', 'setInterval', 'Date'],
        now: 5_000_000,
    });
    const store = memory();
    saveLogUpload({ repo: 'owner/logs', token: 't' }, store);
    const log = new TvLog();
    let sends = 0;
    startLogUpload('9.9.9', log, store, async () => {
        sends++;
        return { ok: true, status: 201 };
    });
    t.mock.timers.tick(61_000);
    await Promise.resolve();
    const first = sends;
    // v0.27.7 sent after every stall note, and sending made the next stall.
    log.warn('app', 'Screen did not respond for 1.6 s');
    t.mock.timers.tick(90_000);
    await Promise.resolve();
    assert.equal(sends, first);
});
