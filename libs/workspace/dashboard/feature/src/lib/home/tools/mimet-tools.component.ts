import {
    ChangeDetectionStrategy,
    Component,
    inject,
    input,
    type Type,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import type { FollowedSeries } from '@iptvnator/workspace/dashboard/data-access';

/** What every tool dialog is opened with. */
export interface MimetToolData {
    readonly playlistId: string;
    readonly series: readonly FollowedSeries[];
}

interface Tool {
    readonly key: string;
    readonly icon: string;
    readonly load: () => Promise<Type<unknown>>;
}

/** Mimet: the start screen's buttons that open a tool in a dialog. */
@Component({
    selector: 'app-mimet-tools',
    imports: [MatIcon, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @for (tool of tools; track tool.key) {
            <button
                type="button"
                class="tool"
                [attr.data-test-id]="'mimet-tool-' + tool.key.toLowerCase()"
                (click)="open(tool)"
            >
                <mat-icon aria-hidden="true">{{ tool.icon }}</mat-icon>
                {{ 'MIMET_HOME.' + tool.key | translate }}
            </button>
        }
    `,
    styles: `
        :host {
            position: relative;
            z-index: 3;
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            padding: 0 var(--cinema-edge) 22px;
        }
        .tool {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            min-height: 40px;
            padding: 0 16px 0 12px;
            border: 0;
            border-radius: 4px;
            background: rgba(70, 70, 70, 0.85);
            color: #fff;
            font: inherit;
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
        }
        .tool:hover {
            background: rgba(100, 100, 100, 0.9);
        }
        .tool:focus-visible {
            outline: 2px solid #fff;
            outline-offset: 2px;
        }
        .tool mat-icon {
            width: 20px;
            height: 20px;
            font-size: 20px;
        }
        @media (max-width: 900px) {
            :host {
                flex-wrap: nowrap;
                gap: 8px;
                overflow-x: auto;
                scrollbar-width: none;
                padding-top: 4px;
                padding-bottom: 14px;
            }
            .tool {
                flex: none;
                font-size: 13px;
            }
        }
    `,
})
export class MimetToolsComponent {
    private readonly dialog = inject(MatDialog);
    readonly playlistId = input.required<string>();
    readonly series = input.required<readonly FollowedSeries[]>();

    readonly tools: readonly Tool[] = [
        {
            key: 'PICK',
            icon: 'casino',
            load: () =>
                import('./mimet-pick.component').then(
                    (m) => m.MimetPickComponent
                ),
        },
        {
            key: 'MATCHES',
            icon: 'sports_soccer',
            load: () =>
                import('./mimet-matches.component').then(
                    (m) => m.MimetMatchesComponent
                ),
        },
        {
            key: 'CALENDAR',
            icon: 'calendar_month',
            load: () =>
                import('./mimet-calendar.component').then(
                    (m) => m.MimetCalendarComponent
                ),
        },
        {
            key: 'WISHES',
            icon: 'notifications_active',
            load: () =>
                import('./mimet-wishes.component').then(
                    (m) => m.MimetWishesComponent
                ),
        },
    ];

    async open(tool: Tool): Promise<void> {
        const data: MimetToolData = {
            playlistId: this.playlistId(),
            series: this.series(),
        };
        this.dialog.open(await tool.load(), {
            width: '640px',
            maxWidth: '95vw',
            autoFocus: false,
            data,
        });
    }
}
