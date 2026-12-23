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
    MimetFilmPickService,
    MimetTmdbTitlesService,
    mimetTitleLink,
    type MimetPickChoice,
    type MimetPickedFilm,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    PICK_GENRES,
    PICK_LENGTHS,
    PICK_SCORES,
} from '@iptvnator/shared/interfaces';
import type { MimetToolData } from './mimet-tools.component';

/** Kept while the app runs, so the next evening starts from the same taste. */
let lastChoice: MimetPickChoice = { genre: '', score: 0, length: 'any' };

/** Mimet "Ne izlesem?": one unwatched film of the source at a time. */
@Component({
    selector: 'app-mimet-pick',
    imports: [MatDialogModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './mimet-tool-dialog.scss',
    template: `
        <h2 mat-dialog-title>{{ 'MIMET_HOME.PICK' | translate }}</h2>
        <mat-dialog-content>
            @if (current(); as pick) {
                <div class="tool-row" data-test-id="mimet-pick-result">
                    @if (pick.item.poster_url) {
                        <img [src]="pick.item.poster_url" alt="" />
                    }
                    <span class="tool-row__text">
                        <strong>{{ pick.item.title }}</strong>
                        <small>{{ facts() | translate: pick.film }}</small>
                    </span>
                    <button
                        type="button"
                        class="tool-button tool-button--primary"
                        data-test-id="mimet-pick-open"
                        (click)="open(pick)"
                    >
                        {{ 'MIMET_HOME.OPEN' | translate }}
                    </button>
                </div>
            }
            <div class="tool-chips" role="group">
                <span>{{ 'MIMET_HOME.PICK_GENRE' | translate }}</span>
                @for (genre of genres; track genre.id) {
                    <button
                        type="button"
                        class="tool-chip"
                        [attr.aria-pressed]="choice().genre === genre.id"
                        (click)="change({ genre: genre.id })"
                    >
                        {{ genre.label || ('MIMET_HOME.ANY' | translate) }}
                    </button>
                }
            </div>
            <div class="tool-chips" role="group">
                <span>{{ 'MIMET_HOME.PICK_SCORE' | translate }}</span>
                @for (score of scores; track score) {
                    <button
                        type="button"
                        class="tool-chip"
                        [attr.aria-pressed]="choice().score === score"
                        (click)="change({ score })"
                    >
                        {{
                            score
                                ? '%' + score + '+'
                                : ('MIMET_HOME.ANY' | translate)
                        }}
                    </button>
                }
            </div>
            <div class="tool-chips" role="group">
                <span>{{ 'MIMET_HOME.PICK_LENGTH' | translate }}</span>
                @for (length of lengths; track length.id) {
                    <button
                        type="button"
                        class="tool-chip"
                        [attr.aria-pressed]="choice().length === length.id"
                        (click)="change({ length: length.id })"
                    >
                        {{ length.label }}
                    </button>
                }
            </div>
            @if (message(); as key) {
                <p role="status">{{ key | translate }}</p>
            }
        </mat-dialog-content>
        <mat-dialog-actions align="end">
            <button type="button" class="tool-button" mat-dialog-close>
                {{ 'MIMET_HOME.CLOSE' | translate }}
            </button>
            <button
                type="button"
                class="tool-button tool-button--primary"
                data-test-id="mimet-pick-run"
                [disabled]="busy()"
                (click)="next()"
            >
                {{
                    (current() ? 'MIMET_HOME.PICK_NEXT' : 'MIMET_HOME.PICK_RUN')
                        | translate
                }}
            </button>
        </mat-dialog-actions>
    `,
})
export class MimetPickComponent {
    private readonly picks = inject(MimetFilmPickService);
    private readonly router = inject(Router);
    private readonly dialog = inject(MatDialogRef);
    private readonly data = inject<MimetToolData>(MAT_DIALOG_DATA);
    private readonly turkish =
        inject(MimetTmdbTitlesService).appLanguage === 'tr';
    private readonly abort = new AbortController();
    private queue: MimetPickedFilm[] | null = null;

    readonly genres = [
        { id: '', label: '' },
        ...PICK_GENRES.map((g) => ({
            id: g.id,
            label: this.turkish ? g.tr : g.en,
        })),
    ];
    readonly scores = [0, ...PICK_SCORES];
    readonly lengths = PICK_LENGTHS.map((l) => ({
        id: l.id,
        label: this.turkish ? l.tr : l.en,
    }));
    readonly choice = signal(lastChoice);
    readonly current = signal<MimetPickedFilm | null>(null);
    readonly busy = signal(false);
    readonly message = signal('');
    readonly facts = computed(() =>
        this.current()?.film.minutes
            ? 'MIMET_HOME.PICK_FACTS'
            : 'MIMET_HOME.PICK_FACTS_SCORE'
    );

    constructor() {
        inject(DestroyRef).onDestroy(() => this.abort.abort());
    }

    change(part: Partial<MimetPickChoice>): void {
        lastChoice = { ...this.choice(), ...part };
        this.choice.set(lastChoice);
        this.queue = null;
        this.message.set('');
    }

    async next(): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.message.set('MIMET_HOME.PICK_BUSY');
        try {
            const choice = this.choice();
            if (!this.queue?.length) {
                const films = await this.picks.pick(
                    this.data.playlistId,
                    choice,
                    this.abort.signal
                );
                // Another choice made meanwhile: this answer is not for it.
                this.queue = choice === this.choice() ? films : null;
                if (!this.queue) return this.message.set('');
            }
            const film = this.queue.shift() ?? null;
            this.current.set(film);
            this.message.set(film ? '' : 'MIMET_HOME.PICK_EMPTY');
        } catch {
            this.message.set('MIMET_HOME.PICK_FAILED');
        } finally {
            this.busy.set(false);
        }
    }

    open({ item }: MimetPickedFilm): void {
        this.dialog.close();
        void this.router.navigate(
            mimetTitleLink(
                this.data.playlistId,
                'movie',
                item.category_id,
                item.xtream_id
            )
        );
    }
}
