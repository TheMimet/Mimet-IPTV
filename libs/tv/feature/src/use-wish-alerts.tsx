import { useEffect, useRef, useState } from 'preact/hooks';
import {
    wishLabel,
    type Wish,
    type WishFound,
} from '@iptvnator/shared/interfaces';
import { focusKey, restoreFocus } from '@iptvnator/tv/ui';
import type { Media } from '@iptvnator/tv/util';
import { checkWishes, onWishesChange, tvWishesDue, wishMedia } from './wishes';
import type { TvModel } from './use-tv';

/** Home settles first; then the awaited titles are looked up. */
const START_MS = 20000;
/** While the search titles are still being gathered. */
const RETRY_MS = 20000;
/** After a title was put on the list. */
const SOON_MS = 4000;

/**
 * Mimet: says on Home that an awaited film, series or season has arrived.
 * Looks only while Home is idle and the titles are at hand.
 */
export function useWishAlerts(tv: TvModel, blocked: boolean) {
    const [news, setNews] = useState<{ wish: Wish; found: WishFound }[]>([]);
    const origin = useRef('');
    const client = tv.guideClient;
    const source = tv.data.sources.find((s) => s.id === tv.data.activeId);
    const idle = tv.route.view === 'home' && !tv.playing && !!client;
    useEffect(() => {
        if (!idle || !client?.eachTitle || !source) return;
        const abort = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        let running = false;
        const plan = (delay: number) => {
            clearTimeout(timer);
            timer = setTimeout(() => void look(), delay);
        };
        const look = async () => {
            if (running || !tvWishesDue(Date.now())) return;
            if (
                client.titlesReady?.('movie') === false ||
                client.titlesReady?.('series') === false
            )
                return plan(RETRY_MS);
            running = true;
            try {
                const found = await checkWishes(client, source, abort.signal);
                if (found.length && !abort.signal.aborted)
                    setNews((list) => list.concat(found));
            } catch {
                // The next visit to Home looks again.
            } finally {
                running = false;
            }
        };
        plan(START_MS);
        const off = onWishesChange(() => plan(SOON_MS));
        return () => {
            off();
            clearTimeout(timer);
            abort.abort();
        };
    }, [idle, client, source?.id]);
    // Never over a dialog or a reminder: the card waits for them.
    const current = idle && !blocked ? news[0] : undefined;
    const key = current?.wish.key;
    useEffect(() => {
        if (!key) return;
        origin.current = focusKey();
        restoreFocus('wish-open');
    }, [key]);
    const close = () => {
        setNews((list) => list.slice(1));
        if (origin.current) restoreFocus(origin.current);
    };
    return {
        current,
        more: news.length - 1,
        close,
        media: (): Media | undefined =>
            current && wishMedia(source, current.wish, current.found),
    };
}

export function WishCard({
    alerts,
    open,
}: {
    alerts: ReturnType<typeof useWishAlerts>;
    open: (item: Media) => void;
}) {
    const current = alerts.current;
    if (!current) return null;
    return (
        <div
            class="reminder-card"
            role="alertdialog"
            aria-label="Beklediğin geldi"
        >
            <span class="reminder-bell" aria-hidden="true" />
            <div>
                <small>
                    Beklediğin geldi
                    {alerts.more > 0 ? ` · ${alerts.more} tane daha var` : ''}
                </small>
                <strong>{wishLabel(current.wish)}</strong>
            </div>
            <button
                class="primary"
                data-focus="wish-open"
                onClick={() => {
                    const media = alerts.media();
                    alerts.close();
                    if (media) open(media);
                }}
            >
                Aç
            </button>
            <button data-focus="wish-close" onClick={alerts.close}>
                Kapat
            </button>
        </div>
    );
}
