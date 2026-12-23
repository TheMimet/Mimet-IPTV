package org.tvshell.iptvnator.ui;

import org.tvshell.iptvnator.mimet.DownloadRules;
import org.tvshell.iptvnator.mimet.TvInstallRules;
import org.tvshell.iptvnator.mimet.WishRules;

import java.util.Collections;
import java.util.Set;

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
        Set<String> dune = Collections.singleton("dune part two");
        check(true, "kayip sehrin izinde".equals(WishRules.key("TR | Kayıp Şehrin İzinde (2021) 4K")), "the bare name of a title");
        check(true, WishRules.matches(dune, 2024, "Dune: Part Two (2024)", null), "an awaited film");
        check(true, WishRules.matches(dune, 2024, "Dune Part Two", "2023"), "a year next to it");
        check(true, WishRules.matches(dune, 2024, "Dune Part Two 2024", ""), "the year at the end");
        check(false, WishRules.matches(dune, 2024, "Dune Part Two (1984)", ""), "another film of that name");
        check(false, WishRules.matches(dune, 2024, "Dune", "2024"), "another title");
        check(true, TvInstallRules.isHomeAddress("192.168.0.13") && TvInstallRules.isHomeAddress("172.20.1.4"), "a home address");
        check(false, TvInstallRules.isHomeAddress("8.8.8.8") || TvInstallRules.isHomeAddress("10.0.0.1;reboot"), "no home address");
        check(true, TvInstallRules.neighbours("192.168.0.20").size() == 253, "the devices around");
        check(false, TvInstallRules.isSafeFileName("a b.ipk") || TvInstallRules.isSafeFileName("../a.ipk"), "a name with a trick");
        check(true, TvInstallRules.isSafeFileName("Mimet-IPTV-LG-webOS-0.40.0.ipk"), "the published name");
        check(true, TvInstallRules.installState(true, "installed") == TvInstallRules.INSTALLED
            && TvInstallRules.installState(true, "installing") == TvInstallRules.WAITING
            && TvInstallRules.installState(true, "install failed") == TvInstallRules.FAILED
            && TvInstallRules.installState(false, "") == TvInstallRules.FAILED, "what the TV says about it");
        System.out.println("Mimet player, update and download rules passed");
    }
}
