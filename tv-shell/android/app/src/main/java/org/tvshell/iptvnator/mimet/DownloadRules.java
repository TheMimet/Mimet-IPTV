package org.tvshell.iptvnator.mimet;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Mimet: the download decisions that need no Android, so they are checked on their own. */
public final class DownloadRules {
    private static final Pattern XTREAM =
        Pattern.compile("^(https?://[^/?#]+(?:/[^/?#]+)*?)/(?:movie|series)/([^/?#]+)/([^/?#]+)/[^/?#]+$");
    private static final Pattern RANGE = Pattern.compile("^bytes (\\d+)-\\d+/(\\d+|\\*)$");
    private static final Pattern EXTENSION = Pattern.compile("\\.([a-z0-9]{2,4})(?:[?#].*)?$");
    private static final long[] WAIT_MS = {5_000, 15_000, 30_000, 60_000, 120_000};

    private DownloadRules() {}

    /** Letters, digits and a few signs; never a path, never empty. */
    public static String fileName(long id, String title, String url) {
        String name = title.replaceAll("[^\\p{L}\\p{N} ._()-]", " ").replaceAll("\\s+", " ").trim();
        if (name.length() > 80) name = name.substring(0, 80).trim();
        while (name.startsWith(".")) name = name.substring(1).trim();
        if (name.isEmpty()) name = "video";
        return name + " [" + id + "]." + extension(url);
    }

    static String extension(String url) {
        Matcher match = EXTENSION.matcher(url.toLowerCase(Locale.ROOT));
        String found = match.find() ? match.group(1) : "";
        switch (found) {
            case "mkv": case "avi": case "mov": case "ts": case "m4v": case "webm": case "flv": case "mpg": case "wmv":
                return found;
            default:
                return "mp4";
        }
    }

    /** A playlist of pieces is not one file. */
    public static boolean isSingleFile(String url) {
        String path = url.toLowerCase(Locale.ROOT).replaceAll("[?#].*$", "");
        return (path.startsWith("http://") || path.startsWith("https://"))
            && !path.endsWith(".m3u8") && !path.endsWith(".m3u") && !path.endsWith(".mpd");
    }

    /** The provider answered with a page or a list instead of a video. */
    public static boolean isNotVideo(String contentType) {
        String type = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);
        return type.startsWith("text/") || type.contains("json") || type.contains("mpegurl") || type.startsWith("image/");
    }

    /** The account request that says how many streams are open, or null for another address. */
    public static String accountUrl(String url) {
        Matcher match = XTREAM.matcher(url);
        return match.matches()
            ? match.group(1) + "/player_api.php?username=" + match.group(2) + "&password=" + match.group(3) : null;
    }

    /** Whole size of the file from a partial answer that starts at `from`; -1 unknown, -2 not our part. */
    public static long rangeTotal(String contentRange, long from) {
        Matcher match = RANGE.matcher(contentRange == null ? "" : contentRange.trim());
        if (!match.matches() || Long.parseLong(match.group(1)) != from) return -2;
        return "*".equals(match.group(2)) ? -1 : Long.parseLong(match.group(2));
    }

    /** No use asking again. */
    public static boolean isFinal(int httpCode) {
        return httpCode == 400 || httpCode == 404 || httpCode == 410 || httpCode == 451;
    }

    /** Pause before the next try, or -1 when the failures were enough. */
    public static long retryDelayMs(int failures) {
        return failures > WAIT_MS.length ? -1 : WAIT_MS[Math.max(0, failures - 1)];
    }

    /** Reminder notices come this long before the start, as in the app. */
    public static final long REMINDER_LEAD_MS = 5 * 60_000L;
    private static final long REMINDER_LATE_MS = 10 * 60_000L;

    public static boolean reminderDue(long start, long now) {
        return now >= start - REMINDER_LEAD_MS && now <= start + REMINDER_LATE_MS;
    }

    public static boolean reminderAhead(long start, long now) {
        return now < start - REMINDER_LEAD_MS;
    }
}
