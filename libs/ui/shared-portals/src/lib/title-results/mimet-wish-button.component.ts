import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import type { Wish } from '@iptvnator/shared/interfaces';
import { injectWishToggle } from './inject-wish-toggle';

/** Mimet "Gelince haber ver": puts a title on the awaited list. */
@Component({
    selector: 'app-mimet-wish-button',
    imports: [MatIcon, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (wish()) {
            <button
                type="button"
                data-test-id="mimet-wish-button"
                [attr.aria-pressed]="state.awaited()"
                (click)="state.toggle()"
            >
                @if (!state.awaited()) {
                    <mat-icon aria-hidden="true">notification_add</mat-icon>
                }
                {{
                    (state.awaited()
                        ? 'MIMET_HOME.WISHES_NOTIFY_ON'
                        : 'MIMET_HOME.WISHES_NOTIFY'
                    ) | translate
                }}
            </button>
        }
    `,
    styles: `
        button {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            box-sizing: border-box;
            width: 100%;
            min-height: 34px;
            padding: 4px 12px;
            border: 1px solid rgba(128, 128, 128, 0.5);
            border-radius: 6px;
            background: rgba(128, 128, 128, 0.16);
            color: inherit;
            font: inherit;
            font-size: var(--app-text-sm, 13px);
            cursor: pointer;
        }
        button:hover {
            background: rgba(128, 128, 128, 0.3);
        }
        button:focus-visible {
            outline: 2px solid currentcolor;
            outline-offset: 2px;
        }
        button[aria-pressed='true'] {
            border-color: #4caf50;
        }
        mat-icon {
            flex: none;
            width: 18px;
            height: 18px;
            font-size: 18px;
        }
    `,
})
export class MimetWishButtonComponent {
    readonly wish = input.required<Wish | null>();
    readonly state = injectWishToggle(this.wish);
}
