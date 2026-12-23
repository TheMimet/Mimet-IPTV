/**
 * Mimet watch sync: what the keys name besides positions (favorites,
 * settings) and how their sealed values are read. Plain ES2015: runs on the
 * LG TV (Chromium 53) too. See watch-sync.ts.
 */
import { isWishKey } from './wish-list';

/** What another device needs to list and open a favorite. */
export interface WatchSyncFavoriteMeta {
    kind: 'movie' | 'series' | 'live';
    title: string;
    poster?: string;
    /** Container extension of a film (mkv, mp4...). */
    ext?: string;
}

export type WatchSyncKeyClass =
    | 'position'
    | 'favorite'
    | 'setting'
    | 'reminder'
    | 'hidden'
    | 'order'
    | 'episodes'
    | 'wish';

/** The viewer's own order of the favorite channels. */
export const SYNC_CHANNEL_ORDER = 'o:live';

/** What a key names, or null for something this app does not know. */
export function watchSyncKeyClass(key: string): WatchSyncKeyClass | null {
    const text = String(key || '');
    if (/^[ve]:.+$/.test(text)) return 'position';
    if (/^f[vsl]:.+$/.test(text)) return 'favorite';
    if (/^p:[a-z]{1,16}$/.test(text)) return 'setting';
    if (/^r:[A-Za-z0-9_-]{1,40}\.\d{1,10}$/.test(text)) return 'reminder';
    if (text === SYNC_CHANNEL_ORDER) return 'order';
    if (/^n:\d{1,12}$/.test(text)) return 'episodes';
    if (isWishKey(text)) return 'wish';
    if (/^h[lvsc]:[A-Za-z0-9_.:-]{1,64}$/.test(text)) return 'hidden';
    return null;
}

export function favoriteSyncKey(
    kind: 'movie' | 'series' | 'live',
    providerId: unknown
): string {
    const letter = kind === 'movie' ? 'v' : kind === 'series' ? 's' : 'l';
    return `f${letter}:${String(providerId)}`;
}

export function parseFavoriteSyncKey(
    key: string
): { kind: 'movie' | 'series' | 'live'; id: string } | null {
    const match = /^f([vsl]):(.+)$/.exec(String(key || ''));
    if (!match) return null;
    const kind =
        match[1] === 'v' ? 'movie' : match[1] === 's' ? 'series' : 'live';
    return { kind, id: match[2] };
}

/** Settings shared between the devices. */
export const SYNC_SETTING_AUDIO = 'p:audio';
export const SYNC_SETTING_TEXT = 'p:text';
/** Subtitle size in the desktop player's units (MPV sub-font-size, 38 = normal). */
export const SYNC_SETTING_SUBSIZE = 'p:subsize';
/** Play the next episode by itself: `1` or `0`. */
export const SYNC_SETTING_AUTOPLAY = 'p:autoplay';
/** Which rows the desktop and phone dashboard shows. */
export const SYNC_SETTING_RAILS = 'p:rails';
export const SUBTITLE_SIZE_NORMAL = 38;

const LANGUAGE_CODES: Record<string, string> = {
    tr: 'tur', tur: 'tur', turkish: 'tur', 'türkçe': 'tur', turkce: 'tur',
    en: 'eng', eng: 'eng', english: 'eng',
    de: 'ger', deu: 'ger', ger: 'ger', german: 'ger',
    fr: 'fre', fra: 'fre', fre: 'fre', french: 'fre',
    es: 'spa', spa: 'spa', spanish: 'spa',
    it: 'ita', ita: 'ita', italian: 'ita',
    ar: 'ara', ara: 'ara', arabic: 'ara',
    ru: 'rus', rus: 'rus', russian: 'rus',
    ja: 'jpn', jpn: 'jpn', japanese: 'jpn',
    ko: 'kor', kor: 'kor', korean: 'kor',
    pt: 'por', por: 'por', nl: 'dut', nld: 'dut', dut: 'dut',
    fa: 'per', fas: 'per', per: 'per', el: 'gre', ell: 'gre', gre: 'gre',
};

/**
 * One spelling per language for the shared setting (`tr`, `tr-TR`, `tur`
 * → `tur`), `off` stays `off`, unknown codes pass through lower-cased.
 */
export function syncLanguage(value: string | null | undefined): string {
    const text = String(value || '')
        .trim()
        .toLowerCase();
    if (!text) return '';
    if (text === 'off') return 'off';
    const base = text.split(/[-_]/)[0];
    return LANGUAGE_CODES[text] || LANGUAGE_CODES[base] || base.slice(0, 8);
}

export function parseFavoriteMeta(value: unknown): WatchSyncFavoriteMeta | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const raw = value as Record<string, unknown>;
    const kind = raw['kind'];
    if (kind !== 'movie' && kind !== 'series' && kind !== 'live')
        return undefined;
    const text = (v: unknown) =>
        typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : undefined;
    const meta: WatchSyncFavoriteMeta = { kind, title: text(raw['title']) || '' };
    const poster = text(raw['poster']);
    const ext = text(raw['ext']);
    if (poster) meta.poster = poster;
    if (ext && /^[a-z0-9]{1,8}$/i.test(ext)) meta.ext = ext;
    return meta;
}

/** Provider ids of the channels in order; long lists keep their first part. */
export function channelOrderTag(ids: readonly string[]): string {
    let tag = '';
    for (const id of ids) {
        if (!/^\d{1,12}$/.test(id)) continue;
        const next = tag ? `${tag},${id}` : id;
        if (next.length > ORDER_LENGTH) break;
        tag = next;
    }
    return tag;
}

export function channelOrderIds(tag: string | undefined): string[] {
    return String(tag || '')
        .split(',')
        .filter((id) => /^\d{1,12}$/.test(id));
}

/** Fits the service's limit for one sealed value. */
const ORDER_LENGTH = 2400;

export function parseSettingValue(value: unknown): string | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const v = (value as Record<string, unknown>)['v'];
    return typeof v === 'string' && v.length <= ORDER_LENGTH ? v : undefined;
}

