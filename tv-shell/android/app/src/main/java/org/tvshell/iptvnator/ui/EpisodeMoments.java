package org.tvshell.iptvnator.ui;

/** Mimet: when an episode offers "skip intro" and "next episode"; the same numbers as the TV and PC. */
final class EpisodeMoments {
    static final long INTRO_SKIP_MS = 85_000;
    private static final long INTRO_FROM_MS = 3_000;
    private static final long INTRO_UNTIL_MS = 240_000;
    private static final long MIN_EPISODE_MS = 600_000;

    private EpisodeMoments() {}

    static boolean inIntro(long position, long duration) {
        return duration >= MIN_EPISODE_MS && position >= INTRO_FROM_MS && position <= INTRO_UNTIL_MS;
    }

    /** The last 4% of the episode, 40 seconds at least and three minutes at most. */
    static boolean nearEnd(long position, long duration) {
        if (duration <= 0) return false;
        long lead = Math.min(180_000, Math.max(40_000, Math.round(duration * 0.04)));
        return position > 0 && duration - position <= lead;
    }
}
