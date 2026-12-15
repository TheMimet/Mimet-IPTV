import { computed, effect, signal, Signal, untracked } from '@angular/core';
import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';
import {
    INTRO_WINDOW_SECONDS,
    introSkipTarget,
    preferredTrackId,
    readPreferredAudioLanguage,
    readPreferredSubtitleLanguage,
    rememberAudioTrack,
    rememberSubtitleTrack,
    SUBTITLES_OFF,
} from './mimet-track-preferences';

export interface MimetPlaybackExtrasDeps {
    session: Signal<EmbeddedMpvSession | null>;
    isLive: Signal<boolean>;
    isEpisode: Signal<boolean>;
    isFrameCopyEngine: Signal<boolean>;
    canNextEpisode: Signal<boolean>;
    setAudioTrack: (id: number) => Promise<void>;
    setSubtitleTrack: (id: number) => Promise<void>;
    seekTo: (seconds: number) => Promise<void>;
    nextEpisode: () => void;
}

const NEXT_EPISODE_LEAD_SECONDS = 120;
const MIN_EPISODE_SECONDS = 600;

/**
 * Mimet-IPTV playback extras for the embedded MPV player: remembered
 * audio/subtitle language, an intro skip button and a next-episode button
 * near the end credits.
 */
export class MimetPlaybackExtras {
    private readonly audioApplied = new Set<string>();
    private readonly subtitleApplied = new Set<string>();
    private readonly introDismissed = signal<string | null>(null);

    private readonly position = computed(
        () => this.deps.session()?.positionSeconds ?? 0
    );
    private readonly duration = computed(
        () => this.deps.session()?.durationSeconds ?? 0
    );
    private readonly isLongEpisode = computed(
        () =>
            !this.deps.isLive() &&
            this.deps.isEpisode() &&
            this.duration() >= MIN_EPISODE_SECONDS
    );

    readonly showSkipIntro = computed(() => {
        const session = this.deps.session();
        if (!session || !this.isLongEpisode()) return false;
        if (this.introDismissed() === session.id) return false;
        const position = this.position();
        return position >= 3 && position <= INTRO_WINDOW_SECONDS;
    });

    readonly showNextEpisode = computed(() => {
        if (!this.isLongEpisode() || this.deps.isFrameCopyEngine()) {
            return false;
        }
        const remaining = this.duration() - this.position();
        return (
            this.deps.canNextEpisode() &&
            remaining > 0 &&
            remaining <= NEXT_EPISODE_LEAD_SECONDS
        );
    });

    /** Either button is due; the player places it in the controls strip. */
    readonly actionVisible = computed(
        () => this.showSkipIntro() || this.showNextEpisode()
    );

    constructor(private readonly deps: MimetPlaybackExtrasDeps) {
        effect(() => {
            const session = this.deps.session();
            if (!session) return;
            const live = this.deps.isLive();
            untracked(() => this.applyPreferences(session, live));
        });
    }

    skipIntro(): void {
        const session = this.deps.session();
        if (!session) return;
        this.introDismissed.set(session.id);
        void this.deps.seekTo(
            introSkipTarget(session.positionSeconds, session.chapters)
        );
    }

    playNextEpisode(): void {
        this.deps.nextEpisode();
    }

    onAudioSelected(trackId: number): void {
        const tracks = this.deps.session()?.audioTracks ?? [];
        rememberAudioTrack(tracks.find((t) => t.id === trackId));
    }

    onSubtitleSelected(trackId: number): void {
        if (this.deps.isLive()) return;
        const tracks = this.deps.session()?.subtitleTracks ?? [];
        rememberSubtitleTrack(
            tracks.find((t) => t.id === trackId),
            trackId === -1
        );
    }

    private applyPreferences(session: EmbeddedMpvSession, live: boolean) {
        if (
            !this.audioApplied.has(session.id) &&
            session.audioTracks.length > 0
        ) {
            this.audioApplied.add(session.id);
            const id = preferredTrackId(
                session.audioTracks,
                readPreferredAudioLanguage()
            );
            if (id !== null) void this.deps.setAudioTrack(id);
        }

        if (
            live ||
            this.subtitleApplied.has(session.id) ||
            session.subtitleTracks.length === 0
        ) {
            return;
        }
        this.subtitleApplied.add(session.id);
        const preference = readPreferredSubtitleLanguage();
        if (preference === SUBTITLES_OFF) {
            if ((session.selectedSubtitleTrackId ?? -1) > 0) {
                void this.deps.setSubtitleTrack(-1);
            }
            return;
        }
        const id = preferredTrackId(session.subtitleTracks, preference);
        if (id !== null) void this.deps.setSubtitleTrack(id);
    }
}
