jest.mock('electron', () => ({ app: { getPath: () => '/tmp/none' } }));
jest.mock('../database/connection', () => ({ getDatabase: jest.fn() }));
jest.mock('../events/database/recording-broadcast', () => ({
    broadcastRecordingsUpdate: jest.fn(),
}));
jest.mock('node:fs', () => ({
    ...jest.requireActual('node:fs'),
    readFileSync: () => '[]',
    writeFileSync: jest.fn(),
}));
import { MimetScheduledRecordings } from './mimet-scheduled-recordings';

describe('scheduled recordings on a one-connection account', () => {
    let recordings: MimetScheduledRecordings;
    let begin: jest.Mock;
    const item = {
        id: 's1:7:1',
        url: 'http://panel.test/live/7.ts',
        channelName: 'Örnek',
        title: 'Maç',
        start: Date.now() - 1000,
        end: Date.now() + 3_600_000,
    };

    beforeEach(() => {
        jest.useFakeTimers();
        recordings = new MimetScheduledRecordings();
        begin = jest.fn();
        Object.assign(recordings, { begin });
    });
    afterEach(() => {
        recordings.shutdown();
        jest.useRealTimers();
    });

    it('starts at once without a window', () => {
        recordings.add(item);
        expect(begin).toHaveBeenCalledTimes(1);
    });

    it('waits for the answer and asks again after a no', () => {
        recordings.ask = jest.fn(() => true);
        recordings.add(item);
        expect(begin).not.toHaveBeenCalled();
        recordings.answer(item.id, false);
        jest.advanceTimersByTime(20_000);
        expect(recordings.ask).toHaveBeenCalledTimes(2);
        expect(begin).not.toHaveBeenCalled();
        recordings.answer(item.id, true);
        expect(begin).toHaveBeenCalledTimes(1);
    });

    it('starts when the window never answers', () => {
        recordings.ask = jest.fn(() => true);
        recordings.add(item);
        jest.advanceTimersByTime(40_000);
        expect(begin).toHaveBeenCalledTimes(1);
    });
});
