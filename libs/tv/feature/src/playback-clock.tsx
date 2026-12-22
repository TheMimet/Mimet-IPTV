import { useEffect, useState } from 'preact/hooks';
import type { RefObject } from 'preact';

type Video = RefObject<HTMLVideoElement>;

const EVENTS = ['timeupdate', 'seeking', 'seeked', 'durationchange'];

/**
 * Draws its caller again at each new second of playback, and only while the
 * viewer can see it. The time and the seek bar are the only parts of the app
 * that move with playback, so nothing else is drawn for it.
 */
function useClock(video: Video, active: boolean) {
    const [, setTick] = useState(0);
    const element = video.current;
    useEffect(() => {
        if (!element || !active) return;
        const moment = () =>
            `${Math.floor(element.currentTime)}/${element.duration}`;
        let shown = moment();
        const tick = () => {
            const now = moment();
            if (now === shown) return;
            shown = now;
            setTick((n) => n + 1);
        };
        EVENTS.forEach((name) => element.addEventListener(name, tick));
        return () =>
            EVENTS.forEach((name) => element.removeEventListener(name, tick));
    }, [element, active]);
    return element;
}

const time = (seconds: number) =>
    Number.isFinite(seconds)
        ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
        : '0:00';

export function PlaybackTime({
    video,
    active,
}: {
    video: Video;
    active: boolean;
}) {
    const element = useClock(video, active);
    return (
        <span>
            {time(element?.currentTime ?? 0)} / {time(element?.duration ?? 0)}
        </span>
    );
}

export function PlaybackSeek({
    video,
    active,
    seekTo,
}: {
    video: Video;
    active: boolean;
    seekTo: (seconds: number) => void;
}) {
    const element = useClock(video, active);
    const duration = element?.duration ?? 0;
    return (
        <label class="seek">
            Playback position
            <input
                aria-label="Playback position"
                type="range"
                min="0"
                max={Number.isFinite(duration) ? duration : 0}
                value={element?.currentTime ?? 0}
                onInput={(e) => seekTo(Number(e.currentTarget.value))}
            />
        </label>
    );
}
