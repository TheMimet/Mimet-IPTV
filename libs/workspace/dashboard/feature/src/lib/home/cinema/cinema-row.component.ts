import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    input,
    signal,
    viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    cinemaCardHue,
    cinemaCardInitials,
    type CinemaCard,
    type CinemaCardTarget,
} from './cinema-card.model';

/** Where a hovered card grows from, so the edge cards stay on screen. */
export type CinemaCardOrigin = 'left' | 'center' | 'right';

/** Page count and the page shown, from the slider's scroll geometry. */
export function cinemaRowPages(
    scrollLeft: number,
    clientWidth: number,
    scrollWidth: number
): { count: number; index: number } {
    if (clientWidth <= 0 || scrollWidth <= clientWidth + 1) {
        return { count: 1, index: 0 };
    }
    const count = Math.ceil(scrollWidth / clientWidth - 0.01);
    const atEnd = scrollLeft + clientWidth >= scrollWidth - 2;
    const index = atEnd ? count - 1 : Math.round(scrollLeft / clientWidth);
    return { count, index: Math.min(index, count - 1) };
}

/** A card touching the slider's left or right edge grows inwards. */
export function cinemaCardOrigin(
    card: Pick<DOMRect, 'left' | 'right'>,
    slider: Pick<DOMRect, 'left' | 'right'>
): CinemaCardOrigin {
    const width = card.right - card.left;
    if (card.left - slider.left < width * 0.5) return 'left';
    if (slider.right - card.right < width * 0.5) return 'right';
    return 'center';
}

/**
 * Netflix-style horizontal row: a title, page markers, a native scroller
 * paged by edge arrows, and posters that grow into an info card on hover.
 * `variant="top10"` puts a large outlined rank number before each poster.
 */
@Component({
    selector: 'lib-cinema-row',
    imports: [MatIcon, TranslatePipe],
    templateUrl: './cinema-row.component.html',
    styleUrl: './cinema-row.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'cinema-row',
        '[class.cinema-row--top10]': "variant() === 'top10'",
        '[class.cinema-row--wide]': "variant() === 'wide'",
    },
})
export class CinemaRowComponent {
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);
    private readonly slider =
        viewChild.required<ElementRef<HTMLElement>>('slider');

    readonly label = input.required<string>();
    readonly cards = input.required<readonly CinemaCard[]>();
    readonly variant = input<'poster' | 'top10' | 'wide'>('poster');
    readonly seeAll = input<CinemaCardTarget | null>(null);
    readonly testId = input<string | null>(null);

    readonly pageCount = signal(1);
    readonly pageIndex = signal(0);
    readonly pages = computed(() =>
        Array.from({ length: this.pageCount() }, (_, index) => index)
    );
    readonly origins = signal<Record<string, CinemaCardOrigin>>({});
    readonly failed = signal<Record<string, true>>({});

    constructor() {
        afterNextRender(() => {
            const element = this.slider().nativeElement;
            const update = () => this.measure();
            const observer = new ResizeObserver(update);
            observer.observe(element);
            element.addEventListener('scroll', update, { passive: true });
            update();
            this.destroyRef.onDestroy(() => {
                observer.disconnect();
                element.removeEventListener('scroll', update);
            });
        });
    }

    hue(card: CinemaCard): number {
        return cinemaCardHue(card.title);
    }

    initials(card: CinemaCard): string {
        return cinemaCardInitials(card.title);
    }

    page(direction: -1 | 1): void {
        const element = this.slider().nativeElement;
        const maxLeft = element.scrollWidth - element.clientWidth;
        let target = element.scrollLeft + direction * element.clientWidth;
        // Netflix wraps round at the ends.
        if (direction === 1 && element.scrollLeft >= maxLeft - 2) target = 0;
        if (direction === -1 && element.scrollLeft <= 2) target = maxLeft;
        element.scrollTo({ left: target, behavior: 'smooth' });
    }

    goToPage(index: number): void {
        const element = this.slider().nativeElement;
        element.scrollTo({
            left: index * element.clientWidth,
            behavior: 'smooth',
        });
    }

    onCardEnter(card: CinemaCard, event: Event): void {
        const target = event.currentTarget as HTMLElement | null;
        if (!target) return;
        const origin = cinemaCardOrigin(
            target.getBoundingClientRect(),
            this.slider().nativeElement.getBoundingClientRect()
        );
        if (this.origins()[card.id] !== origin) {
            this.origins.update((all) => ({ ...all, [card.id]: origin }));
        }
    }

    markFailed(card: CinemaCard): void {
        this.failed.update((all) => ({ ...all, [card.id]: true }));
    }

    open(card: CinemaCard): void {
        this.navigate(card);
    }

    play(card: CinemaCard, event: Event): void {
        event.stopPropagation();
        this.navigate({
            link: card.playLink ?? card.link,
            state: card.playLink ? card.playState : card.state,
            queryParams: card.playLink ? undefined : card.queryParams,
        });
    }

    openSeeAll(): void {
        const target = this.seeAll();
        if (target) this.navigate(target);
    }

    private navigate(target: CinemaCardTarget): void {
        void this.router.navigate(target.link, {
            state: target.state,
            queryParams: target.queryParams,
        });
    }

    private measure(): void {
        const element = this.slider().nativeElement;
        const { count, index } = cinemaRowPages(
            element.scrollLeft,
            element.clientWidth,
            element.scrollWidth
        );
        if (count !== this.pageCount()) this.pageCount.set(count);
        if (index !== this.pageIndex()) this.pageIndex.set(index);
    }
}
