import { Media, Playback, Progress } from '@iptvnator/tv/util';
import { playbackState } from './playback-state';
import { tvLog } from './tv-log';
import * as live from './live-format';
import { Refusal } from './film-refusal';
import { PositionRestore } from './position-restore';
import { prepareTracks } from './prepared-tracks';
import { seekTarget, showsPicture, StartWatch } from './video-start';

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
        return this.restore.pending && !this.restore.failed;
    }
    private confirmed = false;
    private completed = false;
    /** When the current item was opened, until it plays. */
    private opened = 0;
    private revision = 0;
    private timer?: ReturnType<typeof setInterval>;
    private restore: PositionRestore;
    /** Mimet: the stream let go while the app is in the background. */
    private away?: { position: number; paused: boolean };
    private newState: (restoring: boolean) => boolean;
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
        this.restore = new PositionRestore(video, {
            confirmed: () => this.confirmed,
            done: () => (this.completed = false),
            fail: () => {
                video.pause();
                this.failure(
                    'Could not restore the saved position. It is preserved. Retry playback or choose a position on the timeline.'
                );
                this.changed();
            },
        });
        this.handlers = {
            playing: () => {
                const source = this.video.getAttribute('src')
                    ? this.video.src
                    : this.video.querySelector('source')?.src;
                if (!this.item || !source || !showsPicture(this.video, source))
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
                this.restore.try(true);
                this.persist();
                this.changed();
            },
            loadedmetadata: () => this.restore.try(),
            durationchange: () => this.restore.try(),
            canplay: () => this.restore.try(),
            progress: () => this.restore.try(),
            seeked: () => {
                this.restore.try(true);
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
                    this.restore.cancel();
                }
                this.persist();
                this.changed();
            },
            error: () => {
                // One drop can report several errors: the reopen is on its way.
                if (!this.item || this.reconnectTimer || this.away) return;
                tvLog().error('player', live.playbackError(this.video.error));
                if (this.tryTransportStream() || this.reconnect()) return;
                if (this.item.kind === 'live' && !this.confirmed)
                    live.forgetLiveTs();
                this.giveUp();
            },
            timeupdate: () => {
                this.restore.try(true);
                if (this.newState(this.restore.pending)) this.changed();
            },
        };
        Object.keys(this.handlers).forEach((name) =>
            video.addEventListener(name, this.handlers[name])
        );
        document.addEventListener('visibilitychange', this.visibility);
        window.addEventListener('pagehide', this.visibility);
        this.timer = setInterval(() => this.persist(), 10000);
    }
    /**
     * Mimet: the stream is let go as soon as the app leaves the screen. A
     * paused film kept the provider's only connection; after closing and
     * opening the app again nothing played until that one ran out.
     */
    private visibility = (event: Event) => {
        if (document.hidden || event.type === 'pagehide') this.leave();
        else if (this.away && !this.away.paused) this.comeBack();
    };
    private leave() {
        this.persist();
        // A film that ended holds no stream; its next episode is decided here.
        if (!this.item || this.away || this.video.ended) return;
        this.away = {
            position: this.position(),
            paused: this.confirmed && this.video.paused,
        };
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = undefined;
        this.startWatch.stop();
        this.restore.cancel();
        this.clearSource();
        this.video.load();
        this.changed();
    }
    private comeBack() {
        const item = this.item;
        const url = this.lastPlayback?.url;
        const position = this.away?.position ?? 0;
        this.away = undefined;
        if (!item || !url) return;
        this.startAgain();
        this.reopen(item, url, 0, position);
        this.watchStart();
    }
    /** Where the film is, or is on its way to; 0 for live. */
    private position() {
        const time = this.restore.target ?? this.video.currentTime;
        return this.item?.kind !== 'live' && Number.isFinite(time) ? time : 0;
    }
    /** The title opens anew: it counts as playing only once it plays again. */
    private startAgain() {
        this.confirmed = false;
        this.refusal.reset();
        this.opened = Date.now();
    }
    async play(item: Media, playback: Playback, resume: number, revision = 0) {
        this.stop();
        if (this.lastPlayback?.url !== playback.url) this.reconnects = [];
        this.liveFallback = false;
        this.refusal.reset();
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
            `Opening ${item.kind} (${live.mediaType(playback.url)}) #${item.providerId.slice(-4)}`
        );
        if (item.kind !== 'live' && Number.isFinite(resume) && resume > 0)
            this.restore.start(resume);
        this.confirmed = false;
        if (item.kind !== 'live') {
            await prepareTracks(item.sourceId, url);
            if (this.generation !== generation) return;
            // The app went to the background meanwhile: it opens on return.
            if (this.away) return;
        }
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
                !this.refusal.tries &&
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
    private refusal = new Refusal();
    private startWatch = new StartWatch();
    /** A title that neither plays nor fails: on the owner's TV it loaded forever. */
    private watchStart() {
        const generation = this.generation;
        const item = this.item;
        const gone = () => this.generation !== generation || this.confirmed;
        const fail = () => this.giveUp();
        if (item?.kind === 'live')
            this.startWatch.live(gone, () => {
                if (!this.tryTransportStream()) fail();
            });
        else if (item)
            this.startWatch.film(this.video, gone, fail, () => {
                const url = this.lastPlayback?.url;
                if (url && !this.reconnectTimer)
                    this.reopen(item, url, 1000, this.restore.target);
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
            const wait = this.refusal.next(item.kind === 'live');
            if (wait === undefined) return false;
            this.reopen(item, url, wait);
            if (item.kind !== 'live') this.askWhy(url);
            return true;
        }
        const now = Date.now();
        this.reconnects = this.reconnects.filter((t) => now - t < 300000);
        if (this.reconnects.length >= 3) return false;
        this.reconnects.push(now);
        const position = this.position();
        this.persist();
        tvLog().warn(
            'player',
            `Stream dropped; reconnecting (${this.reconnects.length}/3)`
        );
        this.reopen(item, url, 2000, position);
        if (item.kind !== 'live') {
            this.startAgain();
            this.watchStart();
        }
        return true;
    }
    private askWhy(url: string) {
        const generation = this.generation;
        void this.refusal.ask(
            url,
            () =>
                this.generation !== generation || this.confirmed || !!this.away,
            () => this.reconnectTimer && this.giveUp()
        );
    }
    private giveUp() {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = undefined;
        this.startWatch.stop();
        this.failure(this.refusal.message ?? live.UNPLAYABLE);
    }
    private reopen(item: Media, url: string, delay: number, position = 0) {
        const generation = this.generation;
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = undefined;
            if (this.generation !== generation || this.item !== item) return;
            this.clearSource();
            if (position > 0) this.restore.start(position);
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
        if (
            !item ||
            !this.confirmed ||
            this.away ||
            this.restore.pending ||
            this.video.seeking
        )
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
        this.restore.cancel();
        this.item = undefined;
        this.away = undefined;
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
        if (this.away) return this.comeBack();
        if (this.restore.failed) this.restore.start(this.restore.target ?? 0);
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
        const target = seekTarget(this.video, seconds);
        if (target > 0) {
            this.restore.start(target);
            this.restore.try();
        } else {
            try {
                this.video.currentTime = 0;
                this.completed = false;
                this.restore.cancel();
            } catch {
                this.failure(
                    'This stream is not ready to seek. Try again after playback starts.'
                );
            }
        }
        this.changed();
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
