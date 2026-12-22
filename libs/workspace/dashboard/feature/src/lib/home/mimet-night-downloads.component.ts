import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import {
    readNightDownloads,
    writeNightDownloads,
    type NightDownloadSettings,
} from '@iptvnator/shared/interfaces';

/** Mimet: new episodes at night (Ana sayfa › Gece indirme), PC only. */
@Component({
    selector: 'app-mimet-night-downloads',
    imports: [
        MatButtonModule,
        MatDialogModule,
        MatSlideToggleModule,
        TranslatePipe,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <h2 mat-dialog-title>{{ 'MIMET_HOME.NIGHT' | translate }}</h2>
        <mat-dialog-content class="night">
            <mat-slide-toggle
                data-test-id="mimet-night-on"
                [checked]="settings().on"
                (change)="set({ on: $event.checked })"
            >
                {{ 'MIMET_HOME.NIGHT_ON' | translate }}
            </mat-slide-toggle>
            <p class="night__note">{{ 'MIMET_HOME.NIGHT_NOTE' | translate }}</p>
            <mat-slide-toggle
                data-test-id="mimet-night-remove"
                [disabled]="!settings().on"
                [checked]="settings().remove"
                (change)="set({ remove: $event.checked })"
            >
                {{ 'MIMET_HOME.NIGHT_REMOVE' | translate }}
            </mat-slide-toggle>
            <p class="night__note">
                {{ 'MIMET_HOME.NIGHT_REMOVE_NOTE' | translate }}
            </p>
        </mat-dialog-content>
        <mat-dialog-actions align="end">
            <button mat-button mat-dialog-close>
                {{ 'MIMET_HOME.CLOSE' | translate }}
            </button>
        </mat-dialog-actions>
    `,
    styles: `
        .night__note {
            margin: 8px 0 20px;
            opacity: 0.75;
        }
    `,
})
export class MimetNightDownloadsComponent {
    readonly settings = signal(readNightDownloads(localStorage));

    set(change: Partial<NightDownloadSettings>): void {
        this.settings.update((settings) => ({ ...settings, ...change }));
        writeNightDownloads(localStorage, this.settings());
    }
}
