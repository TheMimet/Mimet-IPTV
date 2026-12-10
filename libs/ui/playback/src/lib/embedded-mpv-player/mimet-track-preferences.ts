import type {
    EmbeddedMpvAudioTrack,
    EmbeddedMpvChapter,
} from '@iptvnator/shared/interfaces';

/**
 * Mimet-IPTV: remembers the audio (dub) and subtitle language the viewer
 * last picked, so the next title opens with the same choice.
 */
const AUDIO_KEY = 'mimet.preferredAudioLanguage';
const SUBTITLE_KEY = 'mimet.preferredSubtitleLanguage';

export const SUBTITLES_OFF = 'off';

const LANGUAGE_ALIASES: Record<string, string> = {
    tr: 'tur',
    tur: 'tur',
    turkish: 'tur',
    türkçe: 'tur',
    turkce: 'tur',
    en: 'eng',
    eng: 'eng',
    english: 'eng',
    ingilizce: 'eng',
    de: 'ger',
    deu: 'ger',
    ger: 'ger',
    german: 'ger',
    fr: 'fre',
    fra: 'fre',
    fre: 'fre',
    french: 'fre',
    es: 'spa',
    spa: 'spa',
    spanish: 'spa',
    ar: 'ara',
    ara: 'ara',
    arabic: 'ara',
    ru: 'rus',
    rus: 'rus',
    russian: 'rus',
    it: 'ita',
    ita: 'ita',
    italian: 'ita',
    ja: 'jpn',
    jpn: 'jpn',
    japanese: 'jpn',
    ko: 'kor',
    kor: 'kor',
    korean: 'kor',
};

export function normalizeLanguage(value?: string | null): string | null {
    const text = value?.trim().toLowerCase();
    if (!text) return null;
    return LANGUAGE_ALIASES[text] ?? text;
}

/** Language of a track: its tag, else a known language named in its title. */
export function trackLanguage(track: EmbeddedMpvAudioTrack): string | null {
    const tagged = normalizeLanguage(track.language);
    if (tagged && tagged !== 'und') return tagged;
    const words = (track.title ?? '').toLowerCase().split(/[^\p{L}]+/u);
    for (const word of words) {
        const alias = LANGUAGE_ALIASES[word];
        if (alias && word.length > 2) return alias;
    }
    return null;
}

function read(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function write(key: string, value: string | null): void {
    try {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
    } catch {
        /* storage unavailable: preference simply is not kept */
    }
}

export const readPreferredAudioLanguage = () => read(AUDIO_KEY);
export const readPreferredSubtitleLanguage = () => read(SUBTITLE_KEY);

export function rememberAudioTrack(track: EmbeddedMpvAudioTrack | undefined) {
    const language = track ? trackLanguage(track) : null;
    if (language) write(AUDIO_KEY, language);
}

export function rememberSubtitleTrack(
    track: EmbeddedMpvAudioTrack | undefined,
    off: boolean
) {
    if (off) {
        write(SUBTITLE_KEY, SUBTITLES_OFF);
        return;
    }
    const language = track ? trackLanguage(track) : null;
    if (language) write(SUBTITLE_KEY, language);
}

/** The track to switch to for a preference, or null to leave mpv's pick. */
export function preferredTrackId(
    tracks: readonly EmbeddedMpvAudioTrack[],
    preference: string | null
): number | null {
    if (!preference || preference === SUBTITLES_OFF) return null;
    const matches = tracks.filter((t) => trackLanguage(t) === preference);
    if (matches.length === 0 || matches.some((t) => t.selected)) return null;
    const best = matches.find((t) => !t.forced) ?? matches[0];
    return best.id;
}

/** Intro skip: chapter-aware, else a fixed jump. */
export const INTRO_WINDOW_SECONDS = 240;
export const INTRO_SKIP_SECONDS = 85;
const INTRO_CHAPTER = /intro|opening|op\b|giriş|jenerik/i;

export function introSkipTarget(
    positionSeconds: number,
    chapters: readonly EmbeddedMpvChapter[] | undefined
): number {
    const list = chapters ?? [];
    const index = list.findIndex(
        (chapter, i) =>
            INTRO_CHAPTER.test(chapter.title ?? '') &&
            chapter.timeSeconds <= positionSeconds + 1 &&
            (list[i + 1]?.timeSeconds ?? Infinity) > positionSeconds
    );
    const next = index >= 0 ? list[index + 1] : undefined;
    if (next && next.timeSeconds > positionSeconds) return next.timeSeconds;
    return positionSeconds + INTRO_SKIP_SECONDS;
}
