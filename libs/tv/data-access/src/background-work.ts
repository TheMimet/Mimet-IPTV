/**
 * Mimet: long work in small pieces that never gets in the remote's way.
 *
 * On the owner's TV the app went through its 38,000 titles while the viewer
 * was already moving around, on the same thread that draws the screen: every
 * key waited for a piece of that work. The work is now done behind the
 * launch screen, and what is left later stops while keys are pressed.
 */

/** True behind the launch screen: nothing to keep smooth, so work at full speed. */
export const launch = { loading: false };

/** The remote rests this long before background work goes on. */
export const REST_MS = 700;
const LOOK_AGAIN_MS = 150;
/** One piece of work, in ms, while the viewer may press a key at any time. */
const PIECE_MS = 12;
const LAUNCH_PIECE_MS = 40;

let lastInput = 0;
let awaited = 0;
/** The viewer pressed a key or moved the pointer. */
export function noteInput(now = Date.now()) {
    lastInput = now;
}
if (typeof document !== 'undefined' && document.addEventListener)
    ['keydown', 'mousedown', 'wheel'].forEach((name) =>
        document.addEventListener(name, () => noteInput(), true)
    );

/** Runs `work` the viewer is waiting for: it does not give way to keys. */
export async function awaitedWork<T>(work: () => Promise<T>): Promise<T> {
    awaited++;
    try {
        return await work();
    } finally {
        awaited--;
    }
}

/** Something the viewer asked for is being worked on. */
export const viewerWaits = () => awaited > 0;

const inTheWay = () =>
    !launch.loading && !awaited && Date.now() - lastInput < REST_MS;

/**
 * True once a piece of work is done: the caller then awaits a pause. Only
 * then, as one await per title cost the owner's TV seconds per search.
 */
export function breather() {
    let since = Date.now();
    let count = 0;
    return () => {
        if (++count % 16) return false;
        const piece = launch.loading || awaited ? LAUNCH_PIECE_MS : PIECE_MS;
        if (Date.now() - since < piece && !inTheWay()) return false;
        since = Date.now();
        return true;
    };
}

/** Lets the screen through, and waits until the remote rests. */
export const pause = (signal: AbortSignal) =>
    new Promise<void>((done, fail) => {
        const look = () => {
            if (signal.aborted)
                fail(new DOMException('Cancelled', 'AbortError'));
            else if (inTheWay()) setTimeout(look, LOOK_AGAIN_MS);
            else done();
        };
        setTimeout(look, 0);
    });
