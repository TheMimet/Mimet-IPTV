package org.tvshell.iptvnator.ui;

/** Mimet: compares release versions such as v0.37.0. */
final class AppVersion {
    private AppVersion() {}

    /** True when {@code offered} is a later release; false when either is not a version. */
    static boolean isNewer(String offered, String installed) {
        int[] a = parse(offered);
        int[] b = parse(installed);
        if (a == null || b == null) return false;
        for (int i = 0; i < 3; i++) {
            if (a[i] != b[i]) return a[i] > b[i];
        }
        return false;
    }

    private static int[] parse(String version) {
        if (version == null || !version.matches("v?\\d{1,5}\\.\\d{1,5}\\.\\d{1,5}")) return null;
        String[] parts = (version.startsWith("v") ? version.substring(1) : version).split("\\.");
        return new int[] { Integer.parseInt(parts[0]), Integer.parseInt(parts[1]), Integer.parseInt(parts[2]) };
    }
}
