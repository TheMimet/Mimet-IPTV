import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MimetRemoteLinkService, PlaylistsService } from '@iptvnator/services';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { MimetRemoteComponent } from './mimet-remote.component';

describe('TV remote: search by voice', () => {
    const send = jest.fn().mockResolvedValue(true);
    let asked: unknown[][];

    beforeEach(() => {
        send.mockClear();
        asked = [];
        Object.assign(window, {
            TvShell: {
                postMessage: (message: string) =>
                    asked.push(JSON.parse(message)),
            },
        });
        TestBed.configureTestingModule({
            imports: [MimetRemoteComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: MimetRemoteLinkService,
                    useValue: {
                        status: signal('online'),
                        state: signal(null),
                        stateAt: signal(0),
                        connect: () => Promise.resolve(),
                        disconnect: () => undefined,
                        send,
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists: () => of([]) },
                },
                { provide: XTREAM_DATA_SOURCE, useValue: {} },
            ],
        });
    });
    afterEach(() => {
        delete (window as { TvShell?: unknown }).TvShell;
    });

    async function say(detail: { text: string; error: string }) {
        const fixture = TestBed.createComponent(MimetRemoteComponent);
        // jsdom runs on "localhost", which is not the Android app's page.
        Object.assign(fixture.componentInstance, { android: true });
        fixture.detectChanges();
        const page = fixture.nativeElement as HTMLElement;
        page.querySelector<HTMLElement>(
            '[data-test-id="remote-voice"]'
        )?.click();
        expect(asked.map(([name]) => name)).toContain('mimet.voice');
        window.dispatchEvent(
            new CustomEvent('iptvnator:android-voice', { detail })
        );
        await fixture.whenStable();
        fixture.detectChanges();
        return page;
    }

    it('sends what was heard to the TV, films or series as spoken', async () => {
        await say({ text: 'Dağ Yolu dizisi', error: '' });
        expect(send).toHaveBeenCalledWith({
            c: 'search',
            q: 'Dağ Yolu',
            kind: 'series',
        });
    });

    it('explains a failure and sends nothing', async () => {
        const page = await say({ text: '', error: 'unavailable' });
        expect(send).not.toHaveBeenCalled();
        expect(page.querySelector('[role="alert"]')?.textContent).toContain(
            'MIMET_REMOTE.VOICE_UNAVAILABLE'
        );
    });

    it('stays quiet when the speech screen was closed', async () => {
        const page = await say({ text: '', error: 'cancelled' });
        expect(send).not.toHaveBeenCalled();
        expect(page.querySelector('[role="alert"]')).toBeNull();
    });
});
