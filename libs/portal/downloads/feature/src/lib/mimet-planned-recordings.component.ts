import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import type { MimetScheduledRecording } from '@iptvnator/shared/interfaces';

/**
 * Mimet: recordings planned from the programme guide, with a switch to
 * repeat one every week. Nothing is shown while none is planned.
 */
@Component({
    selector: 'app-mimet-planned-recordings',
    imports: [DatePipe, MatButtonModule, MatIcon, MatTooltip, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (items().length > 0) {
            <section class="planned" data-test-id="mimet-planned">
                <h2>{{ 'MIMET.RECORD.PLANNED' | translate }}</h2>
                <p>{{ 'MIMET.RECORD.PLANNED_HINT' | translate }}</p>
                <ul>
                    @for (item of items(); track item.id) {
                        <li>
                            <div class="planned__text">
                                <strong>{{
                                    item.title || item.channelName
                                }}</strong>
                                <span
                                    >{{ item.channelName }} ·
                                    {{ item.start | date: 'dd.MM HH:mm' }} -
                                    {{ item.end | date: 'HH:mm' }}
                                    @if (item.running) {
                                        ·
                                        {{ 'MIMET.RECORD.RUNNING' | translate }}
                                    }
                                </span>
                            </div>
                            <button
                                mat-button
                                type="button"
                                class="planned__weekly"
                                data-test-id="mimet-planned-weekly"
                                [class.is-on]="item.weekly"
                                [attr.aria-pressed]="!!item.weekly"
                                (click)="setWeekly(item)"
                            >
                                <mat-icon aria-hidden="true">repeat</mat-icon>
                                {{ 'MIMET.RECORD.WEEKLY' | translate }}
                            </button>
                            <button
                                mat-icon-button
                                type="button"
                                data-test-id="mimet-planned-cancel"
                                [matTooltip]="'MIMET.RECORD.CANCEL' | translate"
                                [attr.aria-label]="
                                    'MIMET.RECORD.CANCEL' | translate
                                "
                                (click)="cancel(item)"
                            >
                                <mat-icon aria-hidden="true">close</mat-icon>
                            </button>
                        </li>
                    }
                </ul>
            </section>
        }
    `,
    styles: `
        .planned {
            margin-bottom: 28px;
        }
        h2 {
            margin: 0;
            font-size: 1.15rem;
        }
        p {
            margin: 4px 0 12px;
            opacity: 0.7;
            font-size: 0.85rem;
        }
        ul {
            margin: 0;
            padding: 0;
            list-style: none;
        }
        li {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 10px 8px 10px 16px;
            margin-bottom: 6px;
            border-radius: 10px;
            background: rgba(128, 128, 128, 0.14);
        }
        .planned__text {
            display: flex;
            flex: 1;
            flex-direction: column;
            min-width: 0;
        }
        .planned__text strong {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .planned__text span {
            opacity: 0.7;
            font-size: 0.85rem;
        }
        .planned__weekly:not(.is-on) {
            opacity: 0.6;
        }
        .planned__weekly.is-on {
            background: rgba(229, 9, 20, 0.22);
        }
    `,
})
export class MimetPlannedRecordingsComponent {
    private readonly list = signal<MimetScheduledRecording[]>([]);
    readonly items = computed(() =>
        [...this.list()].sort((a, b) => a.start - b.start)
    );

    constructor() {
        void this.show(window.electron?.mimetListScheduledRecordings?.());
    }

    setWeekly(item: MimetScheduledRecording): void {
        void this.show(
            window.electron?.mimetSetWeeklyRecording?.(item.id, !item.weekly)
        );
    }

    cancel(item: MimetScheduledRecording): void {
        void this.show(window.electron?.mimetCancelRecording?.(item.id));
    }

    private async show(
        answer: Promise<MimetScheduledRecording[]> | undefined
    ): Promise<void> {
        try {
            const list = await answer;
            if (list) this.list.set(list);
        } catch {
            // The list stays as it was.
        }
    }
}
