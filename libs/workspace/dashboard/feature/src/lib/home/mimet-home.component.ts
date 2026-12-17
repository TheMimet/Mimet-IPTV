import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    OnInit,
    signal,
    untracked,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatDialog } from '@angular/material/dialog';
import { MimetSourceAlertComponent } from './mimet-source-alert.component';
import { MimetWatchStatsComponent } from './mimet-watch-stats.component';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    DashboardDataService,
    DashboardRecommendationsService,
    DashboardTrendingService,
    MimetCatalogRowsService,
    MimetNewEpisodesService,
} from '@iptvnator/workspace/dashboard/data-access';
import { injectTranslationTick } from '@iptvnator/services';
import { CinemaBillboardComponent } from './cinema/cinema-billboard.component';
import { CinemaRowComponent } from './cinema/cinema-row.component';
import {
    catalogRowCards,
    continueCards,
    fallbackBillboardSlides,
    favoriteCards,
    suggestionCards,
    top10Cards,
} from './cinema/cinema-cards';
import type { CinemaCard } from './cinema/cinema-card.model';
import { DashboardLiveEpgClock } from '../rails/dashboard-live-epg-clock';
import { DashboardLiveEpgPresenter } from '../rails/dashboard-live-epg.presenter';
import { DashboardPortalLiveEpgPresenter } from '../rails/dashboard-portal-live-epg.presenter';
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

const ROW_ITEM_LIMIT = 24;

/**
 * Mimet-IPTV start screen in the style of a streaming service: a top bar
 * with the sections, a full-bleed billboard, then rows of posters
 * (continue watching, top 10, my list, newest titles, provider categories)
 * that grow into an info card on hover.
 */
@Component({
    selector: 'app-mimet-home',
    imports: [
        MatIcon,
        TranslatePipe,
        CinemaBillboardComponent,
        CinemaRowComponent,
        MimetSourceAlertComponent,
    ],
    templateUrl: './mimet-home.component.html',
    styleUrl: './mimet-home.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        DashboardLiveEpgClock,
        DashboardLiveEpgPresenter,
        DashboardPortalLiveEpgPresenter,
    ],
})
export class MimetHomeComponent implements OnInit {
    private readonly router = inject(Router);
    private readonly dialog = inject(MatDialog);
    private readonly store = inject(Store);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    readonly data = inject(DashboardDataService);
    private readonly trending = inject(DashboardTrendingService);
    private readonly suggestions = inject(DashboardRecommendationsService);
    private readonly catalogRows = inject(MimetCatalogRowsService);
    private readonly newEpisodes = inject(MimetNewEpisodesService);
    private readonly playlists = this.store.selectSignal(
        selectAllPlaylistsMeta
    );

    readonly cards = CARDS;

    /** Mimet: weekly watch time on this device. */
    openStats() {
        this.dialog.open(MimetWatchStatsComponent, {
            width: '640px',
            maxWidth: '95vw',
            autoFocus: false,
        });
    }
    readonly sources = computed(() => sortHomeSources(this.playlists()));
    private readonly pickedId = signal<string | null>(null);
    readonly activeSource = computed(() => {
        const sources = this.sources();
        const picked = this.pickedId();
        return sources.find((s) => s._id === picked) ?? sources[0] ?? null;
    });
    readonly searchOpen = signal(false);
    private episodeCheckKey = '';
    readonly scrolled = signal(false);

    /** First M3U source that can be added as Xtream, when none exists yet. */
    readonly convertibleM3u = computed(() =>
        this.sources().length > 0
            ? null
            : (this.playlists().find((p) => xtreamFromM3uSource(p)) ?? null)
    );

    private readonly kindLabel = (type: string): string => {
        this.languageTick();
        if (type === 'live') return this.translate.instant('MIMET_HOME.LIVE');
        return this.translate.instant(
            type === 'series' ? 'MIMET_HOME.SERIES_ONE' : 'MIMET_HOME.MOVIE'
        );
    };

    private readonly continueItems = computed(() => {
        const id = this.activeSource()?._id;
        return this.data
            .continueWatchingItems()
            .filter((item) => item.playlist_id === id)
            .slice(0, ROW_ITEM_LIMIT);
    });

    private readonly favoriteItems = computed(() => {
        const id = this.activeSource()?._id;
        return this.data
            .globalFavoriteItems()
            .filter((item) => item.playlist_id === id && item.type !== 'live')
            .slice(0, ROW_ITEM_LIMIT);
    });

    /** Series ids whose episode count grew since they were last opened. */
    private readonly newSeries = computed(() => {
        const id = this.activeSource()?._id ?? '';
        return new Set(
            [...this.continueItems(), ...this.favoriteItems()]
                .filter((item) => item.type === 'series')
                .map((item) => String(item.xtream_id))
                .filter((seriesId) => this.newEpisodes.isNew(id, seriesId))
        );
    });

    private badged(
        items: readonly { type: string; xtream_id: string | number }[],
        cards: CinemaCard[]
    ): CinemaCard[] {
        const fresh = this.newSeries();
        if (fresh.size === 0) return cards;
        this.languageTick();
        const badge = this.translate.instant('MIMET_HOME.NEW_EPISODE');
        return cards.map((card, index) =>
            items[index]?.type === 'series' &&
            fresh.has(String(items[index].xtream_id))
                ? { ...card, badge }
                : card
        );
    }

    readonly continueRow = computed(() => {
        const items = this.continueItems();
        return this.badged(
            items,
            continueCards(items, this.data, this.kindLabel)
        );
    });

    readonly favoritesRow = computed(() => {
        const items = this.favoriteItems();
        return this.badged(
            items,
            favoriteCards(items, this.data, this.kindLabel)
        );
    });

    /** "New episodes": followed series with episodes not seen yet. */
    readonly newEpisodesRow = computed(() => {
        const seen = new Set<string>();
        const pick = <T extends { type: string; xtream_id: string | number }>(
            items: readonly T[]
        ) =>
            items.filter((item) => {
                const key = String(item.xtream_id);
                if (item.type !== 'series' || seen.has(key)) return false;
                seen.add(key);
                return this.newSeries().has(key);
            });
        const fromContinue = pick(this.continueItems());
        const fromFavorites = pick(this.favoriteItems());
        return [
            ...this.badged(
                fromContinue,
                continueCards(fromContinue, this.data, this.kindLabel)
            ),
            ...this.badged(
                fromFavorites,
                favoriteCards(fromFavorites, this.data, this.kindLabel)
            ),
        ].map((card) => ({ ...card, id: `new:${card.id}` }));
    });

    readonly top10Row = computed(() =>
        this.trending.isAvailable
            ? top10Cards(
                  this.trending.items(),
                  this.activeSource()?._id ?? null,
                  this.kindLabel
              )
            : []
    );

    /** Mimet: "Bunu sevdiysen", TMDB recommendations after recent titles. */
    readonly suggestionRow = computed(() =>
        this.suggestions.isAvailable
            ? suggestionCards(
                  this.suggestions.items(),
                  this.activeSource()?._id ?? null,
                  this.kindLabel
              )
            : []
    );
    readonly suggestionLabel = computed(() => {
        this.languageTick();
        const seeds = this.suggestions.seedTitles();
        return seeds.length === 1
            ? this.translate.instant('MIMET_HOME.SUGGESTIONS_BECAUSE', {
                  title: seeds[0],
              })
            : this.translate.instant('MIMET_HOME.SUGGESTIONS');
    });

    readonly categoryRows = computed(() => {
        const id = this.catalogRows.playlistId();
        if (!id) return [];
        this.languageTick();
        return this.catalogRows.rows().map((row) => ({
            key: row.key,
            kind: row.kind,
            newest: row.newest,
            label: row.newest
                ? this.translate.instant(
                      row.kind === 'movie'
                          ? 'MIMET_HOME.NEW_MOVIES'
                          : 'MIMET_HOME.NEW_SERIES'
                  )
                : row.title,
            seeAll: {
                link: mimetHomeSectionLink(
                    id,
                    row.kind === 'movie' ? 'vod' : 'series'
                ),
            },
            cards: catalogRowCards(row, id, this.data, this.kindLabel),
        }));
    });

    /** Nothing to show in rows (phone, empty cache): big section tiles. */
    readonly showBrowseTiles = computed(
        () =>
            this.categoryRows().length === 0 &&
            this.continueRow().length === 0 &&
            this.favoritesRow().length === 0
    );

    /** The newest catalog titles feature when nothing else can. */
    readonly fallbackSlides = computed(() => {
        const rows = this.categoryRows();
        const newest = rows.find((row) => row.newest);
        return newest
            ? fallbackBillboardSlides(
                  newest.cards,
                  newest.kind,
                  this.activeSource()?.title ?? ''
              )
            : [];
    });

    constructor() {
        effect(() => {
            const id = this.activeSource()?._id ?? null;
            untracked(() => void this.catalogRows.load(id));
        });
        effect(() => {
            const id = this.activeSource()?._id ?? null;
            const series = [...this.continueItems(), ...this.favoriteItems()]
                .filter((item) => item.type === 'series')
                .map((item) => String(item.xtream_id));
            const key = `${id}|${series.join(',')}`;
            if (key === this.episodeCheckKey) return;
            this.episodeCheckKey = key;
            untracked(() => this.newEpisodes.check(id, series));
        });
        inject(DestroyRef).onDestroy(() => this.newEpisodes.stop());
    }

    ngOnInit(): void {
        // Positions are read for the playlists in the history, so the
        // history comes first; together, a cold start showed no row.
        void this.data
            .reloadGlobalRecentItems()
            .then(() => this.data.reloadPlaybackPositions())
            .then(() => this.suggestions.load())
            .catch(() => undefined);
        void this.data.reloadGlobalFavorites().catch(() => undefined);
        void this.data.reloadXtreamRecentlyAddedItems(20);
        void this.trending.load();
    }

    onScroll(event: Event): void {
        const top = (event.target as HTMLElement).scrollTop;
        const scrolled = top > 8;
        if (scrolled !== this.scrolled()) this.scrolled.set(scrolled);
    }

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

    openMyList(): void {
        void this.router.navigate(['/workspace', 'global-favorites']);
    }

    toggleSearch(input: HTMLInputElement): void {
        this.searchOpen.set(true);
        setTimeout(() => input.focus());
    }

    closeSearch(input: HTMLInputElement): void {
        if (!input.value.trim()) this.searchOpen.set(false);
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
