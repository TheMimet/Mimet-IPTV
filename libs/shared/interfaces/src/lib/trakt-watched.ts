/**
 * Mimet: films and episodes marked as watched on Trakt show as watched in
 * every app (TV, PC, phone).
 *
 * Trakt lets a free account connect a single outside app, so the apps never
 * talk to Trakt themselves: the service next to the phone link page
 * (`/api/trakt`, apps/phone-link/api/trakt.js) keeps the one connection for
 * the Xtream account and answers a compact list. Each app keeps the last
 * list and matches its own catalog against it, by TMDB/IMDb id when the
 * provider sends one and by title (Trakt's and the Turkish one) otherwise.
 *
 * Plain ES2015 on purpose: this file runs on the LG TV (Chromium 53) and in
 * the Angular app, which is also compiled without DOM types.
 */
import {
    normalizeTitleKeys,
    titleYearsCompatible,
} from './title-normalization.util';
import { watchSyncEndpoint, type WatchSyncHost } from './watch-sync';

/** One title as the service sends it. `age`: ms since it was last watched. */
export interface TraktTitle {
    t: string[];
    y: number;
    tm?: number;
    im?: string;
    age: number;
}
export interface TraktShow extends TraktTitle {
    /** Watched episode numbers per season number. */
    e: Record<string, number[]>;
}
export interface TraktReply {
    connected: boolean;
    user?: string;
    movies?: TraktTitle[];
    shows?: TraktShow[];
    /** Some titles are still being prepared; ask again later. */
    partial?: boolean;
    /** The connection was removed on Trakt. */
    expired?: boolean;
}
export interface TraktCode {
    code: string;
    url: string;
    device: string;
    interval: number;
    expires: number;
}
export type TraktPollState = 'pending' | 'connected' | 'denied' | 'expired';

/** What an app knows about a film or a series to find it on the list. */
export interface TraktLookup {
    tmdb?: unknown;
    imdb?: unknown;
    titles: unknown[];
    year?: unknown;
}

type Fetch = (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string }
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export const TRAKT_STORE_PREFIX = 'mimet:trakt:';
/** Window event the apps fire after connecting or disconnecting Trakt. */
export const TRAKT_CHANGED_EVENT = 'mimet:trakt-changed';
/** Lists are read at most this often unless asked (Settings, connect). */
export const TRAKT_PULL_GAP_MS = 5 * 60 * 1000;
/** Partial lists come back sooner. */
const PARTIAL_GAP_MS = 20 * 1000;

/** The Trakt route next to the watch sync route, or null for "do not". */
export function traktEndpoint(host?: WatchSyncHost): string | null {
    let custom: string | null = null;
    try {
        custom = host?.localStorage?.getItem('mimet:trakt-endpoint') ?? null;
    } catch {
        custom = null;
    }
    if (custom) return custom;
    const sync = watchSyncEndpoint(host);
    return sync ? sync.replace(/\/sync\/?$/, '/trakt') : null;
}

/** Comparison keys of a title; Turkish dotless i folds like i. */
function keys(title: unknown): {
    exact: string;
    base: string;
    year: number | null;
} {
    const keys = normalizeTitleKeys(
        typeof title === 'string' ? title.replace(/[ıİ]/g, 'i') : ''
    );
    return { exact: keys.exact, base: keys.base, year: keys.trailingYear };
}

function positive(value: unknown): number | null {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function yearOf(value: unknown): number | null {
    const match = String(value ?? '').match(/(19|20)\d{2}/);
    return match ? Number(match[0]) : null;
}

function add<T>(map: Record<string, T[]>, key: string, value: T) {
    (map[key] || (map[key] = [])).push(value);
}

interface Entry<T> {
    item: T;
    year: number | null;
    /** When it was watched, on this device's clock. */
    at: number;
}

class Finder<T extends TraktTitle> {
    private readonly tmdb: Record<string, Entry<T>> = {};
    private readonly imdb: Record<string, Entry<T>> = {};
    private readonly exact: Record<string, Entry<T>[]> = {};
    private readonly base: Record<string, Entry<T>[]> = {};

    constructor(items: T[], receivedAt: number) {
        for (const item of items) {
            const entry: Entry<T> = {
                item,
                year: positive(item.y),
                at: receivedAt - (Number(item.age) || 0),
            };
            if (item.tm) this.tmdb[String(item.tm)] = entry;
            if (item.im) this.imdb[item.im] = entry;
            for (const title of item.t || []) {
                const k = keys(title);
                if (k.exact) add(this.exact, k.exact, entry);
                if (k.base && k.base !== k.exact) add(this.base, k.base, entry);
            }
        }
    }

    find(lookup: TraktLookup): Entry<T> | null {
        const tmdb = positive(lookup.tmdb);
        if (tmdb && this.tmdb[String(tmdb)]) return this.tmdb[String(tmdb)];
        const imdb = typeof lookup.imdb === 'string' ? lookup.imdb : '';
        if (imdb && this.imdb[imdb]) return this.imdb[imdb];
        const year = yearOf(lookup.year);
        for (const title of lookup.titles) {
            const k = keys(title);
            if (!k.exact) continue;
            const known = year ?? k.year;
            const fits = (entry: Entry<T>) =>
                titleYearsCompatible(entry.year, known);
            const hit =
                (this.exact[k.exact] || []).find(fits) ||
                (this.exact[k.base] || []).find(fits) ||
                (this.base[k.exact] || []).find(fits);
            if (hit) return hit;
        }
        return null;
    }
}

/** The list matched against a catalog. */
export class TraktIndex {
    private readonly movies: Finder<TraktTitle>;
    private readonly shows: Finder<TraktShow>;
    readonly size: number;

    constructor(reply: TraktReply, receivedAt: number) {
        const movies = Array.isArray(reply.movies) ? reply.movies : [];
        const shows = Array.isArray(reply.shows) ? reply.shows : [];
        this.movies = new Finder(movies, receivedAt);
        this.shows = new Finder(shows, receivedAt);
        this.size = movies.length + shows.length;
    }

    /** When the film was watched on Trakt (this device's clock), or null. */
    movie(lookup: TraktLookup): number | null {
        const hit = this.movies.find(lookup);
        return hit ? hit.at : null;
    }

    /** When the episode's show was last watched, or null if not this one. */
    episode(
        series: TraktLookup,
        season: unknown,
        episode: unknown
    ): number | null {
        const hit = this.shows.find(series);
        const numbers = hit && hit.item.e && hit.item.e[String(Number(season))];
        return numbers && numbers.indexOf(Number(episode)) >= 0
            ? hit!.at
            : null;
    }

    /** Watched episode numbers of a show, by season (empty when unknown). */
    seasons(series: TraktLookup): Record<string, number[]> {
        const show = this.show(series);
        return show ? show.seasons : {};
    }

    /** The show's watched episodes and when it was last watched, or null. */
    show(
        series: TraktLookup
    ): { at: number; seasons: Record<string, number[]> } | null {
        const hit = this.shows.find(series);
        return hit ? { at: hit.at, seasons: hit.item.e || {} } : null;
    }
}

interface Saved {
    at: number;
    reply: TraktReply;
}

/** Talks to /api/trakt for one Xtream account and keeps the last list. */
export class TraktWatched {
    private readonly fetchFn: Fetch;
    private readonly now: () => number;
    private pulled = 0;
    private index: TraktIndex | null = null;
    private saved: Saved | null = null;

    constructor(
        private readonly accountId: string,
        private readonly endpoint: string,
        private readonly store: WatchSyncHost['localStorage'],
        options: { fetch?: Fetch; now?: () => number } = {}
    ) {
        this.fetchFn = options.fetch || ((url, init) => fetch(url, init));
        this.now = options.now || (() => Date.now());
        try {
            const text = store?.getItem(TRAKT_STORE_PREFIX + accountId);
            const value = text ? (JSON.parse(text) as Saved) : null;
            if (value && value.reply && Number(value.at)) this.saved = value;
        } catch {
            this.saved = null;
        }
    }

    /** The last list, or null when not connected (or never read). */
    current(): TraktIndex | null {
        const saved = this.saved;
        if (!saved || !saved.reply.connected) return null;
        if (!this.index) this.index = new TraktIndex(saved.reply, saved.at);
        return this.index;
    }

    connected(): boolean {
        return !!this.saved && this.saved.reply.connected;
    }

    user(): string {
        return (this.saved && this.saved.reply.user) || '';
    }

    /** Reads the list when due (or forced). Answers whether it changed. */
    async refresh(force = false): Promise<boolean> {
        const now = this.now();
        const partial = !!this.saved && !!this.saved.reply.partial;
        const gap = partial ? PARTIAL_GAP_MS : TRAKT_PULL_GAP_MS;
        if (!force && this.pulled && now - this.pulled < gap) return false;
        this.pulled = now;
        const response = await this.fetchFn(
            `${this.endpoint}?a=${encodeURIComponent(this.accountId)}`
        );
        if (!response.ok) throw new Error(`trakt ${response.status}`);
        const reply = (await response.json()) as TraktReply;
        if (!reply || typeof reply.connected !== 'boolean')
            throw new Error('trakt reply');
        const before = this.saved ? JSON.stringify(this.saved.reply) : '';
        this.remember(reply);
        return JSON.stringify(reply) !== before;
    }

    private remember(reply: TraktReply) {
        this.saved = { at: this.now(), reply };
        this.index = null;
        const key = TRAKT_STORE_PREFIX + this.accountId;
        try {
            if (reply.connected)
                this.store?.setItem(key, JSON.stringify(this.saved));
            else this.store?.setItem(key, '');
        } catch {
            // Full storage: the list still works until the app closes.
        }
    }

    private async post(body: Record<string, unknown>): Promise<unknown> {
        const response = await this.fetchFn(this.endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ a: this.accountId, ...body }),
        });
        if (!response.ok) throw new Error(`trakt ${response.status}`);
        return response.json();
    }

    /** A code to type at trakt.tv/activate. */
    async start(): Promise<TraktCode> {
        const code = (await this.post({ op: 'start' })) as TraktCode;
        if (!code || !code.code || !code.device) throw new Error('trakt code');
        return code;
    }

    /** One check whether the code was entered; reads the list once it was. */
    async poll(device: string): Promise<TraktPollState> {
        const answer = (await this.post({ op: 'poll', device })) as {
            state?: TraktPollState;
        };
        const state = (answer && answer.state) || 'expired';
        if (state === 'connected') await this.refresh(true);
        return state;
    }

    async disconnect(): Promise<void> {
        await this.post({ op: 'disconnect' });
        this.remember({ connected: false });
    }
}
