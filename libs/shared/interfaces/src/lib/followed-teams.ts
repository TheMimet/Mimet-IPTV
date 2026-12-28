/**
 * Mimet "Takımını takip et": the viewer's teams, and a reminder set by
 * itself for each of their matches in the programme guide. The reminder
 * then shows five minutes before the start on every device and opens the
 * channel. Plain ES2015: also runs on the LG TV.
 */
import type { FoundMatch } from './match-finder';
import { parseMatchTitle } from './match-finder';
import { titleKey } from './popular-titles';
import {
    readReminders,
    writeReminders,
    type ProgramReminder,
} from './program-reminders';
import {
    readSharedValue,
    SYNC_SETTING_TEAMS,
    writeSharedValue,
} from './shared-values';
import type { WatchSyncStore } from './watch-sync';

/** Offered as buttons; any other name can be typed. */
export const TEAM_SUGGESTIONS = [
    'Galatasaray',
    'Fenerbahçe',
    'Beşiktaş',
    'Trabzonspor',
    'Türkiye',
];
export const TEAM_LIMIT = 6;
/** The guide changes during the day; every look reads all sports channels. */
export const TEAM_LOOK_MS = 6 * 60 * 60 * 1000;
const SEEN_KEY = 'mimet:teams-seen';
const LOOKED_KEY = 'mimet:teams-looked';
const SAME_MATCH_MS = 45 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const words = (value: string) => titleKey(` ${value}`).split(' ');

export function readTeams(store: WatchSyncStore | undefined): string[] {
    try {
        const list = JSON.parse(
            readSharedValue(store, SYNC_SETTING_TEAMS) || '[]'
        );
        return Array.isArray(list)
            ? list
                  .filter((t) => typeof t === 'string' && titleKey(` ${t}`))
                  .slice(0, TEAM_LIMIT)
            : [];
    } catch {
        return [];
    }
}

/** Follows the team, or stops; answers whether it is followed now. */
export function toggleTeam(
    store: WatchSyncStore | undefined,
    name: string
): boolean {
    const team = name.replace(/\s+/g, ' ').trim().slice(0, 40);
    const key = titleKey(` ${team}`);
    const teams = readTeams(store);
    if (key.length < 2) return false;
    const rest = teams.filter((t) => titleKey(` ${t}`) !== key);
    const follow = rest.length === teams.length;
    if (follow && teams.length >= TEAM_LIMIT) return false;
    writeSharedValue(
        store,
        SYNC_SETTING_TEAMS,
        JSON.stringify(follow ? teams.concat([team]) : rest)
    );
    // A new team is looked for at once.
    if (follow) markTeamsLooked(store, 0);
    return follow;
}

export function followsTeam(teams: readonly string[], name: string): boolean {
    const key = titleKey(` ${name}`);
    return teams.some((team) => titleKey(` ${team}`) === key);
}

/** One side is a followed team; its youth sides are not. */
export function isTeamMatch(
    match: { home: string; away: string },
    teams: readonly string[]
): boolean {
    return [match.home, match.away].some((side) => {
        const has = words(side);
        return teams.some((team) => {
            const wanted = words(team);
            return (
                wanted.every((word) => has.indexOf(word) >= 0) &&
                !has.some(
                    (word) => /^u\d\d$/.test(word) && wanted.indexOf(word) < 0
                )
            );
        });
    });
}

function json<T>(store: WatchSyncStore | undefined, key: string, empty: T): T {
    try {
        const value = JSON.parse((store && store.getItem(key)) || 'null');
        return value && typeof value === 'object' ? value : empty;
    } catch {
        return empty;
    }
}

const pairKey = (home: string, away: string) =>
    [titleKey(` ${home}`), titleKey(` ${away}`)].sort().join('|');

/**
 * Sets reminders for the coming matches of the followed teams. One the
 * viewer took away, here or on another device, is not set again. Answers
 * how many were added.
 */
export function remindTeamMatches<T>(
    store: WatchSyncStore | undefined,
    matches: readonly FoundMatch<T>[],
    reminder: (match: FoundMatch<T>) => ProgramReminder,
    now: number
): number {
    const teams = readTeams(store);
    if (!store || !teams.length) return 0;
    const old = json<Record<string, number>>(store, SEEN_KEY, {});
    const seen: Record<string, number> = {};
    Object.keys(old).forEach((key) => {
        if (now - old[key] < DAY_MS) seen[key] = old[key];
    });
    const list = readReminders(store, now);
    let added = 0;
    for (const match of matches) {
        if (match.start <= now || !isTeamMatch(match, teams)) continue;
        const key = pairKey(match.home, match.away);
        if (seen[key]) continue;
        seen[key] = match.start;
        // Another device, or the viewer, may have set it on another channel.
        const known = list.some((item) => {
            const sides = parseMatchTitle(item.title);
            return (
                Math.abs(item.start - match.start) <= SAME_MATCH_MS &&
                !!sides &&
                pairKey(sides.home, sides.away) === key
            );
        });
        if (known) continue;
        list.push(reminder(match));
        added++;
    }
    if (added && !writeReminders(store, list)) return 0;
    try {
        store.setItem(SEEN_KEY, JSON.stringify(seen));
    } catch {
        // Then a removed reminder may come back once.
    }
    return added;
}

/** Whether the guide should be read for the teams now. */
export function teamsDue(
    store: WatchSyncStore | undefined,
    now: number
): boolean {
    if (!store || !readTeams(store).length) return false;
    const last = Number(json(store, LOOKED_KEY, { at: 0 }).at) || 0;
    return now - last >= TEAM_LOOK_MS || now < last;
}

export function markTeamsLooked(
    store: WatchSyncStore | undefined,
    now: number
) {
    try {
        if (store) store.setItem(LOOKED_KEY, JSON.stringify({ at: now }));
    } catch {
        // Looks again after the next start.
    }
}

/** The teams' matches first, each part in its own order. */
export function teamMatchesFirst<T>(
    matches: readonly FoundMatch<T>[],
    teams: readonly string[]
): FoundMatch<T>[] {
    const own = matches.filter((match) => isTeamMatch(match, teams));
    return own.concat(matches.filter((match) => own.indexOf(match) < 0));
}
