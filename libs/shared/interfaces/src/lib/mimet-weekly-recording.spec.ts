import {
    nextWeeklyRecording,
    type MimetScheduledRecording,
} from './mimet-desktop';

const at = (day: number, hour: number) =>
    new Date(2026, 0, day, hour).getTime();
const item: MimetScheduledRecording = {
    id: `list:12:${at(5, 21)}`,
    url: 'https://example.test/live/12.ts',
    channelName: 'Example',
    title: 'Example show',
    start: at(5, 21),
    end: at(5, 23),
    weekly: true,
    running: true,
};

describe('nextWeeklyRecording', () => {
    it('moves to the same hour next week', () => {
        expect(nextWeeklyRecording(item, at(5, 23))).toEqual({
            ...item,
            id: `list:12:${at(12, 21)}`,
            start: at(12, 21),
            end: at(12, 23),
            running: false,
        });
    });

    it('skips the weeks the computer was off, but not one still on air', () => {
        expect(nextWeeklyRecording(item, at(20, 10)).start).toBe(at(26, 21));
        expect(nextWeeklyRecording(item, at(19, 22)).start).toBe(at(19, 21));
    });
});
