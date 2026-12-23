/**
 * Mimet "Dizi takvimi": when the next episode of the followed series airs,
 * from TMDB. A date is the day of the first broadcast in the series' own
 * country; the source may list the episode later. Plain ES2015 without DOM
 * types.
 */
export interface CalendarEpisode {
    /** YYYY-MM-DD */
    date: string;
    season: number;
    episode: number;
    name?: string;
}

export interface CalendarFacts {
    next?: CalendarEpisode;
    last?: CalendarEpisode;
    /** The series is over: no further episode will come. */
    ended?: boolean;
}

export interface CalendarRow<T> extends CalendarFacts {
    item: T;
}

interface Store {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

const STORE_KEY = 'mimet:series-calendar:v1';
const KEEP_MS = 12 * 60 * 60 * 1000;
const LIMIT = 60;

function episode(value: unknown): CalendarEpisode | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const raw = value as Record<string, unknown>;
    const date = String(raw['air_date'] ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
    const out: CalendarEpisode = {
        date,
        season: Number(raw['season_number']) || 0,
        episode: Number(raw['episode_number']) || 0,
    };
    const name = String(raw['name'] ?? '').trim();
    // "Episode 5" and "5. Bölüm" only repeat the number.
    if (name && !/^(episode|bölüm)?\s*\d+\.?\s*(bölüm)?$/i.test(name))
        out.name = name.slice(0, 120);
    return out;
}

/** What a TMDB series answer says about its coming episode. */
export function calendarFacts(details: unknown): CalendarFacts {
    const raw = (details && typeof details === 'object' ? details : {}) as Record<
        string,
        unknown
    >;
    const facts: CalendarFacts = {};
    const next = episode(raw['next_episode_to_air']);
    const last = episode(raw['last_episode_to_air']);
    if (next) facts.next = next;
    if (last) facts.last = last;
    if (/^(ended|canceled|cancelled)$/i.test(String(raw['status'] ?? '')))
        facts.ended = true;
    return facts;
}

type Kept = Record<string, { at: number; facts: CalendarFacts }>;

function read(store: Store | undefined | null): Kept {
    try {
        const value = JSON.parse(store?.getItem(STORE_KEY) || '{}');
        return value && typeof value === 'object' ? value : {};
    } catch {
        return {};
    }
}

export function keptCalendar(
    store: Store | undefined | null,
    key: string,
    now: number
): CalendarFacts | undefined {
    const row = read(store)[key];
    return row && now - row.at >= 0 && now - row.at < KEEP_MS
        ? row.facts
        : undefined;
}

export function keepCalendar(
    store: Store | undefined | null,
    key: string,
    facts: CalendarFacts,
    now: number
): void {
    const rows = read(store);
    rows[key] = { at: now, facts };
    const keys = Object.keys(rows);
    if (keys.length > LIMIT)
        keys.sort((a, b) => rows[b].at - rows[a].at)
            .slice(LIMIT)
            .forEach((old) => delete rows[old]);
    try {
        store?.setItem(STORE_KEY, JSON.stringify(rows));
    } catch {
        // A full storage only costs asking again.
    }
}

/** Whole days from today to a date; negative when it has passed. */
export function calendarDays(date: string, now: number): number {
    const [year, month, day] = date.split('-').map(Number);
    const today = new Date(now);
    // Noon on both sides: a clock change never makes a day of it.
    return Math.round(
        (new Date(year, month - 1, day, 12).getTime() -
            new Date(
                today.getFullYear(),
                today.getMonth(),
                today.getDate(),
                12
            ).getTime()) /
            86400000
    );
}

/** "Bugün", "Yarın", "5 gün sonra · 28 Aralık Pazartesi". */
export function calendarDate(
    date: string,
    now: number,
    language = 'tr'
): string {
    const days = calendarDays(date, now);
    const english = language.slice(0, 2) !== 'tr';
    if (days === 0) return english ? 'Today' : 'Bugün';
    if (days === 1) return english ? 'Tomorrow' : 'Yarın';
    const [year, month, day] = date.split('-').map(Number);
    const text = new Date(year, month - 1, day, 12).toLocaleDateString(
        english ? 'en' : 'tr',
        { day: 'numeric', month: 'long', weekday: 'long' }
    );
    if (days < 0) return text;
    return english ? `In ${days} days · ${text}` : `${days} gün sonra · ${text}`;
}

/**
 * Coming episodes, soonest first, then running series without a date. A
 * date that has passed counts as "no date yet"; ended series are left out.
 */
export function calendarRows<T>(
    rows: readonly CalendarRow<T>[],
    now: number
): { coming: CalendarRow<T>[]; waiting: CalendarRow<T>[] } {
    const coming = rows
        .filter((row) => row.next && calendarDays(row.next.date, now) >= 0)
        .sort((a, b) =>
            (a.next as CalendarEpisode).date <
            (b.next as CalendarEpisode).date
                ? -1
                : 1
        );
    return {
        coming,
        waiting: rows.filter(
            (row) => coming.indexOf(row) < 0 && !row.ended
        ),
    };
}
