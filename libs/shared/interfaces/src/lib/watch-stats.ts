/**
 * Mimet watch statistics: how long films, series and live TV played on this
 * device, per day. Kept small in key/value storage (TV localStorage, PC/phone
 * localStorage): day totals for eight weeks, titles for the last two weeks.
 * Framework-free and without DOM types (the web backend compiles this lib).
 */

export type WatchStatsKind = 'movie' | 'episode' | 'live';

export interface WatchStatsStore {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

export interface WatchStatsDay {
    movie: number;
    episode: number;
    live: number;
    /** Title -> [seconds, kind]; series group their episodes. */
    titles?: Record<string, [number, WatchStatsKind]>;
}

export type WatchStats = Record<string, WatchStatsDay>;

export const WATCH_STATS_KEY = 'mimet:watch-stats';
const KEEP_DAYS = 56;
const KEEP_TITLE_DAYS = 14;
const TITLES_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Local calendar day, as YYYY-MM-DD. */
export function statsDay(time: number): string {
    const d = new Date(time);
    const two = (n: number) => (n < 10 ? '0' : '') + n;
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function readWatchStats(store: WatchStatsStore): WatchStats {
    try {
        const value = JSON.parse(store.getItem(WATCH_STATS_KEY) || '{}');
        return value && typeof value === 'object' ? value : {};
    } catch {
        return {};
    }
}

/** Adds `seconds` of playback of one title at `time`; drops old days. */
export function addWatchSeconds(
    stats: WatchStats,
    kind: WatchStatsKind,
    title: string,
    seconds: number,
    time: number
): WatchStats {
    if (!(seconds > 0)) return stats;
    const key = statsDay(time);
    const day: WatchStatsDay = stats[key] || { movie: 0, episode: 0, live: 0 };
    day[kind] = Math.round((day[kind] || 0) + seconds);
    const name = title.trim();
    if (name) {
        const titles = day.titles || {};
        const known = titles[name];
        titles[name] = [Math.round((known ? known[0] : 0) + seconds), kind];
        const names = Object.keys(titles);
        if (names.length > TITLES_PER_DAY) {
            names.sort((a, b) => titles[a][0] - titles[b][0]);
            delete titles[names[0]];
        }
        day.titles = titles;
    }
    const next: WatchStats = {};
    const oldest = statsDay(time - KEEP_DAYS * DAY_MS);
    const titleOldest = statsDay(time - KEEP_TITLE_DAYS * DAY_MS);
    Object.keys(stats).forEach((d) => {
        if (d < oldest || d === key) return;
        const kept = stats[d];
        next[d] =
            d < titleOldest && kept.titles
                ? { movie: kept.movie, episode: kept.episode, live: kept.live }
                : kept;
    });
    next[key] = day;
    return next;
}

export function saveWatchSeconds(
    store: WatchStatsStore,
    kind: WatchStatsKind,
    title: string,
    seconds: number,
    time: number
) {
    try {
        store.setItem(
            WATCH_STATS_KEY,
            JSON.stringify(
                addWatchSeconds(
                    readWatchStats(store),
                    kind,
                    title,
                    seconds,
                    time
                )
            )
        );
    } catch {
        // A full store loses this minute only.
    }
}

export interface WatchWeek {
    /** Monday of the week, YYYY-MM-DD. */
    start: string;
    days: { day: string; seconds: number }[];
    movie: number;
    episode: number;
    live: number;
    total: number;
    top: { title: string; seconds: number; kind: WatchStatsKind }[];
}

/** Monday 00:00 of the week `weeksAgo` weeks before the one holding `now`. */
function weekStart(now: number, weeksAgo: number) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    const back = (d.getDay() + 6) % 7;
    return d.getTime() - (back + weeksAgo * 7) * DAY_MS;
}

/** One week's totals, Monday to Sunday. */
export function watchWeek(
    stats: WatchStats,
    now: number,
    weeksAgo = 0
): WatchWeek {
    const start = weekStart(now, weeksAgo);
    const week: WatchWeek = {
        start: statsDay(start),
        days: [],
        movie: 0,
        episode: 0,
        live: 0,
        total: 0,
        top: [],
    };
    const titles: Record<string, [number, WatchStatsKind]> = {};
    for (let i = 0; i < 7; i++) {
        const key = statsDay(start + i * DAY_MS);
        const day = stats[key];
        const seconds = day ? day.movie + day.episode + day.live : 0;
        week.days.push({ day: key, seconds });
        if (!day) continue;
        week.movie += day.movie;
        week.episode += day.episode;
        week.live += day.live;
        Object.keys(day.titles || {}).forEach((name) => {
            const [s, kind] = (day.titles || {})[name];
            titles[name] = [(titles[name] ? titles[name][0] : 0) + s, kind];
        });
    }
    week.total = week.movie + week.episode + week.live;
    week.top = Object.keys(titles)
        .map((title) => ({
            title,
            seconds: titles[title][0],
            kind: titles[title][1],
        }))
        .sort((a, b) => b.seconds - a.seconds)
        .slice(0, 8);
    return week;
}

/** "3 sa 20 dk", "45 dk" or "0 dk". */
export function watchDuration(seconds: number): string {
    const minutes = Math.round(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (!hours) return `${rest} dk`;
    return rest ? `${hours} sa ${rest} dk` : `${hours} sa`;
}
