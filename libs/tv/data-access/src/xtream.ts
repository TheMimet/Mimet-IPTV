import {
    XtreamClient,
    xtreamCatalogTimestamp,
    resolveXtreamVodPlaybackSource,
} from '@iptvnator/portal/xtream/client';
import {
    Catalog,
    CatalogSort,
    Kind,
    Media,
    Source,
    ProviderClient,
    rows,
    text,
    artwork,
    identity,
    withSeriesContext,
} from '@iptvnator/tv/util';
import { catchupAddress, xtreamDaySchedule, xtreamGuide } from './xtream-guide';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import type { ProviderGateway } from './gateway';
import { validList, type CatalogCache } from './catalog-cache';
import { CatalogLists } from './catalog-lists';
import { defaultCatalogCache } from './catalog-store';
import { tvLog } from './tv-log';
import { accountUsage, checkAccount, noted } from './account-health';
import { XtreamCatalogOrder } from './xtream-order';
import {
    categoryChoices,
    episodeExtension,
    firstArtwork,
    slimXtreamRows,
} from './xtream-rows';
import { TitleIndex, titleLines, withArtwork } from './xtream-titles';
import { filmVersions } from './xtream-versions';
import { walkTitles } from './xtream-walk';

/** The whole list behind a kind; episodes come from their series. */
const listOf = (kind: Kind) =>
    kind === 'movie' ? 'vod' : kind === 'episode' ? undefined : kind;

/** Categories rarely change; asking again within ten minutes only costs time. */
const CATEGORIES_FRESH_MS = 10 * 60 * 1000;

export class XtreamProvider implements ProviderClient {
    readonly capabilities = {
        live: true,
        movies: true,
        series: true,
        epg: true,
    };
    private client: XtreamClient;
    private lists: CatalogLists;
    private order = new XtreamCatalogOrder();
    private titles: TitleIndex;
    constructor(
        private source: Source,
        transport: ProviderGateway,
        cache: CatalogCache | undefined = defaultCatalogCache()
    ) {
        this.client = new XtreamClient(source, noted(source, transport));
        this.lists = new CatalogLists(
            source,
            async (type, signal) =>
                slimXtreamRows(
                    validList(
                        await this.client.request(
                            type === 'series'
                                ? 'get_series'
                                : `get_${type}_streams`,
                            {},
                            signal
                        )
                    )
                ),
            cache
        );
        // One category per request: the whole film list in one answer froze
        // the owner's TV for 18 s while it was read.
        this.titles = new TitleIndex(
            source.id,
            async (type, signal) =>
                rows(await this.categories(type, signal)).map((r) =>
                    text(r.category_id)
                ),
            (type, category, signal) => this.streams(type, category, signal),
            titleLines(source, transport)
        );
        // An adopted list replaces the one an order was built from; let that go.
        this.lists.watch(() =>
            this.order.retain((type) => this.lists.peek(type))
        );
    }
    async connect(signal: AbortSignal) {
        await checkAccount(this.source.id, () => this.client.account(signal));
        // Searches find their titles ready: gathered once Home has settled.
        this.titles.warmLater(
            (type) => !this.lists.peek(type) && this.lists.unstorable(type)
        );
        return this.source;
    }
    /** Everything a search or a Home row needs is in memory. */
    prepared = () => this.titles.prepared;
    connections = () => accountUsage(this.source.id, this.client);
    revision = (kind: Kind) =>
        this.lists.revision(kind === 'movie' ? 'vod' : kind);
    sync(kind: Kind) {
        const part = listOf(kind);
        return part ? this.lists.sync(part) : undefined;
    }
    update(kind: Kind) {
        const part = listOf(kind);
        return part ? this.lists.update(part) : Promise.resolve(false);
    }
    forgetRefusal(kind: Kind) {
        const part = listOf(kind);
        if (part) this.lists.forgetRefusal(part);
    }
    watch(listener: () => void) {
        return this.lists.watch(listener);
    }
    /**
     * Categories are asked for with every page, so labels stay current. When
     * the provider fails them, a stored list still opens with the categories
     * it answered last, or none.
     */
    /** When each type's categories last arrived; see {@link CATEGORIES_FRESH_MS}. */
    private categoriesAt = new Map<string, number>();
    private async categories(type: string, signal: AbortSignal) {
        const key = `${type}:categories`;
        // On the owner's TV a categories answer takes 8 to 19 s; every page,
        // row and search asked again. A fresh answer is reused for a while.
        const fresh = this.lists.recall(key);
        const at = this.categoriesAt.get(type) ?? 0;
        if (fresh && Date.now() - at < CATEGORIES_FRESH_MS)
            return fresh as unknown[];
        try {
            // A page or an error object is no answer: only a list replaces the last one.
            const value = validList(
                await this.client.request(`get_${type}_categories`, {}, signal)
            );
            this.lists.remember(key, value);
            this.categoriesAt.set(type, Date.now());
            return value;
        } catch (error) {
            if (signal.aborted) throw error;
            const kept = this.lists.recall(key);
            tvLog().warn(
                'lists',
                `Xtream ${type} categories did not load; showing ${kept ? 'the last ones received' : 'none'}`
            );
            return kept ?? [];
        }
    }
    private media(
        raw: Record<string, unknown>,
        kind: Kind,
        categoryName?: string
    ): Media {
        const providerId = text(
            kind === 'series' ? raw.series_id : (raw.stream_id ?? raw.id)
        );
        return {
            id: identity(this.source, kind, providerId),
            sourceId: this.source.id,
            providerId,
            kind,
            title: text(raw.name ?? raw.title),
            addedAt: xtreamCatalogTimestamp(raw, kind === 'series'),
            poster: artwork(raw.stream_icon ?? raw.cover),
            category: text(raw.category_id),
            categoryName,
            backdrop: firstArtwork(raw.backdrop_path),
            description: text(raw.plot ?? raw.description),
            year: text(raw.year ?? raw.releaseDate),
            raw,
        };
    }
    async catalog(
        kind: Kind,
        category: string,
        page: number,
        query: string,
        signal: AbortSignal,
        sort: CatalogSort = 'recent'
    ): Promise<Catalog> {
        const type = kind === 'movie' ? 'vod' : kind;
        // Without the whole list, "all films" opens the first category.
        if (!category && this.lightList(type, '-', query)) {
            const first = (await this.categoryList(kind, signal))[0];
            // Never the whole list instead: on the owner's TV it froze the
            // screen for 18 s. A retry asks for the categories again.
            if (!first)
                throw new Error('No categories arrived from the source');
            category = first.id;
        }
        // Searching without the whole list uses the kept titles.
        const indexed =
            !!query && !this.lists.peek(type) && this.lists.unstorable(type);
        // A first page may adopt a list refreshed in the background; later pages keep theirs.
        const [data, categoryRows] = await Promise.all([
            indexed
                ? this.titles.search(type, query, signal)
                : this.lightList(type, category, query)
                  ? this.categoryRows(type, category, signal)
                  : this.lists.get(type, page === 0, signal),
            this.categories(type, signal),
        ]);
        const categories = categoryChoices(categoryRows);
        const sorted = this.order.rows(
            type,
            data,
            { kind, category, query: indexed ? '' : query, sort, indexed },
            () => !signal.aborted && this.lists.peek(type) === data
        );
        const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
        let shown = sorted.slice(page * 60, (page + 1) * 60);
        if (indexed)
            shown = await withArtwork(type, shown, signal, (c) =>
                this.categoryRows(type, c, signal)
            );
        return {
            items: shown.map((raw) =>
                this.media(raw, kind, categoryNames.get(text(raw.category_id)))
            ),
            total: sorted.length,
            page,
            categories,
        };
    }
    async categoryList(kind: Kind, signal: AbortSignal) {
        const type = kind === 'movie' ? 'vod' : kind;
        return categoryChoices(await this.categories(type, signal));
    }
    /** Whether the whole list is at hand or can be read from the TV quickly. */
    listReady(kind: Kind) {
        const part = listOf(kind);
        return !part || !!this.lists.peek(part) || !this.lists.unstorable(part);
    }
    /** Whether {@link eachTitle} runs without gathering titles first. */
    titlesReady(kind: Kind) {
        return (
            this.listReady(kind) ||
            this.titles.ready(kind === 'movie' ? 'vod' : kind)
        );
    }
    /** A category alone, from the provider, when the whole list would not fit on the TV. */
    private lightList(type: string, category: string, query: string) {
        return (
            !!category &&
            !query &&
            !this.lists.peek(type) &&
            this.lists.unstorable(type)
        );
    }
    /** One category's titles; series are get_series, never get_series_streams. */
    private async streams(type: string, category: string, signal: AbortSignal) {
        return validList(
            await this.client.request(
                type === 'series' ? 'get_series' : `get_${type}_streams`,
                { category_id: category },
                signal
            )
        );
    }
    private pieces = new Map<string, Promise<Record<string, unknown>[]>>();
    private categoryRows(type: string, category: string, signal: AbortSignal) {
        const key = `${type}:${category}`;
        let rows = this.pieces.get(key);
        if (!rows) {
            rows = this.streams(type, category, signal).then(slimXtreamRows);
            rows.catch(() => this.pieces.delete(key));
            this.pieces.set(key, rows);
            // A few categories at most stay in memory.
            if (this.pieces.size > 12)
                this.pieces.delete(this.pieces.keys().next().value as string);
        }
        return rows;
    }
    async eachTitle(
        kind: Kind,
        signal: AbortSignal,
        visit: (
            title: string,
            year: string,
            media: () => Media
        ) => boolean | void
    ) {
        const type = kind === 'movie' ? 'vod' : kind;
        // Without the whole list, the kept titles are walked instead.
        const data =
            !this.lists.peek(type) && this.lists.unstorable(type)
                ? await this.titles.all(type, signal)
                : await this.lists.get(type, false, signal);
        await walkTitles(data, signal, visit, (raw) => this.media(raw, kind));
    }
    /** Mimet: copies of a film among titles at hand; never a download. */
    async versions(item: Media, signal: AbortSignal): Promise<Media[]> {
        const titles =
            this.lists.peek('vod') ??
            (this.titles.ready('vod')
                ? await this.titles.all('vod', signal)
                : await this.pieces.get(`vod:${item.category}`));
        const names = this.lists.recall('vod:categories');
        return (await filmVersions(item, titles, names, signal)).map(
            ({ raw, category }) => this.media(raw, 'movie', category)
        );
    }
    async details(item: Media, signal: AbortSignal): Promise<Media> {
        if (item.kind === 'episode') return item;
        const result = (await this.client.request(
            item.kind === 'series' ? 'get_series_info' : 'get_vod_info',
            {
                [item.kind === 'series' ? 'series_id' : 'vod_id']:
                    item.providerId,
            },
            signal
        )) as Record<string, unknown>;
        const info = (result.info ?? {}) as Record<string, unknown>;
        return {
            ...item,
            raw: { ...item.raw, details: result },
            description: text(info.plot ?? info.description),
            year: text(info.releasedate ?? info.releaseDate),
            poster: artwork(info.movie_image ?? info.cover) ?? item.poster,
            backdrop: firstArtwork(info.backdrop_path),
        };
    }
    async episodes(item: Media, signal: AbortSignal): Promise<Media[]> {
        const detail = item.raw.details
            ? item
            : await this.details(item, signal);
        const data = detail.raw.details as {
            episodes?: Record<string, unknown>;
        };
        const result: Media[] = [];
        Object.keys(data.episodes ?? {}).forEach((season) =>
            rows(data.episodes?.[season]).forEach((r) => {
                const providerId = text(r.id);
                const info = (r.info ?? {}) as Record<string, unknown>;
                result.push(
                    withSeriesContext(
                        {
                            ...this.media(r, 'episode'),
                            id: identity(
                                this.source,
                                'episode',
                                `${item.providerId}:${season}:${providerId}`
                            ),
                            providerId,
                            parentId: item.id,
                            seriesTitle: item.title,
                            seriesYear: item.year,
                            poster: detail.poster || item.poster,
                            episodeStill: artwork(info.movie_image),
                            description: text(info.plot ?? info.description),
                            backdrop: detail.backdrop,
                            season: Number(r.season ?? season),
                            episode: Number(r.episode_num),
                            title: text(r.title) || `Episode ${r.episode_num}`,
                            raw: r,
                        },
                        detail
                    )
                );
            })
        );
        return result;
    }
    epg(item: Media, signal: AbortSignal) {
        return xtreamGuide(this.client, item, signal);
    }
    daySchedule(item: Media, signal: AbortSignal) {
        return xtreamDaySchedule(this.client, item, signal);
    }
    async resolve(item: Media, signal: AbortSignal) {
        const catchup = catchupAddress(this.client, item);
        if (catchup) return { url: catchup };
        if (item.kind === 'live')
            return {
                url: this.client.stream(
                    'live',
                    item.providerId,
                    this.client.formats.includes('m3u8') ||
                        !this.client.formats.length
                        ? 'm3u8'
                        : this.client.formats[0]
                ),
            };
        if (item.kind === 'episode')
            return {
                url: this.client.stream(
                    'series',
                    item.providerId,
                    await episodeExtension(this, item, signal)
                ),
            };
        let source =
            resolveXtreamVodPlaybackSource(
                item.raw.details as XtreamVodDetails
            ) ??
            resolveXtreamVodPlaybackSource({
                movie_data: item.raw,
            } as unknown as XtreamVodDetails);
        if (!source) {
            const detail = await this.details(item, signal);
            source = resolveXtreamVodPlaybackSource(
                detail.raw.details as XtreamVodDetails
            );
        }
        if (!source)
            throw new Error(
                'This movie has no complete stream ID and file extension or direct address.'
            );
        return {
            url:
                source.directSource ??
                this.client.stream(
                    'movie',
                    source.streamId,
                    source.containerExtension
                ),
        };
    }
    dispose() {
        this.titles.dispose();
        this.lists.dispose();
        this.order.clear();
    }
}
