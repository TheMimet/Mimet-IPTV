/**
 * Mimet: "continue where you left off" across the TV, the phone and the PC.
 *
 * Every app sends the positions of the films and episodes it played to a
 * tiny service next to the phone link page (`/api/sync` on
 * mimet-baglan.vercel.app) and reads back what the other devices played.
 * Devices that use the same Xtream account find each other on their own:
 * the account id is derived from the server address, user name and password,
 * so nothing has to be typed. The service never sees those details, only
 * the derived id; titles and artwork travel sealed with a key derived from
 * the same details.
 *
 * Positions are compared by when they were played. Device clocks disagree,
 * so the wire carries ages ("played 40 s ago") and the service turns them
 * into its own clock; answers come back as ages again.
 *
 * Plain ES2015 on purpose: this file runs on the LG TV (Chromium 53) and in
 * the Angular app.
 */
import {
    PHONE_LINK_PAGE,
    hmacSha256,
    openPhoneLink,
    sealPhoneLink,
    sha256,
} from './phone-link';

export const WATCH_SYNC_ENDPOINT = `${PHONE_LINK_PAGE}/api/sync`;
/**
 * While a title plays, positions go up at most this often. The free storage
 * plan allows about 2,000 writes a month, so the final position goes up when
 * playback stops (flush) and the steady updates stay rare.
 */
export const WATCH_SYNC_PUSH_GAP_MS = 10 * 60 * 1000;
/** Reads are cheap but not free: at most one every this long. */
export const WATCH_SYNC_PULL_GAP_MS = 60 * 1000;
/** Positions closer than this count as the same place. */
const SAME_PLACE_SECONDS = 5;
const LEDGER_LIMIT = 600;
const PUSH_LIMIT = 300;
const KEY_ROUNDS = 1000;

/**
 * Where to sync, or null for "do not". Automated browsers (end-to-end tests)
 * stay off the real service unless a test sets its own address in
 * localStorage `mimet:watch-sync-endpoint`.
 */
export function watchSyncEndpoint(): string | null {
    let custom: string | null = null;
    try {
        custom = browserStore()?.getItem('mimet:watch-sync-endpoint') ?? null;
    } catch {
        custom = null;
    }
    if (custom) return custom;
    if (browserGlobals().navigator?.webdriver) return null;
    return WATCH_SYNC_ENDPOINT;
}

/** Browser globals, typed locally: this lib is also compiled without DOM types (Electron backend). */
interface BrowserGlobals {
    localStorage?: Store;
    navigator?: { webdriver?: boolean };
}

function browserGlobals(): BrowserGlobals {
    return globalThis as unknown as BrowserGlobals;
}

function browserStore(): Store | undefined {
    try {
        return browserGlobals().localStorage;
    } catch {
        return undefined;
    }
}

export interface WatchSyncAccount {
    /** What the service stores under: 64 hex characters. */
    id: string;
    /** Seals titles and artwork. Never leaves the device. */
    key: Uint8Array;
}

/** What another device needs to show and play a title it has never opened. */
export interface WatchSyncMeta {
    kind: 'movie' | 'episode';
    title: string;
    poster?: string;
    backdrop?: string;
    /** Container extension (mkv, mp4...) the stream address needs. */
    ext?: string;
    /** Episode only: the series' Xtream id, season key and number. */
    series?: string;
    seriesTitle?: string;
    season?: string;
    episode?: number;
}

export interface WatchSyncEntry {
    /** `v:<stream id>` for a film, `e:<episode id>` for an episode. */
    key: string;
    seconds: number;
    duration: number;
    watched: boolean;
    /** When it was played, on this device's clock (ms). */
    updated: number;
    meta?: WatchSyncMeta;
}

export interface WatchSyncWireItem {
    k: string;
    s: number;
    d: number;
    w: 0 | 1;
    /** Milliseconds since it was played. */
    age: number;
    /** Sealed WatchSyncMeta. */
    m?: string;
}

export interface WatchSyncReply {
    items: WatchSyncWireItem[];
}

interface Store {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface WatchSyncOptions {
    endpoint?: string;
    store?: Store;
    now?: () => number;
    fetch?: Fetch;
}

function utf8(text: string): Uint8Array {
    const escaped = unescape(encodeURIComponent(text));
    const out = new Uint8Array(escaped.length);
    for (let i = 0; i < escaped.length; i++) out[i] = escaped.charCodeAt(i);
    return out;
}

function hex(bytes: Uint8Array): string {
    let out = '';
    for (let i = 0; i < bytes.length; i++)
        out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return out;
}

/** The same provider is typed as http://Host:80/, host:80/get.php and so on. */
export function watchSyncServer(url: string): string {
    const text = String(url || '').trim();
    if (!text) return '';
    try {
        const parsed = new URL(
            /^[a-z]+:\/\//i.test(text) ? text : `http://${text}`
        );
        const port =
            parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
        return `${parsed.hostname.toLowerCase()}:${port}`;
    } catch {
        return text
            .toLowerCase()
            .replace(/^[a-z]+:\/\//, '')
            .split('/')[0];
    }
}

/** Null when the source has no Xtream account to share by. */
export function watchSyncAccount(
    url: string | undefined,
    username: string | undefined,
    password: string | undefined
): WatchSyncAccount | null {
    const server = watchSyncServer(url || '');
    const user = String(username || '').trim();
    const pass = String(password || '').trim();
    if (!server || !user || !pass) return null;
    const seed = `mimet-watch-sync:${server}\n${user}\n${pass}`;
    // Derivation is slow on purpose; the TV asks on every render.
    const known = ACCOUNTS[seed];
    if (known) return known;
    let key = utf8(seed);
    for (let i = 0; i < KEY_ROUNDS; i++) key = sha256(key);
    const account = { id: hex(hmacSha256(key, utf8('id'))), key };
    ACCOUNTS[seed] = account;
    return account;
}
const ACCOUNTS: Record<string, WatchSyncAccount> = {};

export function watchSyncKey(kind: 'movie' | 'episode', providerId: unknown) {
    return `${kind === 'movie' ? 'v' : 'e'}:${String(providerId)}`;
}

export function parseWatchSyncKey(
    key: string
): { kind: 'movie' | 'episode'; id: string } | null {
    const match = /^([ve]):(.+)$/.exec(String(key || ''));
    if (!match) return null;
    return { kind: match[1] === 'v' ? 'movie' : 'episode', id: match[2] };
}

function finite(value: unknown, fallback = 0): number {
    const n = Number(value);
    return isFinite(n) && n >= 0 ? n : fallback;
}

function parseMeta(value: unknown): WatchSyncMeta | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const raw = value as Record<string, unknown>;
    const kind = raw['kind'] === 'episode' ? 'episode' : 'movie';
    const text = (v: unknown) =>
        typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : undefined;
    const meta: WatchSyncMeta = { kind, title: text(raw['title']) || '' };
    const poster = text(raw['poster']);
    const backdrop = text(raw['backdrop']);
    const ext = text(raw['ext']);
    if (poster) meta.poster = poster;
    if (backdrop) meta.backdrop = backdrop;
    if (ext && /^[a-z0-9]{1,8}$/i.test(ext)) meta.ext = ext;
    if (kind === 'episode') {
        const series = text(raw['series']);
        const seriesTitle = text(raw['seriesTitle']);
        const season = text(raw['season']);
        if (series) meta.series = series;
        if (seriesTitle) meta.seriesTitle = seriesTitle;
        if (season) meta.season = season;
        const episode = Number(raw['episode']);
        if (isFinite(episode) && episode > 0) meta.episode = episode;
    }
    return meta;
}

type LedgerRow = [number, 0 | 1, number];

/**
 * Runs the exchange for one account on one device. The ledger remembers
 * what the service already has, so only real changes go up and a position
 * that came down is not sent straight back.
 */
export class WatchSync {
    private readonly endpoint: string;
    private readonly store: Store | undefined;
    private readonly now: () => number;
    private readonly fetchFn: Fetch;
    private readonly ledgerKey: string;

    constructor(
        readonly account: WatchSyncAccount,
        options: WatchSyncOptions = {}
    ) {
        this.endpoint = options.endpoint || WATCH_SYNC_ENDPOINT;
        this.store = options.store || browserStore();
        this.now = options.now || (() => Date.now());
        this.fetchFn = options.fetch || ((url, init) => fetch(url, init));
        this.ledgerKey = `mimet:watch-sync:${account.id.slice(0, 16)}`;
    }

    private ledger(): Record<string, LedgerRow> {
        try {
            const value = JSON.parse(
                (this.store && this.store.getItem(this.ledgerKey)) || '{}'
            );
            return value && typeof value === 'object' ? value : {};
        } catch {
            return {};
        }
    }

    private saveLedger(ledger: Record<string, LedgerRow>) {
        if (!this.store) return;
        const keys = Object.keys(ledger);
        if (keys.length > LEDGER_LIMIT) {
            keys.sort((a, b) => ledger[b][2] - ledger[a][2]);
            keys.slice(LEDGER_LIMIT).forEach((key) => delete ledger[key]);
        }
        try {
            this.store.setItem(this.ledgerKey, JSON.stringify(ledger));
        } catch {
            // A full store only means the next run sends a little more.
        }
    }

    /** Local entries the service does not have yet. */
    pending(local: WatchSyncEntry[]): WatchSyncEntry[] {
        const ledger = this.ledger();
        return local
            .filter((entry) => {
                if (!parseWatchSyncKey(entry.key)) return false;
                const row = ledger[entry.key];
                if (!row) return entry.seconds > 0 || entry.watched;
                if (entry.updated <= row[2]) return false;
                return (
                    Math.abs(entry.seconds - row[0]) >= SAME_PLACE_SECONDS ||
                    (entry.watched ? 1 : 0) !== row[1]
                );
            })
            .sort((a, b) => b.updated - a.updated)
            .slice(0, PUSH_LIMIT);
    }

    /**
     * Sends what changed here (when `push`), reads what the others played
     * and answers the entries this device should take over.
     */
    async run(
        local: WatchSyncEntry[],
        push: boolean
    ): Promise<WatchSyncEntry[]> {
        const outgoing = push ? this.pending(local) : [];
        const now = this.now();
        let response: Response;
        if (outgoing.length) {
            const items: WatchSyncWireItem[] = outgoing.map((entry) => {
                const item: WatchSyncWireItem = {
                    k: entry.key,
                    s: Math.round(finite(entry.seconds)),
                    d: Math.round(finite(entry.duration)),
                    w: entry.watched ? 1 : 0,
                    age: Math.max(0, now - entry.updated),
                };
                if (entry.meta)
                    item.m = sealPhoneLink(this.account.key, entry.meta);
                return item;
            });
            response = await this.fetchFn(this.endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify({ a: this.account.id, items }),
            });
        } else {
            response = await this.fetchFn(
                `${this.endpoint}?a=${this.account.id}`
            );
        }
        if (!response.ok)
            throw new Error(`Watch sync answered ${response.status}`);
        const reply = (await response.json()) as WatchSyncReply;
        const received = this.now();
        const ledger = this.ledger();
        for (const entry of outgoing) {
            const row = ledger[entry.key];
            ledger[entry.key] = [
                Math.round(finite(entry.seconds)),
                entry.watched ? 1 : 0,
                Math.max(entry.updated, row ? row[2] : 0),
            ];
        }
        const byKey: Record<string, WatchSyncEntry> = {};
        local.forEach((entry) => (byKey[entry.key] = entry));
        const apply: WatchSyncEntry[] = [];
        for (const item of (reply && reply.items) || []) {
            if (!item || !parseWatchSyncKey(item.k)) continue;
            const remote: WatchSyncEntry = {
                key: item.k,
                seconds: finite(item.s),
                duration: finite(item.d),
                watched: item.w === 1,
                updated: received - finite(item.age),
            };
            const row = ledger[item.k];
            // Already known here: nothing new came from another device.
            if (
                row &&
                Math.abs(row[0] - remote.seconds) < SAME_PLACE_SECONDS &&
                row[1] === (remote.watched ? 1 : 0)
            ) {
                continue;
            }
            ledger[item.k] = [
                Math.round(remote.seconds),
                remote.watched ? 1 : 0,
                Math.max(remote.updated, row ? row[2] : 0),
            ];
            const mine = byKey[item.k];
            if (
                mine &&
                (mine.updated >= remote.updated ||
                    (Math.abs(mine.seconds - remote.seconds) <
                        SAME_PLACE_SECONDS &&
                        mine.watched === remote.watched))
            )
                continue;
            if (item.m) {
                const meta = parseMeta(openPhoneLink(this.account.key, item.m));
                if (meta) remote.meta = meta;
            }
            apply.push(remote);
        }
        this.saveLedger(ledger);
        return apply;
    }
}

/**
 * Decides when to talk to the service: pulls at most every
 * WATCH_SYNC_PULL_GAP_MS, pushes steady updates at most every
 * WATCH_SYNC_PUSH_GAP_MS and pushes at once when asked to flush (playback
 * stopped, app hidden, a title marked watched).
 */
export class WatchSyncSchedule {
    private lastPull = 0;
    private lastPush = 0;
    constructor(private readonly now: () => number = () => Date.now()) {}

    /** What the next run should do; null when it is too early. */
    next(
        reason: 'start' | 'tick' | 'change' | 'flush'
    ): 'pull' | 'push' | null {
        const now = this.now();
        if (reason === 'flush' || reason === 'start') return 'push';
        if (reason === 'change')
            return now - this.lastPush >= WATCH_SYNC_PUSH_GAP_MS
                ? 'push'
                : null;
        return now - this.lastPull >= WATCH_SYNC_PULL_GAP_MS ? 'pull' : null;
    }

    ran(mode: 'pull' | 'push') {
        const now = this.now();
        this.lastPull = now;
        if (mode === 'push') this.lastPush = now;
    }
}
