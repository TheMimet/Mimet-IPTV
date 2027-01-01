import { viewerWaits } from './background-work';

/**
 * Mimet: requests to the provider that give way to the stream.
 *
 * On the owner's TV the app read 299 channel categories one after another,
 * 160 s long, while a film was being opened (2027-01-01): the provider slowed
 * everything down and refused the film. Lists are now read while nothing
 * plays; playback stops the ones under way, and they start over afterwards.
 * Only what the viewer is waiting for goes on beside a stream.
 */
let playing = false;
const running = new Set<AbortController>();
const LOOK_AGAIN_MS = 500;

/** True while a film or channel is open. */
export const streamOpen = () => playing;

/** True while something plays; search titles are gathered after. */
export function pauseTitleWarm(paused: boolean) {
    playing = paused;
    if (paused && !viewerWaits())
        Array.from(running).forEach((own) => own.abort());
}

const cancelled = () => new DOMException('Cancelled', 'AbortError');

export const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((done, fail) => {
        if (signal.aborted) return fail(cancelled());
        const stop = () => {
            clearTimeout(timer);
            fail(cancelled());
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', stop);
            done();
        }, ms);
        signal.addEventListener('abort', stop);
    });

/**
 * One try at `work`, stopped by playback. Stopped work answers undefined or
 * fails; `gaveWay` says that playback was the reason.
 */
export async function givingWay<T>(
    work: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal
): Promise<{ value?: T; gaveWay: boolean }> {
    if (signal.aborted) throw cancelled();
    const own = new AbortController();
    const stop = () => own.abort();
    signal.addEventListener('abort', stop);
    running.add(own);
    try {
        const value = await work(own.signal);
        return {
            value,
            gaveWay: value === undefined && own.signal.aborted,
        };
    } catch (error) {
        if (signal.aborted || !own.signal.aborted) throw error;
        return { gaveWay: true };
    } finally {
        running.delete(own);
        signal.removeEventListener('abort', stop);
    }
}

/** Runs `work` while nothing plays, from the start again when it gave way. */
export async function besidePlayback<T>(
    work: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal
): Promise<T> {
    for (;;) {
        while (playing && !viewerWaits()) await wait(LOOK_AGAIN_MS, signal);
        const { value, gaveWay } = await givingWay(work, signal);
        if (signal.aborted) throw cancelled();
        if (!gaveWay) return value as T;
    }
}
