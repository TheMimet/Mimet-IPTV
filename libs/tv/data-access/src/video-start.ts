import { tvLog } from './tv-log';

/**
 * Mimet: how long a live channel may load before the TV tries it as .ts or
 * says it cannot play. On the owner's TV a channel sometimes loaded forever,
 * with no error, and the screen just stayed black (2026-12-13). Most
 * channels start within 2 s there; the two that did not in January 2027
 * played 2 s after the change to .ts.
 */
export const LIVE_START_MS = 10000;
/**
 * A film or episode that shows nothing for this long is opened again on a
 * new connection, then once more after a longer wait: starts take 1.5 to 3 s
 * on the owner's TV, and the ones left waiting never came. A provider that
 * had just lost a connection took 36 s to answer again (2027-01-01), so the
 * viewer is told only after all of them: 65 s in all.
 */
export const FILM_START_MS = [10000, 25000, 30000];

/** Whether the video can be moved to `target` seconds now. */
export function seekReady(v: HTMLVideoElement, target: number) {
    for (let i = 0; i < v.seekable.length; i++)
        if (v.seekable.start(i) <= target && v.seekable.end(i) >= target)
            return true;
    return !(
        v.seekable.length ||
        v.readyState < 3 ||
        !Number.isFinite(v.duration) ||
        v.duration <= 0
    );
}

/** `seconds` within the film. */
export const seekTarget = (v: HTMLVideoElement, seconds: number) =>
    Math.max(
        0,
        Number.isFinite(v.duration) && v.duration > 0
            ? Math.min(v.duration, seconds)
            : seconds
    );

/** Whether `source` itself is running, not one that was just replaced. */
export const showsPicture = (v: HTMLVideoElement, source: string) =>
    v.currentSrc === source && v.readyState >= 2 && !v.paused && !v.ended;

/** Waits for a title to start; each new wait replaces the last one. */
export class StartWatch {
    private timer?: ReturnType<typeof setTimeout>;
    stop() {
        clearTimeout(this.timer);
    }
    private wait(ms: number, gone: () => boolean, late: () => void) {
        this.stop();
        this.timer = setTimeout(() => {
            if (!gone()) late();
        }, ms);
    }
    live(gone: () => boolean, late: () => void) {
        this.wait(LIVE_START_MS, gone, () => {
            note('Live', LIVE_START_MS);
            late();
        });
    }
    /** Opens a silent film again, twice at most, then reports it. */
    film(
        video: HTMLVideoElement,
        gone: () => boolean,
        fail: () => void,
        reopen: () => void,
        turn = 0
    ) {
        this.wait(FILM_START_MS[turn], gone, () => {
            // Paused, or the app went to the background: nothing to wait for.
            if (video.paused || document.hidden) return;
            note('Film', FILM_START_MS[turn]);
            if (turn === FILM_START_MS.length - 1) return fail();
            // With metadata the TV has the film and only fills its buffer.
            if (video.readyState === 0) reopen();
            this.film(video, gone, fail, reopen, turn + 1);
        });
    }
}

const note = (what: string, ms: number) =>
    tvLog().warn('player', `${what} did not start in ${ms / 1000} s`);
