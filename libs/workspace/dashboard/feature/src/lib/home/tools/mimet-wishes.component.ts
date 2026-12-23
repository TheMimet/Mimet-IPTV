import {
    ChangeDetectionStrategy,
    Component,
    computed,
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
    MimetTmdbTitlesService,
    MimetWishesService,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    titleWish,
    wishLabel,
    type Wish,
    type WishFound,
} from '@iptvnator/shared/interfaces';
import type { AwaitedTitle } from '@iptvnator/shared/tmdb';
import type { MimetToolData } from './mimet-tools.component';

/** Mimet "Beklediklerim": what the viewer waits for, and adding to it. */
@Component({
    selector: 'app-mimet-wishes',
    imports: [MatDialogModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './mimet-tool-dialog.scss',
    styles: `
        .wish-search {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            margin-bottom: 14px;
        }
        .wish-search input {
            flex: 1 1 220px;
            min-height: 38px;
            padding: 0 12px;
            border: 1px solid rgba(128, 128, 128, 0.6);
            border-radius: 4px;
            background: transparent;
            color: inherit;
            font: inherit;
        }
    `,
    template: `
        <h2 mat-dialog-title>{{ 'MIMET_HOME.WISHES' | translate }}</h2>
        <mat-dialog-content>
            <p class="tool-note">{{ 'MIMET_HOME.WISHES_NOTE' | translate }}</p>
            <form class="wish-search" (submit)="search($event, name.value)">
                <input
                    #name
                    type="search"
                    name="wish"
                    autocomplete="off"
                    data-test-id="mimet-wish-name"
                    [attr.aria-label]="'MIMET_HOME.WISHES_NAME' | translate"
                    [placeholder]="'MIMET_HOME.WISHES_NAME' | translate"
                />
                @if (canSearch) {
                    <button
                        type="submit"
                        class="tool-button tool-button--primary"
                        [disabled]="busy()"
                    >
                        {{ 'MIMET_HOME.SEARCH_OPEN' | translate }}
                    </button>
                } @else {
                    <button
                        type="button"
                        class="tool-button"
                        (click)="addByName('movie', name)"
                    >
                        {{ 'MIMET_HOME.WISHES_AS_MOVIE' | translate }}
                    </button>
                    <button
                        type="button"
                        class="tool-button"
                        (click)="addByName('series', name)"
                    >
                        {{ 'MIMET_HOME.WISHES_AS_SERIES' | translate }}
                    </button>
                }
            </form>
            @if (message(); as text) {
                <p role="status">
                    {{ text.key | translate: { title: text.title } }}
                </p>
            }
            @for (result of results(); track result.kind + result.id) {
                <button
                    type="button"
                    class="tool-row"
                    data-test-id="mimet-wish-result"
                    (click)="add(result); name.value = ''"
                >
                    @if (result.poster) {
                        <img [src]="result.poster" alt="" />
                    }
                    <span class="tool-row__text">
                        <strong>{{ result.titles[0] }}</strong>
                        <small>
                            {{
                                (result.kind === 'movie'
                                    ? 'MIMET_HOME.MOVIE'
                                    : 'MIMET_HOME.SERIES_ONE'
                                ) | translate
                            }}
                            @if (result.year) {
                                · {{ result.year }}
                            }
                        </small>
                    </span>
                    <span>+ {{ 'MIMET_HOME.WISHES_ADD' | translate }}</span>
                </button>
            }
            @for (row of rows(); track row.wish.key) {
                <div class="tool-row" data-test-id="mimet-wish">
                    <span class="tool-row__text">
                        <strong>{{ row.label }}</strong>
                        <small [class.tool-found]="row.found">
                            {{
                                (row.found
                                    ? 'MIMET_HOME.WISHES_FOUND'
                                    : 'MIMET_HOME.WISHES_WAITING'
                                ) | translate
                            }}
                        </small>
                    </span>
                    @if (row.found) {
                        <button
                            type="button"
                            class="tool-button tool-button--primary"
                            (click)="open(row.wish, row.found)"
                        >
                            {{ 'MIMET_HOME.OPEN' | translate }}
                        </button>
                    }
                    <button
                        type="button"
                        class="tool-button"
                        (click)="service.drop(row.wish.key)"
                    >
                        {{ 'MIMET_HOME.WISHES_REMOVE' | translate }}
                    </button>
                </div>
            }
        </mat-dialog-content>
        <mat-dialog-actions align="end">
            @if (rows().length > 0) {
                <button
                    type="button"
                    class="tool-button"
                    data-test-id="mimet-wish-check"
                    [disabled]="busy()"
                    (click)="check()"
                >
                    {{ 'MIMET_HOME.WISHES_CHECK' | translate }}
                </button>
            }
            <button type="button" class="tool-button" mat-dialog-close>
                {{ 'MIMET_HOME.CLOSE' | translate }}
            </button>
        </mat-dialog-actions>
    `,
})
export class MimetWishesComponent {
    readonly service = inject(MimetWishesService);
    private readonly tmdb = inject(MimetTmdbTitlesService);
    private readonly router = inject(Router);
    private readonly dialog = inject(MatDialogRef);
    private readonly data = inject<MimetToolData>(MAT_DIALOG_DATA);

    readonly canSearch = this.tmdb.enabled;
    readonly busy = signal(false);
    readonly message = signal<{ key: string; title?: string } | null>(null);
    readonly results = signal<readonly AwaitedTitle[]>([]);
    readonly rows = computed(() => {
        const found = this.service.found();
        return this.service.wishes().map((wish) => ({
            wish,
            label: wishLabel(wish),
            found: found[wish.key] as WishFound | undefined,
        }));
    });

    private say(key: string, title?: string): void {
        this.message.set({ key: `MIMET_HOME.${key}`, title });
    }

    async search(event: Event, text: string): Promise<void> {
        event.preventDefault();
        const name = text.trim();
        if (!this.canSearch || name.length < 2 || this.busy()) return;
        this.busy.set(true);
        this.message.set(null);
        try {
            const results = await this.tmdb.search(name);
            this.results.set(results);
            if (results.length === 0) this.say('WISHES_NONE');
        } catch {
            this.say('WISHES_TMDB_FAILED');
        } finally {
            this.busy.set(false);
        }
    }

    addByName(kind: Wish['kind'], input: HTMLInputElement): void {
        if (input.value.trim().length < 2) return;
        this.add({ kind, titles: [input.value] });
        input.value = '';
    }

    add(result: Omit<AwaitedTitle, 'id'> & { id?: number }): void {
        const wish = titleWish(
            result.kind,
            result.titles,
            { tmdbId: result.id, year: result.year, poster: result.poster },
            Date.now()
        );
        if (!wish) return;
        const saved = this.service.save(wish);
        this.results.set([]);
        this.say(saved ? 'WISHES_ADDED' : 'WISHES_NOT_SAVED', wish.titles[0]);
    }

    async check(): Promise<void> {
        this.busy.set(true);
        this.say('WISHES_CHECKING');
        try {
            await this.service.check(this.data.playlistId, true);
            const any = this.rows().some((row) => row.found);
            this.say(any ? 'WISHES_SOME' : 'WISHES_NOTHING');
        } catch {
            this.say('WISHES_CHECK_FAILED');
        } finally {
            this.busy.set(false);
        }
    }

    open(wish: Wish, found: WishFound): void {
        this.dialog.close();
        const { playlistId } = this.data;
        const link = this.service.link(playlistId, { wish, found });
        if (link) void this.router.navigate(link);
        else
            void this.router.navigate(
                ['/workspace', 'xtreams', playlistId, 'search'],
                { queryParams: { q: found.title } }
            );
    }
}
