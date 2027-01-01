import { Media, Playback, Progress } from '@iptvnator/tv/util';
import { playbackState } from './playback-state';
import { tvLog } from './tv-log';
import * as live from './live-format';
import { seekReady, StartWatch } from './video-start';

/** Owns the only native video element. History begins at `playing`, never at intent. */
export class NativePlayer {
    item?: Media;
    lastPlayback?: { sourceId: string; url: string };
    clearDiagnostic() {
        this.lastPlayback = undefined;
    }
    get hasConfirmedPlayback() {
        return this.confirmed && !this.video.paused && !this.video.ended;
    }
    get restoringPosition() {
        return !!this.restore && !this.restore.failed;
    }
    private confirmed = false;
    private completed = false;
    /** When the current item was opened, until it plays. */
    private opened = 0;
    private revision = 0;
    private timer?: ReturnType<typeof setInterval>;
    private restore?: {
        target: number;
        deadline: number;
        lastAttempt: number;
        attempted: boolean;
        failed: boolean;
    };
    private newState: (restoring: boolean) => boolean;
    private restoreTimer?: ReturnType<typeof setInterval>;
    private generation = 0;
    private reconnects: number[] = [];
    private reconnectTimer?: ReturnType<typeof setTimeout>;
    private handlers: Record<string, () => void>;
    constructor(
        readonly video: HTMLVideoElement,
        private save: (progress: Progress) => Promise<void>,
        private failure: (message: string) => void,
        private changed: () => void,
        private saveFailure: (
            message: string,
            retry: () => Promise<void>,
            progress: Progress
        ) => void = failure,
        private onPlaying: (item: Media) => void = () => undefined
    ) {
        this.newState = playbackState(video);
        this.handlers = {
            playing: () => {
                const source = this.video.getAttribute('src')
                    ? this.video.src
                    : this.video.querySelector('source')?.src;
                if (
                    !this.item ||
                    !source ||
                    this.video.currentSrc !== source ||
                    this.video.readyState < 2 ||
                    this.video.paused ||
                    this.video.ended
                )
                    return;
                this.confirmed = true;
                if (this.liveFallback && /\.ts$/i.test(live.pathOf(source)))
                    live.rememberLiveTs();
                if (this.opened) {
                    tvLog().info(
                        'player',
                        `Playing after ${((Date.now() - this.opened) / 1000).toFixed(1)} s`
                    );
                    this.opened = 0;
                }
                this.onPlaying(this.item);
                this.tryRestore(true);
                this.persist();
                this.changed();
            },
            loadedmetadata: () => this.tryRestore(),
            durationchange: () => this.tryRestore(),
            canplay: () => this.tryRestore(),
            progress: () => this.tryRestore(),
            seeked: () => {
                this.tryRestore(true);
                this.persist();
                this.changed();
            },
            pause: () => {
                this.persist();
                this.changed();
            },
            ended: () => {
                if (this.confirmed && this.item?.kind !== 'live') {
                    this.completed = true;
                    this.cancelRestore();
                }
                this.persist();
                this.changed();
            },
            error: () => {
                // One drop can report several errors: the reopen is on its way.
                if (!this.item || this.reconnectTimer) return;
                tvLog().error('player', live.playbackError(this.video.error));
                if (this.tryTransportStream() || this.reconnect()) return;
                if (this.item.kind === 'live' && !this.confirmed)
                    live.forgetLiveTs();
                this.startWatch.stop();
                this.failure(live.UNPLAYABLE);
            },
            timeupdate: () => {
                this.tryRestore(true);
                if (this.newState(!!this.restore)) this.changed();
            },
        };
        Object.keys(this.handlers).forEach((name) =>
            video.addEventListener(name, this.handlers[name])
        );
        document.addEventListener('visibilitychange', this.visibility);
        window.addEventListener('pagehide', this.visibility);
        this.timer = setInterval(() => this.persist(), 10000);
    }
    private visibility = () => {
        this.persist();
        if (document.hidden) this.video.pause();
    };
    async play(item: Media, playback: Playback, resume: number, revision = 0) {
        this.stop();
        if (this.lastPlayback?.url !== playback.url) this.reconnects = [];
        this.liveFallback = false;
        this.startRetries = 0;
        const generation = ++this.generation;
        this.item = item;
        this.completed = false;
        this.revision = revision;
        const url =
            item.kind === 'live' ? live.liveUrl(playback.url) : playback.url;
        this.lastPlayback = { sourceId: item.sourceId, url };
        this.opened = Date.now();
        tvLog().info(
            'player',
            `Opening ${item.kind} (${live.mediaType(playback.url)})`
        );
        if (item.kind !== 'live' && Number.isFinite(resume) && resume > 0)
            this.startRestore(resume);
        this.confirmed = false;
        this.setSource(url);
        this.video.load();
        this.watchStart();
        try {
            await this.video.play();
        } catch (error) {
            const reason =
                error instanceof DOMException ? error.name : 'MediaError';
            // A media error retries quietly (reconnect); wait for its event.
            await new Promise((done) => setTimeout(done, 400));
            // AbortError: a newer load replaced this one; not a failure.
            if (
                reason !== 'AbortError' &&
                this.generation === generation &&
                !this.startRetries &&
                !this.liveFallback &&
                !this.confirmed
            ) {
                tvLog().warn('player', `Playback did not start (${reason})`);
                this.failure(
                    `Playback did not start (${reason}). Press Play to retry. This stream may need unsupported media headers or codecs.`
                );
            }
        }
        this.changed();
    }
    private liveFallback = false;
    private startRetries = 0;
    private startWatch = new StartWatch();
    /** A title that neither plays nor fails: on the owner's TV it loaded forever. */
    private watchStart() {
        const generation = this.generation;
        const item = this.item;
        const gone = () => this.generation !== generation || this.confirmed;
        const fail = () => this.failure(live.UNPLAYABLE);
        if (item?.kind === 'live')
            this.startWatch.live(gone, () => {
                if (!this.tryTransportStream()) fail();
            });
        else if (item)
            this.startWatch.film(this.video, gone, fail, () => {
                const url = this.lastPlayback?.url;
                if (url && !this.reconnectTimer) this.reopen(item, url, 1000);
            });
    }
    /** A live HLS (.m3u8) the TV refused is tried once as MPEG-TS (.ts); see live-format. */
    private tryTransportStream(): boolean {
        const item = this.item;
        const ts = live.toTs(this.lastPlayback?.url ?? '');
        if (!item || item.kind !== 'live' || this.confirmed || !ts)
            return false;
        tvLog().warn('player', 'Live HLS failed; trying MPEG-TS');
        this.liveFallback = true;
        this.lastPlayback = { sourceId: item.sourceId, url: ts };
        this.opened = Date.now();
        this.reopen(item, ts, 300);
        this.watchStart();
        return true;
    }
    /** A refused open retries twice; a stream that played and then dropped reopens in place, 3 times in 5 minutes at most. */
    private reconnect(): boolean {
        const item = this.item;
        const url = this.lastPlayback?.url;
        if (!item || !url) return false;
        if (!this.confirmed) {
            // One-connection providers refuse while the last stream closes.
            if (this.startRetries >= 2) return false;
            this.startRetries++;
            tvLog().warn('player', `Refused; retry ${this.startRetries}/2`);
            this.reopen(item, url, 2500);
            return true;
        }
        const now = Date.now();
        this.reconnects = this.reconnects.filter((t) => now - t < 300000);
        if (this.reconnects.length >= 3) return false;
        this.reconnects.push(now);
        const time = this.video.currentTime;
        const position =
            item.kind !== 'live' && Number.isFinite(time) ? time : 0;
        this.persist();
        tvLog().warn(
            'player',
            `Stream dropped; reconnecting (${this.reconnects.length}/3)`
        );
        this.reopen(item, url, 2000, position);
        return true;
    }
    private reopen(item: Media, url: string, delay: number, position = 0) {
        const generation = this.generation;
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = undefined;
            if (this.generation !== generation || this.item !== item) return;
            this.clearSource();
            if (position > 0) this.startRestore(position);
            this.setSource(url);
            this.video.load();
            this.video.play().catch(() => undefined);
            this.changed();
        }, delay);
    }
    private setSource = (url: string) =>
        live.attachSource(this.video, url, () => this.handlers.error());
    persist() {
        const item = this.item;
        if (!item || !this.confirmed || this.restore || this.video.seeking)
            return;
        const seconds = Number.isFinite(this.video.currentTime)
            ? this.video.currentTime
            : 0;
        const duration = Number.isFinite(this.video.duration)
            ? this.video.duration
            : 0;
        const progress: Progress = {
            item,
            seconds,
            duration,
            updated: Date.now(),
            revision: this.revision,
            ...(this.completed ? { watched: true } : {}),
        };
        this.save(progress).catch(() =>
            this.saveFailure(
                'Viewing progress could not be saved. Free TV storage and retry.',
                () => this.save(progress),
                progress
            )
        );
    }
    stop() {
        this.persist();
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = undefined;
        this.startWatch.stop();
        this.cancelRestore();
        this.item = undefined;
        this.confirmed = false;
        this.generation++;
        this.clearSource();
        this.video.load();
    }
    private clearSource() {
        this.video.pause();
        this.video.removeAttribute('src');
        this.video
            .querySelectorAll('source')
            .forEach((source) => source.remove());
    }
    resume() {
        if (this.restore?.failed) this.startRestore(this.restore.target);
        this.video
            .play()
            .catch(() => this.failure('Playback could not resume.'));
    }
    pause() {
        this.video.pause();
    }
    toggle() {
        if (this.video.paused) this.resume();
        else this.pause();
    }
    seek(delta: number) {
        this.seekTo(this.video.currentTime + delta);
    }
    seekTo(seconds: number) {
        if (
            !this.item ||
            this.item.kind === 'live' ||
            !Number.isFinite(seconds)
        )
            return;
        const target = Math.max(
            0,
            Number.isFinite(this.video.duration) && this.video.duration > 0
                ? Math.min(this.video.duration, seconds)
                : seconds
        );
        if (target > 0) {
            this.startRestore(target);
            this.tryRestore();
        } else {
            try {
                this.video.currentTime = 0;
                this.completed = false;
                this.cancelRestore();
            } catch {
                this.failure(
                    'This stream is not ready to seek. Try again after playback starts.'
                );
            }
        }
        this.changed();
    }
    private cancelRestore() {
        clearInterval(this.restoreTimer);
        this.restoreTimer = undefined;
        this.restore = undefined;
    }
    private startRestore(target: number) {
        this.cancelRestore();
        this.restore = {
            target,
            deadline: Date.now() + 30000,
            lastAttempt: -Infinity,
            attempted: false,
            failed: false,
        };
        this.restoreTimer = setInterval(() => this.tryRestore(), 250);
    }
    private tryRestore(confirm = false) {
        const pending = this.restore;
        const v = this.video;
        if (!pending || pending.failed || !this.item) return;
        // A seek may be accepted before it happens: keep old progress until a media event confirms.
        const target =
            Number.isFinite(v.duration) && v.duration > 0
                ? Math.min(pending.target, Math.max(0, v.duration - 1))
                : pending.target;
        if (
            confirm &&
            pending.attempted &&
            !v.seeking &&
            v.readyState >= 2 &&
            Math.abs(v.currentTime - target) <= Math.min(2, target / 4)
        ) {
            this.completed = false;
            this.cancelRestore();
            return;
        }
        if (Date.now() >= pending.deadline) {
            pending.failed = true;
            clearInterval(this.restoreTimer);
            v.pause();
            this.failure(
                'Could not restore the saved position. It is preserved. Retry playback or choose a position on the timeline.'
            );
            this.changed();
            return;
        }
        // webOS may report metadata long before it accepts a VOD seek.
        if (
            !this.confirmed ||
            v.readyState < 2 ||
            v.seeking ||
            Date.now() - pending.lastAttempt < 750
        )
            return;
        if (!seekReady(v, target)) return;
        pending.lastAttempt = Date.now();
        try {
            v.currentTime = target;
            pending.attempted = true;
        } catch {
            // Readiness events and the bounded timer retry rejected early seeks.
        }
    }
    dispose() {
        this.stop();
        clearInterval(this.timer);
        Object.keys(this.handlers).forEach((name) =>
            this.video.removeEventListener(name, this.handlers[name])
        );
        document.removeEventListener('visibilitychange', this.visibility);
        window.removeEventListener('pagehide', this.visibility);
    }
}
