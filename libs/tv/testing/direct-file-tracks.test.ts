import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directTracks } from '@iptvnator/tv/data-access';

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
const track = (type: number, language: string, name = '') =>
    el(
        0xae,
        Buffer.concat([
            num(0x83, type),
            str(0x22b59c, language),
            ...(name ? [str(0x536e, name)] : []),
        ])
    );

function mkv(padding = 0) {
    const tracks = el(
        0x1654ae6b,
        Buffer.concat([
            track(1, 'und'),
            track(2, 'tur', 'Türkçe Dublaj'),
            track(2, 'eng'),
            track(17, 'tur', 'Türkçe'),
        ])
    );
    const header = el(0x1a45dfa3, str(0x4282, 'matroska'));
    // A seek head pointing at Tracks, then padding the head read cannot reach.
    const filler = el(0xec, Buffer.alloc(padding));
    const position = (seekHead: Buffer) => seekHead.length + filler.length;
    const seekFor = (offset: number) => {
        const pos = Buffer.alloc(4);
        pos.writeUInt32BE(offset, 0);
        return el(
            0x114d9b74,
            el(
                0x4dbb,
                Buffer.concat([
                    el(0x53ab, Buffer.from([0x16, 0x54, 0xae, 0x6b])),
                    el(0x53ac, pos),
                ])
            )
        );
    };
    const seekHead = seekFor(position(seekFor(0)));
    const segment = el(
        0x18538067,
        Buffer.concat([
            seekHead,
            filler,
            tracks,
            el(0x1f43b675, Buffer.alloc(8)),
        ])
    );
    return Buffer.concat([header, segment]);
}

const loader =
    (file: Buffer, calls: number[]) =>
    async (_url: string, from: number, limit: number) => {
        calls.push(from);
        return new Uint8Array(file.subarray(from, from + limit));
    };

test('the app reads MKV tracks itself when the TV service is not running', async () => {
    const calls: number[] = [];
    const tracks = await directTracks(
        'http://p/movie/1.mkv',
        loader(mkv(), calls)
    );
    assert.deepEqual(
        tracks.audio.map((t) => [t.index, t.language, t.name]),
        [
            [0, 'tur', 'Türkçe Dublaj'],
            [1, 'eng', ''],
        ]
    );
    assert.deepEqual(
        tracks.text.map((t) => t.name),
        ['Türkçe']
    );
    assert.deepEqual(calls, [0]);
});

test('tracks past the first megabyte are fetched with a second range', async () => {
    const calls: number[] = [];
    const tracks = await directTracks(
        'http://p/movie/1.mkv',
        loader(mkv(1_200_000), calls)
    );
    assert.equal(tracks.audio.length, 2);
    assert.equal(calls.length, 2);
});

test('a file that is not Matroska yields no tracks', async () => {
    const tracks = await directTracks(
        'http://p/1.mp4',
        loader(Buffer.from('ftypisom'), [])
    );
    assert.deepEqual(tracks, { audio: [], text: [] });
});

test('the picture is described with its size and profile', async () => {
    const size = Buffer.concat([
        el(0xb0, Buffer.from([0x0f, 0x00])),
        el(0xba, Buffer.from([0x08, 0x70])),
    ]);
    const picture = el(
        0xae,
        Buffer.concat([
            num(0x83, 1),
            str(0x86, 'V_MPEGH/ISO/HEVC'),
            el(
                0x63a2,
                Buffer.from([1, 0x22, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 153])
            ),
            el(0x41e4, el(0x41ed, Buffer.from([1, 0, 16, 0, 0]))),
            el(0xe0, size),
        ])
    );
    const file = Buffer.concat([
        el(0x1a45dfa3, str(0x4282, 'matroska')),
        el(0x18538067, el(0x1654ae6b, picture)),
    ]);
    const tracks = await directTracks('http://p/3.mkv', loader(file, []));
    assert.equal(
        tracks.video,
        'V_MPEGH/ISO/HEVC 3840x2160 profile 2 level 153 Dolby Vision 8'
    );
});
