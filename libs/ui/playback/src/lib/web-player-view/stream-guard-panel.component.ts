import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';
import { mimetGuardTexts, type MimetGuardPrompt } from '@iptvnator/services';

/** Mimet: stands in the player's place while the account is in use. */
@Component({
    selector: 'app-stream-guard-panel',
    imports: [MatButtonModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @let t = texts();
        @let at = 'MIMET.GUARD.' + t.at | translate;
        <div class="content" role="status" data-test-id="stream-guard">
            <strong>{{ 'MIMET.GUARD.' + t.title | translate: { at } }}</strong>
            @if (t.take) {
                @if (t.name) {
                    <span class="name">{{ t.name }}</span>
                }
                <p>{{ 'MIMET.GUARD.' + t.text | translate: { at } }}</p>
                <button
                    mat-flat-button
                    type="button"
                    data-test-id="stream-guard-take"
                    (click)="take.emit()"
                >
                    {{ 'MIMET.GUARD.' + t.take | translate }}
                </button>
            }
        </div>
    `,
    styles: `
        :host {
            position: absolute;
            inset: 0;
            z-index: 7;
            display: flex;
            overflow: auto;
            padding: 20px;
            background: #000;
            color: #f6f6f6;
        }
        .content {
            max-width: 480px;
            margin: auto;
            text-align: center;
        }
        strong {
            display: block;
            font-size: 22px;
            line-height: 1.3;
        }
        .name {
            display: block;
            margin-top: 6px;
            color: #ffb24c;
        }
        p {
            margin: 12px 0 20px;
            color: #c8c8c8;
            line-height: 1.5;
        }
    `,
})
export class StreamGuardPanelComponent {
    readonly prompt = input.required<MimetGuardPrompt>();
    readonly take = output<void>();
    readonly texts = computed(() => mimetGuardTexts(this.prompt()));
}
