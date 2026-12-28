import { inject, Injectable, signal } from '@angular/core';
import { TmdbApiService, TmdbRuntimeService } from '@iptvnator/services';
import {
    FOR_YOU_MIN,
    forYouRow,
    forYouSource,
    onSharedValue,
    readForYou,
    SYNC_SETTING_FOR_YOU,
    watchSyncAccount,
    type ForYouReader,
    type ForYouTitle,
} from '@iptvnator/shared/interfaces';
import {
    forYouCandidates,
    tmdbPosterUrl,
    type ForYouSeed,
} from '@iptvnator/shared/tmdb';
import {
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
    type XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import { DashboardDataService } from './dashboard-data.service';
import {
    toMimetRowItem,
    type MimetCatalogRow,
    type MimetCatalogRowItem,
} from './mimet-catalog-row.util';
import type { MimetPopularCatalog } from './mimet-popular-rows.service';

/** Titles compared before the screen gets a turn. */
const CHUNK = 2000;

type Kind = ForYouTitle['kind'];
type Categories = Record<Kind, readonly XtreamCategoryFromDb[]>;

/**
 * Mimet "Bu hafta senin için": ten titles a week after what was watched
 * lately, the same on every device of the account. Matched in the catalog
 * the category rows just read, like the popular rows; a phone, which never
 * reads the whole catalog, shows the list another device made.
 */
@Injectable({ providedIn: 'root' })
export class MimetForYouService {
    private readonly data = inject(DashboardDataService);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly api = inject(TmdbApiService);
    private readonly runtime = inject(TmdbRuntimeService);
    private readonly byPlaylist = signal<
        ReadonlyMap<string, readonly MimetCatalogRow[]>
    >(new Map());
    private readonly categories = new Map<string, Categories>();

    constructor() {
        // Another device made this week's list.
        onSharedValue((key) => {
            if (key !== SYNC_SETTING_FOR_YOU) return;
            for (const [id, known] of this.categories)
                void this.shared(id, known.movie, known.series);
        });
    }

    /** One row per title: films and series stand in one order. */
    rows(playlistId: string): readonly MimetCatalogRow[] {
        return this.byPlaylist().get(playlistId) ?? [];
    }

    /** The kept list by its places in the source, without any catalog. */
    async shared(
        playlistId: string,
        movie: readonly XtreamCategoryFromDb[],
        series: readonly XtreamCategoryFromDb[]
    ): Promise<void> {
        const categories = { movie, series };
        this.categories.set(playlistId, categories);
        const list = readForYou(window.localStorage);
        const tag = await this.tag(playlistId).catch(() => '');
        if (!list || !tag || list.source !== tag) return;
        const items: { kind: Kind; item: MimetCatalogRowItem }[] = [];
        for (const title of list.titles) {
            const category = visible(categories[title.kind]).find(
                (row) => row.xtream_id === Number(title.place.category)
            );
            if (!category) continue;
            items.push({
                kind: title.kind,
                item: {
                    xtreamId: Number(title.place.id),
                    categoryId: category.id,
                    title: title.titles[0],
                    posterUrl: tmdbPosterUrl(title.poster),
                    rating: null,
                    addedAt: 0,
                },
            });
        }
        this.show(playlistId, items);
    }

    /** Never rejects: without a list the start screen has no such row. */
    async match(
        playlistId: string,
        catalog: MimetPopularCatalog
    ): Promise<void> {
        const categories = {
            movie: catalog.movieCategories,
            series: catalog.seriesCategories,
        };
        try {
            if (!this.runtime.isEnabled()) {
                await this.shared(
                    playlistId,
                    categories.movie,
                    categories.series
                );
                return;
            }
            const found = await forYouRow<XtreamContentItem>(
                window.localStorage,
                Date.now(),
                {
                    tag: await this.tag(playlistId),
                    read: catalogReader(catalog, categories),
                    place: (item) => ({
                        id: String(item.xtream_id),
                        // The desktop app's own row number means nothing
                        // on another device.
                        category: String(
                            [...categories.movie, ...categories.series].find(
                                (row) =>
                                    String(row.id) === String(item.category_id)
                            )?.xtream_id ?? ''
                        ),
                    }),
                    candidates: () => this.candidates(playlistId),
                }
            );
            this.show(
                playlistId,
                found.map(({ title, item }) => ({
                    kind: title.kind,
                    item: toMimetRowItem(item),
                }))
            );
            this.categories.set(playlistId, categories);
        } catch (error) {
            console.warn('[MimetHome] Weekly list unavailable', error);
        }
    }

    private show(
        playlistId: string,
        items: readonly { kind: Kind; item: MimetCatalogRowItem }[]
    ): void {
        const rows =
            items.length < FOR_YOU_MIN
                ? []
                : items.map(({ kind, item }) => ({
                      key: `for-you:${kind}`,
                      kind,
                      title: '',
                      newest: false,
                      items: [item],
                  }));
        this.byPlaylist.update((all) => new Map(all).set(playlistId, rows));
    }

    private async tag(playlistId: string): Promise<string> {
        const playlist = await this.dataSource.getPlaylist(playlistId);
        return forYouSource(
            watchSyncAccount(
                playlist?.serverUrl,
                playlist?.username,
                playlist?.password
            )
        );
    }

    private async candidates(playlistId: string): Promise<ForYouTitle[]> {
        if (!this.data.globalRecentLoaded())
            await this.data.reloadGlobalRecentItems();
        const history = this.data
            .globalRecentVodItems()
            .filter((item) => item.playlist_id === playlistId)
            .map((item): ForYouSeed => ({
                kind: item.type === 'movie' ? 'movie' : 'series',
                title: item.title,
                tmdbId: item.tmdb_id,
                year: item.release_year,
            }));
        return forYouCandidates(
            this.api,
            history,
            this.runtime.language(),
            this.runtime.apiKey()
        );
    }
}

function visible(
    categories: readonly XtreamCategoryFromDb[]
): XtreamCategoryFromDb[] {
    return categories.filter((row) => !row.hidden && !row.locked);
}

function catalogReader(
    catalog: MimetPopularCatalog,
    categories: Categories
): ForYouReader<XtreamContentItem> {
    return async (kind, visit) => {
        const shown = new Set(
            visible(categories[kind]).map((row) => String(row.id))
        );
        const content = kind === 'movie' ? catalog.movies : catalog.series;
        for (let index = 0; index < content.length; index++) {
            if (index > 0 && index % CHUNK === 0)
                await new Promise((done) => setTimeout(done, 0));
            const item = content[index];
            visit(item.title ?? '', item.release_year, () =>
                shown.has(String(item.category_id)) ? item : undefined
            );
        }
    };
}
