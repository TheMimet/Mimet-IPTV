import { seekReady } from './video-start';

/** webOS may report metadata long before it accepts a VOD seek. */
const RETRY_MS = 750;
/** Longest wait for the seek once the film plays. */
export const RESTORE_MS = 30000;

interface Owner {
    /** The title plays; before that there is nothing to seek in. */
    confirmed: () => boolean;
    /** The position is back. */
    done: () => void;
    fail: () => void;
}

/** Takes a film back to its saved position once the TV accepts it. */
export class PositionRestore {
    /** The position not reached yet, also after giving up. */
    target?: number;
    failed = false;
    private deadline = 0;
    private lastAttempt = -Infinity;
    private attempted = false;
    private timer?: ReturnType<typeof setInterval>;
    constructor(
        private video: HTMLVideoElement,
        private owner: Owner
    ) {}
    get pending() {
        return this.target !== undefined;
    }
    cancel() {
        clearInterval(this.timer);
        this.timer = undefined;
        this.target = undefined;
        this.failed = false;
    }
    start(target: number) {
        this.cancel();
        this.target = target;
        this.deadline = Date.now() + RESTORE_MS;
        this.lastAttempt = -Infinity;
        this.attempted = false;
        this.timer = setInterval(() => this.try(), 250);
    }
    try(confirm = false) {
        const v = this.video;
        if (this.target === undefined || this.failed) return;
        // Waiting for the provider is not a failed seek (see StartWatch).
        if (!this.owner.confirmed()) this.deadline = Date.now() + RESTORE_MS;
        // A seek may be accepted before it happens: keep old progress until a media event confirms.
        const target =
            Number.isFinite(v.duration) && v.duration > 0
                ? Math.min(this.target, Math.max(0, v.duration - 1))
                : this.target;
        if (
            confirm &&
            this.attempted &&
            !v.seeking &&
            v.readyState >= 2 &&
            Math.abs(v.currentTime - target) <= Math.min(2, target / 4)
        ) {
            this.cancel();
            this.owner.done();
            return;
        }
        if (Date.now() >= this.deadline) {
            this.failed = true;
            clearInterval(this.timer);
            this.owner.fail();
            return;
        }
        if (
            !this.owner.confirmed() ||
            v.readyState < 2 ||
            v.seeking ||
            Date.now() - this.lastAttempt < RETRY_MS
        )
            return;
        if (!seekReady(v, target)) return;
        this.lastAttempt = Date.now();
        try {
            v.currentTime = target;
            this.attempted = true;
        } catch {
            // Readiness events and the bounded timer retry rejected early seeks.
        }
    }
}
