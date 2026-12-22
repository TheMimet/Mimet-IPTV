import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    levelFilter,
    matchSubtitles,
    readLevels,
    readSubtitleLines,
    type SubtitleLine,
} from './mimet-subtitle-match';
import { MimetSubtitleSync } from './mimet-subtitle-sync';

/** Uneven lines, so that only one shift fits. */
const LINES: SubtitleLine[] = Array.from({ length: 30 }, (_, index) => {
    const start = 5 + index * 6 + ((index * index * 7) % 11) / 4;
    return [start, start + 1 + ((index * 5) % 7) / 4] as const;
});

/** What the player would write for a film whose speech is `late` seconds late. */
function levelText(late: number, from = 0, to = 120): string {
    let text = '';
    for (let step = from * 20; step < to * 20; step++) {
        const time = step / 20;
        const speech = LINES.some(
            ([start, end]) => time >= start + late && time < end + late
        );
        const noise = ((step * 37) % 17) / 3;
        text += `frame:${step} pts:${step * 400} pts_time:${time}\n`;
        text += `lavfi.astats.1.RMS_level=${(speech ? -22 : -38) + noise}\n`;
        text += `lavfi.astats.2.RMS_level=${-40 + noise}\n`;
    }
    return text;
}

const srt = (lines: SubtitleLine[]) =>
    lines
        .map(
            ([start, end], index) =>
                `${index + 1}\n${clock(start)} --> ${clock(end)}\nLine`
        )
        .join('\n\n');
const clock = (value: number) =>
    new Date(value * 1000).toISOString().slice(11, 23).replace('.', ',');

describe('subtitle timing from the sound', () => {
    it.each([0, 3.5, -4.2])('finds a delay of %s seconds', (late) => {
        const delay = matchSubtitles(readLevels(levelText(late)), LINES);
        expect(delay).toBeCloseTo(late, 0);
        expect(Math.abs((delay ?? 99) - late)).toBeLessThan(0.3);
    });

    it('says nothing after a short listen or for silence', () => {
        expect(
            matchSubtitles(readLevels(levelText(0, 0, 30)), LINES)
        ).toBeNull();
        const silence = levelText(0).replace(/=-?\d[\d.]*$/gm, '=-inf');
        expect(matchSubtitles(readLevels(silence), LINES)).toBeNull();
    });

    it('starts over after a seek', () => {
        const levels = readLevels(levelText(0, 0, 20) + levelText(0, 60, 90));
        expect(levels.from).toBe(1200);
        expect(levels.middle).toHaveLength(600);
    });

    it('reads SRT, WebVTT and ASS and leaves out sound notes', () => {
        const file =
            '1\r\n00:00:01,500 --> 00:00:03,000\r\nMerhaba\r\n\r\n' +
            '2\r\n00:00:04,000 --> 00:00:05,000\r\n[müzik]\r\n\r\n' +
            '01:02.250 --> 01:03.000\nHi\n\n' +
            'Dialogue: 0,0:00:07.50,0:00:09.00,Default,,0,0,0,,Selam, dost';
        expect(readSubtitleLines(file)).toEqual([
            [1.5, 3],
            [62.25, 63],
            [7.5, 9],
        ]);
    });

    it('escapes a Windows path for the filter', () => {
        expect(levelFilter("C:\\Users\\Ali's\\a.txt")).toContain(
            "file=C\\\\:/Users/Ali\\\\\\'s/a.txt:direct=1"
        );
    });

    describe('during playback', () => {
        const file = join(mkdtempSync(join(tmpdir(), 'mimet-')), 'a.srt');
        writeFileSync(file, srt(LINES));
        const player = (text: string) => {
            const filters: (string | null)[] = [];
            const delays: number[] = [];
            return {
                filters,
                delays,
                subtitleFile: (): string | null => file,
                listen: (_id: string, filter: string | null) => {
                    filters.push(filter);
                    const path = /file=([^:]+):direct/.exec(filter ?? '')?.[1];
                    if (path) writeFileSync(path, text);
                },
                setDelay: (_id: string, seconds: number) =>
                    void delays.push(seconds),
            };
        };

        it('sets the delay and takes the filter out', async () => {
            const mpv = player(levelText(2));
            const result = await new MimetSubtitleSync(mpv, 5).start('s');
            expect(result.status).toBe('done');
            expect(Math.abs(mpv.delays[0] - 2)).toBeLessThan(0.3);
            expect(mpv.filters).toHaveLength(2);
            expect(mpv.filters[1]).toBeNull();
        });

        it('gives up without touching the delay', async () => {
            const mpv = player('');
            const result = await new MimetSubtitleSync(mpv, 1).start('s');
            expect(result.status).toBe('unsure');
            expect(mpv.delays).toEqual([]);
            expect(mpv.filters.at(-1)).toBeNull();
        });

        it('stops when asked and when the subtitle changes', async () => {
            const mpv = player('');
            const sync = new MimetSubtitleSync(mpv, 60_000);
            const running = sync.start('s');
            sync.stop('s');
            expect((await running).status).toBe('stopped');

            const other = player(levelText(0));
            const next = new MimetSubtitleSync(other, 5).start('s');
            other.subtitleFile = () => null;
            expect((await next).status).toBe('stopped');
            expect(other.delays).toEqual([]);
        });
    });
});
