import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    readWatchStats,
    watchDuration,
    watchWeek,
    type WatchStatsKind,
} from '@iptvnator/shared/interfaces';

const DAY_NAMES = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

/**
 * Mimet: weekly watch time on this device (Ana sayfa › İzleme istatistikleri).
 * Live TV keeps no position here, so only films and series are counted.
 */
@Component({
    selector: 'app-mimet-watch-stats',
    imports: [MatDialogModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './mimet-watch-stats.component.html',
    styleUrl: './mimet-watch-stats.component.scss',
})
export class MimetWatchStatsComponent {
    private readonly stats = readWatchStats(localStorage);
    private readonly now = Date.now();
    readonly week = watchWeek(this.stats, this.now);
    readonly earlier = [1, 2, 3, 4].map((n) =>
        watchWeek(this.stats, this.now, n)
    );
    readonly highest = Math.max(3600, ...this.week.days.map((d) => d.seconds));
    readonly dayNames = DAY_NAMES;
    readonly kinds: { kind: WatchStatsKind; label: string }[] = [
        { kind: 'episode', label: 'MIMET_HOME.STATS_SERIES' },
        { kind: 'movie', label: 'MIMET_HOME.STATS_MOVIES' },
    ];
    private readonly language =
        inject(TranslateService).currentLang || undefined;
    readonly duration = watchDuration;

    kindLabel(kind: WatchStatsKind) {
        return kind === 'live'
            ? 'MIMET_HOME.STATS_LIVE'
            : (this.kinds.find((k) => k.kind === kind)?.label ?? '');
    }

    barHeight(seconds: number) {
        return Math.round((seconds / this.highest) * 160);
    }

    weekDate(start: string) {
        return new Date(`${start}T12:00:00`).toLocaleDateString(this.language, {
            day: 'numeric',
            month: 'long',
        });
    }
}
