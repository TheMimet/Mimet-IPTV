import { SourceHealthBanner } from './source-health';
import { RecentChannels } from './recent-channels';
import type { HomeFeature } from './use-home-feature';
import { storedMediaPoster } from '@iptvnator/tv/data-access';
import { CatalogOrder, CatalogSortNotice } from './catalog-order';
import { SearchPeople, useSearchPeople } from './search-people';
import {
    Empty,
    HorizontalRail,
    TvSelect,
    Hero,
    VirtualCollection,
    Poster,
} from '@iptvnator/tv/ui';
import { mediaTitle, Media } from '@iptvnator/tv/util';
import { TvModel } from './use-tv';
import { ViewingCard } from './viewing-card';
import { HomeRowStages } from './home-row-stages';
import type { HomeRow } from './home-rows';
import { SMOOTH_ROWS } from './smooth-mode';
export function Home({
    tv,
    feature,
    actions,
    detailsBusy,
    rows = [],
    preview,
    surprise,
    tools,
    badge,
    smooth,
}: {
    /** Mimet "Akıcı mod": only the first rows. */
    smooth?: boolean;
    /** Mimet: a corner label for a poster, such as "Yeni bölüm". */
    badge?: (item: Media) => string | undefined;
    tv: TvModel;
    feature: HomeFeature;
    rows?: HomeRow[];
    preview?: (item: Media) => void;
    surprise?: () => void;
    /** Mimet: more buttons beside "Ne izlesem?". */
    tools?: { key: string; label: string; run: () => void }[];
    actions: {
        open: (item: Media) => void;
        play: (item: Media) => void;
        leave: () => void;
    };
    detailsBusy: boolean;
}) {
    const sourceName = (item: Media) =>
        tv.data.sources.find((s) => s.id === item.sourceId)?.name ??
        'Source unavailable';
    const history = feature.history;
    const catalogSource =
        tv.data.sources.find((s) => s.id === tv.data.activeId)?.name ??
        'Selected source';
    const rails: [string, string, Media[]][] = [
        [
            'favorite-channels',
            'Favorite channels',
            tv
                .favoriteItems()
                .filter((m) => m.kind === 'live')
                .slice(0, 8),
        ],
        [
            'saved-movies',
            'Saved films',
            tv
                .favoriteItems()
                .filter((m) => m.kind === 'movie')
                .slice(-12)
                .reverse(),
        ],
        [
            'saved-series',
            'Saved series',
            tv
                .favoriteItems()
                .filter((m) => m.kind === 'series' || m.kind === 'episode')
                .slice(-12)
                .reverse(),
        ],
        [
            'catalog-movies',
            `Films · ${catalogSource}`,
            tv.home.filter((m) => m.kind === 'movie'),
        ],
        [
            'catalog-series',
            `Series · ${catalogSource}`,
            tv.home.filter((m) => m.kind === 'series'),
        ],
        [
            'catalog-live',
            `On television · ${catalogSource}`,
            tv.home.filter((m) => m.kind === 'live'),
        ],
    ];
    return (
        <>
            <Hero
                item={feature.item}
                progress={feature.progress}
                play={actions.play}
                index={feature.index}
                count={feature.count}
                select={feature.select}
                open={actions.open}
                sourceName={feature.item ? sourceName(feature.item) : undefined}
                detailsBusy={detailsBusy}
                // Always the slim header: the rows start on the first screen.
                compact
                surprise={surprise}
                tools={tools}
            />
            <SourceHealthBanner tv={tv} />
            {history.length ? (
                <section>
                    <h2>Continue watching</h2>
                    <HorizontalRail label="Continue watching">
                        <div class="rail" data-tv-horizontal>
                            {history.map((p) => (
                                <ViewingCard
                                    key={p.item.id}
                                    tv={tv}
                                    progress={p}
                                    actions={actions}
                                />
                            ))}
                        </div>
                    </HorizontalRail>
                </section>
            ) : null}
            <RecentChannels data={tv.data} play={actions.play} />
            <HomeRowStages
                restoreKey={tv.restoreKey}
                rows={[
                    ...(smooth ? rows.slice(0, SMOOTH_ROWS) : rows).map(
                        (row) => ({
                            id: row.id,
                            title: row.title,
                            ranked: row.ranked,
                            cards: () =>
                                row.items.map((item, n) => (
                                    <Poster
                                        key={item.id}
                                        focusKey={JSON.stringify([
                                            'home',
                                            row.id,
                                            item.id,
                                        ])}
                                        item={{
                                            ...item,
                                            title: mediaTitle(item),
                                        }}
                                        open={() => actions.open(item)}
                                        focus={preview}
                                        rank={row.ranked ? n + 1 : undefined}
                                        badge={badge?.(item)}
                                    />
                                )),
                        })
                    ),
                    ...rails
                        .filter(
                            ([id, , list]) =>
                                list.length &&
                                !(smooth && id.indexOf('catalog-') === 0)
                        )
                        .map(([id, title, list]) => ({
                            id,
                            title,
                            cards: () =>
                                list.map((item) => (
                                    <Poster
                                        key={item.id}
                                        focusKey={JSON.stringify([
                                            'home',
                                            id,
                                            item.id,
                                        ])}
                                        item={{
                                            ...item,
                                            title: mediaTitle(item),
                                            poster: storedMediaPoster(
                                                item,
                                                tv.data.sources.find(
                                                    (s) =>
                                                        s.id === item.sourceId
                                                ),
                                                [
                                                    ...tv.home,
                                                    ...tv.favoriteItems(),
                                                ]
                                            ),
                                        }}
                                        open={() => actions.open(item)}
                                        sourceName={sourceName(item)}
                                        focus={preview}
                                        badge={badge?.(item)}
                                    />
                                )),
                        })),
                ]}
            />
            {!history.length &&
            !tv.favoriteItems().length &&
            !tv.home.length &&
            !tv.busy ? (
                <Empty>
                    {tv.data.sources.length ? (
                        <>
                            <p>
                                Watch a title or save a favorite to see it here,
                                across all your sources.
                            </p>
                            <button
                                class="primary"
                                onClick={() => tv.navigate('movies')}
                            >
                                Browse movies
                            </button>
                        </>
                    ) : (
                        <>
                            <h2>Your screen, your sources.</h2>
                            <button
                                class="primary"
                                onClick={() => tv.navigate('sources')}
                            >
                                Add your first source
                            </button>
                        </>
                    )}
                </Empty>
            ) : null}
        </>
    );
}
export function CatalogScreen({ tv }: { tv: TvModel }) {
    const r = tv.route;
    const list = tv.catalog.items;
    const people = useSearchPeople(tv);
    return (
        <>
            <div class="catalog-filters">
                <label>
                    Search this source
                    <input
                        type="search"
                        aria-label="Search this source"
                        value={r.query}
                        onInput={(e) =>
                            tv.setRoute({
                                ...r,
                                query: e.currentTarget.value,
                                page: 0,
                            })
                        }
                    />
                </label>
                {r.view === 'search' ? (
                    <label>
                        Content
                        <TvSelect
                            label="Content type"
                            value={r.kind}
                            options={[
                                { value: 'movie', label: 'Movies' },
                                { value: 'series', label: 'Series' },
                                { value: 'live', label: 'Live TV' },
                            ]}
                            onChange={(value) =>
                                tv.setRoute({
                                    ...r,
                                    kind: value as typeof r.kind,
                                    page: 0,
                                    category: '',
                                })
                            }
                        />
                    </label>
                ) : null}
                <label>
                    Category
                    <TvSelect
                        label="Category"
                        value={r.category}
                        options={[
                            { value: '', label: 'All categories' },
                            ...tv.catalog.categories.map((c) => ({
                                value: c.id,
                                label: c.name,
                            })),
                        ]}
                        onChange={(value) =>
                            tv.setRoute({ ...r, category: value, page: 0 })
                        }
                    />
                </label>
                {r.kind === 'movie' || r.kind === 'series' ? (
                    <CatalogOrder tv={tv} kind={r.kind} />
                ) : null}
            </div>
            <CatalogSortNotice tv={tv} />
            <SearchPeople people={people} open={tv.openPerson} />
            <VirtualCollection
                key={tv.catalogKey}
                layout={r.kind === 'live' ? 'stations' : 'posters'}
                items={list}
                more={tv.hasMore}
                busy={tv.catalogBusy}
                error={tv.catalogError}
                loadMore={tv.loadMore}
                restoreKey={tv.restoreKey}
                restoreScroll={tv.restoreScroll}
                render={(item) => <Poster item={item} open={tv.open} />}
            />
            {!tv.busy && !list.length && !people.length ? (
                <Empty>
                    No titles in this category. Try another category or search.
                    {r.query && !tv.data.tmdb.apiKey.trim() ? (
                        <p>
                            Oyuncu adıyla aramak için Ayarlar’a TMDB anahtarını
                            ekle.
                        </p>
                    ) : null}
                </Empty>
            ) : null}
        </>
    );
}
