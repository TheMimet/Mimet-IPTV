import {
    effect,
    untracked,
    type OutputEmitterRef,
    type Signal,
} from '@angular/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import type { AndroidTvPlayback } from './android-tv-playback';

/**
 * Mimet: in the Android app, movies and episodes open in the built-in
 * (Media3) player, which offers every audio and subtitle track of the file.
 * Each stream is handed over once; after Back the web player keeps it.
 * Outside the Android shell, or with the built-in player turned off in the
 * app settings, nothing changes.
 */
export function bindAndroidAutoNative(options: {
    native: AndroidTvPlayback;
    playback: Signal<ResolvedPortalPlayback>;
    live: Signal<boolean>;
    /** Mimet: another device streams on the account. */
    blocked: Signal<boolean>;
    open: () => void;
    navigation: Signal<SeriesPlaybackNavigation | null>;
    /** Also names the next season's first episode. */
    upNext: Signal<unknown>;
    nextEpisodeRequested: OutputEmitterRef<void>;
}): void {
    // "Next episode" inside the built-in player.
    options.native.nextEpisode = {
        available: () =>
            options.navigation()?.canNext === true || !!options.upNext(),
        play: () => options.nextEpisodeRequested.emit(),
    };
    const opened = new Set<string>();
    effect(() => {
        const playback = options.playback();
        if (options.blocked()) {
            opened.delete(playback.streamUrl);
            return;
        }
        if (
            !options.native.isShell ||
            options.live() ||
            !playback.streamUrl ||
            opened.has(playback.streamUrl) ||
            !options.native.canOpen(playback)
        )
            return;
        opened.add(playback.streamUrl);
        untracked(() => options.open());
    });
}
