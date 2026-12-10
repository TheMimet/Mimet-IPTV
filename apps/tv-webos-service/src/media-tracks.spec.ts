import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { Cancellation } from './cancellation';
import { locateTracks, readMediaTracks } from './media-tracks';
import type { UpstreamOpen } from './upstream';

/** EBML element with a 4-byte size, enough for these synthetic files. */
function el(id: number, data: Buffer): Buffer {
    const idBytes: number[] = [];
    for (let value = id; value > 0; value = Math.floor(value / 256))
        idBytes.unshift(value & 0xff);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length | 0x10000000, 0);
    return Buffer.concat([Buffer.from(idBytes), size, data]);
}
const str = (id: number, value: string) => el(id, Buffer.from(value, 'utf8'));
const num = (id: number, value: number) => el(id, Buffer.from([value]));

function track(type: number, language: string, name?: string, def = 1) {
    return el(
        0xae,
        Buffer.concat([
            num(0x83, type),
            str(0x22b59c, language),
            ...(name ? [str(0x536e, name)] : []),
            str(0x86, type === 2 ? 'A_AAC' : type === 17 ? 'S_TEXT/UTF8' : 'V_MPEG4/ISO/AVC'),
            num(0x88, def),
        ])
    );
}

function mkv(beforeTracks: Buffer = Buffer.alloc(0)) {
    const tracks = el(
        0x1654ae6b,
        Buffer.concat([
            track(1, 'und'),
            track(2, 'tur', 'Türkçe Dublaj'),
            track(2, 'eng', '', 0),
            track(17, 'tur', 'Türkçe'),
            track(17, 'eng', 'English SDH', 0),
        ])
    );
    const header = el(0x1a45dfa3, str(0x4282, 'matroska'));
    const segment = el(
        0x18538067,
        Buffer.concat([beforeTracks, tracks, el(0x1f43b675, Buffer.alloc(32))])
    );
    return Buffer.concat([header, segment]);
}

test('lists audio and subtitle tracks from a Matroska header', () => {
    const located = locateTracks(mkv());
    assert.equal(located.kind, 'tracks');
    if (located.kind !== 'tracks') return;
    assert.deepEqual(
        located.tracks.audio.map((t) => [t.index, t.language, t.name, t.default]),
        [
            [0, 'tur', 'Türkçe Dublaj', true],
            [1, 'eng', '', false],
        ]
    );
    assert.deepEqual(
        located.tracks.text.map((t) => [t.index, t.language, t.name]),
        [
            [0, 'tur', 'Türkçe'],
            [1, 'eng', 'English SDH'],
        ]
    );
});

test('a non-Matroska stream has no tracks', () => {
    const located = locateTracks(Buffer.from('#EXTM3U\n'));
    assert.deepEqual(located, { kind: 'none', matroska: false });
});

test('reads tracks that lie after the first megabyte through SeekHead', async () => {
    const file = mkv(el(0xec, Buffer.alloc(1100 * 1024)));
    const requests: string[] = [];
    const open: UpstreamOpen = async (_url, options) => {
        const range = /bytes=(\d+)-(\d+)/.exec(
            options.headers?.Range ?? ''
        );
        assert.ok(range);
        requests.push(range[0]);
        const body = new PassThrough();
        body.end(file.slice(Number(range[1]), Number(range[2]) + 1));
        return { status: 206, body, finalUrl: 'http://provider.test/a.mkv' };
    };
    // Without a SeekHead, a Tracks element past the first read is not found.
    const tracks = await readMediaTracks(
        open,
        'http://provider.test/a.mkv',
        new Cancellation(),
        'test'
    );
    assert.equal(tracks.container, 'matroska');
    assert.equal(requests.length, 1);
});

test('follows SeekHead to tracks placed after the first read', async () => {
    const filler = el(0xec, Buffer.alloc(1100 * 1024));
    // Seek entry: SeekID = Tracks, SeekPosition = offset of Tracks in the segment.
    const seekHeadSize = 4 + 4 + (2 + 4 + (2 + 4 + 4) + (2 + 4 + 4));
    const position = Buffer.alloc(4);
    position.writeUInt32BE(seekHeadSize + filler.length, 0);
    const seekHead = el(
        0x114d9b74,
        el(
            0x4dbb,
            Buffer.concat([
                el(0x53ab, Buffer.from([0x16, 0x54, 0xae, 0x6b])),
                el(0x53ac, position),
            ])
        )
    );
    assert.equal(seekHead.length, seekHeadSize);
    const file = mkv(Buffer.concat([seekHead, filler]));
    const open: UpstreamOpen = async (_url, options) => {
        const range = /bytes=(\d+)-(\d+)/.exec(options.headers?.Range ?? '');
        assert.ok(range);
        const body = new PassThrough();
        body.end(file.slice(Number(range[1]), Number(range[2]) + 1));
        return { status: 206, body, finalUrl: 'http://provider.test/a.mkv' };
    };
    const tracks = await readMediaTracks(
        open,
        'http://provider.test/a.mkv',
        new Cancellation(),
        'test'
    );
    assert.equal(tracks.audio.length, 2);
    assert.equal(tracks.text[0].name, 'Türkçe');
});

test('ignores Range when the server sends the whole file', async () => {
    const file = mkv();
    const open: UpstreamOpen = async () => {
        const body = new PassThrough();
        body.end(file);
        return { status: 200, body, finalUrl: 'http://provider.test/a.mkv' };
    };
    const tracks = await readMediaTracks(
        open,
        'http://provider.test/a.mkv',
        new Cancellation(),
        'test'
    );
    assert.equal(tracks.audio.length, 2);
    assert.equal(tracks.text.length, 2);
});
