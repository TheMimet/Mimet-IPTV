package org.tvshell.iptvnator.mimet;

import java.text.Normalizer;
import java.util.Collection;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Mimet: whether a title of the source is an awaited one. The same rules as
 * titleKey and PopularTitleMatcher in the shared interfaces, so the closed
 * app and the open page agree. Needs no Android, so it is checked on its own.
 */
public final class WishRules {
    private static final Locale TURKISH = new Locale("tr");
    private static final Pattern MARKS = Pattern.compile("[\\u0300-\\u036f]");
    private static final Pattern TAGS = Pattern.compile("\\(\\d{4}\\)|\\[\\w+\\]|\\b(4k|uhd|fhd|hd|sd|tr|dublaj|altyazi)\\b");
    private static final Pattern PREFIX = Pattern.compile("^[a-z]{2,3}\\s*[|:-]\\s*");
    private static final Pattern OTHER = Pattern.compile("[^a-z0-9]+");
    private static final Pattern TAIL = Pattern.compile("^(.+) ((?:19|20)\\d{2})$");
    private static final Pattern YEAR = Pattern.compile("(?:19|20)\\d{2}");
    private static final Pattern BRACKET_YEAR = Pattern.compile("[(\\[]((?:19|20)\\d{2})[)\\]]");

    private WishRules() {}

    /** Lower case, no accents, tags or punctuation. */
    public static String key(String title) {
        String text = title.toLowerCase(TURKISH).replace('ı', 'i').replace('İ', 'i');
        text = MARKS.matcher(Normalizer.normalize(text, Normalizer.Form.NFD)).replaceAll("");
        text = TAGS.matcher(text).replaceAll("");
        text = PREFIX.matcher(text).replaceFirst("");
        return OTHER.matcher(text).replaceAll(" ").trim();
    }

    /** `keys` are the awaited title's names; a copy from another year is no match. */
    public static boolean matches(Collection<String> keys, int wantedYear, String title, String year) {
        String key = key(title);
        Matcher tail = TAIL.matcher(key);
        boolean tagged = tail.matches();
        boolean exact = keys.contains(key);
        if (key.isEmpty() || !(exact || (tagged && keys.contains(tail.group(1))))) return false;
        if (wantedYear <= 0) return true;
        Matcher given = YEAR.matcher(year == null ? "" : year);
        Matcher bracket = BRACKET_YEAR.matcher(title);
        String stated = given.find() ? given.group()
            : bracket.find() ? bracket.group(1)
            : !exact ? tail.group(2) : null;
        return stated == null || Math.abs(wantedYear - Integer.parseInt(stated)) <= 1;
    }
}
