import { postToAndroid } from './android-downloads';

/** What the phone's speech screen heard; empty with a reason otherwise. */
export interface AndroidVoiceAnswer {
    readonly text: string;
    readonly error: '' | 'unavailable' | 'cancelled' | 'empty' | 'network';
}

const ANSWER_EVENT = 'iptvnator:android-voice';
/** Speech screens want a region; other app languages go as they are. */
const REGIONS: Record<string, string> = { tr: 'tr-TR', en: 'en-US' };
let waiting: ((answer: AndroidVoiceAnswer) => void) | undefined;

/**
 * Mimet: opens the phone's own speech screen. Only for the page of the
 * Android app (isAndroidApp). A second call ends the wait of the first.
 */
export function listenOnAndroid(
    language: string,
    prompt: string
): Promise<AndroidVoiceAnswer> {
    waiting?.({ text: '', error: 'cancelled' });
    return new Promise((resolve) => {
        const finish = (answer: AndroidVoiceAnswer) => {
            window.removeEventListener(ANSWER_EVENT, heard);
            waiting = undefined;
            resolve(answer);
        };
        const heard = (event: Event) =>
            finish((event as CustomEvent<AndroidVoiceAnswer>).detail);
        waiting = finish;
        window.addEventListener(ANSWER_EVENT, heard);
        postToAndroid('voice', REGIONS[language] ?? language, prompt);
    });
}

export interface SpokenSearch {
    readonly q: string;
    /** Set when the words name one: "Dağ Yolu dizisi". */
    readonly kind?: 'movie' | 'series';
}

const ASKS =
    /\s+(ara|arat|aç|bul|izle|oynat|göster|arar mısın|açar mısın|bulur musun)$/;
const FILM = /\s+(filmi|filmini|film|movie)$/;
const SERIES = /\s+(dizisi|dizisini|dizi|series)$/;

/**
 * The title in a spoken request: "Son Durak filmini aç" searches films
 * for "Son Durak". A title made only of such words stays whole.
 */
export function spokenSearch(text: string): SpokenSearch {
    let q = text
        .trim()
        .replace(/[.?!,]+$/, '')
        .replace(/\s+/g, ' ');
    const cut = (words: RegExp): boolean => {
        const match = words.exec(q.toLocaleLowerCase('tr'));
        if (!match) return false;
        q = q.slice(0, q.length - match[0].length);
        return true;
    };
    cut(ASKS);
    if (cut(SERIES)) return { q, kind: 'series' };
    if (cut(FILM)) return { q, kind: 'movie' };
    return { q };
}
