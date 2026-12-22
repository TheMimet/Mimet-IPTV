import {
    computed,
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
    seekBy: (seconds: number) => Promise<void>;
    togglePaused: () => Promise<void> | void;
}

const MINI_CLASS = 'mimet-mini-player';

/**
 * Mimet-IPTV desktop extras for the embedded MPV player:
 * - night mode: mpv's audio normalizer, applied when a session starts, so a
 *   change restarts the stream and a film returns to where it was;
 * - picture enhancement: the graphics card's own upscaling or a light
 *   sharpening, also applied when a session starts;
 * - mini player: the app window shrinks to an always-on-top corner window
 *   showing only the player (the native video surface cannot use the
 *   browser's picture in picture).
 */
export class MimetWindowExtras {
    readonly nightMode = signal(false);
    readonly pictureBoost = signal(false);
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
            void window.electron
                .mimetPictureBoost?.()
                .then((on) => this.pictureBoost.set(on === true))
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

        const taskbar = computed(
            () => {
                const status = this.deps.session()?.status;
                return status === 'playing' || status === 'paused'
                    ? {
                          live: this.deps.isLive(),
                          playing: status === 'playing',
                      }
                    : null;
            },
            {
                equal: (a, b) =>
                    a?.live === b?.live && a?.playing === b?.playing,
            }
        );
        effect(() => {
            const state = taskbar();
            void window.electron?.mimetTaskbar?.(state).catch(() => undefined);
        });
        const offTaskbar = window.electron?.onMimetTaskbarAction?.((action) => {
            if (!taskbar()) return;
            if (action === 'toggle') void this.deps.togglePaused();
            else void this.deps.seekBy(action === 'back' ? -30 : 30);
        });

        inject(DestroyRef).onDestroy(() => {
            offTaskbar?.();
            void window.electron?.mimetTaskbar?.(null).catch(() => undefined);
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
        this.restartHere();
    }

    async togglePictureBoost(): Promise<void> {
        const saved = await window.electron
            .mimetPictureBoost?.(!this.pictureBoost())
            .catch(() => null);
        if (typeof saved !== 'boolean') return;
        this.pictureBoost.set(saved);
        this.restartHere();
    }

    /** Starts a new session; a film goes on from the same moment. */
    private restartHere(): void {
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
