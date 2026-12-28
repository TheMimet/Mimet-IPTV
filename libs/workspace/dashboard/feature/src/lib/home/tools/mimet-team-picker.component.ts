import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    output,
    signal,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    followsTeam,
    readTeams,
    TEAM_SUGGESTIONS,
    toggleTeam,
} from '@iptvnator/shared/interfaces';

/** Mimet "Takımını takip et": inside "Bugünkü maçlar". */
@Component({
    selector: 'app-mimet-team-picker',
    imports: [TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './mimet-tool-dialog.scss',
    template: `
        <div class="tool-actions">
            <button
                type="button"
                class="tool-chip"
                data-test-id="mimet-teams"
                [attr.aria-expanded]="open()"
                (click)="open.set(!open())"
            >
                {{
                    (teams().length
                        ? 'MIMET.TEAMS.YOURS'
                        : 'MIMET.TEAMS.CHOOSE'
                    ) | translate: { teams: teams().join(', ') }
                }}
            </button>
        </div>
        @if (open()) {
            <div class="tool-actions">
                @for (team of choices(); track team) {
                    <button
                        type="button"
                        class="tool-chip"
                        [attr.aria-pressed]="follows(team)"
                        (click)="toggle(team)"
                    >
                        {{ follows(team) ? '✓ ' + team : team }}
                    </button>
                }
                <form class="team-add" (submit)="add($event, name)">
                    <input
                        #name
                        type="text"
                        maxlength="40"
                        autocomplete="off"
                        [attr.aria-label]="'MIMET.TEAMS.OTHER' | translate"
                        [placeholder]="'MIMET.TEAMS.OTHER' | translate"
                    />
                    <button type="submit" class="tool-chip">
                        {{ 'MIMET.TEAMS.ADD' | translate }}
                    </button>
                </form>
            </div>
        }
        @if (note(); as text) {
            <p class="tool-note" role="status">{{ text }}</p>
        }
    `,
    styles: `
        :host {
            display: block;
            margin-bottom: 14px;
        }
        .tool-actions {
            margin-bottom: 10px;
        }
        .team-add {
            display: inline-flex;
            gap: 8px;
        }
        .team-add input {
            width: 140px;
            padding: 0 12px;
            border: 1px solid rgba(128, 128, 128, 0.5);
            border-radius: 4px;
            background: transparent;
            color: inherit;
            font: inherit;
        }
    `,
})
export class MimetTeamPickerComponent {
    private readonly translate = inject(TranslateService);
    readonly changed = output<void>();
    readonly open = signal(false);
    readonly teams = signal(readTeams(localStorage));
    readonly note = signal('');
    readonly choices = computed(() => [
        ...TEAM_SUGGESTIONS,
        ...this.teams().filter((team) => !followsTeam(TEAM_SUGGESTIONS, team)),
    ]);

    follows(team: string): boolean {
        return followsTeam(this.teams(), team);
    }

    toggle(team: string): void {
        const before = this.follows(team);
        const on = toggleTeam(localStorage, team);
        this.teams.set(readTeams(localStorage));
        this.note.set(
            this.translate.instant(
                `MIMET.TEAMS.${on ? 'ON' : before ? 'OFF' : 'FULL'}`,
                { team }
            )
        );
        this.changed.emit();
    }

    add(event: Event, input: HTMLInputElement): void {
        event.preventDefault();
        const team = input.value.trim();
        if (team.length < 2 || this.follows(team)) return;
        this.toggle(team);
        input.value = '';
    }
}
