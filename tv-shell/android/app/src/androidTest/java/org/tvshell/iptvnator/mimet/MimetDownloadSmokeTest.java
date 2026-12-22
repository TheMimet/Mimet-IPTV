package org.tvshell.iptvnator.mimet;

import android.app.Instrumentation;
import android.app.NotificationManager;
import android.content.Context;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;

import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CopyOnWriteArrayList;

import fi.iki.elonen.NanoHTTPD;
import junit.framework.TestCase;

/** Downloads, reminders and new episodes against a provider inside the test. */
public class MimetDownloadSmokeTest extends TestCase {
    private static final int SIZE = 6 * 1024 * 1024;
    private final List<Integer> starts = new CopyOnWriteArrayList<>();
    private volatile int openStreams;
    private volatile int episodes = 3;
    private volatile boolean dropOnce = true;
    private byte[] film;
    private NanoHTTPD provider;
    private Context context;
    private MimetDownloads downloads;
    private android.app.Activity page;

    @Override
    protected void setUp() throws Exception {
        Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        context = instrumentation.getTargetContext();
        if (android.os.Build.VERSION.SDK_INT >= 33)
            instrumentation.getUiAutomation().grantRuntimePermission(context.getPackageName(),
                android.Manifest.permission.POST_NOTIFICATIONS);
        film = new byte[SIZE];
        for (int i = 0; i < SIZE; i++) film[i] = (byte) (i * 31 + i / 1000);
        provider = new NanoHTTPD("127.0.0.1", 0) {
            @Override
            public Response serve(IHTTPSession session) {
                if (session.getUri().equals("/player_api.php")) {
                    boolean series = "get_series_info".equals(session.getParms().get("action"));
                    StringBuilder list = new StringBuilder();
                    for (int i = 0; i < episodes; i++) list.append(i == 0 ? "{}" : ",{}");
                    return newFixedLengthResponse(Response.Status.OK, "application/json", series
                        ? "{\"episodes\":{\"1\":[" + list + "]}}"
                        : "{\"user_info\":{\"active_cons\":\"" + openStreams + "\",\"max_connections\":\"1\"}}");
                }
                String range = session.getHeaders().get("range");
                int from = range == null ? 0 : Integer.parseInt(range.replaceAll("^bytes=(\\d+)-.*$", "$1"));
                starts.add(from);
                boolean drop = dropOnce;
                dropOnce = false;
                InputStream slow = new ByteArrayInputStream(film, from, SIZE - from) {
                    private int sent;
                    @Override
                    public synchronized int read(byte[] into, int offset, int length) {
                        // The first answer breaks off, as a provider's line does.
                        if (drop && sent > 1024 * 1024) throw new IllegalStateException("line dropped");
                        SystemClock.sleep(12);
                        int count = super.read(into, offset, length);
                        sent += Math.max(0, count);
                        return count;
                    }
                };
                Response response = newFixedLengthResponse(range == null ? Response.Status.OK : Response.Status.PARTIAL_CONTENT,
                    "video/mp4", slow, SIZE - from);
                if (range != null) response.addHeader("Content-Range", "bytes " + from + "-" + (SIZE - 1) + "/" + SIZE);
                return response;
            }
        };
        provider.start();
        downloads = MimetDownloads.get(context);
        downloads.handle("wifiOnly", new JSONArray().put(false));
        // The service may only start while the app is in front.
        page = instrumentation.startActivitySync(new android.content.Intent(context, org.tvshell.iptvnator.ui.MainActivity.class)
            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    @Override
    protected void tearDown() throws Exception {
        for (int i = 0; i < 5 && items().length() > 0; i++)
            downloads.handle("remove", new JSONArray().put(items().getJSONObject(0).getLong("id")));
        MimetAlerts.setReminders(context, new JSONArray());
        provider.stop();
    }

    public void testDownloadStepsAsideAndGoesOn() throws Exception {
        JSONObject request = new JSONObject().put("playlistId", "p").put("xtreamId", 5).put("contentType", "vod")
            .put("title", "Deneme: film/1").put("url", address("/movie/user/pass/5.mp4"));
        openStreams = 1; // the TV is watching
        JSONObject started = downloads.handle("start", new JSONArray().put(request));
        assertTrue(started.toString(), started.getBoolean("success"));
        assertEquals("already-in-progress",
            downloads.handle("start", new JSONArray().put(request)).getString("reason"));
        SystemClock.sleep(3000);
        assertTrue("nothing is fetched while the account is busy", starts.isEmpty());
        openStreams = 0;
        downloads.wake();
        until("the broken line is resumed", 40, () -> starts.size() >= 2 && item().optLong("bytesDownloaded") > 1500 * 1024);
        assertTrue("from where it stopped: " + starts, starts.get(1) > 512 * 1024);
        picture("download");

        downloads.setStreaming("player", true);
        until("a film on this phone comes first", 10, () -> "queued".equals(item().getString("status")));
        int before = starts.size();
        SystemClock.sleep(6000);
        assertEquals("no connection while it plays", before, starts.size());
        downloads.setStreaming("player", false);

        long id = started.getLong("id");
        until("it goes on", 20, () -> starts.size() > before);
        assertTrue(downloads.handle("pause", new JSONArray().put(id)).getBoolean("success"));
        SystemClock.sleep(1500);
        assertEquals("paused", item().getString("status"));
        assertTrue(downloads.handle("resume", new JSONArray().put(id)).getBoolean("success"));
        until("the film is complete", 60, () -> "completed".equals(item().getString("status")));
        String file = downloads.playableFile(id);
        assertNotNull(file);
        assertTrue("the same bytes", Arrays.equals(film, Files.readAllBytes(new File(file).toPath())));
        assertEquals("available", item().getString("fileAvailability"));
        until("a notification says so", 10, () -> notified("Deneme: film/1"));

        assertTrue(downloads.handle("remove", new JSONArray().put(id)).getBoolean("success"));
        assertFalse("the file is gone", new File(file).exists());
    }

    public void testReminderAndNewEpisode() throws Exception {
        // The app is closed: an open page would hand over its own, empty lists.
        InstrumentationRegistry.getInstrumentation().runOnMainSync(page::finish);
        SystemClock.sleep(2500);
        MimetAlerts.setAppVisible(false);
        MimetAlerts.setReminders(context, new JSONArray().put(new JSONObject().put("id", "1.1")
            .put("start", System.currentTimeMillis() + 5 * 60_000L + 4000).put("title", "Deneme maçı")
            .put("channel", "Kanal").put("open", "/workspace/reminder?c=1")));
        until("the alarm tells about the programme", 40, () -> notified("Deneme maçı"));

        JSONObject series = new JSONObject().put("id", "9").put("name", "Deneme dizisi").put("count", 0)
            .put("open", "/workspace/xtreams/p/series/1/9")
            .put("url", address("/player_api.php?username=user&password=pass&action=get_series_info&series_id=9"));
        MimetAlerts.setSeries(context, "p", new JSONArray().put(series));
        MimetAlerts.checkSeries(context, () -> false);
        assertFalse("the first look only learns", notified("Deneme dizisi"));
        episodes = 4;
        MimetAlerts.checkSeries(context, () -> false);
        until("a new episode is told", 5, () -> notified("Deneme dizisi"));
        picture("notices");
    }

    private String address(String path) {
        return "http://127.0.0.1:" + provider.getListeningPort() + path;
    }

    private JSONArray items() throws JSONException {
        return downloads.handle("list", new JSONArray()).getJSONArray("items");
    }

    private JSONObject item() throws JSONException {
        return items().getJSONObject(0);
    }

    private boolean notified(String title) {
        for (StatusBarNotification entry : context.getSystemService(NotificationManager.class).getActiveNotifications()) {
            CharSequence text = entry.getNotification().extras.getCharSequence("android.text");
            CharSequence head = entry.getNotification().extras.getCharSequence("android.title");
            boolean progress = (entry.getNotification().flags & android.app.Notification.FLAG_ONGOING_EVENT) != 0;
            if (!progress && (title.contentEquals(String.valueOf(text)) || title.contentEquals(String.valueOf(head)))) return true;
        }
        return false;
    }

    private void picture(String name) throws IOException {
        android.app.UiAutomation screen = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        screen.executeShellCommand("cmd statusbar expand-notifications").close();
        SystemClock.sleep(1500);
        android.graphics.Bitmap shot = screen.takeScreenshot();
        screen.executeShellCommand("cmd statusbar collapse").close();
        if (shot == null) return;
        android.graphics.Bitmap small = android.graphics.Bitmap.createScaledBitmap(
            shot.copy(android.graphics.Bitmap.Config.ARGB_8888, false), 480, 480 * shot.getHeight() / shot.getWidth(), true);
        File folder = new File(context.getExternalFilesDir(null), "smoke");
        folder.mkdirs();
        try (java.io.FileOutputStream out = new java.io.FileOutputStream(new File(folder, name + ".jpg"))) {
            small.compress(android.graphics.Bitmap.CompressFormat.JPEG, 70, out);
        }
    }

    private void until(String what, int seconds, Callable<Boolean> condition) throws Exception {
        long end = SystemClock.uptimeMillis() + seconds * 1000L;
        while (!condition.call()) {
            if (SystemClock.uptimeMillis() > end) fail("Not in time: " + what + " " + starts + " " + items());
            SystemClock.sleep(200);
        }
    }
}
