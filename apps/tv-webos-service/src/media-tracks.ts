import { Cancellation } from './cancellation';
import { UpstreamOpen } from './upstream';

/**
 * Track list of a Matroska (MKV/WebM) stream, read from its header.
 *
 * The LG media pipeline plays embedded audio and subtitle tracks, but the web
 * engine exposes only the audio list (`video.audioTracks`, often without
 * names) and none of the subtitles. The app selects subtitles by index over
 * Luna (`com.webos.media/selectTrack`), so it needs the file's own list to
 * show their languages and names.
 */
export interface MediaTrack {
    /** Position among the tracks of the same type, as the pipeline counts them. */
    readonly index: number;
    readonly language: string;
    readonly name: string;
    readonly codec: string;
    readonly default: boolean;
    readonly forced: boolean;
}

export interface MediaTracks {
    readonly container: 'matroska' | 'unknown';
    readonly audio: MediaTrack[];
    readonly text: MediaTrack[];
}

const ID = {
    ebml: 0x1a45dfa3,
    segment: 0x18538067,
    seekHead: 0x114d9b74,
    seek: 0x4dbb,
    seekId: 0x53ab,
    seekPosition: 0x53ac,
    tracks: 0x1654ae6b,
    trackEntry: 0xae,
    trackType: 0x83,
    language: 0x22b59c,
    languageBcp47: 0x22b59d,
    name: 0x536e,
    codecId: 0x86,
    flagDefault: 0x88,
    flagForced: 0x55aa,
    cluster: 0x1f43b675,
};

interface Element {
    readonly id: number;
    /** Offset of the element's data. */
    readonly start: number;
    /** Data size; undefined for an unknown size. */
    readonly size?: number;
}

/** One EBML element header at `offset`, or undefined when the buffer ends inside it. */
function readElement(buffer: Buffer, offset: number): Element | undefined {
    if (offset >= buffer.length) return undefined;
    const first = buffer[offset];
    let idLength = 1;
    while (idLength <= 4 && !(first & (0x80 >> (idLength - 1)))) idLength++;
    if (idLength > 4 || offset + idLength > buffer.length) return undefined;
    let id = 0;
    for (let i = 0; i < idLength; i++) id = id * 256 + buffer[offset + i];
    const sizeOffset = offset + idLength;
    if (sizeOffset >= buffer.length) return undefined;
    const sizeFirst = buffer[sizeOffset];
    let sizeLength = 1;
    while (sizeLength <= 8 && !(sizeFirst & (0x80 >> (sizeLength - 1))))
        sizeLength++;
    if (sizeLength > 8 || sizeOffset + sizeLength > buffer.length)
        return undefined;
    let size = sizeFirst & (0xff >> sizeLength);
    let unknown = size === 0xff >> sizeLength;
    for (let i = 1; i < sizeLength; i++) {
        const byte = buffer[sizeOffset + i];
        size = size * 256 + byte;
        if (byte !== 0xff) unknown = false;
    }
    return {
        id,
        start: sizeOffset + sizeLength,
        size: unknown ? undefined : size,
    };
}

function children(
    buffer: Buffer,
    start: number,
    end: number,
    visit: (element: Element) => boolean | void
) {
    let offset = start;
    while (offset < end) {
        const element = readElement(buffer, offset);
        if (!element || element.size === undefined) return;
        if (visit(element) === false) return;
        offset = element.start + element.size;
    }
}

function uint(buffer: Buffer, element: Element) {
    let value = 0;
    const end = Math.min(buffer.length, element.start + (element.size ?? 0));
    for (let i = element.start; i < end; i++) value = value * 256 + buffer[i];
    return value;
}

function text(buffer: Buffer, element: Element) {
    const end = Math.min(buffer.length, element.start + (element.size ?? 0));
    return buffer
        .slice(element.start, end)
        .toString('utf8')
        .replace(/\0+$/, '')
        .trim();
}

function parseTracks(buffer: Buffer, tracks: Element): MediaTracks {
    const audio: MediaTrack[] = [];
    const subtitles: MediaTrack[] = [];
    const end = tracks.start + (tracks.size ?? buffer.length - tracks.start);
    children(buffer, tracks.start, Math.min(end, buffer.length), (entry) => {
        if (entry.id !== ID.trackEntry) return;
        let type = 0;
        let language = 'eng';
        let bcp47 = '';
        let name = '';
        let codec = '';
        let isDefault = true;
        let forced = false;
        children(
            buffer,
            entry.start,
            Math.min(entry.start + (entry.size ?? 0), buffer.length),
            (field) => {
                if (field.id === ID.trackType) type = uint(buffer, field);
                else if (field.id === ID.language)
                    language = text(buffer, field);
                else if (field.id === ID.languageBcp47)
                    bcp47 = text(buffer, field);
                else if (field.id === ID.name) name = text(buffer, field);
                else if (field.id === ID.codecId) codec = text(buffer, field);
                else if (field.id === ID.flagDefault)
                    isDefault = uint(buffer, field) === 1;
                else if (field.id === ID.flagForced)
                    forced = uint(buffer, field) === 1;
            }
        );
        const list = type === 2 ? audio : type === 17 ? subtitles : undefined;
        if (!list) return;
        list.push({
            index: list.length,
            language: bcp47 || language,
            name,
            codec,
            default: isDefault,
            forced,
        });
    });
    return { container: 'matroska', audio, text: subtitles };
}

type Located =
    | { readonly kind: 'tracks'; readonly tracks: MediaTracks }
    /** Tracks lie after the bytes read, at this absolute file offset. */
    | { readonly kind: 'seek'; readonly offset: number }
    | { readonly kind: 'none'; readonly matroska: boolean };

/** Finds the Tracks element in the first bytes of a Matroska file. */
export function locateTracks(buffer: Buffer): Located {
    const header = readElement(buffer, 0);
    if (!header || header.id !== ID.ebml || header.size === undefined)
        return { kind: 'none', matroska: false };
    const segment = readElement(buffer, header.start + header.size);
    if (!segment || segment.id !== ID.segment)
        return { kind: 'none', matroska: true };
    let found: Located = { kind: 'none', matroska: true };
    let offset = segment.start;
    while (offset < buffer.length) {
        const element = readElement(buffer, offset);
        if (!element) break;
        if (element.id === ID.tracks) {
            if (
                element.size !== undefined &&
                element.start + element.size > buffer.length
            )
                return { kind: 'seek', offset };
            return { kind: 'tracks', tracks: parseTracks(buffer, element) };
        }
        if (element.id === ID.seekHead && element.size !== undefined) {
            children(
                buffer,
                element.start,
                Math.min(element.start + element.size, buffer.length),
                (seek) => {
                    if (seek.id !== ID.seek || seek.size === undefined) return;
                    let target = 0;
                    let position = -1;
                    children(
                        buffer,
                        seek.start,
                        Math.min(seek.start + seek.size, buffer.length),
                        (field) => {
                            if (field.id === ID.seekId)
                                target = uint(buffer, field);
                            else if (field.id === ID.seekPosition)
                                position = uint(buffer, field);
                        }
                    );
                    if (target === ID.tracks && position >= 0)
                        found = {
                            kind: 'seek',
                            offset: segment.start + position,
                        };
                }
            );
        }
        if (element.id === ID.cluster || element.size === undefined) break;
        offset = element.start + element.size;
    }
    return found;
}

/** Reads at most `limit` bytes of the stream from `from`, then stops the download. */
async function readRange(
    open: UpstreamOpen,
    url: string,
    from: number,
    limit: number,
    cancel: Cancellation,
    userAgent: string
): Promise<Buffer> {
    const download = new Cancellation();
    cancel.on(() => download.cancel());
    const response = await open(url, {
        headers: {
            Range: `bytes=${from}-${from + limit - 1}`,
            'User-Agent': userAgent,
        },
        timeoutMs: 15000,
        maxBytes: Number.MAX_SAFE_INTEGER,
        cancel: download,
    });
    // A server that ignores Range sends the file from its start.
    const skip = response.status === 206 ? 0 : from;
    return new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            download.cancel();
            const whole = Buffer.concat(chunks);
            resolve(whole.slice(skip, skip + limit));
        };
        response.body.on('data', (chunk: Buffer) => {
            if (done) return;
            chunks.push(chunk);
            size += chunk.length;
            if (size >= skip + limit) finish();
        });
        response.body.on('end', finish);
        response.body.on('error', (error: Error) => {
            if (done) return;
            if (size) finish();
            else {
                done = true;
                reject(error);
            }
        });
    });
}

const HEAD_BYTES = 1024 * 1024;
const TRACKS_BYTES = 256 * 1024;
const NONE: MediaTracks = { container: 'unknown', audio: [], text: [] };

/** The embedded audio and subtitle tracks of a stream, or empty lists. */
export async function readMediaTracks(
    open: UpstreamOpen,
    url: string,
    cancel: Cancellation,
    userAgent: string
): Promise<MediaTracks> {
    const head = await readRange(open, url, 0, HEAD_BYTES, cancel, userAgent);
    const located = locateTracks(head);
    if (located.kind === 'tracks') return located.tracks;
    if (located.kind === 'seek') {
        const tail = await readRange(
            open,
            url,
            located.offset,
            TRACKS_BYTES,
            cancel,
            userAgent
        );
        const element = readElement(tail, 0);
        if (element?.id === ID.tracks)
            return parseTracks(tail, element);
        return { ...NONE, container: 'matroska' };
    }
    return located.matroska ? { ...NONE, container: 'matroska' } : NONE;
}
