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
    matchReminder,
    MimetMatchesService,
    type MimetMatchChannel,
    type MimetMatches,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    hasReminder,
    isTeamMatch,
    notifyMimetListsChanged,
    readReminders,
    readTeams,
    reminderClock,
    teamMatchesFirst,
    toggleReminder,
    type FoundMatch,
} from '@iptvnator/shared/interfaces';
import { MimetTeamPickerComponent } from './mimet-team-picker.component';
import type { MimetToolData } from './mimet-tools.component';

const CHANNELS_SHOWN = 4;

/** Mimet "Bugünkü maçlar": time, sides and the channels that show them. */
@Component({
    selector: 'app-mimet-matches',
    imports: [MatDialogModule, MimetTeamPickerComponent, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './mimet-tool-dialog.scss',
    template: `
        <h2 mat-dialog-title>{{ 'MIMET_HOME.MATCHES' | translate }}</h2>
        <mat-dialog-content>
            <p class="tool-note" role="status">
                {{ note() | translate: state() }}
            </p>
            <app-mimet-team-picker (changed)="teamsChanged()" />
            @for (
                match of matches();
                track match.start + match.home + match.away
            ) {
                <div
                    class="tool-row"
                    [class.tool-row--own]="isTeam(match)"
                    data-test-id="mimet-match"
                >
                    <strong>{{
                        match.start <= now
                            ? ('MIMET_HOME.MATCHES_NOW' | translate)
                            : clock(match.start)
                    }}</strong>
                    <span class="tool-row__text">
                        <strong>{{ match.home }} – {{ match.away }}</strong>
                        <small>{{ match.league }}</small>
                        <span class="tool-actions">
                            @for (
                                channel of match.channels.slice(0, shown);
                                track channel.id
                            ) {
                                <button
                                    type="button"
                                    class="tool-chip"
                                    (click)="watch(channel)"
                                >
                                    ▶ {{ channel.name }}
                                </button>
                            }
                            @if (match.start > now) {
                                <button
                                    type="button"
                                    class="tool-chip"
                                    [attr.aria-pressed]="isSet(match)"
                                    (click)="remind(match)"
                                >
                                    {{
                                        (isSet(match)
                                            ? 'MIMET_HOME.MATCHES_REMIND_ON'
                                            : 'MIMET.REMIND.SET'
                                        ) | translate
                                    }}
                                </button>
                            }
                        </span>
                    </span>
                </div>
            }
        </mat-dialog-content>
        <mat-dialog-actions align="end">
            <button
                type="button"
                class="tool-button"
                [disabled]="busy()"
                (click)="load(true)"
            >
                {{ 'MIMET_HOME.REFRESH' | translate }}
            </button>
            <button type="button" class="tool-button" mat-dialog-close>
                {{ 'MIMET_HOME.CLOSE' | translate }}
            </button>
        </mat-dialog-actions>
    `,
})
export class MimetMatchesComponent {
    private readonly service = inject(MimetMatchesService);
    private readonly router = inject(Router);
    private readonly dialog = inject(MatDialogRef);
    private readonly data = inject<MimetToolData>(MAT_DIALOG_DATA);
    private readonly abort = new AbortController();

    readonly now = Date.now();
    readonly shown = CHANNELS_SHOWN;
    readonly clock = reminderClock;
    readonly state = signal<MimetMatches | null>(null);
    readonly busy = signal(false);
    private readonly failed = signal(false);
    private readonly teams = signal(readTeams(localStorage));
    private readonly reminders = signal(readReminders(localStorage, this.now));

    readonly matches = computed(() =>
        teamMatchesFirst(
            (this.state()?.matches ?? []).filter(
                (match) => match.end > this.now
            ),
            this.teams()
        )
    );
    readonly note = computed(() => {
        const state = this.state();
        const key = this.failed()
            ? 'FAILED'
            : this.busy()
              ? state
                  ? 'READING'
                  : 'SEARCHING'
              : !state?.total
                ? 'NO_CHANNEL'
                : this.matches().length > 0
                  ? 'NOTE'
                  : state.empty === state.total
                    ? 'NO_GUIDE'
                    : 'NONE';
        return `MIMET_HOME.MATCHES_${key}`;
    });

    constructor() {
        inject(DestroyRef).onDestroy(() => this.abort.abort());
        void this.load(false);
    }

    async load(again: boolean): Promise<void> {
        const id = this.data.playlistId;
        const kept = again ? null : this.service.keptResult(id);
        if (kept) return this.state.set(kept);
        this.busy.set(true);
        this.failed.set(false);
        try {
            this.state.set(
                await this.service.load(id, this.abort.signal, (progress) =>
                    this.state.set(progress)
                )
            );
        } catch {
            this.failed.set(true);
        } finally {
            this.busy.set(false);
            this.reminders.set(readReminders(localStorage, Date.now()));
        }
    }

    isSet(match: FoundMatch<MimetMatchChannel>): boolean {
        return hasReminder(
            this.reminders(),
            String(match.channels[0].id),
            match.start
        );
    }

    remind(match: FoundMatch<MimetMatchChannel>): void {
        toggleReminder(
            localStorage,
            matchReminder(match, this.data.playlistId),
            Date.now()
        );
        this.reminders.set(readReminders(localStorage, Date.now()));
        notifyMimetListsChanged('reminders');
        this.askForNotices();
    }

    /** Another set of teams: their matches at hand get reminders at once. */
    teamsChanged(): void {
        this.teams.set(readTeams(localStorage));
        const state = this.state();
        if (state && !this.busy())
            this.service.follow(this.data.playlistId, state);
        this.reminders.set(readReminders(localStorage, Date.now()));
        if (this.teams().length) this.askForNotices();
    }

    isTeam(match: FoundMatch<MimetMatchChannel>): boolean {
        return isTeamMatch(match, this.teams());
    }

    private askForNotices(): void {
        try {
            if (
                'Notification' in window &&
                Notification.permission === 'default'
            )
                void Notification.requestPermission().catch(() => undefined);
        } catch {
            // The in-app reminder works without it.
        }
    }

    watch(channel: MimetMatchChannel): void {
        this.dialog.close();
        const playlistId = this.data.playlistId;
        void this.router.navigate(
            ['/workspace', 'xtreams', playlistId, 'live'],
            {
                state: {
                    openXtreamLiveItemId: channel.id,
                    openXtreamLivePlaylistId: playlistId,
                    openXtreamLiveTitle: channel.name,
                },
            }
        );
    }
}
