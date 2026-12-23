package org.tvshell.iptvnator.mimet;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONArray;
import org.json.JSONObject;
import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ui.MainActivity;

import java.io.File;
import java.io.FileOutputStream;

import fi.iki.elonen.NanoHTTPD;
import junit.framework.TestCase;

/** The home screen widget as a launcher draws it, and awaited titles looked for while the app is closed. */
public class MimetWidgetSmokeTest extends TestCase {
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private final Context context = instrumentation.getTargetContext();

    public void testWidgetDrawsAndOpensItsPage() throws Exception {
        JSONObject content = new JSONObject()
            .put("resume", new JSONArray()
                .put(entry("Örnek Dizi", 42).put("detail", "Dizi"))
                .put(entry("Uzun adı tek satıra sığmayan bir deneme filmi", 80).put("detail", "Film")))
            .put("channels", new JSONArray().put(entry("Kanal 1", 0)).put(entry("Kanal 2", 0)).put(entry("Kanal 3", 0)));
        Activity page = instrumentation.startActivitySync(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        View[] drawn = new View[2];
        float density = context.getResources().getDisplayMetrics().density;
        int width = Math.round(320 * density);
        int height = Math.round(220 * density);
        instrumentation.runOnMainSync(() -> {
            JSONObject[] contents = {content, new JSONObject()};
            for (int i = 0; i < 2; i++) {
                FrameLayout parent = new FrameLayout(page);
                drawn[i] = MimetWidget.views(context, contents[i]).apply(context, parent);
                drawn[i].measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
                drawn[i].layout(0, 0, width, height);
            }
        });
        picture(drawn[0], "widget");
        picture(drawn[1], "widget-empty");
        assertEquals("Örnek Dizi", ((TextView) drawn[0].findViewById(R.id.widget_title_1)).getText().toString());
        assertEquals(View.GONE, drawn[0].findViewById(R.id.widget_empty).getVisibility());
        assertEquals(View.VISIBLE, drawn[1].findViewById(R.id.widget_empty).getVisibility());
        assertEquals(View.INVISIBLE, drawn[0].findViewById(R.id.widget_channel_4).getVisibility());
        for (int id : new int[] {R.id.widget_resume_1, R.id.widget_resume_2, R.id.widget_channel_1}) {
            assertTrue("a finger's height", drawn[0].findViewById(id).getHeight() >= 40 * density);
            assertTrue("it can be tapped", drawn[0].findViewById(id).hasOnClickListeners());
        }
        assertEquals("/workspace/widget?id=1",
            MimetNotices.takeOpen(MimetNotices.openIntent(context, "/workspace/widget?id=1")));
        instrumentation.runOnMainSync(page::finish);
    }

    public void testAwaitedTitlesAreFoundWhileClosed() throws Exception {
        NanoHTTPD provider = new NanoHTTPD("127.0.0.1", 0) {
            @Override
            public Response serve(IHTTPSession session) {
                String action = String.valueOf(session.getParms().get("action"));
                return newFixedLengthResponse(Response.Status.OK, "application/json",
                    action.equals("get_vod_streams")
                        ? "[{\"num\":1,\"name\":\"Başka Film (2024)\",\"stream_id\":4,\"category_id\":\"2\"},"
                            + "{\"num\":2,\"name\":\"TR | Kayıp Harita (2025) 4K\",\"stream_id\":77,\"stream_icon\":null,\"category_ids\":[8],\"category_id\":\"8\"}]"
                        : action.equals("get_series_info") ? "{\"episodes\":{\"1\":[{}],\"2\":[{}]}}" : "[]");
            }
        };
        provider.start();
        try {
            if (android.os.Build.VERSION.SDK_INT >= 33)
                instrumentation.getUiAutomation().grantRuntimePermission(context.getPackageName(),
                    android.Manifest.permission.POST_NOTIFICATIONS);
            String base = "http://127.0.0.1:" + provider.getListeningPort() + "/player_api.php?action=";
            JSONObject wanted = new JSONObject()
                .put("lists", new JSONArray().put(new JSONObject().put("kind", "movie").put("url", base + "get_vod_streams")
                    .put("open", "/workspace/xtreams/p/vod").put("search", "/workspace/xtreams/p/search")))
                .put("titles", new JSONArray()
                    .put(new JSONObject().put("key", "w:m1").put("kind", "movie").put("names", new JSONArray().put("Kayıp Harita"))
                        .put("year", 2025).put("label", "Kayıp Harita (2025)"))
                    .put(new JSONObject().put("key", "w:m2").put("kind", "movie").put("names", new JSONArray().put("Başka Film"))
                        .put("year", 1990).put("label", "Başka Film (1990)")))
                .put("seasons", new JSONArray().put(new JSONObject().put("key", "w:n5.2").put("season", 2).put("id", "5")
                    .put("label", "Örnek Dizi · 2. sezon").put("url", base + "get_series_info").put("open", "/workspace/xtreams/p/search?q=x")));
            assertEquals(0, MimetWishes.set(context, wanted).length());
            assertTrue(MimetWishes.waiting(context));
            MimetWishes.check(context, () -> false);
            SystemClock.sleep(1500);
            assertTrue("the film is told", notified("Kayıp Harita (2025)"));
            assertTrue("the season is told", notified("Örnek Dizi · 2. sezon"));
            assertFalse("not the film of another year", notified("Başka Film (1990)"));
            JSONArray found = MimetWishes.set(context, wanted);
            assertEquals("the page hears of both", 2, found.length());
            assertTrue(found.toString(), found.toString().contains("\"id\":\"77\"") && found.toString().contains("\"category\":\"8\""));
        } finally {
            MimetWishes.set(context, new JSONObject());
            provider.stop();
        }
        assertFalse(MimetWishes.waiting(context));
    }

    private boolean notified(String title) {
        for (StatusBarNotification entry : context.getSystemService(NotificationManager.class).getActiveNotifications())
            if (title.contentEquals(String.valueOf(entry.getNotification().extras.getCharSequence("android.title")))) return true;
        return false;
    }

    private static JSONObject entry(String title, int progress) throws Exception {
        return new JSONObject().put("title", title).put("progress", progress).put("open", "/workspace/widget?id=1");
    }

    private void picture(View view, String name) throws Exception {
        Bitmap bitmap = Bitmap.createBitmap(view.getWidth(), view.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawColor(Color.rgb(90, 120, 150));
        view.draw(canvas);
        File folder = new File(context.getExternalFilesDir(null), "smoke");
        folder.mkdirs();
        try (FileOutputStream out = new FileOutputStream(new File(folder, name + ".jpg"))) {
            Bitmap.createScaledBitmap(bitmap, 480, 480 * bitmap.getHeight() / bitmap.getWidth(), true)
                .compress(Bitmap.CompressFormat.JPEG, 75, out);
        }
    }
}
