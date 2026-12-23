package org.tvshell.iptvnator.mimet;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/** Mimet: what the LG TV's answers and addresses mean. Needs neither Android nor a TV. */
public final class TvInstallRules {
    public static final int WAITING = 0;
    public static final int INSTALLED = 1;
    public static final int FAILED = 2;
    private static final Pattern ADDRESS =
        Pattern.compile("((25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1?\\d?\\d)");
    private static final Pattern SAFE_NAME = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,120}\\.ipk");

    private TvInstallRules() {}

    /** The TV is reached by its number inside the home network, nothing else. */
    public static boolean isHomeAddress(String host) {
        if (host == null || !ADDRESS.matcher(host).matches()) return false;
        String[] parts = host.split("\\.");
        int first = Integer.parseInt(parts[0]);
        int second = Integer.parseInt(parts[1]);
        return first == 10 || (first == 192 && second == 168) || (first == 172 && second >= 16 && second <= 31);
    }

    /** The other addresses of the phone's own network part. */
    public static List<String> neighbours(String own) {
        List<String> list = new ArrayList<>();
        if (!isHomeAddress(own)) return list;
        String part = own.substring(0, own.lastIndexOf('.') + 1);
        for (int i = 1; i < 255; i++) if (!own.equals(part + i)) list.add(part + i);
        return list;
    }

    /** It becomes part of a command on the TV. */
    public static boolean isSafeFileName(String name) {
        return name != null && SAFE_NAME.matcher(name).matches();
    }

    /** `state` of the TV's install service: "installing", "installed", "install failed" and more. */
    public static int installState(boolean returnValue, String state) {
        String text = state == null ? "" : state.toLowerCase(java.util.Locale.ROOT);
        if (!returnValue || text.contains("fail")) return FAILED;
        return text.equals("installed") || text.startsWith("success") ? INSTALLED : WAITING;
    }
}
