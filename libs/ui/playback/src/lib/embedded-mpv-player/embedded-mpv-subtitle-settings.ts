import { signal } from '@angular/core';
import type {
    PlayerSubtitleStyle,
    PlayerSubtitleSync,
} from '../player-controls/player-controls.model';
import {
    clampSubtitleDelay,
    isDefaultSubtitleStyle,
    normalizeSubtitleStyle,
    persistSubtitleStyle,
    readStoredSubtitleStyle,
} from '../player-controls/subtitle-style';
import type { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';

/**
 * Renderer-side owner of the Embedded MPV subtitle delay and style. mpv does
 * not report `sub-delay`/`sub-scale`/`sub-color` back through the session
 * snapshot, so this class keeps the authoritative optimistic values: delay is
 * per-session (it corrects one stream) and resets when the session changes,
 * while the style is the shared persisted preference and is re-applied to
 * every new session.
 */
export class EmbeddedMpvSubtitleSettings {
    readonly delaySeconds = signal(0);
    readonly style = signal<PlayerSubtitleStyle>(readStoredSubtitleStyle());

    /** Mimet: undefined until the user adds a subtitle file. */
    readonly sync = signal<PlayerSubtitleSync | undefined>(undefined);

    private appliedSessionId: string | null = null;

    constructor(private readonly controller: EmbeddedMpvSessionController) {}

    /** Called from an effect whenever the active session id changes. */
    syncSession(sessionId: string | null): void {
        if (sessionId === this.appliedSessionId) {
            return;
        }
        this.appliedSessionId = sessionId;
        this.delaySeconds.set(0);
        this.sync.set(undefined);
        if (sessionId && !isDefaultSubtitleStyle(this.style())) {
            void this.controller.setSubtitleStyle(this.style());
        }
    }

    setDelay(seconds: number): void {
        const clamped = clampSubtitleDelay(seconds);
        this.delaySeconds.set(clamped);
        void this.controller.setSubtitleDelay(clamped);
    }

    setStyle(style: PlayerSubtitleStyle): void {
        const normalized = normalizeSubtitleStyle(style);
        this.style.set(normalized);
        persistSubtitleStyle(normalized);
        void this.controller.setSubtitleStyle(normalized);
    }

    addExternalSubtitle(): void {
        void this.controller.addExternalSubtitle().then((added) => {
            if (added) this.sync.set('ready');
        });
    }

    /** Mimet: finds the delay from the film's own sound; again stops it. */
    async toggleSync(): Promise<void> {
        const id = this.controller.sessionId();
        const sync = window.electron?.mimetSubtitleSync;
        if (!id || !sync || !this.sync()) return;
        if (this.sync() === 'listening') {
            this.sync.set('ready');
            await sync(id, false);
            return;
        }
        this.sync.set('listening');
        const result = await sync(id, true).catch(
            () => ({ status: 'unsure' }) as const
        );
        // Stopped, or another film came on meanwhile.
        if (this.controller.sessionId() !== id || this.sync() !== 'listening')
            return;
        if (result.status === 'done')
            this.delaySeconds.set(result.delaySeconds ?? 0);
        this.sync.set(result.status === 'stopped' ? 'ready' : result.status);
    }

    /** Mimet: subtitle text found online, handed to mpv through a temp file. */
    async addSubtitleText(text: string, name: string): Promise<boolean> {
        const id = this.controller.sessionId();
        const add = window.electron?.addEmbeddedMpvSubtitleText;
        if (!id || !add) return false;
        try {
            await add(id, text, name);
        } catch {
            return false;
        }
        // Another film came on meanwhile: its own delay stays.
        if (this.controller.sessionId() !== id) return false;
        // A new file starts on time; the delay row then corrects it.
        this.setDelay(0);
        this.sync.set('ready');
        return true;
    }
}
