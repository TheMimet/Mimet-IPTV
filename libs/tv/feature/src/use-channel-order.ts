import { useEffect, useState } from 'preact/hooks';
import { restoreFocus } from '@iptvnator/tv/ui';
import type { Media } from '@iptvnator/tv/util';
import { moveFavoriteChannel } from './channel-order';
import type { TvModel } from './use-tv';

/**
 * Reordering "★ Favori kanallarım" with the remote: OK picks a channel,
 * Up/Down carries it, OK drops it. Numbers follow the new order, so the
 * remote's digit keys reach the same channel every evening.
 */
export function useChannelOrder(tv: TvModel, enabled: boolean) {
    const [editing, setEditing] = useState(false);
    const [picked, setPicked] = useState('');
    const [, setRevision] = useState(0);
    useEffect(() => {
        if (!enabled) {
            setEditing(false);
            setPicked('');
        }
    }, [enabled]);
    return {
        enabled,
        editing: enabled && editing,
        picked: enabled && editing ? picked : '',
        toggle: () => {
            setEditing(!editing);
            setPicked('');
        },
        pick: (item: Media) => setPicked(picked === item.id ? '' : item.id),
        key: (event: KeyboardEvent, item: Media) => {
            if (!enabled || !editing || picked !== item.id) return;
            const down = event.key === 'ArrowDown' || event.keyCode === 40;
            const up = event.key === 'ArrowUp' || event.keyCode === 38;
            if (!down && !up) return;
            event.preventDefault();
            event.stopPropagation();
            if (
                !moveFavoriteChannel(
                    tv.data.favorites,
                    tv.data.activeId,
                    item.id,
                    down ? 1 : -1
                )
            )
                tv.setError('Kanal sırası kaydedilemedi. TV hafızası dolu.');
            setRevision((n) => n + 1);
            restoreFocus(item.id, item.id);
        },
    };
}
