import type { TranslateService } from '@ngx-translate/core';
import {
    embeddedMpvErrorText,
    embeddedMpvReconnectText,
} from './embedded-mpv-status-text';

describe('embedded MPV status text', () => {
    const translate = {
        instant: (key: string) => key.split('.').pop(),
    } as unknown as TranslateService;
    const pending = { attempt: 1, maxAttempts: 4, nextAttemptAt: '' };

    it('explains a refused address instead of showing the mpv text', () => {
        expect(embeddedMpvErrorText('loading failed', translate)).toBe(
            'OPEN_FAILED'
        );
        expect(embeddedMpvErrorText('no audio or video', translate)).toBe(
            'no audio or video'
        );
        expect(embeddedMpvErrorText(undefined, translate)).toBe(
            'PLAYBACK_FAILED'
        );
    });

    it('tells a first start from a lost connection', () => {
        expect(
            embeddedMpvReconnectText({ ...pending, opening: true }, translate)
        ).toBe('OPENING_RETRY');
        expect(embeddedMpvReconnectText(pending, translate)).toBe(
            'RECONNECTING'
        );
    });
});
