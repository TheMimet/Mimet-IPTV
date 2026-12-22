import { useEffect, useRef } from 'preact/hooks';
import type { TvModel } from './use-tv';

const RED = 403;
const GREEN = 404;
const YELLOW = 405;
const BLUE = 406;

/**
 * Mimet: the remote's coloured keys. Red saves to favorites, green opens
 * the TV guide, yellow changes the subtitle and blue the dub, without going
 * through the buttons on screen. The player's bar appears to show the result.
 */
export function useColourKeys(
    tv: TvModel,
    actions: {
        blocked: boolean;
        guide: () => void;
        subtitle: () => void;
        audio: () => void;
        reveal: () => void;
    }
) {
    const latest = useRef({ tv, actions });
    latest.current = { tv, actions };
    useEffect(() => {
        const key = (event: KeyboardEvent) => {
            const code = event.keyCode;
            if (code < RED || code > BLUE) return;
            const { tv: model, actions: act } = latest.current;
            if (
                act.blocked ||
                document.querySelector('[data-tv-modal]') ||
                (event.target as Element | null)?.matches?.('input, textarea')
            )
                return;
            const view = model.route.view;
            const playing = model.fullscreen ? model.playing : undefined;
            event.preventDefault();
            event.stopImmediatePropagation();
            if (code === RED) {
                const item =
                    playing ??
                    (view === 'detail' || view === 'live'
                        ? model.selected
                        : undefined);
                if (!item) return;
                model.favorite(item);
                if (playing) act.reveal();
            } else if (code === GREEN) {
                if (view === 'live' && (!playing || playing.kind === 'live'))
                    act.guide();
            } else if (playing && playing.kind !== 'live') {
                if (code === YELLOW) act.subtitle();
                else act.audio();
                act.reveal();
            }
        };
        document.addEventListener('keydown', key, true);
        return () => document.removeEventListener('keydown', key, true);
    }, []);
}
