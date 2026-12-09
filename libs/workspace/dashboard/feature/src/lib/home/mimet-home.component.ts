import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';

export type MimetHomeSection = 'live' | 'series' | 'vod';

interface MimetHomeCard {
    readonly section: MimetHomeSection;
    readonly icon: string;
    readonly labelKey: string;
}

const CARDS: readonly MimetHomeCard[] = [
    { section: 'live', icon: 'live_tv', labelKey: 'MIMET_HOME.LIVE' },
    { section: 'series', icon: 'video_library', labelKey: 'MIMET_HOME.SERIES' },
    { section: 'vod', icon: 'movie', labelKey: 'MIMET_HOME.MOVIES' },
];

/** Xtream sources expose live, movie and series catalogs. */
export function isXtreamSource(playlist: PlaylistMeta): boolean {
    return Boolean(playlist.serverUrl) && !playlist.macAddress;
}

/** Xtream sources in the user's source-list order. */
export function sortHomeSources(playlists: PlaylistMeta[]): PlaylistMeta[] {
    return playlists
        .filter(isXtreamSource)
        .sort(
            (a, b) =>
                (a.position ?? Number.MAX_SAFE_INTEGER) -
                (b.position ?? Number.MAX_SAFE_INTEGER)
        );
}

export function mimetHomeSectionLink(
    playlistId: string,
    section: MimetHomeSection
): string[] {
    return ['/workspace', 'xtreams', playlistId, section];
}

/**
 * Mimet-IPTV start screen: three large entries (Live TV, Series, Movies)
 * that open the matching catalog of the selected Xtream source.
 */
@Component({
    selector: 'app-mimet-home',
    imports: [MatIcon, TranslatePipe],
    templateUrl: './mimet-home.component.html',
    styleUrl: './mimet-home.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MimetHomeComponent {
    private readonly router = inject(Router);
    private readonly playlists = inject(Store).selectSignal(
        selectAllPlaylistsMeta
    );

    readonly cards = CARDS;
    readonly sources = computed(() => sortHomeSources(this.playlists()));
    private readonly pickedId = signal<string | null>(null);
    readonly activeSource = computed(() => {
        const sources = this.sources();
        const picked = this.pickedId();
        return sources.find((s) => s._id === picked) ?? sources[0] ?? null;
    });

    pickSource(id: string): void {
        this.pickedId.set(id);
    }

    open(section: MimetHomeSection): void {
        const source = this.activeSource();
        if (!source) {
            void this.router.navigate(['/workspace', 'sources']);
            return;
        }
        void this.router.navigate(mimetHomeSectionLink(source._id, section));
    }

    addSource(): void {
        void this.router.navigate(['/workspace', 'sources']);
    }
}
