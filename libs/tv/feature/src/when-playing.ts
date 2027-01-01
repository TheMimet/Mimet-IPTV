type PlayingVideo = Pick<
    HTMLVideoElement,
    'currentTime' | 'paused' | 'seeking' | 'addEventListener'
> &
    Pick<HTMLVideoElement, 'removeEventListener'>;

/**
 * Mimet: runs `work` once, after the title has played without a break for
 * `steadyMs`. A second request to the provider while the TV still opens the
 * film can compete with it on one-connection accounts. In the owner's logs the
 * films read while opening took 17 s to start, the others 2 s. Returns how to
 * call it off.
 */
export function whenPlaying(
    video: PlayingVideo,
    steadyMs: number,
    work: () => void
): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hold = () => {
        clearTimeout(timer);
        timer = undefined;
    };
    const check = () => {
        if (video.paused || video.seeking || !(video.currentTime > 0)) hold();
        else if (!timer)
            timer = setTimeout(() => {
                stop();
                work();
            }, steadyMs);
    };
    const stop = () => {
        hold();
        video.removeEventListener('timeupdate', check);
        HOLDS.forEach((name) => video.removeEventListener(name, hold));
    };
    video.addEventListener('timeupdate', check);
    HOLDS.forEach((name) => video.addEventListener(name, hold));
    return stop;
}

/** The picture stopped or moved: the TV may be opening the file again. */
const HOLDS = ['waiting', 'seeking', 'pause', 'emptied'];
