import {
    WatchSyncLog,
    episodeCountsKey,
    readEpisodeCounts,
    watchSyncAccount,
    writeEpisodeCounts,
    type Playlist,
    type WatchSyncAccount,
    type WatchSyncEntry,
} from '@iptvnator/shared/interfaces';
import {
    applyEpisodes,
    applyHomeSettings,
    applyOrder,
    episodeEntries,
    homeSettings,
    orderEntries,
} from './mimet-sync-home';

const account = watchSyncAccount(
    'http://demo.test',
    'demo',
    'demo'
) as WatchSyncAccount;
const playlists = [{ _id: 'p' }] as Playlist[];
const entry = (key: string, tag: string): WatchSyncEntry => ({
    key,
    tag,
    seconds: 0,
    duration: 0,
    watched: true,
    updated: 1,
});

describe('mimet home sync', () => {
    beforeEach(() => localStorage.clear());
    const log = (name: string) => new WatchSyncLog(name, account, localStorage);

    it('sends the channel order and takes another one over', async () => {
        let order = ['xtream::p::live:1', 'xtream::p::live:2'];
        const store = {
            getSavedOrder: async () => order,
            saveOrder: async (next: string[]) => {
                order = next;
            },
        };
        const sent = await orderEntries(store, playlists, log('ord'));
        expect(sent).toMatchObject([{ key: 'o:live', tag: '1,2' }]);
        await applyOrder(store, playlists, [entry('o:live', '2,3,1')]);
        const again = await orderEntries(store, playlists, log('ord'));
        expect(again[0].tag).toBe('2,3,1');
    });

    it('clears a badge another device has seen and settles', () => {
        const key = episodeCountsKey('p');
        writeEpisodeCounts(localStorage, key, {
            '40': { n: 12, seen: 10, checked: 5 },
        });
        expect(
            episodeEntries(localStorage, playlists, log('epi'))
        ).toMatchObject([{ key: 'n:40', tag: '12/10' }]);
        applyEpisodes(localStorage, playlists, [
            entry('n:40', '12/12'),
            entry('n:41', '8/7'),
        ]);
        const counts = readEpisodeCounts(localStorage, key);
        expect(counts['40']).toEqual({ n: 12, seen: 12, checked: 5 });
        expect(counts['41']).toEqual({ n: 8, seen: 7, checked: 0 });
        const tags = episodeEntries(localStorage, playlists, log('epi'));
        expect(tags.map((e) => e.tag).sort()).toEqual(['12/12', '8/7']);
    });

    it('sends start screen choices only once they were changed', async () => {
        let state: ReturnType<Parameters<typeof homeSettings>[0]['read']> = {
            seriesAutoplay: true,
        };
        const settings = {
            read: () => state,
            save: async (change: typeof state) => {
                state = { ...state, ...change };
            },
        };
        const known = log('set');
        expect(homeSettings(settings, known)).toEqual([]);
        await applyHomeSettings(settings, [
            entry('p:autoplay', '0'),
            entry('p:rails', '011111111'),
        ]);
        expect(state.seriesAutoplay).toBe(false);
        expect(state.dashboardRails?.hero).toBe(false);
        expect(state.dashboardRails?.continueWatching).toBe(true);
        known.observe(homeSettings(settings, known), false);
        state = { seriesAutoplay: true };
        expect(homeSettings(settings, known)).toEqual([
            { key: 'p:autoplay', tag: '1' },
            { key: 'p:rails', tag: '111111111' },
        ]);
    });
});
