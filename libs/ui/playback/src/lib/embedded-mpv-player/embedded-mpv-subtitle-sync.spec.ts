import { signal } from '@angular/core';
import type { MimetSubtitleSyncResult } from '@iptvnator/shared/interfaces';
import type { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';
import { EmbeddedMpvSubtitleSettings } from './embedded-mpv-subtitle-settings';

describe('automatic subtitle timing', () => {
    const electron = window.electron;
    let answer: (result: MimetSubtitleSyncResult) => void;
    let calls: [string, boolean][];
    const sessionId = signal<string | null>('one');
    let settings: EmbeddedMpvSubtitleSettings;

    beforeEach(async () => {
        calls = [];
        sessionId.set('one');
        window.electron = {
            mimetSubtitleSync: (id: string, on: boolean) => {
                calls.push([id, on]);
                return on
                    ? new Promise((resolve) => (answer = resolve))
                    : Promise.resolve({ status: 'stopped' });
            },
        } as unknown as typeof window.electron;
        settings = new EmbeddedMpvSubtitleSettings({
            sessionId,
            addExternalSubtitle: async () => true,
            setSubtitleDelay: async () => undefined,
            setSubtitleStyle: async () => undefined,
        } as unknown as EmbeddedMpvSessionController);
        settings.syncSession('one');
    });
    afterEach(() => (window.electron = electron));

    it('is offered once the user added a file and shows the delay it found', async () => {
        await settings.toggleSync();
        expect(calls).toEqual([]);
        settings.addExternalSubtitle();
        await Promise.resolve();
        expect(settings.sync()).toBe('ready');
        const running = settings.toggleSync();
        expect(settings.sync()).toBe('listening');
        answer({ status: 'done', delaySeconds: -2.4 });
        await running;
        expect(settings.sync()).toBe('done');
        expect(settings.delaySeconds()).toBe(-2.4);
    });

    it('stops on a second press', async () => {
        settings.sync.set('ready');
        const running = settings.toggleSync();
        await settings.toggleSync();
        answer({ status: 'stopped' });
        await running;
        expect(calls).toEqual([
            ['one', true],
            ['one', false],
        ]);
        expect(settings.sync()).toBe('ready');
    });

    it('ignores an answer for a film that is gone', async () => {
        settings.sync.set('ready');
        const running = settings.toggleSync();
        sessionId.set('two');
        settings.syncSession('two');
        answer({ status: 'done', delaySeconds: 5 });
        await running;
        expect(settings.sync()).toBeUndefined();
        expect(settings.delaySeconds()).toBe(0);
    });
});
