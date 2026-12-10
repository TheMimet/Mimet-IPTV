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
    type DashboardFavoriteItem,
} from '@iptvnator/workspace/dashboard/data-access';

const ROW_LIMIT = 24;

export function filterFavoriteRowItems(
    items: readonly DashboardFavoriteItem[],
    playlistId: string | null
): DashboardFavoriteItem[] {
    return items
        .filter((item) => !playlistId || item.playlist_id === playlistId)
        .slice(0, ROW_LIMIT);
}

/**
 * Mimet-IPTV "My list" row on the start screen: favorite channels, series
 * and movies of the selected source.
 */
@Component({
    selector: 'app-mimet-favorites-row',
    imports: [TranslatePipe],
    templateUrl: './mimet-favorites-row.component.html',
    styleUrl: './mimet-continue-row.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MimetFavoritesRowComponent implements OnInit {
    private readonly data = inject(DashboardDataService);
    private readonly router = inject(Router);

    readonly playlistId = input<string | null>(null);

    readonly cards = computed(() =>
        filterFavoriteRowItems(
            this.data.globalFavoriteItems(),
            this.playlistId()
        )
    );

    ngOnInit(): void {
        void this.data.reloadGlobalFavorites().catch(() => undefined);
    }

    open(item: DashboardFavoriteItem): void {
        void this.router.navigate(this.data.getGlobalFavoriteLink(item), {
            state: this.data.getGlobalFavoriteNavigationState(item),
        });
    }

    openAll(): void {
        void this.router.navigate(['/workspace', 'global-favorites']);
    }
}
