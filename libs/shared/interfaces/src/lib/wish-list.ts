/**
 * Mimet "Gelince haber ver": films and series the source does not have yet,
 * and the next season of a series it has. Every app of the account looks for
 * them in the source and says so once they are there. The list travels
 * through the watch sync as `w:` keys, sealed like favorites; whether a
 * device already said it stays on that device. Plain ES2015 without DOM
 * globals: runs on the LG TV and in the desktop backend's TypeScript build.
 */
import { PopularTitleMatcher, titleKey } from './popular-titles';
import type { WatchSyncEntry, WatchSyncStore } from './watch-sync';
import type { WatchSyncLog } from './watch-sync-log';

export interface Wish {
    /**
     * `w:m<TMDB id>` film, `w:s<TMDB id>` series, `w:t<hash>` typed by name,
     * `w:n<provider series id>.<season>` a season of a series in the source.
     */
    key: string;
    kind: 'movie' | 'series';
    /** The name to show, then other names it may go by. */
    titles: string[];
    year?: number;
    poster?: string;
    /** When it was put on the list (ms). */
    added: number;
}

/** Where a wish was found in the source. */
export interface WishFound {
    /** Provider id of the film or series. */
    id: string;
    /** Provider category, when known (the desktop's address needs it). */
    category?: string;
    title: string;
    at: number;
}

export interface WishSeason {
    seriesId: string;
    season: number;
}

/** A found title of a source, as the caller's list describes it. */
export interface WishCandidate {
    id: string;
    category?: string;
    title: string;
}

/** Looked for this often while an app is open. */
export const WISH_CHECK_MS = 6 * 60 * 60 * 1000;
const STORE_KEY = 'mimet:wishes';
const FOUND_KEY = 'mimet:wishes-found';
const CHECKED_KEY = 'mimet:wishes-checked';
const LIMIT = 100;
const KEY = /^w:(?:[ms]\d{1,10}|t[a-z0-9]{1,16}|n\d{1,12}\.\d{1,3})$/;

export function isWishKey(key: string): boolean {
    return KEY.test(String(key || ''));
}

export function parseWishSeason(key: string): WishSeason | null {
    const match = /^w:n(\d{1,12})\.(\d{1,3})$/.exec(String(key || ''));
    return match ? { seriesId: match[1], season: Number(match[2]) } : null;
}

function hash(text: string): string {
    // FNV-1a, twice with other seeds: enough to tell a list of names apart.
    const run = (seed: number) => {
        let h = seed;
        for (let i = 0; i < text.length; i++) {
            h ^= text.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return (h >>> 0).toString(36);
    };
    return run(2166136261) + run(3339675911);
}

/** A wish for a film or series, by TMDB id or else by its name. */
export function titleWish(
    kind: 'movie' | 'series',
    titles: (string | undefined | null)[],
    details: { tmdbId?: number; year?: number; poster?: string },
    now: number
): Wish | null {
    const names: string[] = [];
    titles.forEach((title) => {
        const name = String(title || '').trim();
        if (name && names.indexOf(name) < 0) names.push(name.slice(0, 200));
    });
    if (!names.length || !titleKey(names[0])) return null;
    const id = Number(details.tmdbId);
    const wish: Wish = {
        key:
            id > 0
                ? `w:${kind === 'movie' ? 'm' : 's'}${Math.round(id)}`
                : `w:t${hash(`${kind}:${titleKey(names[0])}`)}`,
        kind,
        titles: names.slice(0, 4),
        added: now,
    };
    if (details.year && details.year > 1870) wish.year = details.year;
    if (details.poster) wish.poster = details.poster;
    return wish;
}

/** A wish for a season of a series the source already has. */
export function seasonWish(
    seriesId: string,
    title: string,
    season: number,
    poster: string | undefined,
    now: number
): Wish | null {
    const key = `w:n${seriesId}.${season}`;
    if (!KEY.test(key) || !title.trim()) return null;
    const wish: Wish = {
        key,
        kind: 'series',
        titles: [title.trim().slice(0, 200)],
        added: now,
    };
    if (poster) wish.poster = poster;
    return wish;
}

/** The season after the last one the source lists. */
export function nextSeason(seasons: readonly number[]): number {
    return seasons.reduce((top, n) => (n > top ? n : top), 0) + 1;
}

export function wishLabel(wish: Wish): string {
    const season = parseWishSeason(wish.key);
    if (season) return `${wish.titles[0]} · ${season.season}. sezon`;
    return wish.year ? `${wish.titles[0]} (${wish.year})` : wish.titles[0];
}

export function parseWish(value: unknown): Wish | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    const key = String(raw['key'] ?? '');
    const titles = Array.isArray(raw['titles'])
        ? (raw['titles'] as unknown[])
              .filter((t): t is string => typeof t === 'string' && !!t.trim())
              .map((t) => t.slice(0, 200))
              .slice(0, 4)
        : [];
    if (!isWishKey(key) || !titles.length) return null;
    const wish: Wish = {
        key,
        kind: raw['kind'] === 'movie' ? 'movie' : 'series',
        titles,
        added: Number(raw['added']) || 0,
    };
    const year = Number(raw['year']);
    if (year > 1870 && year < 2200) wish.year = Math.round(year);
    if (typeof raw['poster'] === 'string' && raw['poster'])
        wish.poster = raw['poster'].slice(0, 500);
    return wish;
}

/** What travels sealed with a wish. */
export function wishMeta(wish: Wish): Record<string, unknown> {
    const meta: Record<string, unknown> = { k: wish.kind, t: wish.titles };
    if (wish.year) meta['y'] = wish.year;
    if (wish.poster) meta['p'] = wish.poster;
    return meta;
}

export function wishFromSync(
    key: string,
    meta: unknown,
    added: number
): Wish | null {
    const raw = (meta && typeof meta === 'object' ? meta : {}) as Record<
        string,
        unknown
    >;
    return parseWish({
        key,
        kind: raw['k'],
        titles: raw['t'],
        year: raw['y'],
        poster: raw['p'],
        added,
    });
}

function readJson(store: WatchSyncStore | undefined, key: string): unknown {
    try {
        return JSON.parse((store && store.getItem(key)) || 'null');
    } catch {
        return null;
    }
}

function writeJson(
    store: WatchSyncStore | undefined,
    key: string,
    value: unknown
): boolean {
    if (!store) return false;
    try {
        store.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
}

/** The list, newest first. */
export function readWishes(store: WatchSyncStore | undefined): Wish[] {
    const list = readJson(store, STORE_KEY);
    const seen: Record<string, true> = {};
    const out: Wish[] = [];
    for (const item of Array.isArray(list) ? list : []) {
        const wish = parseWish(item);
        if (!wish || seen[wish.key]) continue;
        seen[wish.key] = true;
        out.push(wish);
    }
    return out.sort((a, b) => b.added - a.added).slice(0, LIMIT);
}

/** False when it was not saved. */
export function addWish(
    store: WatchSyncStore | undefined,
    wish: Wish
): boolean {
    const list = readWishes(store).filter((w) => w.key !== wish.key);
    return writeJson(store, STORE_KEY, [wish].concat(list).slice(0, LIMIT));
}

export function removeWish(
    store: WatchSyncStore | undefined,
    key: string
): boolean {
    const found = readFoundWishes(store);
    if (found[key]) {
        delete found[key];
        writeJson(store, FOUND_KEY, found);
    }
    return writeJson(
        store,
        STORE_KEY,
        readWishes(store).filter((w) => w.key !== key)
    );
}

export function hasWish(list: readonly Wish[], key: string): boolean {
    return list.some((wish) => wish.key === key);
}

/** Wishes another device added or removed; true when the list changed. */
export function applyRemoteWishes(
    store: WatchSyncStore | undefined,
    entries: readonly { key: string; watched: boolean; wish?: Wish }[]
): boolean {
    let changed = false;
    for (const entry of entries) {
        if (!isWishKey(entry.key)) continue;
        const present = hasWish(readWishes(store), entry.key);
        if (!entry.watched && present)
            changed = removeWish(store, entry.key) || changed;
        if (entry.watched && !present && entry.wish)
            changed = addWish(store, entry.wish) || changed;
    }
    return changed;
}

/** What this device already found, by wish key. */
export function readFoundWishes(
    store: WatchSyncStore | undefined
): Record<string, WishFound> {
    const value = readJson(store, FOUND_KEY);
    const out: Record<string, WishFound> = {};
    if (!value || typeof value !== 'object') return out;
    const raw = value as Record<string, Partial<WishFound> | undefined>;
    Object.keys(raw).forEach((key) => {
        const row = raw[key];
        if (!isWishKey(key) || !row || !row.id) return;
        out[key] = {
            id: String(row.id),
            title: String(row.title ?? ''),
            at: Number(row.at) || 0,
        };
        if (row.category) out[key].category = String(row.category);
    });
    return out;
}

/** Saves what was found and answers the wishes that are news here. */
export function takeNewFinds(
    store: WatchSyncStore | undefined,
    finds: Record<string, WishCandidate>,
    now: number
): { wish: Wish; found: WishFound }[] {
    const known = readFoundWishes(store);
    const wishes = readWishes(store);
    const next: Record<string, WishFound> = {};
    const news: { wish: Wish; found: WishFound }[] = [];
    wishes.forEach((wish) => {
        const find = finds[wish.key];
        if (find) {
            const found: WishFound = {
                id: find.id,
                title: find.title,
                at: known[wish.key] ? known[wish.key].at : now,
            };
            if (find.category) found.category = find.category;
            next[wish.key] = found;
            if (!known[wish.key]) news.push({ wish, found });
        } else if (known[wish.key]) next[wish.key] = known[wish.key];
    });
    // Not saved means it would be news again at every look: say nothing.
    return writeJson(store, FOUND_KEY, next) ? news : [];
}

/** Whether to look the list up in the source again. */
export function wishesDue(
    store: WatchSyncStore | undefined,
    now: number
): boolean {
    const last = Number(readJson(store, CHECKED_KEY)) || 0;
    const wishes = readWishes(store);
    return (
        wishes.length > 0 &&
        (now < last ||
            now - last >= WISH_CHECK_MS ||
            wishes.some((wish) => wish.added > last))
    );
}

/** 0 asks for a look as soon as possible. */
export function markWishesChecked(
    store: WatchSyncStore | undefined,
    at: number
): void {
    writeJson(store, CHECKED_KEY, at);
}

/** Finds the wishes of one kind in one walk over a source's own list. */
export class WishTitleMatcher {
    private readonly matcher: PopularTitleMatcher<{
        key: string;
        find: WishCandidate;
    }>;
    constructor(private readonly wishes: readonly Wish[]) {
        this.matcher = new PopularTitleMatcher(
            wishes.map((wish) => ({ titles: wish.titles, year: wish.year }))
        );
    }
    visit(
        title: string,
        year: unknown,
        item: () => WishCandidate | undefined
    ): void {
        this.matcher.visit(title, year, (index) => {
            const find = item();
            return find && { key: this.wishes[index].key, find };
        });
    }
    results(): Record<string, WishCandidate> {
        const out: Record<string, WishCandidate> = {};
        this.matcher
            .results(this.wishes.length)
            .forEach(({ key, find }) => (out[key] = find));
        return out;
    }
}

/** Film and series wishes, without the seasons. */
export function titleWishes(
    wishes: readonly Wish[],
    kind: 'movie' | 'series'
): Wish[] {
    return wishes.filter((w) => w.kind === kind && !parseWishSeason(w.key));
}

/** The list as sync entries, with when each wish was made or dropped. */
export function wishSyncEntries(
    store: WatchSyncStore | undefined,
    log: WatchSyncLog
): WatchSyncEntry[] {
    const wishes: Record<string, Wish> = {};
    readWishes(store).forEach((wish) => (wishes[wish.key] = wish));
    const entries = log.observe(Object.keys(wishes).map((key) => ({ key })));
    entries.forEach((entry) => {
        if (entry.watched && wishes[entry.key]) entry.wish = wishes[entry.key];
    });
    return entries;
}
