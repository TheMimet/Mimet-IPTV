import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { LazySnackBar } from '@iptvnator/services';
import {
    nextSeason,
    seasonWish,
    wishLabel,
} from '@iptvnator/shared/interfaces';
import { DetailActionButtonComponent } from '@iptvnator/ui/components';
import { injectWishToggle } from '@iptvnator/ui/shared-portals';

/** Mimet: tell the viewer when the source gets the series' next season. */
@Component({
    selector: 'app-mimet-season-wish',
    imports: [DetailActionButtonComponent, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (wish()) {
            <app-detail-action-button
                variant="secondary"
                [icon]="
                    state.awaited()
                        ? 'notifications_active'
                        : 'notification_add'
                "
                [label]="
                    (state.awaited()
                        ? 'MIMET_HOME.WISHES_SEASON_ON'
                        : 'MIMET_HOME.WISHES_SEASON'
                    ) | translate: { season: season() }
                "
                testId="series-season-wish"
                (pressed)="toggle()"
            />
        }
    `,
})
export class MimetSeasonWishComponent {
    readonly seriesId = input.required<number | string>();
    readonly title = input<string | undefined>('');
    readonly poster = input<string | undefined>();
    /** The source's episodes by season number. */
    readonly episodes = input<object | null | undefined>();

    readonly season = computed(() =>
        nextSeason(
            Object.keys(this.episodes() ?? {})
                .map(Number)
                .filter((season) => season > 0)
        )
    );
    /** Nothing to wait for while the source lists no season at all. */
    readonly wish = computed(() =>
        this.season() > 1
            ? seasonWish(
                  String(this.seriesId()),
                  this.title() ?? '',
                  this.season(),
                  this.poster(),
                  Date.now()
              )
            : null
    );
    readonly state = injectWishToggle(this.wish);
    private readonly snack = inject(LazySnackBar);
    private readonly translate = inject(TranslateService);

    toggle(): void {
        this.state.toggle();
        const wish = this.wish();
        // A phone shows only the button's icon: say what it did.
        if (wish && this.state.awaited())
            void this.snack.open(
                this.translate.instant('MIMET_HOME.WISHES_ADDED', {
                    title: wishLabel(wish),
                }),
                undefined,
                { duration: 5000 }
            );
    }
}
