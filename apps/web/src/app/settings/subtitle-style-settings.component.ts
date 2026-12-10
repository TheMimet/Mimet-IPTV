import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { FormGroup } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import {
    DEFAULT_SUBTITLE_STYLE,
    readSubtitleStyle,
    type SubtitleStyle,
    writeSubtitleStyle,
} from './subtitle-style.util';

const PRESET_COLORS = ['#FFFFFF', '#FFFF00', '#00FFFF', '#00FF00', '#FF9900'];

/**
 * Subtitle color, size and position for the embedded MPV player. Writes the
 * matching MPV lines into the `embeddedMpvExtraOptions` control, so the
 * values are saved with the settings form and apply to the next stream.
 */
@Component({
    selector: 'app-subtitle-style-settings',
    imports: [MatButtonModule, TranslateModule],
    templateUrl: './subtitle-style-settings.component.html',
    styleUrl: './subtitle-style-settings.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubtitleStyleSettingsComponent {
    readonly form = input.required<FormGroup>();
    readonly presets = PRESET_COLORS;

    private readonly revision = signal(0);
    readonly style = computed<SubtitleStyle>(() => {
        this.revision();
        return readSubtitleStyle(
            this.form().get('embeddedMpvExtraOptions')?.value
        );
    });
    readonly previewBottom = computed(
        () => `${Math.max(0, 100 - this.style().position) * 0.8 + 6}%`
    );
    readonly previewSize = computed(() => `${this.style().size * 0.45}px`);

    update(patch: Partial<SubtitleStyle>): void {
        const control = this.form().get('embeddedMpvExtraOptions');
        if (!control) return;
        control.setValue(
            writeSubtitleStyle(control.value, { ...this.style(), ...patch })
        );
        control.markAsDirty();
        this.revision.update((value) => value + 1);
    }

    reset(): void {
        this.update({ ...DEFAULT_SUBTITLE_STYLE });
    }

    numberFrom(event: Event): number {
        return Number((event.target as HTMLInputElement).value);
    }

    textFrom(event: Event): string {
        return (event.target as HTMLInputElement).value;
    }
}
