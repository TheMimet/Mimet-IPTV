package org.tvshell.iptvnator.ui;

import org.tvshell.iptvnator.mimet.DownloadRules;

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
        String film = "http://tv.example:8080/movie/user/pass/12.mkv";
        check(true, "Dizi S01 E02 [7].mkv".equals(DownloadRules.fileName(7, "../Dizi: S01/E02?", film)), "a safe file name");
        check(true, "video [7].mp4".equals(DownloadRules.fileName(7, "///", "http://a/b")), "a name is never empty");
        check(false, DownloadRules.isSingleFile("http://a/b.m3u8?x=1"), "a playlist is no file");
        check(true, DownloadRules.isSingleFile(film), "a film is one file");
        check(true, "http://tv.example:8080/player_api.php?username=user&password=pass"
            .equals(DownloadRules.accountUrl(film)), "the account of a film");
        check(true, DownloadRules.accountUrl("http://a/other/12.mkv") == null, "another address");
        check(true, DownloadRules.rangeTotal("bytes 10-99/100", 10) == 100, "the rest of the file");
        check(true, DownloadRules.rangeTotal("bytes 0-99/100", 10) == -2, "another part");
        check(true, DownloadRules.isNotVideo("text/html; charset=utf-8"), "a page");
        check(false, DownloadRules.isNotVideo("application/octet-stream"), "a plain file");
        check(true, DownloadRules.retryDelayMs(1) == 5_000 && DownloadRules.retryDelayMs(6) == -1, "gives up at last");
        check(true, DownloadRules.reminderDue(minute * 100, minute * 96) && !DownloadRules.reminderDue(minute * 100, minute * 94), "five minutes ahead");
        System.out.println("Mimet player, update and download rules passed");
    }
}
