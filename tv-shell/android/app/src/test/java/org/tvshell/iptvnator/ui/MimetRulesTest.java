package org.tvshell.iptvnator.ui;

/** When the player offers its episode buttons, and which release counts as an update. */
public final class MimetRulesTest {
    private static void check(boolean expected, boolean actual, String what) {
        if (expected != actual) throw new AssertionError(what);
    }

    public static void main(String[] args) {
        long minute = 60_000;
        check(false, EpisodeMoments.inIntro(1_000, 45 * minute), "not in the first seconds");
        check(true, EpisodeMoments.inIntro(30_000, 45 * minute), "during the intro");
        check(false, EpisodeMoments.inIntro(5 * minute, 45 * minute), "after the intro");
        check(false, EpisodeMoments.inIntro(30_000, 5 * minute), "a short clip has no intro");
        check(false, EpisodeMoments.nearEnd(40 * minute, 45 * minute), "five minutes left");
        check(true, EpisodeMoments.nearEnd(44 * minute, 45 * minute), "one minute left");
        check(false, EpisodeMoments.nearEnd(10_000, -1), "unknown length");
        check(true, AppVersion.isNewer("v0.37.0", "0.36.1"), "minor");
        check(true, AppVersion.isNewer("v0.36.10", "0.36.9"), "numbers, not text");
        check(false, AppVersion.isNewer("v0.36.1", "0.36.1"), "same");
        check(false, AppVersion.isNewer("v0.36.1", "1.0.0"), "older");
        check(false, AppVersion.isNewer("nightly", "0.36.1"), "not a version");
        System.out.println("Mimet player and update rules passed");
    }
}
