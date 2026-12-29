package org.tvshell.iptvnator.mimet;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.os.Handler;
import android.os.Looper;
import android.util.AtomicFile;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ShellApp;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.concurrent.TimeUnit;

import okhttp3.Call;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * Mimet: films and episodes kept on the phone. One file at a time, because
 * the provider allows one connection: a download steps aside while something
 * plays here or on another device, and goes on from the same byte later.
 * The list keeps the provider address, so it stays in the app's own folder.
 */
public final class MimetDownloads {
    private static final String USER_AGENT = "VLC/3.0.18 LibVLC/3.0.18";
    private static final String QUEUED = "queued", DOWNLOADING = "downloading", PAUSED = "paused",
        COMPLETED = "completed", FAILED = "failed", CANCELED = "canceled";
    private static final long KEEP_FREE_BYTES = 300L * 1024 * 1024;
    private static final int MAX_ITEMS = 1000;
    private static MimetDownloads instance;

    /** What the notification shows. Called on the download thread. */
    interface Progress {
        void show(String title, int percent, int waitingText);
        void finished(String title, boolean ok);
        boolean stopped();
    }

    private static final class Stop extends IOException {
        final int text;
        Stop(int text) { this.text = text; }
    }

    private final Context context;
    private final SharedPreferences prefs;
    private final AtomicFile store;
    private final File folder;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<JSONObject> items = new ArrayList<>();
    private final OkHttpClient http = new OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS).readTimeout(40, TimeUnit.SECONDS).build();
    /** Players that hold the connection; a copy per change, read on the download thread. */
    private volatile Set<String> players = Collections.emptySet();
    private volatile Call call;
    private boolean running;
    /** Counts what may end a wait; see nudge(). */
    private int nudges;
    private Runnable listener;
    private long lastTold;

    public static synchronized MimetDownloads get(Context context) {
        if (instance == null) instance = new MimetDownloads(context.getApplicationContext());
        return instance;
    }

    private MimetDownloads(Context context) {
        this.context = context;
        prefs = context.getSharedPreferences("mimet_downloads", Context.MODE_PRIVATE);
        store = new AtomicFile(new File(context.getFilesDir(), "mimet-downloads.json"));
        File outside = context.getExternalFilesDir("Videolar");
        folder = outside != null ? outside : new File(context.getFilesDir(), "Videolar");
        load();
    }

    private void load() {
        if (!store.getBaseFile().exists()) return;
        try {
            JSONArray saved = new JSONArray(new String(store.readFully(), StandardCharsets.UTF_8));
            for (int i = 0; i < saved.length(); i++) {
                JSONObject item = saved.getJSONObject(i);
                if (DOWNLOADING.equals(item.optString("status"))) item.put("status", QUEUED);
                if (!COMPLETED.equals(item.optString("status"))) item.put("bytesDownloaded", part(item).length());
                items.add(item);
            }
        } catch (IOException | JSONException e) {
            Log.w(ShellApp.TAG, "download list unreadable: " + e.getClass().getSimpleName());
        }
    }

    private synchronized void save() {
        FileOutputStream out = null;
        try {
            out = store.startWrite();
            out.write(new JSONArray(items).toString().getBytes(StandardCharsets.UTF_8));
            store.finishWrite(out);
        } catch (IOException e) {
            if (out != null) store.failWrite(out);
            Log.w(ShellApp.TAG, "download list not saved: " + e.getClass().getSimpleName());
        }
    }

    public synchronized void setListener(Runnable listener) {
        this.listener = listener;
    }

    private synchronized void changed(boolean now) {
        long at = System.currentTimeMillis();
        if (listener == null || (!now && Math.abs(at - lastTold) < 1500)) return;
        lastTold = at;
        main.post(listener);
    }

    private void saveAndTell() {
        save();
        changed(true);
    }

    /** Something plays from the internet: the only connection belongs to it. */
    public void setStreaming(String player, boolean on) {
        synchronized (this) {
            Set<String> next = new HashSet<>(players);
            if (!(on ? next.add(player) : next.remove(player))) return;
            players = next;
            nudge();
        }
        if (on) interrupt();
    }

    synchronized void wake() {
        nudge();
    }

    /** Something changed: a wait ends, or does not begin when its reason was read before this. */
    private synchronized void nudge() {
        nudges++;
        notifyAll();
    }

    synchronized boolean hasQueued() {
        return next() != null;
    }

    private void interrupt() {
        Call open = call;
        // Closing a socket is network work, which the main thread may not do.
        if (open != null) new Thread(open::cancel, "download-stop").start();
    }

    // ------------------------------------------------------------ the page's requests

    /** One request of the page; the answer has the shape the desktop app gives. */
    public JSONObject handle(String method, JSONArray args) throws JSONException {
        switch (method) {
            case "list":
                return new JSONObject().put("items", list());
            case "start":
                return start(args.getJSONObject(0));
            case "pause":
                return move(args.getLong(0), PAUSED, QUEUED, DOWNLOADING);
            case "resume":
                return move(args.getLong(0), QUEUED, PAUSED);
            case "retry":
                return move(args.getLong(0), QUEUED, FAILED, CANCELED);
            case "redownload":
                return redownload(args.getLong(0));
            case "cancel":
                return cancel(args.getLong(0));
            case "remove":
                return remove(args.getLong(0));
            case "clear":
                return clear(args.optString(0, ""));
            case "metadata":
                return metadata(args.getLong(0), args.getJSONObject(1));
            case "wifiOnly":
                if (args.length() > 0) {
                    prefs.edit().putBoolean("wifiOnly", args.getBoolean(0)).apply();
                    synchronized (this) { nudge(); }
                }
                return new JSONObject().put("success", true).put("wifiOnly", wifiOnly());
            default:
                return failure("Unknown request");
        }
    }

    private boolean wifiOnly() {
        return prefs.getBoolean("wifiOnly", true);
    }

    private static JSONObject success() throws JSONException {
        return new JSONObject().put("success", true);
    }

    private static JSONObject failure(String error) throws JSONException {
        return new JSONObject().put("success", false).put("error", error);
    }

    private synchronized JSONArray list() throws JSONException {
        JSONArray result = new JSONArray();
        for (JSONObject item : items) {
            JSONObject copy = new JSONObject(item.toString());
            copy.remove("headers");
            copy.put("fileAvailability", !COMPLETED.equals(item.optString("status")) ? "not-applicable"
                : new File(item.optString("filePath")).isFile() ? "available" : "missing");
            result.put(copy);
        }
        return result;
    }

    private JSONObject find(long id) {
        for (JSONObject item : items) if (item.optLong("id") == id) return item;
        return null;
    }

    private static boolean same(JSONObject a, JSONObject b) {
        return a.optLong("xtreamId") == b.optLong("xtreamId")
            && a.optString("playlistId").equals(b.optString("playlistId"))
            && a.optString("contentType").equals(b.optString("contentType"));
    }

    private synchronized JSONObject start(JSONObject request) throws JSONException {
        String url = request.optString("url");
        String type = request.optString("contentType");
        if (!("vod".equals(type) || "episode".equals(type)) || !DownloadRules.isSingleFile(url))
            return failure(context.getString(R.string.download_not_possible));
        JSONObject item = null;
        for (JSONObject known : items) if (same(known, request)) item = known;
        if (item != null) {
            String status = item.optString("status");
            if (COMPLETED.equals(status) && new File(item.optString("filePath")).isFile())
                return failure("").put("reason", "already-downloaded");
            if (QUEUED.equals(status) || DOWNLOADING.equals(status) || PAUSED.equals(status))
                return failure("").put("reason", "already-in-progress");
            part(item).delete();
            items.remove(item);
        }
        if (items.size() >= MAX_ITEMS) return failure("Full");
        long id = prefs.getLong("lastId", 0) + 1;
        prefs.edit().putLong("lastId", id).apply();
        String now = now();
        item = new JSONObject();
        for (String key : new String[] {"playlistId", "xtreamId", "contentType", "title", "url", "posterUrl",
            "metadataSnapshot", "headers", "seriesXtreamId", "seasonNumber", "episodeNumber", "episodeIdentityScope"})
            if (request.has(key) && !request.isNull(key)) item.put(key, request.get(key));
        String name = DownloadRules.fileName(id, request.optString("title"), url);
        item.put("id", id).put("fileName", name).put("filePath", new File(folder, name).getPath())
            .put("status", QUEUED).put("bytesDownloaded", 0).put("createdAt", now).put("updatedAt", now);
        items.add(item);
        saveAndTell();
        resume();
        return success().put("id", id);
    }

    private static String now() {
        java.text.SimpleDateFormat format =
            new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.ROOT);
        format.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return format.format(new java.util.Date());
    }

    private synchronized JSONObject move(long id, String to, String... from) throws JSONException {
        JSONObject item = find(id);
        if (item == null) return failure("Not found");
        for (String status : from) {
            if (!status.equals(item.optString("status"))) continue;
            boolean active = DOWNLOADING.equals(status);
            item.put("status", to).put("updatedAt", now()).remove("errorMessage");
            if (active) interrupt();
            saveAndTell();
            if (QUEUED.equals(to)) resume();
            return success();
        }
        return failure("Not possible now");
    }

    private synchronized JSONObject redownload(long id) throws JSONException {
        JSONObject item = find(id);
        if (item == null) return failure("Not found");
        if (new File(item.optString("filePath")).isFile()) return success().put("recovered", true);
        item.put("bytesDownloaded", 0).put("status", FAILED);
        return move(id, QUEUED, FAILED);
    }

    private synchronized JSONObject cancel(long id) throws JSONException {
        JSONObject result = move(id, CANCELED, QUEUED, DOWNLOADING, PAUSED);
        JSONObject item = find(id);
        if (item != null && CANCELED.equals(item.optString("status"))) {
            part(item).delete();
            item.put("bytesDownloaded", 0);
            saveAndTell();
        }
        return result;
    }

    private synchronized JSONObject remove(long id) throws JSONException {
        JSONObject item = find(id);
        if (item == null) return failure("Not found");
        boolean active = DOWNLOADING.equals(item.optString("status"));
        drop(item);
        if (active) interrupt();
        saveAndTell();
        return success();
    }

    private void drop(JSONObject item) throws JSONException {
        items.remove(item);
        item.put("status", CANCELED);
        part(item).delete();
        File file = new File(item.optString("filePath"));
        if (inFolder(file)) file.delete();
    }

    /** Only what never finished; a downloaded film leaves one by one. */
    private synchronized JSONObject clear(String playlistId) throws JSONException {
        for (JSONObject item : new ArrayList<>(items)) {
            String status = item.optString("status");
            if ((FAILED.equals(status) || CANCELED.equals(status))
                && (playlistId.isEmpty() || "null".equals(playlistId) || playlistId.equals(item.optString("playlistId"))))
                drop(item);
        }
        saveAndTell();
        return success();
    }

    private synchronized JSONObject metadata(long id, JSONObject snapshot) throws JSONException {
        JSONObject item = find(id);
        if (item == null) return failure("Not found");
        item.put("metadataSnapshot", snapshot);
        save();
        return success();
    }

    private boolean inFolder(File file) {
        return folder.equals(file.getParentFile());
    }

    private File part(JSONObject item) {
        return new File(item.optString("filePath") + ".part");
    }

    /** The finished file of a download, for the player; null when it is gone. */
    public synchronized String playableFile(long id) {
        JSONObject item = find(id);
        if (item == null || !COMPLETED.equals(item.optString("status"))) return null;
        File file = new File(item.optString("filePath"));
        return inFolder(file) && file.isFile() ? file.getPath() : null;
    }

    // ------------------------------------------------------------ the transfer

    /** Opens the download service when something waits. Call with the app on screen. */
    public synchronized void resume() {
        if (running) {
            nudge();
            return;
        }
        if (next() == null) return;
        MimetDownloadService.start(context);
    }

    /** True for the one thread that may download. */
    synchronized boolean begin() {
        if (running) return false;
        running = true;
        return true;
    }

    private synchronized JSONObject next() {
        for (JSONObject item : items) if (QUEUED.equals(item.optString("status"))) return item;
        return null;
    }

    /** Works through the queue; ends when it is empty or the service must stop. */
    void run(Progress progress) {
        int failures = 0;
        long failedId = -1;
        try {
            while (!progress.stopped()) {
                JSONObject item;
                int seen;
                synchronized (this) {
                    seen = nudges;
                    item = next();
                    if (item == null) {
                        running = false;
                        return;
                    }
                }
                long id = item.optLong("id");
                String title = item.optString("title");
                if (id != failedId) failures = 0;
                int block = blocked();
                if (block == 0 && accountBusy(item)) block = R.string.download_wait_account;
                if (block != 0) {
                    progress.show(title, percent(item), block);
                    synchronized (this) {
                        // The account may have come free while it was being asked.
                        if (nudges == seen) pause(block == R.string.download_wait_account ? 60_000 : 5_000);
                    }
                    continue;
                }
                if (!set(item, QUEUED, DOWNLOADING, null)) continue;
                long before = part(item).length();
                try {
                    fetch(item, progress);
                    if (set(item, DOWNLOADING, COMPLETED, null)) progress.finished(title, true);
                } catch (Stop stop) {
                    if (set(item, DOWNLOADING, FAILED, context.getString(stop.text))) progress.finished(title, false);
                } catch (IOException | RuntimeException error) {
                    Log.i(ShellApp.TAG, "download interrupted: " + error.getClass().getSimpleName());
                    if (progress.stopped() || blocked() != 0) {
                        set(item, DOWNLOADING, QUEUED, null);
                        continue;
                    }
                    // Progress since the last try means the line works.
                    if (part(item).length() > before + 1024 * 1024) failures = 0;
                    failedId = id;
                    long wait = DownloadRules.retryDelayMs(++failures);
                    if (wait < 0) {
                        if (set(item, DOWNLOADING, FAILED, context.getString(R.string.download_failed_network)))
                            progress.finished(title, false);
                    } else if (set(item, DOWNLOADING, QUEUED, null)) {
                        progress.show(title, percent(item), R.string.download_wait_retry);
                        pause(wait);
                    }
                }
            }
        } finally {
            synchronized (this) { running = false; }
            saveAndTell();
        }
    }

    /** Why nothing may be fetched right now, as a text for the notification; 0 when free. */
    private int blocked() {
        if (!players.isEmpty()) return R.string.download_wait_playing;
        ConnectivityManager network = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (network == null || network.getActiveNetwork() == null) return R.string.download_wait_network;
        return wifiOnly() && network.isActiveNetworkMetered() ? R.string.download_wait_wifi : 0;
    }

    private synchronized void pause(long ms) {
        try {
            wait(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** False when the person paused or removed the item meanwhile. */
    private boolean set(JSONObject item, String from, String to, String error) {
        synchronized (this) {
            if (!from.equals(item.optString("status")) || !items.contains(item)) return false;
            try {
                item.put("status", to).put("updatedAt", now()).put("errorMessage", error);
            } catch (JSONException e) {
                return false;
            }
        }
        saveAndTell();
        return true;
    }

    private static int percent(JSONObject item) {
        long total = item.optLong("totalBytes");
        return total > 0 ? (int) Math.min(100, item.optLong("bytesDownloaded") * 100 / total) : -1;
    }

    private Request.Builder request(JSONObject item, String url) {
        Request.Builder request = new Request.Builder().url(url).header("User-Agent", USER_AGENT);
        JSONObject headers = item.optJSONObject("headers");
        if (headers == null) return request;
        for (Iterator<String> keys = headers.keys(); keys.hasNext(); ) {
            String key = keys.next();
            String name = "userAgent".equals(key) ? "User-Agent" : "referer".equals(key) ? "Referer"
                : "origin".equals(key) ? "Origin" : null;
            String value = headers.isNull(key) ? "" : headers.optString(key).trim();
            if (name != null && !value.isEmpty()) request.header(name, value);
        }
        return request;
    }

    /** Every allowed stream of the account is open elsewhere, for example on the TV. */
    private boolean accountBusy(JSONObject item) {
        String url = DownloadRules.accountUrl(item.optString("url"));
        if (url == null) return false;
        try (Response response = http.newCall(request(item, url).build()).execute()) {
            if (!response.isSuccessful() || response.body() == null) return false;
            JSONObject user = new JSONObject(response.peekBody(256 * 1024).string()).optJSONObject("user_info");
            if (user == null) return false;
            int allowed = user.optInt("max_connections", 0);
            return allowed > 0 && user.optInt("active_cons", 0) >= allowed;
        } catch (IOException | JSONException | RuntimeException e) {
            return false; // the panel does not say: the download itself will tell
        }
    }

    private void fetch(JSONObject item, Progress progress) throws IOException {
        if (!folder.isDirectory() && !folder.mkdirs()) throw new Stop(R.string.download_failed_space);
        File part = part(item);
        long have = part.length();
        Request.Builder request = request(item, item.optString("url"));
        if (have > 0) request.header("Range", "bytes=" + have + "-");
        Call opened = http.newCall(request.build());
        call = opened;
        try (Response response = opened.execute()) {
            int code = response.code();
            if (code == 416 && have > 0) {
                if (have == item.optLong("totalBytes", -1)) {
                    finish(item, part);
                    return;
                }
                part.delete();
                throw new IOException("Range");
            }
            if (DownloadRules.isFinal(code)) throw new Stop(R.string.download_failed_gone);
            if (!response.isSuccessful() || response.body() == null) throw new IOException("HTTP " + code);
            if (DownloadRules.isNotVideo(response.header("Content-Type"))) throw new Stop(R.string.download_failed_gone);
            long total;
            if (code == 206) {
                total = DownloadRules.rangeTotal(response.header("Content-Range"), have);
                if (total == -2) {
                    part.delete();
                    throw new IOException("Range");
                }
            } else {
                have = 0; // the provider sends the file from its start
                total = response.body().contentLength();
            }
            if (total > 0 && folder.getUsableSpace() < total - have + KEEP_FREE_BYTES)
                throw new Stop(R.string.download_failed_space);
            copy(item, response.body().byteStream(), part, have, total, progress);
            finish(item, part);
        } finally {
            call = null;
        }
    }

    private void copy(JSONObject item, InputStream in, File part, long have, long total, Progress progress)
        throws IOException {
        byte[] buffer = new byte[128 * 1024];
        long done = have;
        long shown = 0;
        long saved = System.currentTimeMillis();
        try (RandomAccessFile out = new RandomAccessFile(part, "rw")) {
            out.setLength(have);
            out.seek(have);
            note(item, done, total);
            for (int count; (count = in.read(buffer)) >= 0; ) {
                if (progress.stopped() || !DOWNLOADING.equals(item.optString("status")) || !players.isEmpty())
                    throw new IOException("Stopped");
                out.write(buffer, 0, count);
                done += count;
                long now = System.currentTimeMillis();
                if (now - shown < 1000) continue;
                shown = now;
                note(item, done, total);
                changed(false);
                progress.show(item.optString("title"), percent(item), 0);
                int block = blocked();
                if (block != 0) throw new IOException("Blocked");
                if (folder.getUsableSpace() < KEEP_FREE_BYTES / 2) throw new Stop(R.string.download_failed_space);
                if (now - saved > 15_000) {
                    saved = now;
                    save();
                }
            }
        }
        note(item, done, total);
        if (done == 0 || (total > 0 && done < total)) throw new IOException("Incomplete");
    }

    private synchronized void note(JSONObject item, long done, long total) throws IOException {
        try {
            item.put("bytesDownloaded", done);
            if (total > 0) item.put("totalBytes", total);
        } catch (JSONException e) {
            throw new IOException(e);
        }
    }

    private synchronized void finish(JSONObject item, File part) throws IOException {
        if (!DOWNLOADING.equals(item.optString("status"))) throw new IOException("Stopped");
        long size = part.length();
        if (!part.renameTo(new File(item.optString("filePath")))) throw new IOException("Rename");
        note(item, size, size);
    }
}
