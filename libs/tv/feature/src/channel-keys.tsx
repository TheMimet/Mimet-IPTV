import { useEffect, useRef, useState } from 'preact/hooks';
import { restoreFocus } from '@iptvnator/tv/ui';
import { FAVORITE_CHANNELS, type Media } from '@iptvnator/tv/util';
import { favoriteChannels } from './channel-order';
import { channelTarget } from './use-player-extras';
import type { TvModel } from './use-tv';

/** Digits typed this close together make one channel number. */
export const CHANNEL_ENTRY_MS = 1500;
/** How long "12 · TRT 1" or "Kanal 250 yok" stays on screen. */
const CHANNEL_NOTICE_MS = 2500;
/** A number past the loaded channels asks for this many more pages at most. */
const MAX_PAGE_LOADS = 12;

/** Which digit a remote key is, or -1 (top row and number pad). */
export function remoteDigit(code: number) {
    if (code >= 48 && code <= 57) return code - 48;
    if (code >= 96 && code <= 105) return code - 96;
    return -1;
}

/**
 * What a typed number does: 0 alone goes back to the last channel,
 * a number in the list switches to it, a number past the loaded list
 * waits for more pages, and anything else is "not found".
 */
export function channelNumberAction(
    typed: string,
    listLength: number,
    hasMore: boolean
): 'previous' | 'switch' | 'load' | 'missing' {
    const number = Number(typed);
    if (!number) return 'previous';
    if (number <= listLength) return 'switch';
    return hasMore ? 'load' : 'missing';
}

/** The numbered list the Live screen shows for the open category. */
function shownChannels(tv: TvModel): Media[] {
    if (tv.route.view !== 'live') return [];
    return tv.route.category === FAVORITE_CHANNELS
        ? favoriteChannels(tv.data.favorites, tv.data.activeId)
        : tv.catalog.items;
}

/**
 * Channel up and down from the phone: through the list on screen, or, when
 * the channel was opened from elsewhere, through the favorite channels.
 */
export function stepChannel(tv: TvModel, by: 1 | -1) {
    if (tv.playing?.kind !== 'live' && tv.route.view !== 'live') return;
    const shown = shownChannels(tv);
    const list = shown.length
        ? shown
        : favoriteChannels(tv.data.favorites, tv.data.activeId);
    const target = channelTarget(list, tv.playing, by);
    if (!target || target.id === tv.playing?.id) return;
    tv.setSelected(target);
    void tv.play(target);
}

/**
 * Mimet quick channel switching with the remote, on the Live TV screen and
 * over live television: type a channel number (as numbered in the list),
 * CH+/CH- step through the list, and 0 goes back to the last channel.
 */
export function useChannelKeys(
    tv: TvModel,
    overlayOpen: boolean,
    previous: { play: () => void; pending: boolean }
) {
    const [entry, setEntry] = useState('');
    const [notice, setNotice] = useState('');
    const timers = useRef<{
        entry?: ReturnType<typeof setTimeout>;
        notice?: ReturnType<typeof setTimeout>;
    }>({});
    /** A number past the loaded list, waiting for the next page. */
    const waiting = useRef<{ typed: string; loads: number } | null>(null);
    /** Digits typed so far, read by the key listener. */
    const entryNow = useRef('');
    const latest = useRef({ tv, overlayOpen, previous });
    latest.current = { tv, overlayOpen, previous };

    const show = (text: string) => {
        setNotice(text);
        clearTimeout(timers.current.notice);
        timers.current.notice = setTimeout(
            () => setNotice(''),
            CHANNEL_NOTICE_MS
        );
    };
    const zap = (target: Media | undefined, label: string) => {
        const model = latest.current.tv;
        if (!target) return;
        show(`${label} · ${target.title}`);
        if (target.id === model.playing?.id) return;
        model.setSelected(target);
        void model.play(target);
        if (!model.fullscreen) restoreFocus(target.id, '');
    };
    const commit = (typed: string, loads = 0) => {
        const { tv: model, previous: back } = latest.current;
        const list = shownChannels(model);
        const action = channelNumberAction(
            typed,
            list.length,
            model.hasMore && model.route.category !== FAVORITE_CHANNELS
        );
        if (action === 'previous') {
            const last = model.previousChannel;
            if (!last || back.pending) return show('Önceki kanal yok');
            // On the Live screen the last channel of this source previews in place.
            if (!model.fullscreen && last.sourceId === model.data.activeId)
                return zap(last, '↺');
            show(`↺ ${last.title}`);
            back.play();
            return;
        }
        if (action === 'switch')
            return zap(
                channelTarget(list, model.playing, { number: Number(typed) }),
                typed
            );
        if (action === 'load') {
            if (loads < MAX_PAGE_LOADS) {
                waiting.current = { typed, loads: loads + 1 };
                setEntry(typed);
                if (!model.catalogBusy) model.loadMore();
                return;
            }
        }
        waiting.current = null;
        setEntry('');
        show(`Kanal ${typed} yok`);
    };

    // A waited-for page arrived: try the number again.
    const loaded = tv.catalog.items.length;
    useEffect(() => {
        const wait = waiting.current;
        if (!wait || tv.catalogBusy) return;
        if (tv.catalogError) {
            waiting.current = null;
            setEntry('');
            show('Kanallar yüklenemedi');
            return;
        }
        waiting.current = null;
        setEntry('');
        commit(wait.typed, wait.loads);
    }, [loaded, tv.catalogBusy, tv.catalogError]);

    useEffect(() => {
        const key = (event: KeyboardEvent) => {
            const { tv: model, overlayOpen: open } = latest.current;
            if (open || document.querySelector('[data-tv-modal]')) return;
            const live = model.playing?.kind === 'live';
            if (model.fullscreen ? !live : model.route.view !== 'live') return;
            if (
                (event.target as Element | null)?.matches?.(
                    'input, textarea, select'
                )
            )
                return;
            const code = event.keyCode;
            if ((code === 33 || code === 34) && model.fullscreen) {
                event.preventDefault();
                event.stopImmediatePropagation();
                const list = shownChannels(model);
                const target = channelTarget(
                    list,
                    model.playing,
                    code === 33 ? 1 : -1
                );
                const index = target ? list.indexOf(target) : -1;
                zap(target, String(index + 1));
                return;
            }
            const digit = remoteDigit(code);
            if (digit < 0) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            waiting.current = null;
            setNotice('');
            const typed =
                (timers.current.entry ? entryNow.current : '') + digit;
            const value = typed.slice(-4);
            entryNow.current = value;
            setEntry(value);
            clearTimeout(timers.current.entry);
            timers.current.entry = setTimeout(() => {
                timers.current.entry = undefined;
                entryNow.current = '';
                setEntry('');
                commit(value);
            }, CHANNEL_ENTRY_MS);
        };
        document.addEventListener('keydown', key, true);
        return () => {
            document.removeEventListener('keydown', key, true);
            clearTimeout(timers.current.entry);
            clearTimeout(timers.current.notice);
        };
    }, []);
    return { entry, notice };
}

/** The typed number, or what it switched to, in the top right corner. */
export function ChannelEntry({
    keys,
}: {
    keys: { entry: string; notice: string };
}) {
    if (keys.entry)
        return (
            <div class="channel-entry" role="status">
                {keys.entry}
                <span class="channel-entry-cursor">_</span>
            </div>
        );
    if (keys.notice)
        return (
            <div class="channel-entry channel-entry-notice" role="status">
                {keys.notice}
            </div>
        );
    return null;
}
