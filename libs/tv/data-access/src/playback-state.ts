/**
 * Playback moves four times a second, and telling the app each time drew
 * the whole screen again: a third of the owner's TV processor. This answers
 * true only when something but the position is new.
 */
export function playbackState(video: HTMLVideoElement) {
    let known = '';
    return (restoring: boolean) => {
        const { paused, ended, duration } = video;
        const state = [paused, ended, duration > 0, restoring].join();
        if (state === known) return false;
        known = state;
        return true;
    };
}
