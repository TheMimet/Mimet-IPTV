import { ChannelCard } from './channel-card';
import { Media, sizedArtwork } from '@iptvnator/tv/util';
export * from './focus';
export function Poster({
    item,
    open,
    saved,
    sourceName,
    focusKey,
    focus,
    rank,
    badge,
    ...attributes
}: {
    item: Media;
    open: (m: Media) => void;
    saved?: boolean;
    sourceName?: string;
    focusKey?: string;
    /** Called when the card gains focus, for a Home preview. */
    focus?: (m: Media) => void;
    /** A place in a ranked row, shown as a large number. */
    rank?: number;
    /** Mimet: a short corner label, such as "Yeni bölüm". */
    badge?: string;
    'data-virtual-index'?: number;
}) {
    if (item.kind === 'live')
        return (
            <ChannelCard
                item={item}
                open={open}
                sourceName={sourceName}
                focusKey={focusKey}
                {...attributes}
            />
        );
    return (
        <button
            {...attributes}
            class={`poster-card ${rank ? 'ranked' : ''}`}
            data-focus={focusKey ?? item.id}
            onClick={() => open(item)}
            onFocus={focus ? () => focus(item) : undefined}
        >
            {rank ? (
                <span class="poster-rank" aria-hidden="true">
                    {rank}
                </span>
            ) : null}
            <span class="poster-art">
                {badge ? <span class="poster-badge">{badge}</span> : null}
                {item.poster ? (
                    <img
                        src={sizedArtwork(item.poster, 185)}
                        loading="lazy"
                        alt=""
                        onError={(e) => {
                            e.currentTarget.style.display = 'none';
                        }}
                    />
                ) : null}
                <span class="poster-fallback">{item.title}</span>
                <small>
                    {item.kind === 'series'
                        ? 'SERIES'
                        : item.kind === 'episode'
                          ? 'EPISODE'
                          : 'FILM'}
                </small>
            </span>
            <strong>{item.title}</strong>
            <span class="muted">
                {sourceName ??
                    (saved ? '♥ Saved' : item.year || 'From your source')}
            </span>
        </button>
    );
}
export function Empty({ children }: { children: preact.ComponentChildren }) {
    return <div class="empty">{children}</div>;
}
