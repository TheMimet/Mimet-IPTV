/**
 * Mimet "New episode": how many episodes each followed series had when it
 * was last checked, and how many the viewer has already seen listed.
 * Shared by the TV app and the PC/phone start screen.
 */
export interface EpisodeCount {
    /** Episodes the provider lists now. */
    n: number;
    /** Episodes listed when the viewer last opened the series. */
    seen: number;
    /** Last check, epoch ms. */
    checked: number;
}
export type EpisodeCounts = Record<string, EpisodeCount>;

/** The subset of Web Storage used here (this lib builds without DOM types). */
export interface EpisodeCountStore {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

/** Records a fresh count; the first count of a series is never "new". */
export function recordCount(
    counts: EpisodeCounts,
    id: string,
    n: number,
    now: number
): EpisodeCounts {
    const known = counts[id];
    return {
        ...counts,
        [id]: { n, seen: known ? Math.min(known.seen, n) : n, checked: now },
    };
}

export const hasNewEpisodes = (entry?: EpisodeCount) =>
    !!entry && entry.n > entry.seen;

export function markSeen(counts: EpisodeCounts, id: string): EpisodeCounts {
    const known = counts[id];
    return known && known.seen !== known.n
        ? { ...counts, [id]: { ...known, seen: known.n } }
        : counts;
}

/** Episodes in a provider `episodes` block: an array or seasons of arrays. */
export function countEpisodes(episodes: unknown): number {
    if (Array.isArray(episodes)) return episodes.length;
    if (!episodes || typeof episodes !== 'object') return 0;
    return Object.values(episodes).reduce<number>(
        (total, season) => total + (Array.isArray(season) ? season.length : 0),
        0
    );
}

/** Storage key of the PC/phone counts for one source. */
export const episodeCountsKey = (playlistId: string) =>
    `mimet:episode-counts:pc:${playlistId}`;

export function readEpisodeCounts(
    store: EpisodeCountStore | undefined,
    key: string
): EpisodeCounts {
    try {
        const parsed = JSON.parse(store?.getItem(key) ?? '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

export function writeEpisodeCounts(
    store: EpisodeCountStore | undefined,
    key: string,
    counts: EpisodeCounts
): void {
    try {
        store?.setItem(key, JSON.stringify(counts));
    } catch {
        // A full storage only costs the badge.
    }
}

/** The series page lists `n` episodes: they count as seen from now on. */
export function seeSeriesEpisodes(
    store: EpisodeCountStore | undefined,
    playlistId: string,
    seriesId: string,
    n: number,
    now = Date.now()
): void {
    if (!playlistId || !seriesId || n <= 0) return;
    const key = episodeCountsKey(playlistId);
    const counts = readEpisodeCounts(store, key);
    if (!counts[seriesId]) return;
    const updated = markSeen(recordCount(counts, seriesId, n, now), seriesId);
    writeEpisodeCounts(store, key, updated);
}

/** Counts shared with the other devices; the most recently checked ones. */
const SHARED_COUNTS = 150;

/** `<listed>/<seen>` per series, for the shared sync. */
export function sharedCounts(
    counts: EpisodeCounts
): { id: string; tag: string }[] {
    return Object.keys(counts)
        .sort((a, b) => counts[b].checked - counts[a].checked)
        .slice(0, SHARED_COUNTS)
        .map((id) => ({ id, tag: `${counts[id].n}/${counts[id].seen}` }));
}

/**
 * What another device knows of a series: its count, and the episodes seen
 * there. Opening a series on one device so clears its badge everywhere.
 */
export function mergeSharedCount(
    counts: EpisodeCounts,
    id: string,
    tag: string | undefined
): EpisodeCounts {
    const match = /^(\d{1,6})\/(\d{1,6})$/.exec(tag || '');
    if (!match) return counts;
    const known = counts[id];
    const n = Number(match[1]);
    const seen = Math.min(n, Math.max(Number(match[2]), known?.seen ?? 0));
    return { ...counts, [id]: { n, seen, checked: known?.checked ?? 0 } };
}
