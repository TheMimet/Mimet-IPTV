import { useEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { restoreFocus } from '@iptvnator/tv/ui';
import { FAVORITE_CHANNELS, type Media } from '@iptvnator/tv/util';
import { favoriteChannels } from './channel-order';
import type { TvModel } from './use-tv';

/** Same rules as the desktop player: long episodes, first four minutes. */
export const INTRO_WINDOW_SECONDS = 240;
export const INTRO_SKIP_SECONDS = 85;
const MIN_EPISODE_SECONDS = 600;
export const SLEEP_STEPS = [0, 30, 60, 90];
const CHANNEL_ENTRY_MS = 1500;

export function showSkipIntro(
    item: Media | undefined,
    position: number,
    duration: number
) {
    return (
        item?.kind === 'episode' &&
        Number.isFinite(duration) &&
        duration >= MIN_EPISODE_SECONDS &&
        position >= 3 &&
        position <= INTRO_WINDOW_SECONDS
    );
}

/** The channel a typed number or a CH+/CH- press selects in the shown list. */
export function channelTarget(
    list: Media[],
    playing: Media | undefined,
    step: number | { number: number }
): Media | undefined {
    if (!list.length) return undefined;
    if (typeof step !== 'number') return list[step.number - 1];
    const index = list.findIndex((item) => item.id === playing?.id);
    if (index < 0) return list[0];
    return list[(index + step + list.length) % list.length];
}

/** Survives title changes: the timer counts for the whole evening. */
let sleepEndsAt = 0;
let sleepMinutes = 0;

/**
 * Player extras for the TV: an intro skip button, a sleep timer, and
 * channel number / CH+ / CH- keys for live television.
 */
export function usePlayerExtras(
    tv: TvModel,
    video: RefObject<HTMLVideoElement>,
    overlayOpen: boolean
) {
    const [, setTick] = useState(0);
    const [dismissed, setDismissed] = useState('');
    const [entry, setEntry] = useState('');
    const entryTimer = useRef<ReturnType<typeof setTimeout>>();
    const element = video.current;
    const current = tv.fullscreen ? tv.playing : undefined;

    useEffect(() => {
        const id = setInterval(() => {
            if (sleepEndsAt && Date.now() >= sleepEndsAt) {
                sleepEndsAt = 0;
                sleepMinutes = 0;
                tv.player.current?.pause();
                tv.stop();
            }
            setTick((n) => n + 1);
        }, 1000);
        return () => clearInterval(id);
    }, []);

    const skip =
        !!current &&
        dismissed !== current.id &&
        !overlayOpen &&
        showSkipIntro(
            current,
            element?.currentTime ?? 0,
            element?.duration ?? 0
        );
    const skipShown = useRef(false);
    useEffect(() => {
        if (skip && !skipShown.current) restoreFocus('player-skip-intro', '');
        else if (
            !skip &&
            skipShown.current &&
            (!document.activeElement ||
                document.activeElement === document.body)
        )
            restoreFocus('player-toggle', '');
        skipShown.current = skip;
    }, [skip]);

    const latest = useRef({ tv, overlayOpen, entry });
    latest.current = { tv, overlayOpen, entry };
    useEffect(() => {
        const key = (event: KeyboardEvent) => {
            const { tv: model, overlayOpen: open } = latest.current;
            const playing = model.playing;
            if (!model.fullscreen || playing?.kind !== 'live' || open) return;
            if ((event.target as Element | null)?.matches?.('input, textarea'))
                return;
            const list =
                model.route.view !== 'live'
                    ? []
                    : model.route.category === FAVORITE_CHANNELS
                      ? favoriteChannels(
                            model.data.favorites,
                            model.data.activeId
                        )
                      : model.catalog.items;
            const code = event.keyCode;
            const zap = (target?: Media) => {
                if (!target || target.id === playing.id) return;
                model.setSelected(target);
                void model.play(target);
            };
            if (code === 33 || code === 34) {
                event.preventDefault();
                event.stopImmediatePropagation();
                zap(channelTarget(list, playing, code === 33 ? 1 : -1));
                return;
            }
            const digit =
                code >= 48 && code <= 57
                    ? code - 48
                    : code >= 96 && code <= 105
                      ? code - 96
                      : -1;
            if (digit < 0) return;
            event.preventDefault();
            const typed = (latest.current.entry + digit).slice(-4);
            setEntry(typed);
            clearTimeout(entryTimer.current);
            entryTimer.current = setTimeout(() => {
                setEntry('');
                zap(channelTarget(list, playing, { number: Number(typed) }));
            }, CHANNEL_ENTRY_MS);
        };
        document.addEventListener('keydown', key, true);
        return () => {
            document.removeEventListener('keydown', key, true);
            clearTimeout(entryTimer.current);
        };
    }, []);

    const remaining = sleepEndsAt
        ? Math.max(1, Math.ceil((sleepEndsAt - Date.now()) / 60000))
        : 0;
    return {
        skipIntro: skip
            ? () => {
                  const position = element?.currentTime ?? 0;
                  tv.player.current?.seekTo(position + INTRO_SKIP_SECONDS);
                  if (current) setDismissed(current.id);
                  restoreFocus('player-toggle', '');
              }
            : undefined,
        channelEntry: entry,
        sleepLabel: remaining ? `Uyku · ${remaining} dk` : 'Uyku · Kapalı',
        cycleSleep: () => {
            const next =
                SLEEP_STEPS[
                    (SLEEP_STEPS.indexOf(sleepMinutes) + 1) % SLEEP_STEPS.length
                ];
            sleepMinutes = next;
            sleepEndsAt = next ? Date.now() + next * 60000 : 0;
            setTick((n) => n + 1);
        },
    };
}
