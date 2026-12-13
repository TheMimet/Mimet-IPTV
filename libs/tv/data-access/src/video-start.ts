/**
 * Mimet: how long a live channel may load before the TV tries it as .ts or
 * says it cannot play. On the owner's TV a channel sometimes loaded forever,
 * with no error, and the screen just stayed black (2026-12-13). Channels that
 * work start within 2 to 13 s there.
 */
export const LIVE_START_MS = 15000;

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
