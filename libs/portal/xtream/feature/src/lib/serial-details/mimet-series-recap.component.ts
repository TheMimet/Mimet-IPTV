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
import { TranslatePipe } from '@ngx-translate/core';
import {
    SERIES_QUICK_START_ACTION_KIND,
    type SeriesQuickStartAction,
} from '@iptvnator/portal/shared/util';
import {
    TmdbApiService,
    TmdbCacheService,
    TmdbRuntimeService,
} from '@iptvnator/services';
import {
    pickSeasonMarkedTitle,
    playbackTimestamp,
    resolveEnrichmentSeasonNumber,
    type PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import {
    hasRecap,
    loadRecap,
    recapBreakDays,
    type RecapPart,
    type RecapPoint,
} from '@iptvnator/shared/tmdb';
import { TmdbSeasonClient } from '@iptvnator/shared/tmdb/season';

/**
 * Mimet "Önceki bölümlerde ne oldu?": the last episodes before the one that
 * plays next. Opens by itself after a long break, else on request.
 */
@Component({
    selector: 'app-mimet-series-recap',
    imports: [TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (point()) {
            <section class="recap" data-test-id="series-recap">
                <button
                    type="button"
                    class="recap__toggle"
                    data-test-id="series-recap-toggle"
                    [attr.aria-expanded]="open()"
                    (click)="toggle()"
                >
                    {{ 'MIMET.RECAP.TITLE' | translate }}
                    <span aria-hidden="true">{{ open() ? '▴' : '▾' }}</span>
                </button>
                @if (open()) {
                    <p class="recap__note">
                        @if (days(); as count) {
                            {{ 'MIMET.RECAP.BREAK' | translate: { count } }}
                        }
                        {{ 'MIMET.RECAP.SAFE' | translate }}
                    </p>
                    @switch (state()) {
                        @case ('loading') {
                            <p role="status">
                                {{ 'MIMET.RECAP.LOADING' | translate }}
                            </p>
                        }
                        @case ('failed') {
                            <p role="status">
                                {{ 'MIMET.RECAP.FAILED' | translate }}
                            </p>
                        }
                        @case ('ready') {
                            @for (
                                part of parts();
                                track part.season + '.' + part.episode
                            ) {
                                <h4>
                                    S{{ part.season }} · E{{ part.episode }}
                                    {{ part.title && '· ' + part.title }}
                                </h4>
                                <p>{{ part.text }}</p>
                            } @empty {
                                <p role="status">
                                    {{ 'MIMET.RECAP.EMPTY' | translate }}
                                </p>
                            }
                        }
                    }
                }
            </section>
        }
    `,
    styles: `
        .recap {
            margin: 0 0 20px;
            padding: 4px 18px;
            border-left: 3px solid #e50914;
            border-radius: 6px;
            background: rgba(128, 128, 128, 0.14);
        }
        .recap__toggle {
            width: 100%;
            min-height: 40px;
            padding: 0;
            border: 0;
            background: none;
            color: inherit;
            font: inherit;
            font-weight: 600;
            text-align: left;
            cursor: pointer;
        }
        .recap__toggle:focus-visible {
            outline: 2px solid currentcolor;
            outline-offset: 2px;
        }
        h4 {
            margin: 12px 0 2px;
        }
        p {
            max-width: 80ch;
            margin: 0 0 10px;
            line-height: 1.5;
        }
        .recap__note {
            opacity: 0.75;
        }
    `,
})
export class MimetSeriesRecapComponent {
    readonly tmdbId = input<number | string | null | undefined>();
    readonly title = input<string | undefined>('');
    /** The source's episodes by season number. */
    readonly episodes = input<object | null | undefined>();
    readonly positions = input<ReadonlyMap<number, PlaybackPositionData>>(
        new Map()
    );
    readonly next = input<SeriesQuickStartAction | null>(null);

    private readonly runtime = inject(TmdbRuntimeService);
    private readonly api = inject(TmdbApiService);
    private readonly cache = inject(TmdbCacheService);

    readonly days = computed(() => {
        let latest = 0;
        for (const position of this.positions().values())
            latest = Math.max(latest, playbackTimestamp(position.updatedAt));
        return recapBreakDays(latest, Date.now());
    });
    readonly point = computed<RecapPoint | null>(
        () => {
            const tmdbId = Number(this.tmdbId());
            const action = this.next();
            if (
                !tmdbId ||
                !action ||
                action.kind === SERIES_QUICK_START_ACTION_KIND.PlayFirst ||
                !this.runtime.isEnabled()
            )
                return null;
            const provider = Number(action.episode.season) || 1;
            const done =
                action.kind === SERIES_QUICK_START_ACTION_KIND.Completed;
            const episode =
                (Number(action.episode.episode_num) || 1) + (done ? 1 : 0);
            if (!hasRecap(provider, episode)) return null;
            const season = resolveEnrichmentSeasonNumber({
                rawTitle: pickSeasonMarkedTitle(this.title() ?? ''),
                providerSeasonNumber: provider,
                providerSeasonCount: Object.keys(this.episodes() ?? {}).length,
            });
            return { tmdbId, season, episode };
        },
        {
            equal: (a, b) =>
                a?.tmdbId === b?.tmdbId &&
                a?.season === b?.season &&
                a?.episode === b?.episode,
        }
    );
    /** The viewer's own choice; without one, a long break opens it. */
    private readonly chosen = signal<{ show: number; open: boolean } | null>(
        null
    );
    readonly open = computed(() => {
        const chosen = this.chosen();
        return chosen && chosen.show === this.point()?.tmdbId
            ? chosen.open
            : this.days() !== null;
    });
    readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
    readonly parts = signal<RecapPart[]>([]);
    private run = 0;

    constructor() {
        effect(() => {
            const point = this.open() ? this.point() : null;
            if (point) untracked(() => void this.load(point));
        });
    }

    toggle(): void {
        const show = this.point()?.tmdbId;
        if (show) this.chosen.set({ show, open: !this.open() });
    }

    private async load(point: RecapPoint): Promise<void> {
        const run = ++this.run;
        this.state.set('loading');
        let failed = false;
        const parts = await loadRecap(
            point,
            (id, season, language) =>
                new TmdbSeasonClient(
                    {
                        isEnabled: () => this.runtime.isEnabled(),
                        apiKey: () => this.runtime.apiKey(),
                        appLanguage: () => this.runtime.appLanguage(),
                        language: () => language,
                    },
                    this.api,
                    this.cache,
                    () => {
                        failed = true;
                    }
                ).getSeason(id, season),
            this.runtime.language()
        ).catch(() => {
            failed = true;
            return [];
        });
        if (run !== this.run) return;
        this.parts.set(parts);
        this.state.set(failed && !parts.length ? 'failed' : 'ready');
    }
}
