import { readWatchStats, watchWeek } from '@iptvnator/shared/interfaces';
import { MimetWatchStatsTracker } from './mimet-watch-stats';

function memoryStore() {
    const data = new Map<string, string>();
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
    };
}

const entry = (key: string, seconds: number, updated: number) => ({
    key,
    seconds,
    duration: 3600,
    watched: false,
    updated,
});

describe('MimetWatchStatsTracker', () => {
    const t0 = new Date(2026, 11, 17, 20, 0).getTime();

    it('counts forward progress between looks, capped by elapsed time', () => {
        const tracker = new MimetWatchStatsTracker(memoryStore());
        expect(tracker.progress([entry('v:1', 100, t0)], t0).size).toBe(0);
        const moved = tracker.progress(
            [entry('v:1', 160, t0 + 60_000)],
            t0 + 60_000
        );
        expect(moved.get('v:1')).toBe(60);
        // A jump forward in the timeline counts no more than the time passed.
        const jumped = tracker.progress(
            [entry('v:1', 3000, t0 + 120_000)],
            t0 + 120_000
        );
        expect(jumped.get('v:1')).toBe(90);
    });

    it('counts a title first seen since the last look only if just played', () => {
        const tracker = new MimetWatchStatsTracker(memoryStore());
        tracker.progress([], t0);
        const later = t0 + 40 * 60_000;
        const out = tracker.progress(
            [
                entry('e:7', 1500, later - 1000),
                entry('v:2', 900, t0 - 86_400_000),
            ],
            later
        );
        expect(out.get('e:7')).toBe(1500);
        expect(out.has('v:2')).toBe(false);
    });

    it('saves what was watched with its title and kind', async () => {
        const store = memoryStore();
        const tracker = new MimetWatchStatsTracker(store);
        await tracker.record(
            [entry('e:7', 0, t0)],
            async () => ['episode', 'A'],
            t0
        );
        await tracker.record(
            [entry('e:7', 60, t0 + 60_000)],
            async () => ['episode', 'A'],
            t0 + 60_000
        );
        const week = watchWeek(readWatchStats(store), t0);
        expect(week.episode).toBe(60);
        expect(week.top[0]).toEqual({
            title: 'A',
            seconds: 60,
            kind: 'episode',
        });
    });
});
