import { Injectable, inject, signal } from '@angular/core';
import {
    XtreamApiService,
    type XtreamCategoryFromDb,
    type XtreamContentItem,
    type XtreamCredentials,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    addWish,
    hasWish,
    markWishesChecked,
    notifyMimetListsChanged,
    onMimetListsChanged,
    parseWishSeason,
    readFoundWishes,
    readWishes,
    removeWish,
    takeNewFinds,
    titleWishes,
    wishesDue,
    WishTitleMatcher,
    type Wish,
    type WishCandidate,
    type WishFound,
} from '@iptvnator/shared/interfaces';
import {
    eachInTurns,
    mimetTitleLink,
    MimetSourceCatalogService,
} from './mimet-source-catalog.service';

export interface MimetWishNews {
    readonly wish: Wish;
    readonly found: WishFound;
}

/** Below this width a browser is a phone: too much to ask unprompted. */
const WIDE_SCREEN = 900;

/**
 * Mimet "Gelince haber ver" in the desktop and phone app: the awaited films,
 * series and seasons, and the look for them in a source.
 */
@Injectable({ providedIn: 'root' })
export class MimetWishesService {
    private readonly api = inject(XtreamApiService);
    private readonly catalog = inject(MimetSourceCatalogService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly store =
        typeof localStorage === 'undefined' ? undefined : localStorage;

    readonly wishes = signal<readonly Wish[]>(readWishes(this.store));
    readonly found = signal(readFoundWishes(this.store));

    constructor() {
        onMimetListsChanged((name) => name === 'wishes' && this.refresh());
    }

    private refresh(): void {
        this.wishes.set(readWishes(this.store));
        this.found.set(readFoundWishes(this.store));
    }

    has(key: string): boolean {
        return hasWish(this.wishes(), key);
    }

    save(wish: Wish): boolean {
        const saved = addWish(this.store, wish);
        if (saved) {
            // Look again soon: the source may already have it.
            markWishesChecked(this.store, 0);
            notifyMimetListsChanged('wishes');
        }
        return saved;
    }

    drop(key: string): void {
        removeWish(this.store, key);
        notifyMimetListsChanged('wishes');
    }

    isDue(now = Date.now()): boolean {
        return wishesDue(this.store, now);
    }

    link(playlistId: string, news: MimetWishNews): string[] | null {
        const { found, wish } = news;
        return found.category
            ? mimetTitleLink(playlistId, wish.kind, found.category, found.id)
            : null;
    }

    /**
     * What the Android app found while it was closed. It has told the
     * viewer already, so it is only remembered.
     */
    remember(rows: unknown, now = Date.now()): void {
        const finds: Record<string, WishCandidate> = {};
        for (const row of Array.isArray(rows) ? rows : []) {
            if (!row?.key || !row.id) continue;
            finds[String(row.key)] = {
                id: String(row.id),
                category: row.category ? String(row.category) : undefined,
                title: String(row.title ?? ''),
            };
        }
        takeNewFinds(this.store, finds, now);
        notifyMimetListsChanged('wishes');
    }

    /**
     * Looks the list up in one source and answers what is new. A phone asks
     * the provider for its titles only when `asked` by the viewer; null
     * means it did not look.
     */
    async check(
        playlistId: string,
        asked = false,
        now = Date.now()
    ): Promise<MimetWishNews[] | null> {
        const credentials = await this.catalog.credentials(playlistId);
        if (!credentials) return null;
        const wishes = readWishes(this.store);
        const finds: Record<string, WishCandidate> = {};
        for (const kind of ['movie', 'series'] as const) {
            const wanted = titleWishes(wishes, kind);
            if (wanted.length === 0) continue;
            const titles = await this.titles(
                playlistId,
                credentials,
                kind,
                asked
            );
            if (!titles) return null;
            const matcher = new WishTitleMatcher(wanted);
            await eachInTurns(titles, (item) =>
                matcher.visit(item.title, item.year, () => item)
            );
            Object.assign(finds, matcher.results());
        }
        Object.assign(
            finds,
            await this.seasons(playlistId, credentials, wishes)
        );
        markWishesChecked(this.store, now);
        const news = takeNewFinds(this.store, finds, now);
        this.refresh();
        return news;
    }

    /**
     * The provider's current titles, not the desktop's stored catalog: that
     * one is only as new as its last refresh.
     */
    private async titles(
        playlistId: string,
        credentials: XtreamCredentials,
        kind: 'movie' | 'series',
        asked: boolean
    ): Promise<(WishCandidate & { year?: unknown })[] | null> {
        const categories = await this.catalog.categories(playlistId, kind);
        if (this.runtime.isElectron) {
            const byProviderId = new Map<string, XtreamCategoryFromDb>();
            categories.forEach((row) =>
                byProviderId.set(String(row.xtream_id), row)
            );
            const rows = (await this.api.getStreams(credentials, kind, {
                suppressErrorLog: true,
            })) as unknown as ProviderTitle[];
            return rows.flatMap((row) => {
                const category = byProviderId.get(String(row.category_id));
                return category
                    ? [
                          {
                              id: String(row.stream_id ?? row.series_id ?? ''),
                              category: String(category.id),
                              title: row.name ?? row.title ?? '',
                              year: row.year,
                          },
                      ]
                    : [];
            });
        }
        if (
            !asked &&
            window.innerWidth < WIDE_SCREEN &&
            !(await this.catalog.isLoaded(playlistId, kind))
        )
            return null;
        const items = await this.catalog.items(playlistId, kind, categories);
        return items.map((item: XtreamContentItem) => ({
            id: String(item.xtream_id),
            category: String(item.category_id),
            title: item.title ?? item.name ?? '',
            year: item.release_year,
        }));
    }

    private async seasons(
        playlistId: string,
        credentials: XtreamCredentials,
        wishes: readonly Wish[]
    ): Promise<Record<string, WishCandidate>> {
        const finds: Record<string, WishCandidate> = {};
        for (const wish of wishes) {
            const season = parseWishSeason(wish.key);
            if (!season) continue;
            const info = await this.api
                .getSeriesInfo(credentials, season.seriesId)
                .catch(() => null);
            const has = Object.entries(info?.episodes ?? {}).some(
                ([number, episodes]) =>
                    Number(number) >= season.season &&
                    Array.isArray(episodes) &&
                    episodes.length > 0
            );
            if (!has) continue;
            const providerCategory = String(info?.info?.category_id ?? '');
            const categories = await this.catalog.categories(
                playlistId,
                'series'
            );
            const category = [...categories.values()].find(
                (row) => String(row.xtream_id) === providerCategory
            );
            finds[wish.key] = {
                id: season.seriesId,
                title: wish.titles[0],
                category: category ? String(category.id) : undefined,
            };
        }
        return finds;
    }
}

interface ProviderTitle {
    readonly stream_id?: number;
    readonly series_id?: number;
    readonly category_id?: string | number;
    readonly name?: string;
    readonly title?: string;
    readonly year?: string | number;
}
