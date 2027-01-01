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
 * A film or episode that shows nothing for this long is opened once more on
 * a new connection: starts take 1.5 to 3 s on the owner's TV, and the ones
 * left waiting took 13 to 17 s or never came, without a word on screen.
 */
export const FILM_START_MS = 10000;
/** After the second opening: time to say that it does not start. */
export const FILM_GIVE_UP_MS = 25000;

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
    /** Opens a silent film again once, then reports it. */
    film(
        video: HTMLVideoElement,
        gone: () => boolean,
        fail: () => void,
        reopen: () => void
    ) {
        // Paused, or the app went to the background: nothing to wait for.
        const idle = () => video.paused || document.hidden;
        const last = () =>
            this.wait(FILM_GIVE_UP_MS, gone, () => {
                if (idle()) return;
                note('Film', FILM_GIVE_UP_MS);
                fail();
            });
        this.wait(FILM_START_MS, gone, () => {
            if (idle()) return;
            // With metadata the TV has the film and only fills its buffer.
            if (video.readyState === 0) {
                note('Film', FILM_START_MS);
                reopen();
            }
            last();
        });
    }
}

const note = (what: string, ms: number) =>
    tvLog().warn('player', `${what} did not start in ${ms / 1000} s`);
