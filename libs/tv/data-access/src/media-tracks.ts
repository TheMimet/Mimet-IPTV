import { lunaCall } from './luna';
import { preparedTracks } from './prepared-tracks';
import { tvLog } from './tv-log';
import {
    locateTracks,
    parseTracks,
    readElement,
    MATROSKA_TRACKS_ID,
} from './matroska-tracks';

/** One embedded track as the device service reads it from the file header. */
export interface FileTrack {
    readonly index: number;
    readonly language: string;
    readonly name: string;
    readonly codec: string;
    readonly default: boolean;
    readonly forced: boolean;
}

export interface FileTracks {
    readonly audio: FileTrack[];
    readonly text: FileTrack[];
    /** The picture's codec, size and profile, when the file says so. */
    readonly video?: string;
}

/** A choice the player offers; `index` is the position among tracks of its kind. */
export interface TrackChoice {
    readonly kind: 'audio' | 'text';
    readonly index: number;
    readonly label: string;
    readonly language: string;
    /** How the choice is applied. */
    readonly via: 'element' | 'luna';
}

const LANGUAGES: Record<string, string> = {
    tur: 'Türkçe',
    tr: 'Türkçe',
    eng: 'İngilizce',
    en: 'İngilizce',
    ger: 'Almanca',
    deu: 'Almanca',
    de: 'Almanca',
    fre: 'Fransızca',
    fra: 'Fransızca',
    fr: 'Fransızca',
    spa: 'İspanyolca',
    es: 'İspanyolca',
    ita: 'İtalyanca',
    it: 'İtalyanca',
    ara: 'Arapça',
    ar: 'Arapça',
    rus: 'Rusça',
    ru: 'Rusça',
    jpn: 'Japonca',
    ja: 'Japonca',
    kor: 'Korece',
    ko: 'Korece',
    por: 'Portekizce',
    pt: 'Portekizce',
    dut: 'Felemenkçe',
    nld: 'Felemenkçe',
    nl: 'Felemenkçe',
    per: 'Farsça',
    fas: 'Farsça',
    gre: 'Yunanca',
    ell: 'Yunanca',
    hin: 'Hintçe',
    chi: 'Çince',
    zho: 'Çince',
    pol: 'Lehçe',
    swe: 'İsveççe',
    aze: 'Azerice',
    kur: 'Kürtçe',
};

/** Lower-case base language code, `tr-TR` → `tr`. */
export function languageKey(language: string) {
    return (language || '').toLowerCase().split(/[-_]/)[0];
}

/** Two- and three-letter codes of one language count as the same language. */
export function sameLanguage(a: string, b: string) {
    const x = languageKey(a);
    const y = languageKey(b);
    if (!x || !y || x === 'und' || y === 'und') return false;
    return x === y || (!!LANGUAGES[x] && LANGUAGES[x] === LANGUAGES[y]);
}

export function languageLabel(language: string) {
    const key = languageKey(language);
    return LANGUAGES[key] ?? (key && key !== 'und' ? key.toUpperCase() : '');
}

function label(
    kind: 'audio' | 'text',
    index: number,
    language: string,
    name: string
) {
    const lang = languageLabel(language);
    const clean = (name || '').trim();
    if (clean && lang && clean.toLowerCase() !== lang.toLowerCase())
        return clean.toLowerCase().indexOf(lang.toLowerCase()) >= 0
            ? clean
            : `${lang} · ${clean}`;
    return (
        clean || lang || `${kind === 'audio' ? 'Ses' : 'Altyazı'} ${index + 1}`
    );
}

interface AudioTrackLike {
    enabled: boolean;
    label?: string;
    language?: string;
}
interface AudioTrackListLike {
    readonly length: number;
    [index: number]: AudioTrackLike;
}
type TrackVideo = HTMLVideoElement & {
    audioTracks?: AudioTrackListLike;
    mediaId?: string;
};

function audioList(video: HTMLVideoElement) {
    const list = (video as TrackVideo).audioTracks;
    const tracks: AudioTrackLike[] = [];
    if (list) for (let i = 0; i < list.length; i++) tracks.push(list[i]);
    return tracks;
}

/** Audio choices: the engine's list, named from the file where it has names. */
export function audioChoices(
    video: HTMLVideoElement,
    file?: FileTracks
): TrackChoice[] {
    const engine = audioList(video);
    const fileAudio = file?.audio ?? [];
    // The engine may show fewer tracks than the file has; Luna can pick any of them.
    if (
        engine.length &&
        !(fileAudio.length > engine.length && hasMediaId(video))
    )
        return engine.map((track, index) => {
            const named = file?.audio[index];
            return {
                kind: 'audio',
                index,
                label: label(
                    'audio',
                    index,
                    named?.language || track.language || '',
                    named?.name || track.label || ''
                ),
                language: named?.language || track.language || '',
                via: 'element',
            };
        });
    return (file?.audio ?? []).map((track) => ({
        kind: 'audio',
        index: track.index,
        label: label('audio', track.index, track.language, track.name),
        language: track.language,
        via: 'luna',
    }));
}

export function currentAudio(video: HTMLVideoElement): number {
    const engine = audioList(video);
    for (let i = 0; i < engine.length; i++) if (engine[i].enabled) return i;
    return 0;
}

/** Subtitle choices: embedded tracks over Luna on webOS, else the element's text tracks. */
export function textChoices(
    video: HTMLVideoElement,
    file?: FileTracks
): TrackChoice[] {
    if (file?.text.length && hasMediaId(video))
        return file.text.map((track) => ({
            kind: 'text',
            index: track.index,
            label:
                label('text', track.index, track.language, track.name) +
                (track.forced ? ' (zorunlu)' : ''),
            language: track.language,
            via: 'luna',
        }));
    const list = video.textTracks;
    const choices: TrackChoice[] = [];
    if (list)
        for (let i = 0; i < list.length; i++) {
            const track = list[i];
            if (track.kind !== 'subtitles' && track.kind !== 'captions')
                continue;
            choices.push({
                kind: 'text',
                index: i,
                label: label(
                    'text',
                    choices.length,
                    track.language,
                    track.label
                ),
                language: track.language,
                via: 'element',
            });
        }
    return choices;
}

const hasMediaId = (video: HTMLVideoElement) => !!(video as TrackVideo).mediaId;

function media(method: string, parameters: Record<string, unknown>) {
    const controller = new AbortController();
    return lunaCall(
        `luna://com.webos.media/${method}`,
        parameters,
        controller.signal,
        3000
    ).then((reply) => {
        if (!reply || reply.returnValue === false)
            tvLog().warn(
                'player',
                `Track change was refused (${method}${
                    typeof reply?.errorText === 'string'
                        ? `: ${reply.errorText}`
                        : ''
                })`
            );
        return reply;
    });
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function selectAudio(
    video: HTMLVideoElement,
    choice: TrackChoice
) {
    if (choice.via === 'element') {
        const engine = audioList(video);
        // Enable the new track first: some engines pause with no track enabled.
        if (engine[choice.index]) engine[choice.index].enabled = true;
        engine.forEach((track, i) => {
            if (i !== choice.index) track.enabled = false;
        });
        return;
    }
    const mediaId = (video as TrackVideo).mediaId;
    if (mediaId)
        await media('selectTrack', {
            mediaId,
            type: 'audio',
            index: choice.index,
        });
}

/** Shows one subtitle track, or hides subtitles for `undefined`. */
export async function selectText(
    video: HTMLVideoElement,
    choice: TrackChoice | undefined,
    choices: TrackChoice[]
) {
    const list = video.textTracks;
    if (choices.some((c) => c.via === 'element') && list)
        for (let i = 0; i < list.length; i++)
            list[i].mode =
                choice?.via === 'element' && choice.index === i
                    ? 'showing'
                    : 'disabled';
    const mediaId = (video as TrackVideo).mediaId;
    if (!mediaId || (choice && choice.via !== 'luna')) return;
    if (!choice) {
        await media('setSubtitleEnable', { mediaId, enable: false });
        return;
    }
    await media('setSubtitleEnable', { mediaId, enable: true });
    // The pipeline needs a moment after enabling before it accepts a track.
    await wait(500);
    await media('selectTrack', { mediaId, type: 'text', index: choice.index });
}

/**
 * The file's own track list, read by the app itself. Undefined when that
 * fails.
 */
export async function readFileTracks(
    url: string,
    signal: AbortSignal,
    load: RangeLoader = fetchRange
): Promise<FileTracks | undefined> {
    const known = preparedTracks(url);
    if (known) return known;
    // The app's own reading first: on the owner's TV it always worked, and
    // starting the TV service for it froze the screen for up to 6 s.
    try {
        const tracks = await directTracks(url, load);
        tvLog().info(
            'player',
            `File tracks read by the app: ${tracks.audio.length} audio, ${tracks.text.length} subtitle${codecs(tracks)}`
        );
        return tracks;
    } catch (error) {
        if (signal.aborted) return undefined;
        tvLog().warn(
            'player',
            `File tracks could not be read (${error instanceof Error ? error.message : 'error'})`
        );
    }
    // Never the TV service: starting it froze the screen in 2-4 s steps for
    // 15 s and it never answered (2026-12-13). The names are only labels.
    return undefined;
}

/** At most `limit` bytes of `url` from `from`. */
export type RangeLoader = (
    url: string,
    from: number,
    limit: number
) => Promise<Uint8Array>;

const HEAD_BYTES = 1024 * 1024;
const TRACKS_BYTES = 256 * 1024;

export async function directTracks(
    url: string,
    load: RangeLoader
): Promise<FileTracks> {
    const head = await load(url, 0, HEAD_BYTES);
    const located = locateTracks(head);
    if (located.kind === 'tracks') return located.tracks;
    if (located.kind === 'seek') {
        const tail = await load(url, located.offset, TRACKS_BYTES);
        const element = readElement(tail, 0);
        if (element?.id === MATROSKA_TRACKS_ID)
            return parseTracks(tail, element);
    }
    return { audio: [], text: [] };
}

/**
 * Reads the bytes with a Range request and stops the download once it has
 * them. Chromium 53's fetch ignores abort signals, so the reader is cancelled
 * instead. A server that ignores Range sends the file from its start.
 */
export async function fetchRange(
    url: string,
    from: number,
    limit: number
): Promise<Uint8Array> {
    const response = await fetch(url, {
        headers: { Range: `bytes=${from}-${from + limit - 1}` },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const skip = response.status === 206 ? 0 : from;
    const want = skip + limit;
    const out = new Uint8Array(want);
    let size = 0;
    const reader = response.body?.getReader();
    if (!reader) {
        const whole = new Uint8Array(await response.arrayBuffer());
        return whole.subarray(skip, want);
    }
    try {
        while (size < want) {
            const part = await reader.read();
            if (part.done || !part.value) break;
            const chunk = part.value.subarray(0, want - size);
            out.set(chunk, size);
            size += chunk.length;
        }
    } finally {
        void reader.cancel().catch(() => undefined);
    }
    return out.subarray(Math.min(skip, size), size);
}

const PREFERENCE_KEY = 'mimet-track-preferences';

export interface TrackPreferences {
    /** Language of the last audio track the viewer chose. */
    audio?: string;
    /** Language of the last subtitle chosen, or `off`. */
    text?: string;
    /** Subtitle size in the desktop player's units (38 = normal). */
    size?: number;
}

const trackPreferenceListeners: (() => void)[] = [];

/** Called after every change of the preferences (sync, subtitle size). */
export function onTrackPreferences(listener: () => void): () => void {
    trackPreferenceListeners.push(listener);
    return () => {
        const at = trackPreferenceListeners.indexOf(listener);
        if (at >= 0) trackPreferenceListeners.splice(at, 1);
    };
}

export function loadTrackPreferences(): TrackPreferences {
    try {
        const value = JSON.parse(localStorage.getItem(PREFERENCE_KEY) || '{}');
        return value && typeof value === 'object' ? value : {};
    } catch {
        return {};
    }
}

export function saveTrackPreferences(change: TrackPreferences) {
    try {
        localStorage.setItem(
            PREFERENCE_KEY,
            JSON.stringify(Object.assign(loadTrackPreferences(), change))
        );
        trackPreferenceListeners.forEach((listener) => listener());
    } catch {
        // Storage full or unavailable: the choice applies to this title only.
    }
}

/** ` · video V_MPEGH/ISO/HEVC · audio A_EAC3, A_AC3`: why a TV may refuse a file. */
export function codecs(tracks: FileTracks) {
    const audio = [...new Set(tracks.audio.map((t) => t.codec))].filter(
        Boolean
    );
    return `${tracks.video ? ` · video ${tracks.video}` : ''}${audio.length ? ` · audio ${audio.join(', ')}` : ''}`;
}
