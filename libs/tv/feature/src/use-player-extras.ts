import { useEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { restoreFocus } from '@iptvnator/tv/ui';
import type { Media } from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

/** Same rules as the desktop player: long episodes, first four minutes. */
export const INTRO_WINDOW_SECONDS = 240;
export const INTRO_SKIP_SECONDS = 85;
const MIN_EPISODE_SECONDS = 600;
export const SLEEP_STEPS = [0, 30, 60, 90];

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
const sleepMinutesLeft = () =>
    sleepEndsAt
        ? Math.max(1, Math.ceil((sleepEndsAt - Date.now()) / 60000))
        : 0;

/**
 * Player extras for the TV: an intro skip button and a sleep timer.
 * Channel number and CH+/CH- keys live in channel-keys.tsx.
 */
export function usePlayerExtras(
    tv: TvModel,
    video: RefObject<HTMLVideoElement>,
    overlayOpen: boolean
) {
    const [, setTick] = useState(0);
    const [dismissed, setDismissed] = useState('');
    const element = video.current;
    const current = tv.fullscreen ? tv.playing : undefined;

    const latest = useRef((): string => '');
    const shown = useRef('');
    latest.current = () =>
        [
            showSkipIntro(
                current,
                video.current?.currentTime ?? 0,
                video.current?.duration ?? 0
            ),
            sleepMinutesLeft(),
        ].join();

    useEffect(() => {
        const id = setInterval(() => {
            if (sleepEndsAt && Date.now() >= sleepEndsAt) {
                sleepEndsAt = 0;
                sleepMinutes = 0;
                tv.player.current?.pause();
                tv.stop();
            }
            // Drawn again only when the button or the label changes.
            const state = latest.current();
            if (state === shown.current) return;
            shown.current = state;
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

    const remaining = sleepMinutesLeft();
    return {
        skipIntro: skip
            ? () => {
                  const position = element?.currentTime ?? 0;
                  tv.player.current?.seekTo(position + INTRO_SKIP_SECONDS);
                  if (current) setDismissed(current.id);
                  restoreFocus('player-toggle', '');
              }
            : undefined,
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
