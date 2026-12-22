import {
    connectionsInUse,
    dueNightSeries,
    emptyNightState,
    isNight,
    noteNightEpisodes,
    readNightDownloads,
} from './night-downloads';

describe('night downloads', () => {
    it('is off until turned on', () => {
        expect(
            readNightDownloads({
                getItem: () => null,
                setItem: () => undefined,
            })
        ).toEqual({ on: false, remove: false });
    });

    it('runs between two and seven', () => {
        expect(isNight(new Date(2026, 0, 1, 1, 59))).toBe(false);
        expect(isNight(new Date(2026, 0, 1, 2, 0))).toBe(true);
        expect(isNight(new Date(2026, 0, 1, 7, 0))).toBe(false);
    });

    it('only remembers a series at first, then queues what is new', () => {
        let state = noteNightEpisodes(
            emptyNightState(),
            'p',
            '7',
            ['1', '2'],
            5
        );
        expect(state.queue).toEqual([]);
        state = noteNightEpisodes(state, 'p', '7', [], 6);
        expect(state.known['p:7']).toEqual(['1', '2']);
        state = noteNightEpisodes(state, 'p', '7', ['1', '2', '3'], 7);
        expect(state.queue).toEqual([
            { playlistId: 'p', seriesId: '7', episodeId: '3' },
        ]);
    });

    it('looks at a series once a night', () => {
        const state = { ...emptyNightState(), checked: { a: 1e12 } };
        expect(dueNightSeries(['a', 'b'], state, 1e12 + 1000)).toEqual(['b']);
    });

    it('reads the connections in use', () => {
        expect(connectionsInUse({ user_info: { active_cons: '1' } })).toBe(1);
        expect(connectionsInUse({ user_info: { active_cons: '0' } })).toBe(0);
        expect(connectionsInUse({ user_info: {} })).toBeNull();
        expect(connectionsInUse(null)).toBeNull();
    });
});
