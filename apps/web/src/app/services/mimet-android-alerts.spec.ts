import {
    reminderAddress,
    reminderChannel,
    resumeSeconds,
} from './mimet-android-alerts';

describe('Android alerts', () => {
    it('carries a reminder channel through the notification address', () => {
        const address = reminderAddress({
            channelId: '42',
            channelName: 'Örnek & Spor',
            title: 'Maç',
            start: 1,
            end: 2,
            place: 'source-1',
        });
        expect(address.startsWith('/workspace')).toBe(true);
        expect(reminderChannel(address)).toEqual({
            channelId: '42',
            channelName: 'Örnek & Spor',
            place: 'source-1',
        });
        expect(reminderChannel('/workspace/downloads')).toBeNull();
    });

    it('starts a finished download over', () => {
        expect(resumeSeconds(null)).toBe(0);
        expect(
            resumeSeconds({ positionSeconds: 600, durationSeconds: 6000 })
        ).toBe(600);
        expect(
            resumeSeconds({ positionSeconds: 5900, durationSeconds: 6000 })
        ).toBe(0);
    });
});
