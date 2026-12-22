import {
    ChangeDetectionStrategy,
    Component,
    effect,
    input,
    signal,
} from '@angular/core';
import {
    fetchCriticScores,
    type CriticScores,
} from '@iptvnator/shared/interfaces';
import { MetaChipComponent } from './meta-chip.component';

/** Rotten Tomatoes uses 60% as the fresh/rotten line for both scores. */
const FRESH = 60;

function storage() {
    try {
        return window.localStorage;
    } catch {
        return null;
    }
}

/**
 * Mimet: Rotten Tomatoes Tomatometer and Popcornmeter chips for film and
 * series detail heroes, read through mimet-baglan.vercel.app/api/ratings.
 * Renders nothing until (and unless) the title has a score.
 */
@Component({
    selector: 'app-critic-scores-chips',
    imports: [MetaChipComponent],
    templateUrl: './critic-scores-chips.component.html',
    styleUrl: './critic-scores-chips.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { class: 'critic-scores-chips' },
})
export class CriticScoresChipsComponent {
    readonly kind = input<'movie' | 'series'>('movie');
    readonly title = input<string | null | undefined>('');
    readonly year = input<string | number | null | undefined>('');
    readonly tmdbId = input<string | number | null | undefined>(null);

    readonly scores = signal<CriticScores | null>(null);
    readonly fresh = FRESH;
    private request = 0;

    constructor() {
        effect(() => {
            const request = {
                kind: this.kind(),
                title: this.title() ?? '',
                year: this.year(),
                tmdbId: this.tmdbId(),
            };
            const id = ++this.request;
            this.scores.set(null);
            const store = storage();
            // Automated browsers stay off the real service unless pointed at
            // one. The Android app (user agent "IPTVnator/") always asks.
            if (
                navigator.webdriver &&
                !/IPTVnator\//.test(navigator.userAgent) &&
                !store?.getItem('mimet:ratings-endpoint')
            )
                return;
            void fetchCriticScores((url) => fetch(url), request, store).then(
                (scores) => {
                    if (id === this.request) this.scores.set(scores);
                }
            );
        });
    }
}
