import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import {
    EmbeddedMpvSession,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { PlayerUpNextItem } from '../player-controls/player-controls.model';
import { EmbeddedMpvOverlayVisibilityService } from './embedded-mpv-overlay-visibility.service';
import { EmbeddedMpvPlayerComponent } from './embedded-mpv-player.component';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';

/**
 * The native-view MPV surface paints above the DOM, so the Mimet intro skip
 * and next-episode buttons must never sit over the video: they live in the
 * controls strip below it.
 */
@Component({
    imports: [EmbeddedMpvPlayerComponent],
    template: `
        <app-embedded-mpv-player
            [playback]="playback"
            [seriesNavigation]="seriesNavigation()"
            [upNext]="upNext()"
            (nextEpisodeRequested)="nextCount = nextCount + 1"
        />
    `,
})
class MimetExtrasHostComponent {
    playback: ResolvedPortalPlayback = {
        streamUrl: 'https://example.test/series/1002.mkv',
        title: 'Episode 8',
        contentInfo: {
            playlistId: 'playlist-1',
            contentXtreamId: 1002,
            contentType: 'episode',
        },
    };
    readonly seriesNavigation = signal({
        canPrevious: true,
        canNext: true,
        autoplayEnabled: true,
    });
    readonly upNext = signal<PlayerUpNextItem | null>(null);
    nextCount = 0;
}

describe('EmbeddedMpvPlayerComponent Mimet intro / next-episode buttons', () => {
    let fixture: ComponentFixture<MimetExtrasHostComponent>;
    let controller: EmbeddedMpvSessionController;

    const setSession = (overrides: Partial<EmbeddedMpvSession>) => {
        controller.session.set({
            id: 'session-1',
            title: 'Episode 8',
            streamUrl: 'https://example.test/series/1002.mkv',
            status: 'playing',
            positionSeconds: 0,
            durationSeconds: 2852,
            volume: 1,
            audioTracks: [],
            selectedAudioTrackId: null,
            subtitleTracks: [],
            selectedSubtitleTrackId: null,
            playbackSpeed: 1,
            aspectOverride: 'no',
            recording: { active: false },
            startedAt: '2026-12-15T12:00:00Z',
            updatedAt: '2026-12-15T12:00:00Z',
            ...overrides,
        });
        fixture.detectChanges();
    };

    const query = (testId: string) =>
        fixture.debugElement.query(By.css(`[data-test-id="${testId}"]`));

    const expectOutsideVideo = (testId: string) => {
        const button = query(testId);
        expect(button).not.toBeNull();
        const element = button.nativeElement as HTMLElement;
        expect(element.closest('.embedded-mpv-player__viewport')).toBeNull();
        expect(
            element.closest(
                '.mimet-strip-action, .embedded-mpv-player__actions'
            )
        ).not.toBeNull();
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [MimetExtrasHostComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: EmbeddedMpvOverlayVisibilityService,
                    useValue: { overlayActive: signal(false) },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(MimetExtrasHostComponent);
        fixture.detectChanges();
        controller = fixture.debugElement
            .query(By.directive(EmbeddedMpvPlayerComponent))
            .injector.get(EmbeddedMpvSessionController);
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
            },
        });
    });

    afterEach(() => fixture.destroy());

    it('shows the next-episode button below the video near the end', () => {
        setSession({ positionSeconds: 2769 });

        expectOutsideVideo('mimet-next-episode');
        query('mimet-next-episode').nativeElement.click();
        expect(fixture.componentInstance.nextCount).toBe(1);
    });

    it('shows the skip-intro button below the video at the start', () => {
        setSession({ positionSeconds: 30 });

        expectOutsideVideo('mimet-skip-intro');
        expect(query('mimet-next-episode')).toBeNull();
    });

    it("offers the next season's first episode at a season's last episode", () => {
        fixture.componentInstance.seriesNavigation.set({
            canPrevious: true,
            canNext: false,
            autoplayEnabled: true,
        });
        setSession({ positionSeconds: 2769 });
        expect(query('mimet-next-episode')).toBeNull();

        fixture.componentInstance.upNext.set({
            label: 'S02E01',
            title: 'Pilot',
            thumbnailUrl: null,
            progressPercent: null,
            showCountdown: true,
        });
        fixture.detectChanges();

        expectOutsideVideo('mimet-next-episode');
        query('mimet-next-episode').nativeElement.click();
        expect(fixture.componentInstance.nextCount).toBe(1);
    });

    it('keeps the buttons away from the middle of an episode', () => {
        setSession({ positionSeconds: 1200 });

        expect(query('mimet-next-episode')).toBeNull();
        expect(query('mimet-skip-intro')).toBeNull();
    });
});
