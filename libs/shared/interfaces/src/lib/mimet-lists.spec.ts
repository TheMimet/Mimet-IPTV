import {
    applyHiddenEntries,
    emptyHidden,
    hiddenSyncKeys,
    isHiddenCategory,
    isHiddenChannel,
    withHiddenCategory,
    withHiddenChannel,
} from './hidden-content';
import {
    applyRemoteReminders,
    parseReminderSyncKey,
    readReminders,
    reminderSyncKey,
    takeDueReminders,
    toggleReminder,
    type ProgramReminder,
} from './program-reminders';
import { pickTmdbTrailer, providerTrailer, youtubeId } from './trailer';
import { watchSyncKeyClass } from './watch-sync-keys';

function memoryStore() {
    const data: Record<string, string> = {};
    return {
        getItem: (key: string) => (key in data ? data[key] : null),
        setItem: (key: string, value: string) => {
            data[key] = value;
        },
        removeItem: (key: string) => {
            delete data[key];
        },
    };
}

const NOW = Date.UTC(2030, 0, 1, 20, 0);
const show: ProgramReminder = {
    channelId: '101',
    channelName: 'Example One',
    title: 'Evening Show',
    start: NOW + 30 * 60000,
    end: NOW + 90 * 60000,
};

describe('program reminders', () => {
    it('round-trips the sync key', () => {
        const key = reminderSyncKey(show);
        expect(key).toBe(`r:101.${Math.round(show.start / 60000)}`);
        expect(parseReminderSyncKey(key)).toEqual({
            channelId: '101',
            start: show.start,
        });
        expect(watchSyncKeyClass(key)).toBe('reminder');
    });

    it('toggles a reminder on and off', () => {
        const store = memoryStore();
        expect(toggleReminder(store, show, NOW)).toBe(true);
        expect(readReminders(store, NOW)).toHaveLength(1);
        expect(toggleReminder(store, show, NOW)).toBe(false);
        expect(readReminders(store, NOW)).toHaveLength(0);
    });

    it('fires once, five minutes before the start', () => {
        const store = memoryStore();
        toggleReminder(store, show, NOW);
        expect(takeDueReminders(store, NOW)).toHaveLength(0);
        const due = show.start - 4 * 60000;
        expect(takeDueReminders(store, due)).toHaveLength(1);
        expect(takeDueReminders(store, due + 1000)).toHaveLength(0);
    });

    it('drops reminders whose programme ended', () => {
        const store = memoryStore();
        toggleReminder(store, show, NOW);
        expect(readReminders(store, show.end + 1)).toHaveLength(0);
    });

    it('applies additions and removals from another device', () => {
        const store = memoryStore();
        const key = reminderSyncKey(show);
        applyRemoteReminders(
            store,
            [{ key, watched: true, reminder: show }],
            NOW
        );
        expect(readReminders(store, NOW)).toHaveLength(1);
        applyRemoteReminders(store, [{ key, watched: false }], NOW);
        expect(readReminders(store, NOW)).toHaveLength(0);
    });
});

describe('hidden content', () => {
    it('hides and shows categories and channels', () => {
        let hidden = withHiddenCategory(emptyHidden(), 'live', '12', true);
        hidden = withHiddenChannel(hidden, '345', true);
        expect(isHiddenCategory(hidden, 'live', '12')).toBe(true);
        expect(isHiddenCategory(hidden, 'movie', '12')).toBe(false);
        expect(isHiddenChannel(hidden, 345)).toBe(true);
        expect(hiddenSyncKeys(hidden)).toEqual(['hl:12', 'hc:345']);
        hidden = withHiddenCategory(hidden, 'live', '12', false);
        expect(isHiddenCategory(hidden, 'live', '12')).toBe(false);
    });

    it('takes over what another device changed', () => {
        const hidden = applyHiddenEntries(emptyHidden(), [
            { key: 'hv:7', watched: true },
            { key: 'hc:9', watched: true },
            { key: 'hc:9', watched: false },
            { key: 'bogus', watched: true },
        ]);
        expect(hiddenSyncKeys(hidden)).toEqual(['hv:7']);
        expect(watchSyncKeyClass('hv:7')).toBe('hidden');
    });
});

describe('trailers', () => {
    it('reads YouTube ids from ids and links', () => {
        expect(youtubeId('abcdefghijk')).toBe('abcdefghijk');
        expect(youtubeId('https://www.youtube.com/watch?v=abcdefghijk')).toBe(
            'abcdefghijk'
        );
        expect(youtubeId('https://youtu.be/abcdefghijk')).toBe('abcdefghijk');
        expect(youtubeId('not a trailer')).toBe('');
        expect(
            providerTrailer({ info: { youtube_trailer: 'abcdefghijk' } })
        ).toBe('abcdefghijk');
    });

    it('prefers an official trailer in the language', () => {
        const videos = {
            results: [
                {
                    site: 'YouTube',
                    type: 'Teaser',
                    key: 'teaser00001',
                    iso_639_1: 'tr',
                },
                {
                    site: 'YouTube',
                    type: 'Trailer',
                    key: 'trailer0001',
                    iso_639_1: 'en',
                    official: true,
                },
                {
                    site: 'YouTube',
                    type: 'Trailer',
                    key: 'trailer0002',
                    iso_639_1: 'tr',
                },
                { site: 'Vimeo', type: 'Trailer', key: 'vimeo000001' },
            ],
        };
        expect(pickTmdbTrailer(videos, 'tr')).toBe('trailer0002');
        expect(pickTmdbTrailer(videos, 'en')).toBe('trailer0001');
    });
});
