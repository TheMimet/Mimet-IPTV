package org.tvshell.iptvnator.ui;

import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ShellApp;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * Mimet: tells about a new release on GitHub, downloads its APK and hands it
 * to Android's own installer. Nothing about the person or the sources is
 * sent, and Android only accepts an APK signed with the same key.
 */
final class AppUpdater {
    private static final String LATEST = "https://api.github.com/repos/TheMimet/Mimet-IPTV/releases/latest";
    private static final String DOWNLOADS = "https://github.com/TheMimet/Mimet-IPTV/releases/download/";
    private static final long CHECK_EVERY_MS = 12 * 60 * 60 * 1000L;
    private static final long MAX_APK_BYTES = 400L * 1024 * 1024;

    private final MainActivity activity;
    private final String installed;
    private final SharedPreferences prefs;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final OkHttpClient http = new OkHttpClient();
    private AlertDialog dialog;
    private volatile boolean cancelled;
    private boolean checking;

    private static final class Release {
        String version;
        String url;
        String sha256;
    }

    AppUpdater(MainActivity activity, String installed) {
        this.activity = activity;
        this.installed = installed;
        prefs = activity.getSharedPreferences("app_update", Context.MODE_PRIVATE);
    }

    /** At most twice a day; quiet when offline or up to date. */
    void check() {
        long now = System.currentTimeMillis();
        long last = prefs.getLong("checkedAt", 0);
        if (checking || dialog != null || worker.isShutdown() || (last <= now && now - last < CHECK_EVERY_MS)) return;
        checking = true;
        worker.execute(() -> {
            Release release = null;
            boolean answered = false;
            try {
                release = latest();
                answered = true;
            } catch (IOException | JSONException e) {
                Log.i(ShellApp.TAG, "update check failed: " + e.getClass().getSimpleName());
            }
            Release found = release;
            boolean done = answered;
            main.post(() -> {
                checking = false;
                if (done) prefs.edit().putLong("checkedAt", now).apply();
                if (found != null) offer(found);
            });
        });
    }

    private Release latest() throws IOException, JSONException {
        Request request = new Request.Builder().url(LATEST).header("User-Agent", "Mimet-IPTV")
            .header("Accept", "application/vnd.github+json").build();
        try (Response response = http.newCall(request).execute()) {
            if (!response.isSuccessful() || response.body() == null) throw new IOException("HTTP " + response.code());
            JSONObject json = new JSONObject(response.body().string());
            String version = json.optString("tag_name");
            if (!AppVersion.isNewer(version, installed)) return null;
            JSONArray assets = json.optJSONArray("assets");
            for (int i = 0; assets != null && i < assets.length(); i++) {
                JSONObject asset = assets.getJSONObject(i);
                String url = asset.optString("browser_download_url");
                if (!asset.optString("name").endsWith(".apk") || !url.startsWith(DOWNLOADS)) continue;
                String digest = asset.optString("digest");
                Release release = new Release();
                release.version = version.replaceFirst("^v", "");
                release.url = url;
                release.sha256 = digest.startsWith("sha256:") ? digest.substring(7) : "";
                return release;
            }
            return null;
        }
    }

    private boolean gone() {
        return activity.isFinishing() || activity.isDestroyed();
    }

    private void offer(Release release) {
        if (gone() || dialog != null) return;
        if (!activity.canInterrupt()) {
            // Asked again when the person is back on the app's own screens.
            prefs.edit().remove("checkedAt").apply();
            return;
        }
        dialog = new AlertDialog.Builder(activity)
            .setTitle(activity.getString(R.string.update_title, release.version))
            .setMessage(R.string.update_message)
            .setPositiveButton(R.string.update_install, (d, w) -> main.post(() -> download(release)))
            .setNegativeButton(R.string.update_later, null)
            .setOnDismissListener(d -> dialog = null)
            .create();
        dialog.show();
    }

    private void download(Release release) {
        if (gone() || worker.isShutdown()) return;
        cancelled = false;
        dialog = new AlertDialog.Builder(activity)
            .setTitle(activity.getString(R.string.update_title, release.version))
            .setMessage(activity.getString(R.string.update_progress, 0))
            .setNegativeButton(android.R.string.cancel, (d, w) -> cancelled = true)
            .setCancelable(false)
            .setOnDismissListener(d -> dialog = null)
            .create();
        dialog.show();
        worker.execute(() -> {
            File apk = null;
            try {
                apk = fetch(release);
            } catch (IOException | NoSuchAlgorithmException | RuntimeException e) {
                Log.w(ShellApp.TAG, "update download failed: " + e.getClass().getSimpleName());
            }
            File ready = apk;
            main.post(() -> {
                if (dialog != null) dialog.dismiss();
                if (cancelled || gone()) return;
                if (ready == null) activity.toast(activity.getString(R.string.update_failed));
                else install(ready);
            });
        });
    }

    private File fetch(Release release) throws IOException, NoSuchAlgorithmException {
        File folder = new File(activity.getCacheDir(), "updates");
        File[] old = folder.listFiles();
        if (old != null) for (File file : old) file.delete();
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("No folder");
        File apk = new File(folder, "Mimet-IPTV-" + release.version + ".apk");
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        Request request = new Request.Builder().url(release.url).header("User-Agent", "Mimet-IPTV").build();
        try (Response response = http.newCall(request).execute()) {
            if (!response.isSuccessful() || response.body() == null) throw new IOException("HTTP " + response.code());
            long total = response.body().contentLength();
            long read = 0;
            int shown = 0;
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = response.body().byteStream(); OutputStream out = new FileOutputStream(apk)) {
                for (int count; (count = in.read(buffer)) > 0; ) {
                    if (cancelled) throw new IOException("Cancelled");
                    read += count;
                    if (read > MAX_APK_BYTES) throw new IOException("Too large");
                    out.write(buffer, 0, count);
                    digest.update(buffer, 0, count);
                    int percent = total > 0 ? (int) (read * 100 / total) : 0;
                    if (percent != shown) {
                        shown = percent;
                        main.post(() -> {
                            if (dialog != null && !gone())
                                dialog.setMessage(activity.getString(R.string.update_progress, percent));
                        });
                    }
                }
            }
            if (total > 0 && read != total) throw new IOException("Incomplete");
        }
        StringBuilder hex = new StringBuilder();
        for (byte value : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", value));
        if (!release.sha256.isEmpty() && !release.sha256.equalsIgnoreCase(hex.toString()))
            throw new IOException("Checksum mismatch");
        PackageInfo info = activity.getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
        if (info == null || !activity.getPackageName().equals(info.packageName)) throw new IOException("Another app");
        return apk;
    }

    private void install(File apk) {
        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".files", apk);
        try {
            // Android asks for the "install unknown apps" permission itself the first time.
            activity.startActivity(new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (RuntimeException e) {
            activity.toast(activity.getString(R.string.update_failed));
        }
    }

    void close() {
        cancelled = true;
        worker.shutdown();
        if (dialog != null) dialog.dismiss();
    }
}
