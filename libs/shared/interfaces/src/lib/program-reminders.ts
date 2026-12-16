/**
 * Mimet: programme reminders. A reminder names one broadcast of one live
 * channel; shortly before it starts every app of the account (TV, PC,
 * phone) shows a notice that opens the channel. Reminders travel through
 * the watch sync as `r:<channel id>.<start minute>` keys, sealed like
 * favorites. Plain ES2015 without DOM globals: runs on the LG TV
 * (Chromium 53) and in the desktop backend's TypeScript build.
 */
import type { WatchSyncStore } from './watch-sync';

export interface ProgramReminder {
    /** Provider stream id of the channel (Xtream stream_id). */
    channelId: string;
    channelName: string;
    title: string;
    /** Start and end of the broadcast (ms since epoch). */
    start: number;
    end: number;
    /** Channel logo, when known. */
    logo?: string;
    /** This device's own source of the channel (playlist id); not synced. */
    place?: string;
}

/** The notice shows this long before the start. */
export const REMINDER_LEAD_MS = 5 * 60 * 1000;
/** A missed reminder still shows this long after the start. */
export const REMINDER_LATE_MS = 10 * 60 * 1000;
const STORE_KEY = 'mimet:reminders';
const FIRED_KEY = 'mimet:reminders-fired';
const LIMIT = 200;

const ID = /^[A-Za-z0-9_-]{1,40}$/;

export function reminderSyncKey(reminder: {
    channelId: string;
    start: number;
}): string {
    return `r:${reminder.channelId}.${Math.round(reminder.start / 60000)}`;
}

export function parseReminderSyncKey(
    key: string
): { channelId: string; start: number } | null {
    const match = /^r:([A-Za-z0-9_-]{1,40})\.(\d{1,10})$/.exec(
        String(key || '')
    );
    return match
        ? { channelId: match[1], start: Number(match[2]) * 60000 }
        : null;
}

/** What travels sealed with a reminder key. */
export function reminderMeta(reminder: ProgramReminder) {
    const meta: Record<string, unknown> = {
        c: reminder.channelName.slice(0, 120),
        t: reminder.title.slice(0, 200),
        s: reminder.start,
        e: reminder.end,
    };
    if (reminder.logo) meta['l'] = reminder.logo.slice(0, 500);
    return meta;
}

export function parseReminder(value: unknown): ProgramReminder | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    const channelId = String(raw['channelId'] ?? '');
    const start = Number(raw['start']);
    const end = Number(raw['end']);
    if (!ID.test(channelId) || !isFinite(start) || start <= 0) return null;
    const out: ProgramReminder = {
        channelId,
        channelName: String(raw['channelName'] ?? '').slice(0, 120),
        title: String(raw['title'] ?? '').slice(0, 200),
        start,
        end: isFinite(end) && end > start ? end : start + 60 * 60000,
    };
    if (typeof raw['logo'] === 'string' && raw['logo'])
        out.logo = raw['logo'] as string;
    if (typeof raw['place'] === 'string' && raw['place'])
        out.place = (raw['place'] as string).slice(0, 80);
    return out;
}

/** A reminder from a sync key and its opened meta. */
export function reminderFromSync(
    key: string,
    meta: unknown
): ProgramReminder | null {
    const parsed = parseReminderSyncKey(key);
    if (!parsed) return null;
    const raw = (meta && typeof meta === 'object' ? meta : {}) as Record<
        string,
        unknown
    >;
    const start = Number(raw['s']);
    return parseReminder({
        channelId: parsed.channelId,
        channelName: raw['c'],
        title: raw['t'],
        start: isFinite(start) && start > 0 ? start : parsed.start,
        end: raw['e'],
        logo: raw['l'],
    });
}

export function sameReminder(
    a: { channelId: string; start: number },
    b: { channelId: string; start: number }
): boolean {
    return reminderSyncKey(a) === reminderSyncKey(b);
}

/** Reminders whose broadcast has not ended yet, soonest first. */
export function readReminders(
    store: WatchSyncStore | undefined,
    now: number
): ProgramReminder[] {
    let list: unknown = [];
    try {
        list = JSON.parse((store && store.getItem(STORE_KEY)) || '[]');
    } catch {
        list = [];
    }
    const out: ProgramReminder[] = [];
    const seen: Record<string, true> = {};
    for (const item of Array.isArray(list) ? list : []) {
        const reminder = parseReminder(item);
        if (!reminder || reminder.end <= now) continue;
        const key = reminderSyncKey(reminder);
        if (seen[key]) continue;
        seen[key] = true;
        out.push(reminder);
    }
    return out.sort((a, b) => a.start - b.start).slice(0, LIMIT);
}

/** Saves the list; false when storage refused it. */
export function writeReminders(
    store: WatchSyncStore | undefined,
    list: ProgramReminder[]
): boolean {
    if (!store) return false;
    try {
        store.setItem(STORE_KEY, JSON.stringify(list.slice(0, LIMIT)));
        return true;
    } catch {
        return false;
    }
}

/** Adds the reminder, or removes it when it is already set. Answers whether it is set now. */
export function toggleReminder(
    store: WatchSyncStore | undefined,
    reminder: ProgramReminder,
    now: number
): boolean {
    const list = readReminders(store, now);
    const present = list.some((r) => sameReminder(r, reminder));
    const next = present
        ? list.filter((r) => !sameReminder(r, reminder))
        : list.concat([reminder]);
    if (!writeReminders(store, next)) return present;
    return !present;
}

export function hasReminder(
    list: ProgramReminder[],
    channelId: string,
    start: number
): boolean {
    return list.some((r) => sameReminder(r, { channelId, start }));
}

/**
 * Adds and removes reminders another device changed.
 * `entries`: key, whether it is set, and the opened meta.
 */
export function applyRemoteReminders(
    store: WatchSyncStore | undefined,
    entries: { key: string; watched: boolean; reminder?: ProgramReminder }[],
    now: number
): boolean {
    let list = readReminders(store, now);
    let changed = false;
    for (const entry of entries) {
        const parsed = parseReminderSyncKey(entry.key);
        if (!parsed) continue;
        const present = list.some((r) => reminderSyncKey(r) === entry.key);
        if (!entry.watched) {
            if (present) {
                list = list.filter((r) => reminderSyncKey(r) !== entry.key);
                changed = true;
            }
            continue;
        }
        if (present || !entry.reminder || entry.reminder.end <= now) continue;
        list = list.concat([entry.reminder]);
        changed = true;
    }
    if (changed) writeReminders(store, list);
    return changed;
}

function fired(store: WatchSyncStore | undefined): Record<string, number> {
    try {
        const value = JSON.parse((store && store.getItem(FIRED_KEY)) || '{}');
        return value && typeof value === 'object' ? value : {};
    } catch {
        return {};
    }
}

/**
 * Reminders that should show now and have not shown on this device yet.
 * Marks them shown, so a reload never repeats a notice.
 */
export function takeDueReminders(
    store: WatchSyncStore | undefined,
    now: number
): ProgramReminder[] {
    const shown = fired(store);
    const due = readReminders(store, now).filter(
        (r) =>
            r.start - REMINDER_LEAD_MS <= now &&
            now <= r.start + REMINDER_LATE_MS &&
            !shown[reminderSyncKey(r)]
    );
    if (!due.length) return due;
    const keep: Record<string, number> = {};
    Object.keys(shown).forEach((key) => {
        if (now - shown[key] < 2 * 86400000) keep[key] = shown[key];
    });
    due.forEach((r) => (keep[reminderSyncKey(r)] = now));
    try {
        if (store) store.setItem(FIRED_KEY, JSON.stringify(keep));
    } catch {
        // Full storage: the notice may show once more after a reload.
    }
    return due;
}

/** Milliseconds until the next reminder is due (capped), for a timer. */
export function nextReminderDelay(
    store: WatchSyncStore | undefined,
    now: number,
    cap = 60000
): number {
    const shown = fired(store);
    let next = cap;
    for (const r of readReminders(store, now)) {
        if (shown[reminderSyncKey(r)]) continue;
        next = Math.min(next, Math.max(1000, r.start - REMINDER_LEAD_MS - now));
    }
    return next;
}

/** "21:45" in the device's time zone. */
export function reminderClock(value: number): string {
    const d = new Date(value);
    const two = (n: number) => (n < 10 ? '0' : '') + n;
    return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** "5 dk sonra başlıyor" / "Başladı". */
export function reminderLead(reminder: ProgramReminder, now: number): string {
    const minutes = Math.round((reminder.start - now) / 60000);
    if (minutes <= 0) return 'Başladı';
    return `${minutes} dk sonra başlıyor`;
}
