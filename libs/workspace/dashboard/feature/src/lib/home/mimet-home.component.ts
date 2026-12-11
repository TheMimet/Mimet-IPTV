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
import { MimetFavoritesRowComponent } from './mimet-favorites-row.component';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    createRandomId,
    extractXtreamCredentialsFromUrl,
    normalizeXtreamServerUrl,
    XTREAM_CONTENT_TYPES,
    type Playlist,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';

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

/**
 * An M3U source whose link is an Xtream download URL
 * (`.../get.php?username=..&password=..`) can be added as an Xtream source.
 */
export function xtreamFromM3uSource(
    playlist: PlaylistMeta
): Pick<Playlist, 'serverUrl' | 'username' | 'password'> | null {
    if (playlist.serverUrl || playlist.macAddress || !playlist.url) {
        return null;
    }
    try {
        const url = new URL(playlist.url.trim());
        if (!/\/(?:get|player_api|panel_api)\.php\/?$/i.test(url.pathname)) {
            return null;
        }
        const credentials = extractXtreamCredentialsFromUrl(playlist.url);
        if (!credentials) {
            return null;
        }
        return {
            serverUrl: normalizeXtreamServerUrl(playlist.url),
            username: credentials.username,
            password: credentials.password,
        };
    } catch {
        return null;
    }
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
    imports: [MatIcon, TranslatePipe, MimetFavoritesRowComponent],
    templateUrl: './mimet-home.component.html',
    styleUrl: './mimet-home.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MimetHomeComponent {
    private readonly router = inject(Router);
    private readonly store = inject(Store);
    private readonly playlists = this.store.selectSignal(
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

    /** First M3U source that can be added as Xtream, when none exists yet. */
    readonly convertibleM3u = computed(() =>
        this.sources().length > 0
            ? null
            : (this.playlists().find((p) => xtreamFromM3uSource(p)) ?? null)
    );

    convertM3u(): void {
        const source = this.convertibleM3u();
        const connection = source ? xtreamFromM3uSource(source) : null;
        if (!source || !connection) {
            return;
        }
        const id = createRandomId();
        this.store.dispatch(
            PlaylistActions.addPlaylist({
                playlist: {
                    _id: id,
                    title: source.title,
                    importDate: new Date().toISOString(),
                    userAgent: source.userAgent || undefined,
                    xtreamContentTypes: [...XTREAM_CONTENT_TYPES],
                    ...connection,
                } as Playlist,
            })
        );
        this.pickedId.set(id);
    }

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

    search(event: Event, term: string): void {
        event.preventDefault();
        const q = term.trim();
        const source = this.activeSource();
        // The global search page exists only in the desktop app; elsewhere
        // (phone, browser) search the active Xtream source.
        const target =
            'electron' in window || !source
                ? ['/workspace', 'search']
                : ['/workspace', 'xtreams', source._id, 'search'];
        void this.router.navigate(target, {
            queryParams: q ? { q } : {},
        });
    }

    addSource(): void {
        void this.router.navigate(['/workspace', 'sources']);
    }
}
