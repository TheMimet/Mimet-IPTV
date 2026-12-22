/**
 * Mimet critic scores: Rotten Tomatoes Tomatometer (critics) and
 * Popcornmeter (audience) for film and series detail pages, read through the
 * project's own service (baglan.mimet.uk/api/ratings). Used by the
 * TV, PC and phone. No DOM types here: web-backend compiles this lib.
 */
import { PHONE_LINK_PAGE } from './phone-link';

export const CRITIC_SCORES_ENDPOINT = `${PHONE_LINK_PAGE}/api/ratings`;

/** Answers are kept on the device for a week (scores move slowly). */
export const CRITIC_SCORES_TTL_MS = 7 * 24 * 3600 * 1000;
/** "No score" answers are kept briefly: the service keeps learning titles. */
export const CRITIC_SCORES_MISS_TTL_MS = 3 * 3600 * 1000;
/** v2 (v0.35.1): misses saved by v0.35.0 under mimet:rt: are dropped. */
const CACHE_PREFIX = 'mimet:rt2:';
const OLD_CACHE_PREFIX = 'mimet:rt:';
const CACHE_LIMIT = 300;

export interface CriticScoresStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
    readonly length?: number;
    key?(index: number): string | null;
}

export interface CriticScoresRequest {
    kind: 'movie' | 'series';
    title?: string;
    year?: string | number | null;
    tmdbId?: number | string | null;
}

export interface CriticScores {
    /** Tomatometer, 0-100. */
    critics?: number;
    /** Popcornmeter (audience score), 0-100. */
    audience?: number;
    /** Certified Fresh badge. */
    certified?: boolean;
    url?: string;
}

interface Reply {
    ok: boolean;
    json(): Promise<unknown>;
}
export type CriticScoresFetch = (url: string) => Promise<Reply>;

/** localStorage `mimet:ratings-endpoint` points tests at a local service. */
export function criticScoresEndpoint(storage?: CriticScoresStorage | null) {
    try {
        return (
            storage?.getItem('mimet:ratings-endpoint') || CRITIC_SCORES_ENDPOINT
        );
    } catch {
        return CRITIC_SCORES_ENDPOINT;
    }
}

/** The searchable title: no "TR:" prefix, tags, year or quality words. */
export function criticScoresTitle(title: string | undefined): string {
    return String(title ?? '')
        .replace(/^\s*[|[(]?\s*[A-Za-z]{2,3}\s*[|\]):-]\s*/, '')
        .replace(/[[(][^\])]*[\])]/g, ' ')
        .replace(
            /\b(19|20)\d{2}\b|\b(4k|uhd|fhd|hd|sd|1080p|720p|2160p|hevc|x26[45]|altyaz[ıi]l[ıi]|dublaj|t[uü]rk[cç]e)\b/gi,
            ' '
        )
        .replace(/[._]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function requestYear(year: CriticScoresRequest['year']) {
    const match = String(year ?? '').match(/\b(19|20)\d{2}\b/);
    return match ? match[0] : '';
}

function requestTmdb(id: CriticScoresRequest['tmdbId']) {
    const value = String(id ?? '').trim();
    return /^\d{1,9}$/.test(value) && value !== '0' ? value : '';
}

/** null when there is nothing to look up by. */
export function criticScoresUrl(
    endpoint: string,
    request: CriticScoresRequest
): string | null {
    const tmdb = requestTmdb(request.tmdbId);
    const title = criticScoresTitle(request.title);
    if (!tmdb && !title) return null;
    const params = [
        `type=${request.kind === 'series' ? 'tv' : 'movie'}`,
        tmdb ? `tmdb=${tmdb}` : '',
        title ? `title=${encodeURIComponent(title)}` : '',
        requestYear(request.year) ? `year=${requestYear(request.year)}` : '',
    ].filter(Boolean);
    return `${endpoint}?${params.join('&')}`;
}

const score = (value: unknown) =>
    typeof value === 'number' && isFinite(value) && value >= 0 && value <= 100
        ? Math.round(value)
        : undefined;

/** null = no Rotten Tomatoes score for this title. */
export function parseCriticScores(body: unknown): CriticScores | null {
    if (!body || typeof body !== 'object') return null;
    const data = body as Record<string, unknown>;
    const critics = score(data['critics']);
    const audience = score(data['audience']);
    if (critics === undefined && audience === undefined) return null;
    const url =
        typeof data['url'] === 'string' &&
        /^https:\/\/www\.rottentomatoes\.com\/(m|tv)\/[\w-]+$/.test(data['url'])
            ? data['url']
            : undefined;
    return {
        ...(critics !== undefined ? { critics } : {}),
        ...(audience !== undefined ? { audience } : {}),
        ...(critics !== undefined && data['certified'] === true
            ? { certified: true }
            : {}),
        ...(url ? { url } : {}),
    };
}

interface CacheEntry {
    at: number;
    scores: CriticScores | null;
}

function readCache(
    storage: CriticScoresStorage | null | undefined,
    key: string
) {
    try {
        const raw = storage?.getItem(key);
        if (!raw) return undefined;
        const entry = JSON.parse(raw) as CacheEntry;
        const age = Date.now() - entry.at;
        const ttl = entry.scores
            ? CRITIC_SCORES_TTL_MS
            : CRITIC_SCORES_MISS_TTL_MS;
        return age >= 0 && age < ttl ? entry : undefined;
    } catch {
        return undefined;
    }
}

/** Keeps at most CACHE_LIMIT entries: the TV has little storage. */
function trimCache(storage: CriticScoresStorage) {
    if (typeof storage.length !== 'number' || !storage.key) return;
    const entries: { key: string; at: number }[] = [];
    const old: string[] = [];
    for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key && key.indexOf(OLD_CACHE_PREFIX) === 0) old.push(key);
        if (!key || key.indexOf(CACHE_PREFIX) !== 0) continue;
        let at = 0;
        try {
            at = (JSON.parse(storage.getItem(key) || '{}') as CacheEntry).at;
        } catch {
            /* broken entry goes first */
        }
        entries.push({ key, at: at || 0 });
    }
    for (const key of old) storage.removeItem(key);
    if (entries.length <= CACHE_LIMIT) return;
    entries.sort((a, b) => a.at - b.at);
    for (const entry of entries.slice(0, entries.length - CACHE_LIMIT))
        storage.removeItem(entry.key);
}

function writeCache(
    storage: CriticScoresStorage | null | undefined,
    key: string,
    scores: CriticScores | null
) {
    if (!storage) return;
    try {
        storage.setItem(key, JSON.stringify({ at: Date.now(), scores }));
        trimCache(storage);
    } catch {
        /* storage full: the scores still show this time */
    }
}

/**
 * Rotten Tomatoes scores for a title, or null when it has none. Network
 * failures resolve to null without being cached, so a later visit retries.
 */
export async function fetchCriticScores(
    fetchFn: CriticScoresFetch,
    request: CriticScoresRequest,
    storage?: CriticScoresStorage | null
): Promise<CriticScores | null> {
    const url = criticScoresUrl(criticScoresEndpoint(storage), request);
    if (!url) return null;
    const key = CACHE_PREFIX + url.slice(url.indexOf('?') + 1);
    const cached = readCache(storage, key);
    if (cached) return cached.scores;
    let body: unknown;
    try {
        const reply = await fetchFn(url);
        if (!reply.ok) return null;
        body = await reply.json();
    } catch {
        return null;
    }
    const data = body as { found?: unknown; blocked?: unknown } | null;
    const scores = parseCriticScores(body);
    // "blocked" means the service couldn't read Rotten Tomatoes right now.
    if (scores || (data && data.found === false && !data.blocked))
        writeCache(storage, key, scores);
    return scores;
}
