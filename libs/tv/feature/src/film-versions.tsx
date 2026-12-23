import { useEffect, useState } from 'preact/hooks';
import {
    positionOf,
    watchLabel,
    watchState,
    type Media,
} from '@iptvnator/tv/util';
import { restoreFocus } from '@iptvnator/tv/ui';
import type { TvModel } from './use-tv';
import { MoreActions } from './watch-actions';

/**
 * Mimet: lists show a film once; its dubbed, subtitled or 4K copies are
 * chosen here. Absent when the source has a single copy.
 */
export function FilmVersions({ tv, item }: { tv: TvModel; item: Media }) {
    const [state, setState] = useState<{ id: string; items: Media[] }>({
        id: '',
        items: [],
    });
    const client = tv.guideClient;
    /** In place, so Back still leaves the film for the list. */
    const show = (copy: Media) => {
        tv.stop();
        tv.setRoute({ ...tv.route, item: copy });
        tv.setSelected(copy);
        restoreFocus('detail-play');
    };
    useEffect(() => {
        // The copies of a film are the same whichever of them is open.
        if (state.items.some((copy) => copy.id === item.id)) return;
        const abort = new AbortController();
        // After the page has drawn: the films take a moment to look through.
        const timer = setTimeout(() => {
            void client
                ?.versions?.(item, abort.signal)
                .then((items) => {
                    if (!abort.signal.aborted) setState({ id: item.id, items });
                })
                .catch(() => undefined);
        }, 300);
        return () => {
            clearTimeout(timer);
            abort.abort();
        };
    }, [item.id, client]);
    const items = state.items.some((copy) => copy.id === item.id)
        ? state.items
        : [];
    if (item.kind !== 'movie' || items.length < 2) return null;
    return (
        <MoreActions
            title="Sürümler"
            label="Filmin diğer sürümleri"
            text={`Sürümler · ${items.length}`}
            focusKey="detail-versions"
            className="film-versions"
        >
            {(close) =>
                items.map((copy) => {
                    const position = positionOf(tv.data, copy);
                    const current = copy.id === item.id;
                    return (
                        <button
                            key={copy.id}
                            {...(current
                                ? { 'data-dialog-initial': true }
                                : {})}
                            aria-current={current ? 'true' : undefined}
                            onClick={() => {
                                close();
                                if (!current) show(copy);
                            }}
                        >
                            {current ? '✓ ' : ''}
                            {copy.title}
                            <small class="muted">
                                {[
                                    copy.categoryName,
                                    watchState(position) !== 'unwatched' &&
                                    position
                                        ? watchLabel(position)
                                        : '',
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </small>
                        </button>
                    );
                })
            }
        </MoreActions>
    );
}
