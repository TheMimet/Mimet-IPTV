package org.tvshell.iptvnator.mimet;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.tvshell.iptvnator.ShellApp;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.Consumer;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * Mimet: updates the LG TV app from the phone. The TV must be in Developer
 * Mode on the same network. Its key and passphrase are asked for once and
 * stay in this app's private storage, where backups are off.
 */
public final class MimetTvUpdate {
    private static final String LATEST = "https://api.github.com/repos/TheMimet/Mimet-IPTV/releases/latest";
    private static final String DOWNLOADS = "https://github.com/TheMimet/Mimet-IPTV/releases/download/";
    private static final String TV_APP = "com.mimet.iptv";
    private static final long MAX_BYTES = 200L * 1024 * 1024;
    private static final long RESULT_NEWS_MS = 5 * 60_000;
    private static MimetTvUpdate instance;

    private final Context context;
    private final SharedPreferences prefs;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final OkHttpClient http = new OkHttpClient();
    private Consumer<JSONObject> listener;
    private JSONObject last;
    private long lastAt;
    private boolean busy;

    private MimetTvUpdate(Context context) {
        this.context = context.getApplicationContext();
        prefs = this.context.getSharedPreferences("mimet_tv", Context.MODE_PRIVATE);
    }

    public static synchronized MimetTvUpdate get(Context context) {
        if (instance == null) instance = new MimetTvUpdate(context);
        return instance;
    }

    /** Main thread, like everything the page asks. */
    public void setListener(Consumer<JSONObject> listener) {
        this.listener = listener;
    }

    /**
     * `state`: what is known and going on. `update` [passphrase, address]:
     * both only when the page asked for them. `forget`: another TV.
     */
    public void handle(String method, JSONArray args) {
        switch (method) {
            case "state":
                // An old result is no news: the TV may have another version since.
                if (last == null || (!busy && SystemClock.elapsedRealtime() - lastAt > RESULT_NEWS_MS)) step("idle", 0);
                else if (listener != null) listener.accept(last);
                break;
            case "forget":
                if (busy) return;
                prefs.edit().clear().apply();
                step("idle", 0);
                break;
            case "update":
                if (busy) return;
                busy = true;
                String passphrase = args.optString(0).trim();
                String address = args.optString(1).trim();
                step("find", 0);
                worker.execute(() -> update(passphrase, address));
                break;
            default:
        }
    }

    private void step(String step, int percent) {
        report(step, percent, "", "");
    }

    private void report(String step, int percent, String detail, String version) {
        try {
            JSONObject state = new JSONObject().put("step", step).put("percent", percent).put("detail", detail)
                .put("version", version).put("paired", prefs.contains("key")).put("host", prefs.getString("host", ""));
            main.post(() -> tell(state));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private void tell(JSONObject state) {
        last = state;
        lastAt = SystemClock.elapsedRealtime();
        if (listener != null) listener.accept(state);
    }

    private void update(String passphrase, String address) {
        File ipk = null;
        try {
            String host = findTv(address);
            if (!passphrase.isEmpty()) {
                step("pair", 0);
                byte[] key = TvInstaller.fetchKey(host, TvInstaller.KEY_PORT);
                TvInstaller.checkPassphrase(key, passphrase);
                prefs.edit().putString("key", Base64.encodeToString(key, Base64.NO_WRAP))
                    .putString("passphrase", passphrase).putString("host", host).apply();
            } else if (!prefs.contains("key")) {
                throw new TvInstaller.Failure("passphrase", "", null);
            }
            step("connect", 0);
            // First whether the TV lets the phone in, then the download.
            open(host).close();
            JSONObject release = latest();
            ipk = download(release);
            try (TvInstaller tv = open(host)) {
                tv.install(ipk, new Percent("copy"));
                step("launch", 0);
                tv.launch(TV_APP);
            }
            prefs.edit().putString("host", host).apply();
            report("done", 100, "", release.getString("version"));
        } catch (TvInstaller.Failure e) {
            Log.i(ShellApp.TAG, "TV update: " + e.getMessage() + " " + e.getCause());
            if ("pair-again".equals(e.reason)) prefs.edit().remove("key").remove("passphrase").apply();
            report("error:" + e.reason, 0, e.detail, "");
        } catch (IOException | JSONException | NoSuchAlgorithmException | RuntimeException e) {
            Log.i(ShellApp.TAG, "TV update: " + e);
            report("error:download", 0, "", "");
        } finally {
            if (ipk != null) ipk.delete();
            main.post(() -> busy = false);
        }
    }

    /** Tells each percent once; after the copy the TV installs, which has no percent. */
    private final class Percent implements java.util.function.IntConsumer {
        private final String step;
        private int shown = -1;

        Percent(String step) {
            this.step = step;
        }

        @Override
        public void accept(int percent) {
            if (percent == shown) return;
            shown = percent;
            if ("copy".equals(step) && percent >= 100) step("install", 0);
            else step(step, percent);
        }
    }

    private TvInstaller open(String host) throws TvInstaller.Failure {
        return new TvInstaller(host, TvInstaller.SSH_PORT, Base64.decode(prefs.getString("key", ""), Base64.NO_WRAP),
            prefs.getString("passphrase", ""));
    }

    /** The given address, the last one, or the one device around that has the Developer Mode port open. */
    private String findTv(String address) throws TvInstaller.Failure {
        if (!address.isEmpty()) {
            if (TvInstallRules.isHomeAddress(address) && answers(address, 3000)) return address;
            throw new TvInstaller.Failure("no-tv", "", null);
        }
        String known = prefs.getString("host", "");
        if (!known.isEmpty() && answers(known, 3000)) return known;
        List<String> around = TvInstallRules.neighbours(ownAddress());
        if (around.isEmpty()) throw new TvInstaller.Failure("no-wifi", "", null);
        ExecutorService many = Executors.newFixedThreadPool(48);
        try {
            List<Future<Boolean>> open = new ArrayList<>();
            for (String host : around) open.add(many.submit(() -> answers(host, 900)));
            for (int i = 0; i < around.size(); i++) if (open.get(i).get()) return around.get(i);
        } catch (InterruptedException | java.util.concurrent.ExecutionException e) {
            Log.i(ShellApp.TAG, "TV search: " + e);
        } finally {
            many.shutdownNow();
        }
        throw new TvInstaller.Failure("no-tv", "", null);
    }

    private static boolean answers(String host, int limitMs) {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, TvInstaller.SSH_PORT), limitMs);
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    /** The phone's own address on Wi-Fi; mobile data has no TV on it. */
    private String ownAddress() {
        ConnectivityManager networks = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (networks == null) return "";
        for (Network network : networks.getAllNetworks()) {
            NetworkCapabilities can = networks.getNetworkCapabilities(network);
            LinkProperties link = networks.getLinkProperties(network);
            if (can == null || link == null || can.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                || !(can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || can.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)))
                continue;
            for (LinkAddress address : link.getLinkAddresses())
                if (address.getAddress() instanceof Inet4Address) return address.getAddress().getHostAddress();
        }
        return "";
    }

    private JSONObject latest() throws IOException, JSONException {
        Request request = new Request.Builder().url(LATEST).header("User-Agent", "Mimet-IPTV")
            .header("Accept", "application/vnd.github+json").build();
        try (Response response = http.newCall(request).execute()) {
            if (!response.isSuccessful() || response.body() == null) throw new IOException("HTTP " + response.code());
            JSONObject json = new JSONObject(response.body().string());
            JSONArray assets = json.getJSONArray("assets");
            for (int i = 0; i < assets.length(); i++) {
                JSONObject asset = assets.getJSONObject(i);
                if (TvInstallRules.isSafeFileName(asset.optString("name"))
                    && asset.optString("browser_download_url").startsWith(DOWNLOADS))
                    return asset.put("version", json.optString("tag_name").replaceFirst("^v", ""));
            }
            throw new IOException("No TV package");
        }
    }

    private File download(JSONObject release) throws IOException, JSONException, NoSuchAlgorithmException {
        File folder = new File(context.getCacheDir(), "tv");
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("No folder");
        File ipk = new File(folder, release.getString("name"));
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        Percent percent = new Percent("download");
        Request request = new Request.Builder().url(release.getString("browser_download_url"))
            .header("User-Agent", "Mimet-IPTV").build();
        long size = release.optLong("size");
        long read = 0;
        try (Response response = http.newCall(request).execute()) {
            if (!response.isSuccessful() || response.body() == null) throw new IOException("HTTP " + response.code());
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = response.body().byteStream(); OutputStream out = new FileOutputStream(ipk)) {
                for (int count; (count = in.read(buffer)) > 0; ) {
                    read += count;
                    if (read > MAX_BYTES) throw new IOException("Too large");
                    out.write(buffer, 0, count);
                    digest.update(buffer, 0, count);
                    if (size > 0) percent.accept((int) (read * 100 / size));
                }
            }
        }
        StringBuilder hex = new StringBuilder();
        for (byte value : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", value));
        String expected = release.optString("digest");
        if ((size > 0 && read != size) || (expected.startsWith("sha256:") && !expected.substring(7).equalsIgnoreCase(hex.toString()))) {
            ipk.delete();
            throw new IOException("Not the published file");
        }
        return ipk;
    }
}
