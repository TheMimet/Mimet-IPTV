import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { Cancellation } from './cancellation';
import type { RouteContext, RouteReply } from './routes';
import { TitleLines } from './title-lines';
import { forgetTitles, titlesRoute } from './titles-route';
import type { UpstreamOpen } from './upstream';

const films = Array.from({ length: 50 }, (_, i) => ({
    stream_id: 100 + i,
    name:
        i === 3 ? 'Tab\tand "quote" {brace} [x]\nfilm' : `Synthetic Film ${i}`,
    category_id: String(i % 4),
    container_extension: 'mkv',
    stream_icon: `http://example.test/p/${i}.jpg`,
    added: '1700000000',
    backdrop_path: ['http://example.test/b.jpg'],
    nested: { a: [1, { b: '}' }] },
}));

test('reduces a list split at any byte to one line per title', () => {
    const body = Buffer.from(JSON.stringify(films));
    for (const size of [1, 7, 64, body.length]) {
        const lines = new TitleLines(false);
        for (let at = 0; at < body.length; at += size)
            lines.push(body.slice(at, at + size));
        assert.equal(lines.lines.length, 50);
        assert.equal(
            lines.lines[0],
            '100\t0\tSynthetic Film 0\tmkv\thttp://example.test/p/0.jpg\t1700000000'
        );
        assert.equal(
            lines.lines[3].split('\t')[2],
            'Tab and "quote" {brace} [x] film'
        );
    }
});

test('reads series fields and skips titles without id or name', () => {
    const lines = new TitleLines(true);
    lines.push(
        Buffer.from(
            JSON.stringify([
                {
                    series_id: 7,
                    name: 'Synthetic Show',
                    category_id: '2',
                    cover: 'http://example.test/c.jpg',
                    last_modified: '5',
                },
                { name: 'No id' },
                { series_id: 8 },
            ])
        )
    );
    assert.deepEqual(lines.lines, [
        '7\t2\tSynthetic Show\t\thttp://example.test/c.jpg\t5',
    ]);
});

function context(open: UpstreamOpen, action: string): RouteContext {
    return {
        query: { targetId: 'x', action },
        target: 'http://example.test:8080/get.php?username=u&password=p',
        cancel: new Cancellation(),
        fetch: async () => {
            throw new Error('unused');
        },
        open,
        maxBytes: 64 * 1024 * 1024,
        guid: () => 'id',
        now: () => new Date(),
    };
}

test('answers title lines once, then from memory and the kept file', async () => {
    forgetTitles();
    const folder = mkdtempSync(join(tmpdir(), 'titles-'));
    const urls: string[] = [];
    const open: UpstreamOpen = async (url) => {
        urls.push(url);
        const body = new PassThrough();
        body.end(Buffer.from(JSON.stringify(films)));
        return { status: 200, body, finalUrl: url };
    };
    const route = titlesRoute(folder);
    const first = (await route(context(open, 'get_vod_streams'))) as RouteReply;
    const payload = (first.body as { payload: string }).payload;
    assert.equal(payload.split('\n').length, 50);
    assert.match(urls[0], /player_api\.php\?.*action=get_vod_streams/);
    assert.doesNotMatch(urls[0], /category_id/);
    await route(context(open, 'get_vod_streams'));
    assert.equal(urls.length, 1);
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(readdirSync(folder).length, 1);
    // A restarted service reads the kept lines instead of downloading.
    forgetTitles();
    const again = (await route(context(open, 'get_vod_streams'))) as RouteReply;
    assert.equal((again.body as { payload: string }).payload, payload);
    assert.equal(urls.length, 1);
});

test('refuses other actions and reports a failed download', async () => {
    forgetTitles();
    const route = titlesRoute(mkdtempSync(join(tmpdir(), 'titles-')));
    const open: UpstreamOpen = async (url) => {
        const body = new PassThrough();
        body.end(Buffer.from('<html>blocked</html>'));
        return { status: 200, body, finalUrl: url };
    };
    assert.equal(
        ((await route(context(open, 'get_live_streams'))) as RouteReply).status,
        400
    );
    assert.equal(
        ((await route(context(open, 'get_series'))) as RouteReply).status,
        502
    );
});

test('stops at the character limit and forgets what it read', () => {
    const lines = new TitleLines(false, 200);
    lines.push(Buffer.from(JSON.stringify(films)));
    assert.equal(lines.tooMany, true);
    assert.equal(lines.text(), undefined);
});
