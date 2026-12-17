import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    signal,
    untracked,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    DashboardSourceExpiryService,
    resolveSourceExpiryBadge,
} from '@iptvnator/workspace/dashboard/data-access';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';

const DISMISS_KEY = 'mimet:health-dismissed';

function dismissedToday(id: string): boolean {
    try {
        const value = JSON.parse(localStorage.getItem(DISMISS_KEY) ?? '{}');
        return value?.[`pc:${id}`] === new Date().toDateString();
    } catch {
        return false;
    }
}

/**
 * Mimet source health on the start screen: warns a week before the Xtream
 * subscription ends, and once it has ended. "OK" hides it until tomorrow.
 */
@Component({
    selector: 'app-mimet-source-alert',
    imports: [MatIcon, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (badge(); as b) {
            <div
                class="source-alert"
                [class.source-alert--expired]="b.kind === 'expired'"
                role="status"
                data-test-id="mimet-source-alert"
            >
                <mat-icon aria-hidden="true">warning</mat-icon>
                <p>
                    @if (b.kind === 'expired') {
                        {{ 'MIMET_HOME.HEALTH_EXPIRED' | translate }}
                    } @else {
                        {{
                            'MIMET_HOME.HEALTH_EXPIRING'
                                | translate: { days: b.daysLeft, date: date() }
                        }}
                    }
                </p>
                <button type="button" (click)="dismiss()">
                    {{ 'MIMET_HOME.HEALTH_OK' | translate }}
                </button>
            </div>
        }
    `,
    styles: `
        .source-alert {
            display: flex;
            align-items: center;
            gap: 12px;
            margin: 0 4% 18px;
            padding: 12px 16px;
            border-radius: 6px;
            border: 1px solid rgba(245, 166, 35, 0.6);
            background: rgba(245, 166, 35, 0.14);
            color: #fff;
        }
        .source-alert--expired {
            border-color: rgba(229, 9, 20, 0.6);
            background: rgba(229, 9, 20, 0.16);
        }
        .source-alert p {
            flex: 1;
            margin: 0;
        }
        .source-alert button {
            border: 0;
            border-radius: 4px;
            padding: 6px 14px;
            background: #fff;
            color: #000;
            font-weight: 600;
            cursor: pointer;
        }
    `,
})
export class MimetSourceAlertComponent {
    private readonly expiry = inject(DashboardSourceExpiryService);
    readonly source = input<PlaylistMeta | null>(null);
    private readonly hiddenFor = signal('');
    private readonly language =
        inject(TranslateService).currentLang || undefined;

    constructor() {
        effect(() => {
            const source = this.source();
            if (source) untracked(() => void this.expiry.refresh([source]));
        });
    }

    private readonly facts = computed(() => {
        const id = this.source()?._id;
        return id ? this.expiry.facts().get(id) : undefined;
    });

    readonly badge = computed(() => {
        const id = this.source()?._id;
        if (!id || this.hiddenFor() === id || dismissedToday(id)) return null;
        return resolveSourceExpiryBadge(this.facts(), Date.now());
    });

    readonly date = computed(() => {
        const seconds = this.facts()?.expiresAtSeconds;
        return seconds
            ? new Date(seconds * 1000).toLocaleDateString(this.language, {
                  day: 'numeric',
                  month: 'long',
              })
            : '';
    });

    dismiss() {
        const id = this.source()?._id;
        if (!id) return;
        try {
            const value = JSON.parse(localStorage.getItem(DISMISS_KEY) ?? '{}');
            value[`pc:${id}`] = new Date().toDateString();
            localStorage.setItem(DISMISS_KEY, JSON.stringify(value));
        } catch {
            // Shown again next time; harmless.
        }
        this.hiddenFor.set(id);
    }
}
