/**
 * Mimet: new episodes of followed series download by themselves at night.
 * Off unless turned on; the rules live here so they can be tested alone.
 */
export interface NightDownloadSettings {
    on: boolean;
    /** Watched episodes that came this way go to the recycle bin. */
    remove: boolean;
}

export interface NightDownloadStore {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

export const NIGHT_DOWNLOADS_KEY = 'mimet:night-downloads';
/** Local hours: from 02:00 until 07:00. */
export const NIGHT_FROM_HOUR = 2;
export const NIGHT_UNTIL_HOUR = 7;
/** Never more than this many episodes wait at once. */
export const NIGHT_QUEUE_LIMIT = 20;

export function readNightDownloads(
    store: NightDownloadStore
): NightDownloadSettings {
    try {
        const value = JSON.parse(store.getItem(NIGHT_DOWNLOADS_KEY) ?? '{}');
        return { on: value?.on === true, remove: value?.remove === true };
    } catch {
        return { on: false, remove: false };
    }
}

export function writeNightDownloads(
    store: NightDownloadStore,
    settings: NightDownloadSettings
): void {
    store.setItem(NIGHT_DOWNLOADS_KEY, JSON.stringify(settings));
}

export function isNight(now: Date): boolean {
    const hour = now.getHours();
    return hour >= NIGHT_FROM_HOUR && hour < NIGHT_UNTIL_HOUR;
}

export interface NightEpisodeRef {
    playlistId: string;
    seriesId: string;
    episodeId: string;
}

export interface NightDownloadState {
    /** Episode ids already seen per `<playlist>:<series>`. */
    known: Record<string, string[]>;
    /** Last look per series, epoch ms. */
    checked: Record<string, number>;
    queue: NightEpisodeRef[];
    /** Downloads started here: managed id → paused because someone watches. */
    mine: Record<string, boolean>;
}

export const emptyNightState = (): NightDownloadState => ({
    known: {},
    checked: {},
    queue: [],
    mine: {},
});

/** Series due a look tonight, the longest waiting first. */
export function dueNightSeries(
    keys: readonly string[],
    state: NightDownloadState,
    now: number
): string[] {
    return [...new Set(keys)]
        .filter((key) => now - (state.checked[key] ?? 0) > 12 * 3600_000)
        .sort((a, b) => (state.checked[a] ?? 0) - (state.checked[b] ?? 0));
}

/**
 * Records what a series lists now and queues what is new. The first look
 * only remembers the list, so turning this on never fetches whole series.
 */
export function noteNightEpisodes(
    state: NightDownloadState,
    playlistId: string,
    seriesId: string,
    episodeIds: readonly string[],
    now: number
): NightDownloadState {
    const key = `${playlistId}:${seriesId}`;
    // An empty answer is a provider hiccup, not a series without episodes.
    if (episodeIds.length === 0) return state;
    const known = state.known[key];
    const fresh = known ? episodeIds.filter((id) => !known.includes(id)) : [];
    const queue = state.queue.concat(
        fresh.map((episodeId) => ({ playlistId, seriesId, episodeId }))
    );
    return {
        ...state,
        known: { ...state.known, [key]: [...episodeIds] },
        checked: { ...state.checked, [key]: now },
        queue: queue.slice(0, NIGHT_QUEUE_LIMIT),
    };
}

/** Streams in use on the account; null when the provider does not say. */
export function connectionsInUse(info: unknown): number | null {
    const raw = (info as { user_info?: { active_cons?: unknown } } | null)
        ?.user_info?.active_cons;
    if (raw === undefined || raw === null || raw === '') return null;
    const count = Number(raw);
    return Number.isFinite(count) && count >= 0 ? count : null;
}
