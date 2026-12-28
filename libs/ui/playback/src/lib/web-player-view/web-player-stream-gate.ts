import {
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import { MIMET_STREAM_GUARD, type MimetGuardPrompt } from '@iptvnator/services';
import type {
    ResolvedPortalPlayback,
    StreamGuardAnswer,
} from '@iptvnator/shared/interfaces';

/** A quick answer needs no "checking" note. */
const NOTE_AFTER_MS = 700;

/** The parts of the player view the gate works with. */
export interface WebPlayerStreamGateView {
    readonly resolvedPlayback: Signal<ResolvedPortalPlayback>;
    readonly resolvedIsLive: Signal<boolean>;
    readonly effectiveStartTime: Signal<number>;
    /** The phone's built-in player, outside the page. */
    readonly androidPlayback: { suspended(): boolean; closeNative(): void };
    readonly liveAutoFormat: { pending(): boolean };
    readonly recoveryActions: { returnToWeb(): void };
}

/**
 * Mimet: holds the player back until no other device streams on the
 * account, and closes it when another device takes over. Without a guard
 * (no provider, another source, a local file) nothing is ever blocked.
 */
export class WebPlayerStreamGate {
    private readonly guard = inject(MIMET_STREAM_GUARD, { optional: true });
    private readonly url = computed(
        () => this.view.resolvedPlayback().streamUrl
    );
    /** The address that may play, and the one that was taken away. */
    private readonly granted = signal('');
    private readonly moved = signal('');
    /** Continued here after a takeover: starts where it stopped. */
    private readonly continued = signal('');
    readonly prompt = signal<MimetGuardPrompt | null>(null);
    readonly blocked = computed(() => {
        const url = this.url();
        if (!this.guard || !url || this.granted() === url) return false;
        return this.moved() === url || !this.guard.open(url);
    });
    readonly pending = computed(
        () => this.view.liveAutoFormat.pending() || this.blocked()
    );
    /** Embedded MPV reads its start from the playback itself. */
    readonly playback = computed(() => {
        const playback = this.view.resolvedPlayback();
        return this.continued() && this.continued() === playback.streamUrl
            ? {
                  ...playback,
                  startTime: untracked(this.view.effectiveStartTime),
              }
            : playback;
    });
    private release?: () => void;
    private run = 0;

    constructor(private readonly view: WebPlayerStreamGateView) {
        if (!this.guard) return;
        effect(() => {
            const url = this.url();
            untracked(() => void this.enter(url));
        });
        inject(DestroyRef).onDestroy(() => {
            this.run++;
            this.release?.();
        });
    }

    private async enter(url: string): Promise<void> {
        const guard = this.guard;
        const run = ++this.run;
        this.prompt.set(null);
        this.moved.set('');
        if (!guard || !url || guard.open(url)) {
            this.allow(url);
            return;
        }
        this.release?.();
        this.release = undefined;
        const note = setTimeout(() => {
            if (run === this.run) this.prompt.set({ kind: 'checking' });
        }, NOTE_AFTER_MS);
        let answer: StreamGuardAnswer = { state: 'free' };
        try {
            answer = await guard.check(url);
        } catch {
            // Without an answer the player behaves as it always did.
        }
        clearTimeout(note);
        if (run !== this.run) return;
        if (answer.state === 'busy' && answer.by.kind === 'download')
            await this.takeOver({ kind: 'busy', by: answer.by });
        else if (answer.state === 'free') this.allow(url);
        else
            this.prompt.set(
                answer.state === 'busy'
                    ? { kind: 'busy', by: answer.by }
                    : { kind: 'silent', by: answer.by }
            );
    }

    private allow(url: string): void {
        this.prompt.set(null);
        this.granted.set(url);
        const guard = this.guard;
        this.release?.();
        this.release = undefined;
        if (!guard || !url) return;
        const { title, contentInfo } = this.view.resolvedPlayback();
        this.release = guard.hold(
            url,
            {
                kind: this.view.resolvedIsLive()
                    ? 'live'
                    : contentInfo?.contentType === 'episode'
                      ? 'episode'
                      : 'movie',
                title,
            },
            (by) => {
                this.run++;
                this.release = undefined;
                this.view.androidPlayback.closeNative();
                this.granted.set('');
                this.moved.set(url);
                this.prompt.set({ kind: 'moved', by });
            }
        );
    }

    private async takeOver(
        prompt: Extract<MimetGuardPrompt, { kind: 'busy' }>
    ): Promise<void> {
        const url = this.url();
        const run = ++this.run;
        this.prompt.set({ ...prompt, working: true });
        const closed = await this.guard
            ?.take(url, prompt.by)
            .catch(() => false);
        if (run !== this.run) return;
        if (closed) this.start(url);
        else this.prompt.set({ kind: 'silent', by: prompt.by });
    }

    private start(url: string): void {
        this.moved.set('');
        this.allow(url);
        // Films open in the phone's built-in player again by themselves.
        if (this.view.resolvedIsLive() && this.view.androidPlayback.suspended())
            this.view.recoveryActions.returnToWeb();
    }

    /** The button of the panel: watch here. */
    readonly take = (): void => {
        const prompt = this.prompt();
        const url = this.url();
        if (!prompt || prompt.kind === 'checking') return;
        if (prompt.kind === 'moved') {
            this.continued.set(url);
            if (prompt.by) void this.again(url);
            else this.start(url);
        } else if (prompt.kind === 'busy') void this.takeOver(prompt);
        else this.start(url);
    };

    /** Asks who streams now; the viewer already chose this device. */
    private async again(url: string): Promise<void> {
        const run = ++this.run;
        this.prompt.set({ kind: 'checking' });
        const answer = await this.guard
            ?.check(url)
            .catch((): StreamGuardAnswer => ({ state: 'free' }));
        if (run !== this.run) return;
        if (answer?.state === 'busy')
            await this.takeOver({ kind: 'busy', by: answer.by });
        else if (answer?.state === 'silent')
            this.prompt.set({ kind: 'silent', by: answer.by });
        else this.start(url);
    }
}
