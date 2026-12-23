import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    signal,
} from '@angular/core';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    MimetTmdbTitlesService,
    type FollowedSeries,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    calendarDate,
    calendarRows,
    type CalendarRow,
} from '@iptvnator/shared/interfaces';
import type { MimetToolData } from './mimet-tools.component';

/** Mimet "Dizi takvimi": when the followed series' next episodes air. */
@Component({
    selector: 'app-mimet-calendar',
    imports: [MatDialogModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './mimet-tool-dialog.scss',
    template: `
        <h2 mat-dialog-title>{{ 'MIMET_HOME.CALENDAR' | translate }}</h2>
        <mat-dialog-content>
            <p class="tool-note" role="status">
                {{
                    note()
                        | translate
                            : { done: rows().length, total: series.length }
                }}
            </p>
            @for (row of lists().coming; track row.item.id) {
                <button
                    type="button"
                    class="tool-row"
                    data-test-id="mimet-calendar-row"
                    (click)="open(row.item)"
                >
                    <span class="tool-row__text">
                        <strong>{{ row.item.name }}</strong>
                        <small>
                            {{
                                'MIMET_HOME.CALENDAR_EPISODE'
                                    | translate: row.next
                            }}
                            @if (row.next?.name) {
                                · {{ row.next?.name }}
                            }
                        </small>
                    </span>
                    <span class="tool-row__side">
                        {{ date(row) }}
                    </span>
                </button>
            }
            @if (!busy() && lists().waiting.length > 0) {
                <h3>{{ 'MIMET_HOME.CALENDAR_WAITING' | translate }}</h3>
                @for (row of lists().waiting; track row.item.id) {
                    <button
                        type="button"
                        class="tool-row"
                        (click)="open(row.item)"
                    >
                        <span class="tool-row__text">
                            <strong>{{ row.item.name }}</strong>
                        </span>
                    </button>
                }
            }
        </mat-dialog-content>
        <mat-dialog-actions align="end">
            <button type="button" class="tool-button" mat-dialog-close>
                {{ 'MIMET_HOME.CLOSE' | translate }}
            </button>
        </mat-dialog-actions>
    `,
})
export class MimetCalendarComponent {
    private readonly tmdb = inject(MimetTmdbTitlesService);
    private readonly router = inject(Router);
    private readonly dialog = inject(MatDialogRef);
    private readonly data = inject<MimetToolData>(MAT_DIALOG_DATA);
    private readonly now = Date.now();
    private closed = false;

    readonly series = this.data.series;
    readonly rows = signal<CalendarRow<FollowedSeries>[]>([]);
    readonly busy = signal(true);
    private readonly failed = signal(false);
    readonly lists = computed(() => calendarRows(this.rows(), this.now));
    readonly note = computed(() => {
        const key = !this.tmdb.enabled
            ? 'NO_KEY'
            : this.series.length === 0
              ? 'EMPTY'
              : this.busy()
                ? 'READING'
                : this.failed()
                  ? 'FAILED'
                  : 'NOTE';
        return `MIMET_HOME.CALENDAR_${key}`;
    });

    constructor() {
        inject(DestroyRef).onDestroy(() => (this.closed = true));
        if (this.tmdb.enabled) void this.load();
    }

    private async load(): Promise<void> {
        for (const item of this.series) {
            try {
                const facts = await this.tmdb.calendar(
                    this.data.playlistId,
                    item
                );
                this.rows.update((rows) => [...rows, { item, ...facts }]);
            } catch {
                // The others may still answer.
            }
            if (this.closed) return;
        }
        this.failed.set(this.series.length > 0 && this.rows().length === 0);
        this.busy.set(false);
    }

    date(row: CalendarRow<FollowedSeries>): string {
        return row.next
            ? calendarDate(row.next.date, this.now, this.tmdb.appLanguage)
            : '';
    }

    open(series: FollowedSeries): void {
        this.dialog.close();
        void this.router.navigateByUrl(series.open);
    }
}
