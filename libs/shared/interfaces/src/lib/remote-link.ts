/**
 * Mimet: the phone (or PC) as the TV's remote, and "open on TV".
 *
 * Devices on the same Xtream account share a pair of relay topics derived
 * from the account (see watch-sync): the TV listens on `commands` and
 * answers on `state`. Every message is sealed with the account key, so the
 * relay (ntfy.sh, as for the phone link) sees only ciphertext, and nobody
 * without the account details can steer the TV.
 *
 * The free relay allows a few hundred messages a day per network, so the
 * TV only reports when something changes (title, pause, a seek, tracks) or
 * when asked, never a ticking position: the remote moves the time bar on
 * its own between reports.
 *
 * Plain ES2015 on purpose: this file runs on the LG TV (Chromium 53) and in
 * the Angular app, and is compiled without DOM types (web-backend).
 */
import {
    PHONE_LINK_PAGE,
    PHONE_LINK_RELAY,
    hmacSha256,
    openPhoneLink,
    sealPhoneLink,
} from './phone-link';
import type { WatchSyncAccount, WatchSyncHost } from './watch-sync';

export const REMOTE_LINK_RELAY = PHONE_LINK_RELAY;
/** Most topics the detour reads at once (apps/phone-link/api/relay.js). */
export const REMOTE_DETOUR_TOPICS = 16;
/**
 * The remote's second way to the relay, through Mimet's own service, for
 * networks that do not let the phone reach it; null for "none". A test relay
 * has no detour unless the test names one.
 */
export function remoteDetour(host?: WatchSyncHost): string | null {
    try {
        const own = host?.localStorage?.getItem('mimet:relay-detour');
        if (own) return own;
        if (host?.localStorage?.getItem('mimet:remote-relay')) return null;
    } catch {
        // No storage: the usual service.
    }
    return host?.navigator?.webdriver ? null : `${PHONE_LINK_PAGE}/api/relay`;
}
/** A remote that heard nothing for this long says the TV app is closed. */
export const REMOTE_HELLO_TIMEOUT_MS = 10_000;
/** While its screen is open, a remote says hello at least this often. */
export const REMOTE_HELLO_EVERY_MS = 4 * 60_000;
/**
 * What the TV reads back when it connects, so that a remote opened before
 * the TV app, or while the TV's network hung, still gets its answer.
 * Longer than REMOTE_HELLO_EVERY_MS.
 */
export const REMOTE_BACKLOG = '5m';
/** "Open on TV" and a search still count after this many seconds. */
const LATE_OPEN_S = 60;
/** A pause or a seek does not: the viewer pressed again or gave up. */
const LATE_KEY_S = 10;

export interface RemoteLinkTopics {
    commands: string;
    state: string;
    key: Uint8Array;
}

function utf8(text: string): Uint8Array {
    const escaped = unescape(encodeURIComponent(text));
    const out = new Uint8Array(escaped.length);
    for (let i = 0; i < escaped.length; i++) out[i] = escaped.charCodeAt(i);
    return out;
}

function hex(bytes: Uint8Array, length: number): string {
    let out = '';
    for (let i = 0; i < bytes.length && out.length < length; i++)
        out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return out.slice(0, length);
}

export function remoteLinkTopics(account: WatchSyncAccount): RemoteLinkTopics {
    const topic = (name: string) =>
        `mimet-r${name[0]}-${hex(hmacSha256(account.key, utf8(`remote-${name}`)), 28)}`;
    return {
        commands: topic('commands'),
        state: topic('state'),
        key: hmacSha256(account.key, utf8('remote-seal')),
    };
}

/** Where the devices tell each other who uses the account's one stream. */
export function streamGuardTopics(account: WatchSyncAccount): RemoteLinkTopics {
    const topic = `mimet-rg-${hex(hmacSha256(account.key, utf8('remote-guard')), 28)}`;
    return {
        commands: topic,
        state: topic,
        key: hmacSha256(account.key, utf8('guard-seal')),
    };
}

/** A title to open on the TV. Ids are the provider's (Xtream) ids. */
export interface RemoteItem {
    kind: 'movie' | 'episode' | 'series' | 'live';
    id: string;
    title: string;
    poster?: string;
    /** Container extension (mkv, mp4...) of a film or episode. */
    ext?: string;
    /** Episode: its series' id, season key, number and series title. */
    series?: string;
    season?: string;
    episode?: number;
    seriesTitle?: string;
}

export type RemoteCommand =
    | { c: 'hello' }
    | { c: 'toggle' }
    | { c: 'seek'; by: number }
    | { c: 'seekTo'; to: number }
    | { c: 'stop' }
    /** The next (1) or previous (-1) channel of the TV's list. */
    | { c: 'channel'; by: 1 | -1 }
    | { c: 'audio'; i: number }
    | { c: 'text'; i: number }
    | { c: 'search'; q: string; kind: 'movie' | 'series' }
    | { c: 'open'; item: RemoteItem };

export interface RemoteState {
    /** What the TV shows: home, movies, detail, search... */
    view: string;
    playing?: {
        title: string;
        subtitle?: string;
        poster?: string;
        kind: 'movie' | 'episode' | 'live';
    };
    paused: boolean;
    /** Seconds, when it was measured. */
    position: number;
    duration: number;
    audio: string[];
    audioIndex: number;
    text: string[];
    /** -1: subtitles off. */
    textIndex: number;
    /** Short note for the remote, e.g. "Bu kaynak TV'de açık değil". */
    note?: string;
}

function text(value: unknown, max: number): string | undefined {
    return typeof value === 'string' && value.trim()
        ? value.trim().slice(0, max)
        : undefined;
}

function count(value: unknown, min: number, max: number): number | undefined {
    const n = Number(value);
    return isFinite(n) ? Math.max(min, Math.min(max, n)) : undefined;
}

export function parseRemoteItem(value: unknown): RemoteItem | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    const kind = raw['kind'];
    if (
        kind !== 'movie' &&
        kind !== 'episode' &&
        kind !== 'series' &&
        kind !== 'live'
    )
        return null;
    const id = text(raw['id'], 64);
    if (!id || !/^[A-Za-z0-9_.:-]+$/.test(id)) return null;
    const item: RemoteItem = { kind, id, title: text(raw['title'], 300) || '' };
    const poster = text(raw['poster'], 1000);
    if (poster && /^https?:\/\//i.test(poster)) item.poster = poster;
    const ext = text(raw['ext'], 8);
    if (ext && /^[a-z0-9]+$/i.test(ext)) item.ext = ext;
    if (kind === 'episode') {
        const series = text(raw['series'], 64);
        const season = text(raw['season'], 16);
        if (!series || !season) return null;
        item.series = series;
        item.season = season;
        const episode = count(raw['episode'], 0, 100000);
        if (episode) item.episode = episode;
        const seriesTitle = text(raw['seriesTitle'], 300);
        if (seriesTitle) item.seriesTitle = seriesTitle;
    }
    return item;
}

/** Validates a command that came out of a sealed message. */
export function parseRemoteCommand(value: unknown): RemoteCommand | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    switch (raw['c']) {
        case 'hello':
        case 'toggle':
        case 'stop':
            return { c: raw['c'] } as RemoteCommand;
        case 'seek': {
            const by = count(raw['by'], -3600, 3600);
            return by ? { c: 'seek', by } : null;
        }
        case 'channel':
            return raw['by'] === 1 || raw['by'] === -1
                ? { c: 'channel', by: raw['by'] }
                : null;
        case 'seekTo': {
            const to = count(raw['to'], 0, 24 * 3600);
            return to === undefined ? null : { c: 'seekTo', to };
        }
        case 'audio':
        case 'text': {
            const i = count(raw['i'], -1, 99);
            return i === undefined
                ? null
                : ({ c: raw['c'], i: Math.round(i) } as RemoteCommand);
        }
        case 'search': {
            const q = text(raw['q'], 100);
            return q
                ? {
                      c: 'search',
                      q,
                      kind: raw['kind'] === 'series' ? 'series' : 'movie',
                  }
                : null;
        }
        case 'open': {
            const item = parseRemoteItem(raw['item']);
            return item ? { c: 'open', item } : null;
        }
    }
    return null;
}

/**
 * The command as it counts `age` seconds after it was sent. One that missed
 * its moment only says that a remote is there.
 */
export function remoteCommandNow(
    command: RemoteCommand,
    age: number
): RemoteCommand {
    const limit =
        command.c === 'open' || command.c === 'search'
            ? LATE_OPEN_S
            : LATE_KEY_S;
    return age <= limit ? command : { c: 'hello' };
}

export function parseRemoteState(value: unknown): RemoteState | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    const list = (v: unknown) =>
        Array.isArray(v) ? v.slice(0, 40).map((x) => text(x, 120) || '?') : [];
    const state: RemoteState = {
        view: text(raw['view'], 20) || 'home',
        paused: raw['paused'] === true,
        position: count(raw['position'], 0, 1e6) || 0,
        duration: count(raw['duration'], 0, 1e6) || 0,
        audio: list(raw['audio']),
        audioIndex: Math.round(count(raw['audioIndex'], -1, 99) ?? 0),
        text: list(raw['text']),
        textIndex: Math.round(count(raw['textIndex'], -1, 99) ?? -1),
    };
    const note = text(raw['note'], 200);
    if (note) state.note = note;
    const playing = raw['playing'] as Record<string, unknown> | undefined;
    if (playing && typeof playing === 'object') {
        const kind = playing['kind'];
        state.playing = {
            title: text(playing['title'], 300) || '',
            kind: kind === 'episode' || kind === 'live' ? kind : 'movie',
        };
        const subtitle = text(playing['subtitle'], 300);
        const poster = text(playing['poster'], 1000);
        if (subtitle) state.playing.subtitle = subtitle;
        if (poster && /^https?:\/\//i.test(poster))
            state.playing.poster = poster;
    }
    return state;
}

let counter = 0;

/** A sealed relay message body; `n` lets a listener drop a repeat. */
export function sealRemote(topics: RemoteLinkTopics, payload: unknown): string {
    counter = (counter + 1) % 1e6;
    return sealPhoneLink(topics.key, {
        n: `${Math.random().toString(36).slice(2, 10)}${counter}`,
        p: payload,
    });
}

/** The payload and its id, or null when the seal does not match. */
export function openRemote(
    topics: RemoteLinkTopics,
    body: string
): { n: string; p: unknown } | null {
    const value = openPhoneLink(topics.key, body) as
        { n?: unknown; p?: unknown } | undefined;
    if (!value || typeof value !== 'object' || typeof value.n !== 'string')
        return null;
    return { n: value.n, p: value.p };
}

/**
 * One relay event line (SSE `data:` or a JSON stream line) → the message
 * body and the relay's time (seconds), or null for keepalives and opens.
 */
export function relayEvent(
    line: string
): { body: string; time: number; id: string } | null {
    try {
        const event = JSON.parse(line);
        if (!event || event.event !== 'message') return null;
        return {
            body: String(event.message || ''),
            time: Number(event.time) || 0,
            id: String(event.id || ''),
        };
    } catch {
        return null;
    }
}
