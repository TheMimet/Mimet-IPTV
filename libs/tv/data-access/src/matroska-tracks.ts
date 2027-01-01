import type { FileTrack, FileTracks } from './media-tracks';

/**
 * Matroska (MKV) track list read in the app itself, for TVs whose provider
 * service does not start. Same parser as the service's media-tracks.ts.
 */
export interface FileTracksRead extends FileTracks {
    readonly container: 'matroska' | 'unknown';
}

/** UTF-8 without TextDecoder, which Chromium 53 has but not every test runner. */
function utf8(bytes: Uint8Array) {
    let encoded = '';
    for (let i = 0; i < bytes.length; i++)
        encoded += '%' + (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    try {
        return decodeURIComponent(encoded);
    } catch {
        return String.fromCharCode.apply(null, Array.from(bytes));
    }
}

export const MATROSKA_TRACKS_ID = 0x1654ae6b;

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
    codecPrivate: 0x63a2,
    picture: 0xe0,
    width: 0xb0,
    height: 0xba,
    additionMapping: 0x41e4,
    additionData: 0x41ed,
    encodings: 0x6d80,
    flagDefault: 0x88,
    flagForced: 0x55aa,
    cluster: 0x1f43b675,
};

interface EbmlElement {
    readonly id: number;
    /** Offset of the element's data. */
    readonly start: number;
    /** Data size; undefined for an unknown size. */
    readonly size?: number;
}

/** One EBML element header at `offset`, or undefined when the buffer ends inside it. */
export function readElement(buffer: Uint8Array, offset: number): EbmlElement | undefined {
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
    buffer: Uint8Array,
    start: number,
    end: number,
    visit: (element: EbmlElement) => boolean | void
) {
    let offset = start;
    while (offset < end) {
        const element = readElement(buffer, offset);
        if (!element || element.size === undefined) return;
        if (visit(element) === false) return;
        offset = element.start + element.size;
    }
}

function uint(buffer: Uint8Array, element: EbmlElement) {
    let value = 0;
    const end = Math.min(buffer.length, element.start + (element.size ?? 0));
    for (let i = element.start; i < end; i++) value = value * 256 + buffer[i];
    return value;
}

function text(buffer: Uint8Array, element: EbmlElement) {
    const end = Math.min(buffer.length, element.start + (element.size ?? 0));
    return utf8(buffer.subarray(element.start, end))
        .replace(/\0+$/, '')
        .trim();
}

/** ` 3840x2160` */
function pictureSize(buffer: Uint8Array, picture: EbmlElement) {
    let width = 0;
    let height = 0;
    const end = Math.min(buffer.length, picture.start + (picture.size ?? 0));
    children(buffer, picture.start, end, (field) => {
        if (field.id === ID.width) width = uint(buffer, field);
        else if (field.id === ID.height) height = uint(buffer, field);
    });
    return width && height ? ` ${width}x${height}` : '';
}

/** ` profile 2 level 153`: 10-bit HEVC up to 4K60; for H.264, 110 is 10-bit. */
function profileName(codec: string, buffer: Uint8Array, data: EbmlElement) {
    const at = (n: number) => buffer[data.start + n] ?? 0;
    if (!data.size || data.size < 4) return '';
    if (/\/HEVC/.test(codec))
        return ` profile ${at(1) & 0x1f} level ${at(12)}`;
    return /\/AVC/.test(codec) ? ` profile ${at(1)} level ${at(3)}` : '';
}

/** ` Dolby Vision 8`: the picture carries a layer not every TV takes. */
function dolbyVision(buffer: Uint8Array, mapping: EbmlElement) {
    let found = '';
    const end = Math.min(buffer.length, mapping.start + (mapping.size ?? 0));
    children(buffer, mapping.start, end, (field) => {
        if (field.id === ID.additionData && (field.size ?? 0) >= 4)
            found = ` Dolby Vision ${buffer[field.start + 2] >> 1}`;
    });
    return found;
}

export function parseTracks(buffer: Uint8Array, tracks: EbmlElement): FileTracksRead {
    const audio: FileTrack[] = [];
    const subtitles: FileTrack[] = [];
    let video = '';
    const end = tracks.start + (tracks.size ?? buffer.length - tracks.start);
    children(buffer, tracks.start, Math.min(end, buffer.length), (entry) => {
        if (entry.id !== ID.trackEntry) return;
        let type = 0;
        let language = 'eng';
        let bcp47 = '';
        let name = '';
        let codec = '';
        let size = '';
        let extra = '';
        let profile = '';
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
                else if (field.id === ID.codecPrivate)
                    profile = profileName(codec, buffer, field);
                else if (field.id === ID.additionMapping)
                    extra += dolbyVision(buffer, field);
                else if (field.id === ID.encodings) extra += ' packed';
                else if (field.id === ID.picture)
                    size = pictureSize(buffer, field);
                else if (field.id === ID.flagDefault)
                    isDefault = uint(buffer, field) === 1;
                else if (field.id === ID.flagForced)
                    forced = uint(buffer, field) === 1;
            }
        );
        if (type === 1 && !video)
            video = codec + size + profile + extra;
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
    return { container: 'matroska', audio, text: subtitles, video };
}

type Located =
    | { readonly kind: 'tracks'; readonly tracks: FileTracksRead }
    /** Tracks lie after the bytes read, at this absolute file offset. */
    | { readonly kind: 'seek'; readonly offset: number }
    | { readonly kind: 'none'; readonly matroska: boolean };

/** Finds the Tracks element in the first bytes of a Matroska file. */
export function locateTracks(buffer: Uint8Array): Located {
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

