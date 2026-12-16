import {
    ChangeDetectionStrategy,
    Component,
    OnInit,
    input,
    signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    downloadSubtitle,
    searchSubtitles,
    subtitleSearchEndpoint,
    SubtitleServiceError,
    type SubtitleRequest,
    type SubtitleResult,
} from '@iptvnator/shared/interfaces';
import type {
    PlayerController,
    PlayerMediaTitle,
} from './player-controls.model';

/** The OpenSubtitles query for what the player shows as its title. */
export function subtitleRequestFor(title: PlayerMediaTitle): SubtitleRequest {
    const code = /S(\d{1,3})\s*E(\d{1,4})/i.exec(title.secondary ?? '');
    const year = /\((19|20)\d{2}\)/.exec(title.primary)?.[0].slice(1, 5);
    return code
        ? {
              title: title.primary,
              kind: 'episode',
              season: Number(code[1]),
              episode: Number(code[2]),
          }
        : { title: title.primary, kind: 'movie', year };
}

/**
 * Mimet: OpenSubtitles results inside the player's settings panel. Picking
 * one downloads it through the project's relay and loads it into the
 * running player; the panel's Subtitle delay row then fixes the timing.
 */
@Component({
    selector: 'app-subtitle-search-list',
    imports: [MatIconModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (busy()) {
            <p class="player-settings__hint" role="status">
                {{ 'MIMET_PLAYER.SUBTITLE_SEARCHING' | translate }}
            </p>
        }
        @if (error()) {
            <p class="player-settings__hint" role="alert">
                {{ error() | translate }}
            </p>
        }
        @if (loaded()) {
            <p class="player-settings__hint" role="status">
                {{
                    'MIMET_PLAYER.SUBTITLE_LOADED'
                        | translate: { name: loaded() }
                }}
            </p>
        }
        @if (results()?.length === 0 && !busy() && !error()) {
            <p class="player-settings__hint">
                {{ 'MIMET_PLAYER.SUBTITLE_NONE' | translate }}
            </p>
        }
        @for (result of results() ?? []; track result.id) {
            <button
                type="button"
                class="player-settings__option"
                data-test-id="player-controls-subtitle-result"
                [disabled]="busy()"
                (click)="choose(result)"
            >
                <span>
                    <strong>{{ result.language.toUpperCase() }}</strong>
                    {{ result.name || '—' }}
                    <small>
                        ·
                        {{
                            'MIMET_PLAYER.SUBTITLE_DOWNLOADS'
                                | translate: { count: result.downloads }
                        }}
                    </small>
                </span>
                @if (loaded() === result.name) {
                    <mat-icon>check</mat-icon>
                }
            </button>
        }
    `,
})
export class SubtitleSearchListComponent implements OnInit {
    readonly controller = input.required<PlayerController>();
    readonly mediaTitle = input<PlayerMediaTitle | null>(null);
    readonly busy = signal(false);
    readonly error = signal('');
    readonly results = signal<SubtitleResult[] | null>(null);
    readonly loaded = signal('');
    private readonly endpoint = subtitleSearchEndpoint(window);
    private readonly fetchText = (url: string) => fetch(url);

    ngOnInit(): void {
        const title = this.mediaTitle();
        if (!title?.primary) {
            this.results.set([]);
            return;
        }
        void this.run(async () =>
            this.results.set(
                await searchSubtitles(
                    this.fetchText,
                    this.endpoint,
                    subtitleRequestFor(title)
                )
            )
        );
    }

    choose(result: SubtitleResult): void {
        void this.run(async () => {
            const text = await downloadSubtitle(
                this.fetchText,
                this.endpoint,
                result.id
            );
            this.controller().commands.loadSubtitleText?.(
                text,
                result.name || 'opensubtitles'
            );
            this.loaded.set(result.name || 'OpenSubtitles');
        });
    }

    private async run(work: () => Promise<void>): Promise<void> {
        this.busy.set(true);
        this.error.set('');
        try {
            await work();
        } catch (failure) {
            this.error.set(
                failure instanceof SubtitleServiceError &&
                    failure.reason === 'not-configured'
                    ? 'MIMET_PLAYER.SUBTITLE_NOT_CONFIGURED'
                    : failure instanceof SubtitleServiceError &&
                        failure.reason === 'quota'
                      ? 'MIMET_PLAYER.SUBTITLE_QUOTA'
                      : 'MIMET_PLAYER.SUBTITLE_FAILED'
            );
        } finally {
            this.busy.set(false);
        }
    }
}
