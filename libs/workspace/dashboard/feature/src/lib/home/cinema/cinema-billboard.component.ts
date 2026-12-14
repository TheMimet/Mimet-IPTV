import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    input,
    signal,
    untracked,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    MimetBillboardDetailsService,
    type MimetBillboardDetails,
} from '@iptvnator/workspace/dashboard/data-access';
import { DashboardHeroSlidesPresenter } from '../../rails/dashboard-hero-slides.presenter';
import type { DashboardHeroSlide } from '../../rails/dashboard-hero.utils';

export const BILLBOARD_ROTATION_MS = 12_000;

/** Index after `current`, wrapping round; 0 for an empty list. */
export function nextBillboardIndex(current: number, count: number): number {
    return count > 0 ? (current + 1) % count : 0;
}

/** The Xtream title behind a hero link (`/workspace/xtreams/:id/vod/:cat/:item`). */
export function billboardTitleRef(
    link: readonly string[] | undefined
): { playlistId: string; kind: 'movie' | 'series'; xtreamId: string } | null {
    if (!link) return null;
    const parts = link.join('/').split('/').filter(Boolean);
    const at = parts.indexOf('xtreams');
    if (at < 0 || parts.length < at + 5) return null;
    const section = parts[at + 2];
    if (section !== 'vod' && section !== 'series') return null;
    return {
        playlistId: parts[at + 1],
        kind: section === 'vod' ? 'movie' : 'series',
        xtreamId: parts[at + 4],
    };
}

/** A slide with the provider's backdrop, plot, year and genres filled in. */
export function withBillboardDetails(
    slide: DashboardHeroSlide,
    details: MimetBillboardDetails | null | undefined
): DashboardHeroSlide {
    if (!details) return slide;
    const backdrop =
        slide.backdropSource !== 'backdrop' && details.backdropUrl
            ? {
                  backdropUrl: details.backdropUrl,
                  backdropSource: 'backdrop' as const,
                  hasBackdrop: true,
              }
            : {};
    return {
        ...slide,
        ...backdrop,
        description: slide.description ?? details.plot,
        year: slide.year ?? details.year,
        genres: slide.genres.length > 0 ? slide.genres : details.genres,
    };
}

/**
 * Full-bleed Netflix-style billboard at the top of the start screen. It
 * shows the dashboard hero slides (continue watching, favourites, new
 * titles) as a wide backdrop with a slow zoom, a large title, a synopsis
 * that fades after a few seconds and the white Play / grey More info pair.
 * Slides crossfade every 12 s; hovering, focus inside or a hidden window
 * pause the rotation, and reduced motion turns it off.
 */
@Component({
    selector: 'lib-cinema-billboard',
    imports: [MatIcon, RouterLink, TranslatePipe],
    templateUrl: './cinema-billboard.component.html',
    styleUrl: './cinema-billboard.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [DashboardHeroSlidesPresenter],
    host: {
        '[class.billboard-host--empty]': 'slides().length === 0',
        '(mouseenter)': 'hovered.set(true)',
        '(mouseleave)': 'hovered.set(false)',
        '(focusin)': 'focused.set(true)',
        '(focusout)': 'focused.set(false)',
    },
})
export class CinemaBillboardComponent {
    readonly presenter = inject(DashboardHeroSlidesPresenter);
    /** Shown while the dashboard has nothing of its own to feature. */
    readonly fallbackSlides = input<readonly DashboardHeroSlide[]>([]);
    private readonly detailsService = inject(MimetBillboardDetailsService);
    private readonly details = signal<Record<string, MimetBillboardDetails>>(
        {}
    );
    private readonly failedBackdrops = signal<Record<string, true>>({});
    private readonly baseSlides = computed(() => {
        const own = this.presenter.slides();
        return own.length > 0 ? own : this.fallbackSlides();
    });
    readonly slides = computed(() => {
        const details = this.details();
        const failed = this.failedBackdrops();
        return this.baseSlides().map((slide) => {
            const found = details[slide.id];
            return found?.backdropUrl && failed[found.backdropUrl]
                ? withBillboardDetails(slide, { ...found, backdropUrl: null })
                : withBillboardDetails(slide, found);
        });
    });
    readonly loading = computed(
        () => this.presenter.loading() && this.fallbackSlides().length === 0
    );

    private readonly index = signal(0);
    readonly hovered = signal(false);
    readonly focused = signal(false);

    readonly activeIndex = computed(() =>
        Math.min(this.index(), Math.max(this.slides().length - 1, 0))
    );
    readonly active = computed(() => this.slides()[this.activeIndex()] ?? null);
    /** One-element list so the content re-enters (and re-animates) per slide. */
    readonly activeList = computed(() => {
        const slide = this.active();
        return slide ? [slide] : [];
    });

    constructor() {
        // Details of the slide on screen and the next one, so the next
        // backdrop is ready before the crossfade.
        effect(() => {
            const slides = this.baseSlides();
            const index = this.activeIndex();
            const wanted = [
                slides[index],
                slides[nextBillboardIndex(index, slides.length)],
            ];
            untracked(() => {
                for (const slide of wanted) {
                    if (slide) this.loadDetails(slide);
                }
            });
        });
        const reduced =
            typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (reduced || typeof window === 'undefined') return;
        const timer = window.setInterval(() => {
            if (
                this.hovered() ||
                this.focused() ||
                document.visibilityState === 'hidden'
            ) {
                return;
            }
            this.index.set(
                nextBillboardIndex(this.activeIndex(), this.slides().length)
            );
        }, BILLBOARD_ROTATION_MS);
        inject(DestroyRef).onDestroy(() => window.clearInterval(timer));
    }

    show(index: number): void {
        this.index.set(index);
    }

    markFailed(url: string): void {
        this.failedBackdrops.update((all) => ({ ...all, [url]: true }));
        this.presenter.markImageFailed(url);
    }

    private loadDetails(slide: DashboardHeroSlide): void {
        if (slide.contentType === 'live' || this.details()[slide.id]) return;
        const ref =
            billboardTitleRef(slide.secondaryAction?.link) ??
            billboardTitleRef(slide.primaryAction.link);
        if (!ref) return;
        void this.detailsService
            .get(ref.playlistId, ref.kind, ref.xtreamId)
            .then((details) => {
                if (details) {
                    this.details.update((all) => ({
                        ...all,
                        [slide.id]: details,
                    }));
                }
            });
    }
}
