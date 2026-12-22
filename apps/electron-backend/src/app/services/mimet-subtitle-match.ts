/**
 * Mimet: finds how far a subtitle file is off from the sound. The player
 * writes how loud the speech range is every 50 ms; a subtitle is on time when
 * its lines sit on the loud stretches. Only the timing of the file is used.
 */
export const LEVEL_STEP_SECONDS = 0.05;
const PER_SECOND = 1 / LEVEL_STEP_SECONDS;
const SEARCH_SECONDS = 60;
/** Slow changes, such as music under a scene, are taken out over ±3 s. */
const SMOOTH_STEPS = 60;
const SILENCE_DB = -70;
const LONGEST_LINE_SECONDS = 7;
const MIN_LINES = 8;
const MIN_LISTENED_SECONDS = 45;
/**
 * Tried on two films with their real subtitles, on time and shifted: below
 * these, wrong delays and foreign subtitle files start to pass.
 */
const MIN_SCORE = 0.25;
const CLEAR_LEAD = 0.75;

export type SubtitleLine = readonly [start: number, end: number];

export interface SoundLevels {
    /** Playback time of the first entry, in steps. */
    readonly from: number;
    /** What both stereo sides share, where speech is mixed. */
    readonly middle: readonly number[];
    /** What differs between the sides: mostly music and effects. */
    readonly side: readonly number[];
}

/** The audio filter that writes the levels. The sound itself goes on untouched. */
export function levelFilter(file: string): string {
    const path = file
        .replace(/\\/g, '/')
        .replace(/([:'])/g, '\\$1')
        .replace(/([\\'[\],;])/g, '\\$1');
    return (
        'lavfi=[asplit[o][a];[a]aresample=8000,aformat=channel_layouts=stereo,' +
        'pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0-0.5*c1,' +
        'highpass=f=300,lowpass=f=3000,asetnsamples=n=400:p=0,' +
        'astats=metadata=1:reset=1:measure_perchannel=RMS_level:measure_overall=none,' +
        `ametadata=print:file=${path}:direct=1,anullsink;[o]anull]`
    );
}

/** Reads the last stretch without a jump: after a seek, listening starts over. */
export function readLevels(text: string): SoundLevels {
    let from = 0;
    let middle: number[] = [];
    let side: number[] = [];
    let at = 0;
    for (const line of text.split('\n')) {
        const time = /pts_time:(-?[\d.]+)/.exec(line);
        if (time) {
            const next = Math.round(Number(time[1]) * PER_SECOND);
            if (!middle.length || next < at || next > at + PER_SECOND) {
                from = next;
                middle = [];
                side = [];
            }
            at = next;
            continue;
        }
        const level = /astats\.([12])\.RMS_level=(\S+)/.exec(line);
        if (!level) continue;
        const target = level[1] === '1' ? middle : side;
        const value = Math.max(SILENCE_DB, Number(level[2]) || SILENCE_DB);
        const index = at - from;
        while (target.length < index) target.push(target.at(-1) ?? value);
        target[index] = value;
    }
    const length = Math.min(middle.length, side.length);
    return {
        from,
        middle: middle.slice(0, length),
        side: side.slice(0, length),
    };
}

function seconds(clock: string): number {
    return clock
        .replace(',', '.')
        .split(':')
        .reduce((total, part) => total * 60 + Number(part), 0);
}

/** The spoken lines of an SRT, WebVTT or ASS file; "[music]" lines are left out. */
export function readSubtitleLines(text: string): SubtitleLine[] {
    const lines: SubtitleLine[] = [];
    const add = (start: string, end: string, words: string) => {
        const spoken = words
            .replace(/<[^>]*>|\{[^}]*\}|\[[^\]]*\]|\([^)]*\)/g, '')
            .trim();
        const line: SubtitleLine = [seconds(start), seconds(end)];
        if (spoken && !/^[♪♫#]/.test(spoken) && line[1] > line[0])
            lines.push(line);
    };
    const clean = text.replace(/\r/g, '');
    for (const block of clean.split(/\n{2,}/)) {
        const time =
            /((?:\d+:)?\d+:\d+[.,]\d+) *--> *((?:\d+:)?\d+:\d+[.,]\d+)[^\n]*/.exec(
                block
            );
        if (time)
            add(time[1], time[2], block.slice(time.index + time[0].length));
    }
    for (const event of clean.matchAll(
        /^Dialogue:[^,]*,([\d:.]+),([\d:.]+),(?:[^,]*,){6}(.*)$/gm
    ))
        add(event[1], event[2], event[3]);
    return lines;
}

function sums(values: readonly number[]): number[] {
    const total = [0];
    values.forEach((value, index) => total.push(total[index] + value));
    return total;
}

function onScale(values: readonly number[]): number[] {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const spread =
        Math.sqrt(
            values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length
        ) || 1;
    return values.map((value) => (value - mean) / spread);
}

/** Each entry against its surroundings, on a common scale. */
function contrast(values: readonly number[]): number[] {
    const total = sums(values);
    return onScale(
        values.map((value, index) => {
            const start = Math.max(0, index - SMOOTH_STEPS);
            const end = Math.min(values.length, index + SMOOTH_STEPS);
            return value - (total[end] - total[start]) / (end - start);
        })
    );
}

/**
 * The delay that puts the subtitles on the speech, or null while the sound
 * heard so far does not single one out.
 */
export function matchSubtitles(
    levels: SoundLevels,
    lines: readonly SubtitleLine[]
): number | null {
    const length = levels.middle.length;
    if (length < MIN_LISTENED_SECONDS * PER_SECOND) return null;
    const middle = contrast(levels.middle);
    const speech = contrast(
        levels.middle.map((value, index) => value - levels.side[index])
    );
    const total = sums(
        onScale(middle.map((value, index) => value + speech[index]))
    );
    const average = (from: number, to: number) => {
        const start = Math.max(0, from);
        const end = Math.min(length, to);
        return end > start ? (total[end] - total[start]) / (end - start) : 0;
    };
    const reach = SEARCH_SECONDS * PER_SECOND;
    const near = lines
        .map(([start, end]) => [
            Math.round(start * PER_SECOND) - levels.from,
            Math.round(
                Math.min(end, start + LONGEST_LINE_SECONDS) * PER_SECOND
            ) - levels.from,
        ])
        .filter(([start, end]) => end > -reach && start < length + reach);

    const scores: number[] = [];
    const heard: number[] = [];
    for (let shift = -reach; shift <= reach; shift++) {
        let sum = 0;
        let covered = 0;
        let rise = 0;
        let starts = 0;
        for (const line of near) {
            const start = line[0] + shift;
            const from = Math.max(0, start);
            const to = Math.min(length, line[1] + shift);
            if (to <= from) continue;
            sum += total[to] - total[from];
            covered += to - from;
            if (start > 10 && start < length - 10) {
                rise += average(start, start + 10) - average(start - 10, start);
                starts++;
            }
        }
        const share = covered / length;
        const inside =
            share < 0.05 || share > 0.95
                ? 0
                : (sum / covered) * Math.sqrt(share / (1 - share));
        // Speech starts with its line, which narrows the match down.
        const edges =
            starts > 3 ? 0.1 * (rise / starts) * Math.sqrt(starts / 30) : 0;
        scores.push(inside + edges);
        heard.push(starts);
    }
    let best = 0;
    scores.forEach((score, index) => {
        if (score > scores[best]) best = index;
    });
    const second = scores.reduce(
        (top, score, index) =>
            Math.abs(index - best) > 1.5 * PER_SECOND && score > top
                ? score
                : top,
        0
    );
    if (
        heard[best] < MIN_LINES ||
        scores[best] < MIN_SCORE ||
        second > scores[best] * CLEAR_LEAD
    )
        return null;
    return (best - reach) / PER_SECOND;
}
