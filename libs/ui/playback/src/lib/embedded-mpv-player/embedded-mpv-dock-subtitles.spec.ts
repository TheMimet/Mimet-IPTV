import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';
import { EmbeddedMpvOverlayVisibilityService } from './embedded-mpv-overlay-visibility.service';
import { EmbeddedMpvPlayerComponent } from './embedded-mpv-player.component';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';

const SESSION: EmbeddedMpvSession = {
    id: 'session-1',
    title: 'Movie',
    streamUrl: 'https://example.test/movie/42.mp4',
    status: 'playing',
    positionSeconds: 30,
    durationSeconds: 120,
    volume: 1,
    audioTracks: [],
    selectedAudioTrackId: null,
    subtitleTracks: [],
    selectedSubtitleTrackId: null,
    playbackSpeed: 1,
    aspectOverride: 'no',
    recording: { active: false },
    startedAt: '2026-07-19T12:00:00Z',
    updatedAt: '2026-07-19T12:00:00Z',
};
const ITEMS = [
    { id: '7', name: 'Example.Film.2026', language: 'tr', downloads: 9 },
    { id: '8', name: 'Example.Film.WEB', language: 'en', downloads: 5 },
];

describe('subtitle tools in the native-view dock', () => {
    let fixture: ComponentFixture<EmbeddedMpvPlayerComponent>;
    let controller: EmbeddedMpvSessionController;
    const addText = jest.fn();
    const sync = jest.fn();
    const originalFetch = globalThis.fetch;
    const originalElectron = window.electron;
    let fetchMock: jest.Mock;

    const chip = (id: string) =>
        fixture.debugElement.query(By.css(`[data-chip="${id}"]`))
            ?.nativeElement as HTMLButtonElement | undefined;
    const settle = async () => {
        for (let i = 0; i < 6; i++) await Promise.resolve();
        fixture.detectChanges();
        await Promise.resolve();
    };
    const press = async (id: string) => {
        const button = chip(id);
        if (!button) throw new Error(`no chip ${id}`);
        button.click();
        await settle();
    };
    const status = () =>
        fixture.debugElement
            .query(By.css('[data-test-id="embedded-mpv-dock-panel-status"]'))
            ?.nativeElement.textContent.trim();
    const openPanel = () => {
        fixture.debugElement
            .query(By.css('[data-embedded-mpv-menu-button="subtitle"]'))
            .nativeElement.click();
        fixture.detectChanges();
    };
    const goBack = () => {
        fixture.debugElement
            .query(By.css('[data-test-id="embedded-mpv-dock-panel-back"]'))
            .nativeElement.click();
        fixture.detectChanges();
    };

    beforeEach(async () => {
        addText.mockReset().mockResolvedValue(undefined);
        sync.mockReset();
        fetchMock = jest.fn(async (url: string) => ({
            ok: true,
            status: 200,
            json: async () => ({ items: ITEMS }),
            text: async () => (url.includes('file=') ? 'SRT' : ''),
        }));
        globalThis.fetch = fetchMock as never;
        await TestBed.configureTestingModule({
            imports: [EmbeddedMpvPlayerComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: EmbeddedMpvOverlayVisibilityService,
                    useValue: { overlayActive: signal(false) },
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(EmbeddedMpvPlayerComponent);
        fixture.componentRef.setInput('playback', {
            streamUrl: SESSION.streamUrl,
            title: 'Example Film [TR SUB][4K]',
            contentInfo: {
                playlistId: 'p',
                contentXtreamId: 42,
                contentType: 'vod',
            },
        });
        fixture.detectChanges();
        controller = fixture.debugElement.injector.get(
            EmbeddedMpvSessionController
        );
        jest.spyOn(controller, 'sessionId').mockReturnValue('session-1');
        controller.support.set({
            supported: true,
            platform: 'win32',
            engine: 'native',
            capabilities: {
                subtitles: true,
                playbackSpeed: true,
                aspectOverride: true,
                screenshot: false,
                recording: false,
                externalSubtitles: true,
                subtitleDelay: true,
                subtitleStyle: true,
                subtitleSync: true,
            },
        });
        controller.session.set(SESSION);
        fixture.detectChanges();
        // After the view is up, so no real session starts.
        window.electron = {
            addEmbeddedMpvSubtitleText: addText,
            mimetSubtitleSync: sync,
        } as never;
    });

    afterEach(() => {
        fixture.destroy();
        globalThis.fetch = originalFetch;
        window.electron = originalElectron;
    });

    it('finds and loads a subtitle for a film that has none', async () => {
        openPanel();
        await press('search');
        expect(fetchMock.mock.calls[0][0]).toContain('q=Example%20Film&');
        expect(chip('os-7')?.textContent).toContain('TR · Example.Film.2026');

        await press('os-7');
        expect(addText).toHaveBeenCalledWith(
            'session-1',
            'SRT',
            'Example.Film.2026'
        );
        expect(status()).toBe('MIMET_PLAYER.DOCK_LOADED');
        expect(chip('os-7')?.getAttribute('aria-checked')).toBe('true');

        // The back arrow leads to the tracks, then out of the panel.
        goBack();
        expect(chip('search')).toBeDefined();
        await press('search');
        expect(
            fetchMock.mock.calls.filter(([url]) => url.includes('q='))
        ).toHaveLength(1);
        goBack();
        goBack();
        expect(chip('search')).toBeUndefined();
    });

    it('says so when the player does not take the subtitle', async () => {
        addText.mockRejectedValue(new Error('gone'));
        openPanel();
        await press('search');
        await press('os-7');
        expect(status()).toBe('MIMET_PLAYER.SUBTITLE_FAILED');
        expect(chip('os-7')?.getAttribute('aria-checked')).toBe('false');
    });

    it('tells a used-up daily quota apart', async () => {
        openPanel();
        await press('search');
        fetchMock.mockResolvedValue({ ok: false, status: 429 });
        await press('os-8');
        expect(status()).toBe('MIMET_PLAYER.SUBTITLE_QUOTA');
    });

    it('shifts the timing and matches an added subtitle to the sound', async () => {
        const setDelay = jest
            .spyOn(controller, 'setSubtitleDelay')
            .mockResolvedValue(undefined as never);
        const setStyle = jest
            .spyOn(controller, 'setSubtitleStyle')
            .mockResolvedValue(undefined as never);
        openPanel();
        await press('search');
        await press('os-7');
        controller.session.set({
            ...SESSION,
            subtitleTracks: [{ id: 3, language: 'tur', selected: true }],
            selectedSubtitleTrackId: 3,
        });
        fixture.detectChanges();
        setDelay.mockClear();
        await press('timing');
        await press('later');
        await press('later');
        expect(setDelay).toHaveBeenLastCalledWith(1);
        await press('reset');
        expect(setDelay).toHaveBeenLastCalledWith(0);
        await press('size');
        expect(setStyle).toHaveBeenLastCalledWith(
            expect.objectContaining({ sizePercent: 125 })
        );

        let finish: (value: unknown) => void = () => undefined;
        sync.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        await press('sync');
        expect(status()).toBe('MIMET_PLAYER.DOCK_SYNC_LISTENING');
        finish({ status: 'done', delaySeconds: 2 });
        await settle();
        expect(status()).toBe('MIMET_PLAYER.SUBTITLE_SYNC_DONE');
    });
});
