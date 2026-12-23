/**
 * Mimet "Bugünkü maçlar": finds the matches of the day in the programme
 * guide of the sports channels. A guide has no field for it, so a match is a
 * broadcast of a match's length whose title names two sides
 * ("Süper Lig: Galatasaray - Fenerbahçe"). Plain ES2015 without DOM types.
 */
import { channelBaseName } from './live-channel-name';
import { titleKey } from './popular-titles';

export interface GuideProgram {
    title: string;
    start: number;
    end: number;
}

export interface MatchTeams {
    home: string;
    away: string;
    /** What stands before the sides, such as the league. */
    league?: string;
    live?: boolean;
}

export interface FoundMatch<T> extends MatchTeams {
    start: number;
    end: number;
    /** Every channel showing it, in the order they were read. */
    channels: T[];
    /** The guide's own title. */
    title: string;
}

const MINUTE = 60000;
const NOISE =
    /\b(haber\w*|bulten\w*|ozet\w*|magazin\w*|tekrar\w*|studyo\w*|belgesel\w*|bolum\w*|klasik\w*|dunyasi|analiz|yorum\w*|ozel|program\w*|gundem\w*|roportaj\w*|onu|oncesi|sonrasi|hikaye\w*|efsane\w*|en iyi\w*|en guzel\w*|haftanin|gol|goller\w*|highlights?|preview|review|replay|rerun|classics?|magazine|news|studio|documentary|episode|grand prix|gp|siralama|banttan|kanali|sezonu?|saati|kulubu|keyfi)\b/;
const REPEAT = /\((t|r|tekrar|banttan|replay)\)|\btekrar\b|\bbanttan\b/i;
const SPORT =
    /\b(lig|ligi|league|kupa|kupasi|cup|sampiyona|sampiyonasi|sampiyonlar|championship|futbol|football|soccer|basketbol|basketball|voleybol|volleyball|hentbol|handball|tenis|tennis|hokey|hockey|nba|nfl|nhl|mlb|euroleague|eurocup|uefa|fifa|serie|laliga|la liga|bundesliga|ligue|eredivisie|wta|atp|ufc|boks|boxing|gures|golf|snooker|bilardo|turnuva|turnuvasi|maci|mac|canli|live|hafta|playoff|play off|final|grup)\b/;
const CHANNEL =
    /(spor|sport|futbol|football|bein|maç|\bmac\b|basket|\bnba\b|exxen|tivibu|eurosport|voleybol|lig\b|ligi|league)/i;

/** Lower case without accents, keeping the words. */
const plain = (value: string) => titleKey(` ${value}`);

/** A sports channel by its own name or its category's. */
export function isSportsName(name: string): boolean {
    return CHANNEL.test(name.toLocaleLowerCase('tr'));
}

function side(value: string): string {
    return value
        .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
        .replace(/^\s*(canlı|canli|live)\b[\s:|-]*/i, '')
        .replace(/[\s,|:-]*\b(canlı|canli|live)\s*$/i, '')
        .replace(/[\s,|-]*\b\d{1,2}\.\s*hafta\b.*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function isSide(value: string): boolean {
    const key = plain(value);
    if (!key || value.length < 2 || value.length > 40) return false;
    if (value.split(' ').length > 5) return false;
    // "13.30", "2. Yarı": no side of a match is only a number.
    if (/^\d/.test(value) && !/[a-zçğıöşü]{2}/i.test(value)) return false;
    if (value[0] !== value[0].toLocaleUpperCase('tr')) return false;
    return !NOISE.test(key) && !SPORT.test(key);
}

/** The two sides a title names, or null when it is no match. */
export function parseMatchTitle(title: string): MatchTeams | null {
    const text = String(title || '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!text || REPEAT.test(text)) return null;
    // "Süper Lig | Galatasaray - Fenerbahçe | 17. Hafta": the part with a pair.
    const parts = text.split(/\s*[|:]\s+|\s+\|\s*|\s*,\s+/);
    for (let at = parts.length - 1; at >= 0; at--) {
        const pair = parts[at]
            .split(/\s+(?:[-–—]|vs?\.?|x)\s+/i)
            .map((part) => side(part));
        if (pair.length < 2) continue;
        // "Premier League - Arsenal - Chelsea": the last two are the sides.
        const [home, away] = pair.slice(-2);
        if (!isSide(home) || !isSide(away)) continue;
        if (plain(home) === plain(away)) continue;
        const before = parts
            .slice(0, at)
            .map((part) => side(part))
            .concat(pair.slice(0, -2))
            .filter((part) => part && !/^(canlı|live|maç)$/i.test(part));
        const match: MatchTeams = { home, away };
        if (before.length) match.league = before.join(' · ').slice(0, 60);
        if (/\b(canlı|canli|live)\b/i.test(text) || /canlı/i.test(text))
            match.live = true;
        return match;
    }
    return null;
}

/** Until when "today" lasts: late matches run past midnight. */
export function matchDayEnd(now: number): number {
    const day = new Date(now);
    // Before four in the morning it is still last night.
    if (day.getHours() < 4) day.setHours(4, 0, 0, 0);
    else {
        day.setDate(day.getDate() + 1);
        day.setHours(4, 0, 0, 0);
    }
    return day.getTime();
}

/** Collects matches channel by channel, so a list can fill while it loads. */
export class MatchFinder<T> {
    private readonly found: FoundMatch<T>[] = [];
    constructor(private readonly now: number) {}

    /** How many broadcasts of the channel are matches still to see today. */
    add(channel: T, programs: readonly GuideProgram[]): number {
        const until = matchDayEnd(this.now);
        let count = 0;
        for (const program of programs) {
            const minutes = (program.end - program.start) / MINUTE;
            if (!(minutes >= 55 && minutes <= 300)) continue;
            if (program.end <= this.now || program.start >= until) continue;
            const teams = parseMatchTitle(program.title);
            if (!teams) continue;
            count++;
            const same = this.found.find(
                (m) =>
                    Math.abs(m.start - program.start) <= 45 * MINUTE &&
                    samePair(m, teams)
            );
            if (same) {
                if (same.channels.indexOf(channel) < 0)
                    same.channels.push(channel);
                if (!same.league && teams.league) same.league = teams.league;
                same.live = same.live || teams.live;
                continue;
            }
            this.found.push({
                ...teams,
                title: program.title,
                start: program.start,
                end: program.end,
                channels: [channel],
            });
        }
        return count;
    }

    /** Soonest first; a repeat is dropped when another showing says "live". */
    list(): FoundMatch<T>[] {
        return this.found
            .filter(
                (match) =>
                    match.live ||
                    !this.found.some(
                        (other) =>
                            other !== match &&
                            other.live &&
                            samePair(other, match)
                    )
            )
            .sort(
                (a, b) =>
                    a.start - b.start || b.channels.length - a.channels.length
            );
    }
}

function samePair(a: MatchTeams, b: MatchTeams): boolean {
    const [ah, aa, bh, ba] = [a.home, a.away, b.home, b.away].map(plain);
    return (ah === bh && aa === ba) || (ah === ba && aa === bh);
}

export interface SportsChannelSource {
    name: string;
    category?: string;
}

/** Channels read for one list: enough for every package, quick enough to wait for. */
export const MATCH_CHANNEL_LIMIT = 60;

/**
 * The sports channels to read, Turkish ones first; of the HD, FHD and 4K
 * copies of one channel only the first is read.
 */
export function sportsChannels<T extends SportsChannelSource>(
    channels: readonly T[],
    limit = MATCH_CHANNEL_LIMIT
): T[] {
    const turkish = (c: T) =>
        /(^|[^a-z])(tr|turk|türk|turkey|türkiye|turkiye)([^a-z]|$)/i.test(
            `${c.category ?? ''} ${c.name}`
        );
    const seen = new Set<string>();
    const first: T[] = [];
    const rest: T[] = [];
    for (const channel of channels) {
        if (
            !isSportsName(channel.name) &&
            !isSportsName(channel.category ?? '')
        )
            continue;
        const key = channelBaseName(channel.name);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        (turkish(channel) ? first : rest).push(channel);
    }
    return first.concat(rest).slice(0, limit);
}
