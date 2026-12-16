import { ChannelLogo, Empty, VirtualCollection } from '@iptvnator/tv/ui';
import type { TvModel } from './use-tv';
import { FAVORITE_CHANNELS } from '@iptvnator/tv/util';
import { favoriteChannels } from './channel-order';
import { useChannelOrder } from './use-channel-order';
import { cachedNowNext, useGuideRevision } from './use-now-next';
import { NowLine } from './live-now-next';
import { isDeadChannel } from './use-live-health';
import { categoryKey, useLiveBrowse } from './use-live-browse';
export function LiveChannels({
    tv,
    browse,
    overlay = false,
}: {
    tv: TvModel;
    overlay?: boolean;
    browse: ReturnType<typeof useLiveBrowse>;
}) {
    const favorites = tv.route.category === FAVORITE_CHANNELS;
    const order = useChannelOrder(tv, favorites && !browse.categoriesOpen);
    useGuideRevision();
    const shown = favorites
        ? favoriteChannels(tv.data.favorites, tv.data.activeId)
        : tv.catalog.items;
    const pinned =
        tv.playing &&
        tv.route.category === tv.playingCategory &&
        !shown.some((item) => item.id === tv.playing?.id)
            ? tv.playing
            : undefined;
    const items = pinned ? [pinned, ...shown] : shown;
    return (
        <section
            class="channel-pane"
            aria-label={
                browse.categoriesOpen ? 'Channel categories' : 'Channels'
            }
        >
            <div class="channel-pane-header">
                {browse.categoriesOpen ? (
                    <h2>Categories</h2>
                ) : (
                    <button
                        data-focus="live-categories"
                        onClick={browse.back}
                        aria-label="Back to categories"
                    >
                        <span aria-hidden="true">← </span>
                        {browse.categoryName}
                    </button>
                )}
                {order.enabled ? (
                    <button
                        data-focus="channel-order"
                        aria-pressed={order.editing}
                        onClick={order.toggle}
                    >
                        {order.editing ? '✓ Bitti' : '⇅ Sırayı düzenle'}
                    </button>
                ) : null}
                <span class="muted">
                    {order.editing
                        ? 'OK: kanalı seç · ▲▼: taşı · OK: bırak'
                        : browse.categoriesOpen
                          ? 'Choose a category'
                          : overlay
                            ? 'OK: switch channel · Back: close'
                            : 'OK: preview · OK again: fullscreen'}
                </span>
            </div>
            <div
                class="channels"
                key={browse.categoriesOpen ? 'categories' : tv.catalogKey}
            >
                {browse.categoriesOpen ? (
                    <VirtualCollection
                        layout="channels"
                        items={browse.categories}
                        restoreKey={categoryKey(tv.route.category)}
                        restoreScroll={browse.categoryScroll}
                        render={(category) => (
                            <button
                                class="live-category"
                                data-focus={category.id}
                                aria-pressed={
                                    category.categoryId === tv.route.category
                                }
                                onClick={() =>
                                    browse.choose(category.categoryId)
                                }
                            >
                                <strong>{category.name}</strong>
                                <span aria-hidden="true">→</span>
                            </button>
                        )}
                    />
                ) : (
                    <VirtualCollection
                        layout="channels"
                        items={items}
                        more={tv.hasMore}
                        busy={tv.catalogBusy}
                        error={tv.catalogError}
                        loadMore={tv.loadMore}
                        restoreKey={browse.channelKey}
                        restoreScroll={browse.channelScroll}
                        render={(item, n) => (
                            <button
                                class={`channel ${tv.playing?.id === item.id && tv.player.current?.hasConfirmedPlayback ? 'is-playing' : ''} ${order.picked === item.id ? 'is-picked' : ''}`}
                                data-focus={item.id}
                                aria-pressed={tv.selected?.id === item.id}
                                onFocus={() => tv.setSelected(item)}
                                onKeyDown={(event) => order.key(event, item)}
                                onClick={() => {
                                    if (order.editing) return order.pick(item);
                                    tv.setSelected(item);
                                    void tv.play(item);
                                }}
                            >
                                <span class="channel-number">
                                    {item === pinned
                                        ? '●'
                                        : String(
                                              n + 1 - (pinned ? 1 : 0)
                                          ).padStart(2, '0')}
                                </span>
                                <ChannelLogo src={item.poster} />
                                <span>
                                    <strong>
                                        {isDeadChannel(item.id) ? (
                                            <span
                                                class="channel-dead"
                                                title="Son denemede açılmadı"
                                            >
                                                ⚠{' '}
                                            </span>
                                        ) : null}
                                        {item.title}
                                    </strong>
                                    <small>
                                        {cachedNowNext(item.id)?.now &&
                                        tv.playing?.id !== item.id ? (
                                            <NowLine id={item.id} />
                                        ) : tv.playing?.id === item.id ? (
                                            tv.player.current
                                                ?.hasConfirmedPlayback ? (
                                                '● Playing'
                                            ) : (
                                                'Starting / paused'
                                            )
                                        ) : (
                                            (tv.data.sources.find(
                                                (source) =>
                                                    source.id === item.sourceId
                                            )?.name ?? 'Source unavailable')
                                        )}
                                    </small>
                                </span>
                            </button>
                        )}
                    />
                )}
                {!browse.categoriesOpen &&
                !tv.busy &&
                !tv.catalogError &&
                !items.length ? (
                    <Empty>No channels in this category.</Empty>
                ) : null}
                {browse.categoriesOpen && tv.catalogError ? (
                    <div role="alert" class="load-more-status">
                        {tv.catalogError}{' '}
                        <button onClick={tv.loadMore}>Retry loading</button>
                    </div>
                ) : null}
            </div>
        </section>
    );
}
