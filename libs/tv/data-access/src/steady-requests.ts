import { streamOpen } from './beside-playback';
import { tvLog } from './tv-log';

/**
 * Mimet: keeps requests to the provider moving.
 *
 * - At most {@link MOST_AT_ONCE} run side by side. A browser opens six
 *   connections per server, and pictures need some of them too. The newest
 *   request goes first: it is the page the viewer is looking at.
 * - One that stays silent is asked again on another connection, while the
 *   first may still answer. A connection can die without a word (TV standby,
 *   Wi-Fi, a provider's worker); the request on it used to wait 35 s.
 */
export const MOST_AT_ONCE = 4;
/** While a film or channel is open: the provider's answers belong to it. */
export const MOST_BESIDE_STREAM = 2;
/** Silence after which the same request is sent once more, twice at most. */
export const ASK_AGAIN_MS = [4_000, 7_000];
/** Repeats running at the same time, for all requests together. */
const MOST_REPEATS = 2;

export class RequestQueue {
    private running = 0;
    private waiting: { start: () => void }[] = [];
    constructor(private readonly most = MOST_AT_ONCE) {}
    private room() {
        return streamOpen()
            ? Math.min(this.most, MOST_BESIDE_STREAM)
            : this.most;
    }
    /** Runs `work` when there is room; the newest waiting one first. */
    async run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
        if (this.running >= this.room()) await this.turn(signal);
        else this.running++;
        try {
            return await work();
        } finally {
            this.running--;
            while (this.waiting.length && this.running < this.room()) {
                this.running++;
                this.waiting.pop()?.start();
            }
        }
    }
    private turn(signal: AbortSignal) {
        return new Promise<void>((resolve, reject) => {
            const stop = () => {
                this.waiting = this.waiting.filter((w) => w !== entry);
                reject(new DOMException('Aborted', 'AbortError'));
            };
            const entry = {
                start: () => {
                    signal.removeEventListener('abort', stop);
                    resolve();
                },
            };
            if (signal.aborted) return stop();
            signal.addEventListener('abort', stop);
            this.waiting.push(entry);
        });
    }
}

let repeats = 0;

/**
 * The first answer to `ask`, which is sent again after silence. Each try has
 * its own signal; the ones that lost are stopped, which frees their
 * connections. A failure counts only when no other try is left.
 */
export function firstAnswer<T>(
    ask: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal,
    again: readonly number[] = ASK_AGAIN_MS
): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const started = Date.now();
        const tries: AbortController[] = [];
        const repeated: Record<number, true> = {};
        let open = 0;
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const over = (n: number) => {
            if (!repeated[n]) return;
            delete repeated[n];
            repeats--;
        };
        const settle = (winner: number) => {
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', stop);
            tries.forEach((one, n) => {
                over(n);
                if (n !== winner) one.abort();
            });
        };
        const stop = () => {
            if (settled) return;
            settle(-1);
            reject(new DOMException('Aborted', 'AbortError'));
        };
        const send = () => {
            const n = tries.length;
            const own = new AbortController();
            tries.push(own);
            open++;
            if (n) {
                repeats++;
                repeated[n] = true;
            }
            ask(own.signal).then(
                (value) => {
                    if (settled) return;
                    settle(n);
                    // The whole answer still belongs to the caller's signal.
                    signal.addEventListener('abort', () => own.abort());
                    if (tries.length > 1)
                        tvLog().info(
                            'gateway',
                            `Silent request asked again; try ${n + 1} answered after ${((Date.now() - started) / 1000).toFixed(1)} s`
                        );
                    resolve(value);
                },
                (error) => {
                    open--;
                    over(n);
                    if (settled || open) return;
                    settle(-1);
                    reject(error);
                }
            );
            plan(n);
        };
        const plan = (n: number) => {
            if (n >= again.length) return;
            timer = setTimeout(() => {
                if (repeats < MOST_REPEATS) send();
                else plan(n);
            }, again[n]);
        };
        if (signal.aborted) return stop();
        signal.addEventListener('abort', stop);
        send();
    });
}
