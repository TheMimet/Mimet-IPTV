import { lunaCall } from './luna';
import { deviceServiceLocator } from './provider-gateway';
import { tvLog } from './tv-log';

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
    return clean || lang || `${kind === 'audio' ? 'Ses' : 'Altyazı'} ${index + 1}`;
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
    if (engine.length)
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
                label: label('text', choices.length, track.language, track.label),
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

export async function selectAudio(video: HTMLVideoElement, choice: TrackChoice) {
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
        await media('selectTrack', { mediaId, type: 'audio', index: choice.index });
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

/** The file's own track list from the TV's provider service; undefined elsewhere. */
export async function readFileTracks(
    url: string,
    signal: AbortSignal
): Promise<FileTracks | undefined> {
    const locator = deviceServiceLocator();
    if (!locator) return undefined;
    try {
        const service = await locator.locate(signal);
        const response = await fetch(
            `${service.url}/media-tracks?url=${encodeURIComponent(url)}`,
            {
                headers: { Authorization: `Bearer ${service.token}` },
                signal,
            }
        );
        if (!response.ok) return undefined;
        const body = (await response.json()) as Partial<FileTracks>;
        return {
            audio: Array.isArray(body.audio) ? body.audio : [],
            text: Array.isArray(body.text) ? body.text : [],
        };
    } catch {
        return undefined;
    }
}

const PREFERENCE_KEY = 'mimet-track-preferences';

export interface TrackPreferences {
    /** Language of the last audio track the viewer chose. */
    audio?: string;
    /** Language of the last subtitle chosen, or `off`. */
    text?: string;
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
    } catch {
        // Storage full or unavailable: the choice applies to this title only.
    }
}
