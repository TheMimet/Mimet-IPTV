import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    OnInit,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    DashboardDataService,
    type GlobalRecentItem,
} from '@iptvnator/workspace/dashboard/data-access';
import { playbackProgressPercent } from '../rails/dashboard-playback.utils';

const ROW_LIMIT = 20;

/** Catalog content type ("vod", "movie", "series") to a recent-item type. */
export function continueRowKind(
    contentType: string | null | undefined
): 'movie' | 'series' | null {
    if (contentType === 'series') return 'series';
    if (contentType === 'vod' || contentType === 'movie') return 'movie';
    return null;
}

/**
 * Mimet: which episode a series card goes on with, e.g. "S2 · B5". An
 * episode not started yet (the one after a finished one, also when it was
 * finished on the TV or the phone) reads as next up.
 */
export function continueRowEpisode(
    item: Pick<GlobalRecentItem, 'type'>,
    position:
        | {
              seasonNumber?: number | null;
              episodeNumber?: number | null;
              positionSeconds?: number | null;
          }
        | null
        | undefined
): { label: string; next: boolean } | null {
    if (item.type !== 'series' || !position?.episodeNumber) return null;
    const season = position.seasonNumber ? `S${position.seasonNumber} · ` : '';
    return {
        label: `${season}B${position.episodeNumber}`,
        next: !position.positionSeconds,
    };
}

export function filterContinueRowItems(
    items: readonly GlobalRecentItem[],
    playlistId: string | null,
    kind: 'movie' | 'series' | null
): GlobalRecentItem[] {
    if (!playlistId || !kind) return [];
    return items
        .filter((item) => item.playlist_id === playlistId && item.type === kind)
        .slice(0, ROW_LIMIT);
}

/**
 * Mimet-IPTV "Continue watching" row shown above the Movies and Series
 * catalogs. Clicking a card resumes playback where it stopped.
 */
@Component({
    selector: 'app-mimet-continue-row',
    imports: [TranslatePipe],
    templateUrl: './mimet-continue-row.component.html',
    styleUrl: './mimet-continue-row.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MimetContinueRowComponent implements OnInit {
    private readonly data = inject(DashboardDataService);
    private readonly router = inject(Router);

    readonly playlistId = input<string | null>(null);
    readonly contentType = input<string | null>(null);

    readonly cards = computed(() =>
        filterContinueRowItems(
            this.data.continueWatchingItems(),
            this.playlistId(),
            continueRowKind(this.contentType())
        ).map((item) => {
            const position = this.data.getPlaybackPositionForItem(item);
            return {
                item,
                title: item.title,
                poster: item.poster_url,
                progress: playbackProgressPercent(position),
                episode: continueRowEpisode(item, position),
            };
        })
    );

    ngOnInit(): void {
        // Positions are read for the playlists in the history: history first.
        void this.data
            .reloadGlobalRecentItems()
            .then(() => this.data.reloadPlaybackPositions())
            .catch(() => undefined);
    }

    resume(item: GlobalRecentItem): void {
        const navigation = this.data.getRecentItemResumeNavigation(item);
        if (navigation) {
            void this.router.navigate(navigation.link, {
                state: navigation.state,
            });
            return;
        }
        void this.router.navigate(this.data.getRecentItemLink(item), {
            state: this.data.getRecentItemDetailNavigationState(item),
        });
    }
}
