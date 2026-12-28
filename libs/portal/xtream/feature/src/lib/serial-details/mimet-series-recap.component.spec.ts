import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    TmdbApiService,
    TmdbCacheService,
    TmdbRuntimeService,
} from '@iptvnator/services';
import type { SeriesQuickStartAction } from '@iptvnator/portal/shared/util';
import { MimetSeriesRecapComponent } from './mimet-series-recap.component';

const DAY = 86_400_000;
const action = (kind: string, season: number, episode: number) =>
    ({
        kind,
        episode: { season, episode_num: episode },
    }) as unknown as SeriesQuickStartAction;
const watched = (daysAgo: number) =>
    new Map([
        [1, { updatedAt: new Date(Date.now() - daysAgo * DAY).toISOString() }],
    ]);

describe('MimetSeriesRecapComponent', () => {
    let getSeasonDetails: jest.Mock;

    function create(inputs: Record<string, unknown>) {
        getSeasonDetails = jest.fn(async () => ({
            episodes: [1, 2, 3, 4, 5].map((n) => ({
                episode_number: n,
                name: `Bölüm ${n}`,
                overview: `Özet ${n}`,
            })),
        }));
        TestBed.configureTestingModule({
            imports: [MimetSeriesRecapComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => true,
                        apiKey: () => 'k',
                        appLanguage: () => 'tr',
                        language: () => 'tr-TR',
                    },
                },
                { provide: TmdbApiService, useValue: { getSeasonDetails } },
                {
                    provide: TmdbCacheService,
                    useValue: {
                        get: async () => null,
                        set: async () => undefined,
                        isFresh: () => false,
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(MimetSeriesRecapComponent);
        fixture.componentRef.setInput('tmdbId', 7);
        for (const [name, value] of Object.entries(inputs))
            fixture.componentRef.setInput(name, value);
        return fixture;
    }

    it('opens by itself after a long break, without later episodes', async () => {
        const fixture = create({
            next: action('resume', 1, 4),
            positions: watched(30),
        });
        await fixture.whenStable();
        await new Promise((done) => setTimeout(done));
        fixture.detectChanges();
        const text = fixture.nativeElement.textContent;
        expect(text).toContain('Özet 3');
        expect(text).not.toContain('Özet 4');
        expect(text).not.toContain('Özet 5');
    });

    it('stays closed and asks nothing after a short break', async () => {
        const fixture = create({
            next: action('play-next', 1, 4),
            positions: watched(2),
        });
        await fixture.whenStable();
        expect(fixture.componentInstance.open()).toBe(false);
        expect(getSeasonDetails).not.toHaveBeenCalled();
        fixture.componentInstance.toggle();
        await fixture.whenStable();
        expect(getSeasonDetails).toHaveBeenCalled();
    });

    it('is absent before the first episode, and includes the last one when all are watched', () => {
        const fixture = create({ next: action('play-first', 1, 1) });
        expect(fixture.componentInstance.point()).toBeNull();
        fixture.componentRef.setInput('next', action('completed', 1, 5));
        expect(fixture.componentInstance.point()?.episode).toBe(6);
    });
});
