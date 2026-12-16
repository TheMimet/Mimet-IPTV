import {
    DestroyRef,
    effect,
    inject,
    signal,
    Signal,
    untracked,
} from '@angular/core';
import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';

export interface MimetWindowExtrasDeps {
    session: Signal<EmbeddedMpvSession | null>;
    isLive: Signal<boolean>;
    /** Starts a fresh session for the same playback. */
    restart: () => void;
    seekTo: (seconds: number) => Promise<void>;
}

const MINI_CLASS = 'mimet-mini-player';

/**
 * Mimet-IPTV desktop extras for the embedded MPV player:
 * - night mode: mpv's audio normalizer, applied when a session starts, so a
 *   change restarts the stream and a film returns to where it was;
 * - mini player: the app window shrinks to an always-on-top corner window
 *   showing only the player (the native video surface cannot use the
 *   browser's picture in picture).
 */
export class MimetWindowExtras {
    readonly nightMode = signal(false);
    readonly miniPlayer = signal(false);
    readonly available =
        typeof window !== 'undefined' &&
        typeof window.electron?.mimetNightMode === 'function';

    private resume: { after: string; seconds: number } | null = null;

    constructor(private readonly deps: MimetWindowExtrasDeps) {
        if (this.available) {
            void window.electron
                .mimetNightMode?.()
                .then((on) => this.nightMode.set(on === true))
                .catch(() => undefined);
        }

        effect(() => {
            const session = this.deps.session();
            const resume = this.resume;
            if (!session || !resume || session.id === resume.after) return;
            if (session.status !== 'playing' && session.status !== 'paused') {
                return;
            }
            this.resume = null;
            untracked(() => void this.deps.seekTo(resume.seconds));
        });

        inject(DestroyRef).onDestroy(() => {
            if (this.miniPlayer()) void this.setMini(false);
        });
    }

    async toggleNightMode(): Promise<void> {
        const next = !this.nightMode();
        const saved = await window.electron
            .mimetNightMode?.(next)
            .catch(() => null);
        if (typeof saved !== 'boolean') return;
        this.nightMode.set(saved);
        const session = this.deps.session();
        if (session && !this.deps.isLive() && session.positionSeconds > 5) {
            this.resume = {
                after: session.id,
                seconds: Math.max(0, session.positionSeconds - 2),
            };
        }
        this.deps.restart();
    }

    toggleMiniPlayer(): Promise<void> {
        return this.setMini(!this.miniPlayer());
    }

    private async setMini(on: boolean): Promise<void> {
        const result = await window.electron
            .mimetSetMiniPlayer?.(on)
            .catch(() => null);
        const active = on && result === true;
        this.miniPlayer.set(active);
        document.body.classList.toggle(MINI_CLASS, active);
    }
}
