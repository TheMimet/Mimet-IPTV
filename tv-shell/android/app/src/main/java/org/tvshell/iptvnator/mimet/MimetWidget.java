package org.tvshell.iptvnator.mimet;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ShellApp;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * Mimet: the home screen widget. The start screen of the app hands over what
 * goes on and the favorite channels; the widget only draws them, so it asks
 * nothing of the provider but the small pictures, once each.
 */
public final class MimetWidget extends AppWidgetProvider {
    private static final String STORE = "mimet_widget";
    private static final long MAX_PICTURE_BYTES = 4L * 1024 * 1024;
    /** Longest side of a kept picture: all of them travel to the launcher together. */
    private static final int PICTURE_SIZE = 180;
    private static final int[] ROWS = {R.id.widget_resume_1, R.id.widget_resume_2};
    private static final int[] TITLES = {R.id.widget_title_1, R.id.widget_title_2};
    private static final int[] DETAILS = {R.id.widget_detail_1, R.id.widget_detail_2};
    private static final int[] POSTERS = {R.id.widget_poster_1, R.id.widget_poster_2};
    private static final int[] BARS = {R.id.widget_bar_1, R.id.widget_bar_2};
    private static final int[] CHANNELS = {R.id.widget_channel_1, R.id.widget_channel_2, R.id.widget_channel_3, R.id.widget_channel_4};
    private static final int[] LOGOS = {R.id.widget_logo_1, R.id.widget_logo_2, R.id.widget_logo_3, R.id.widget_logo_4};
    private static final int[] NAMES = {R.id.widget_name_1, R.id.widget_name_2, R.id.widget_name_3, R.id.widget_name_4};
    private static final ExecutorService PICTURES = Executors.newSingleThreadExecutor();

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        manager.updateAppWidget(ids, views(context, content(context)));
        // Added to the home screen after the app was last open: its pictures are still missing.
        PendingResult result = goAsync();
        loadPictures(context.getApplicationContext(), content(context), result::finish);
    }

    /** `{resume: [{title, detail, image, progress, open}], channels: [{title, image, open}]}`. */
    public static void set(Context context, JSONObject content) {
        SharedPreferences store = context.getSharedPreferences(STORE, Context.MODE_PRIVATE);
        if (content.toString().equals(store.getString("content", null))) return;
        store.edit().putString("content", content.toString()).apply();
        if (!draw(context)) return;
        loadPictures(context.getApplicationContext(), content, () -> {});
    }

    private static JSONObject content(Context context) {
        try {
            return new JSONObject(context.getSharedPreferences(STORE, Context.MODE_PRIVATE).getString("content", "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    /** False when no widget is on the home screen. */
    private static boolean draw(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager == null ? new int[0] : manager.getAppWidgetIds(new ComponentName(context, MimetWidget.class));
        if (ids.length == 0) return false;
        manager.updateAppWidget(ids, views(context, content(context)));
        return true;
    }

    static RemoteViews views(Context context, JSONObject content) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.mimet_widget);
        JSONArray resume = list(content, "resume");
        JSONArray channels = list(content, "channels");
        views.setOnClickPendingIntent(R.id.widget_head, open(context, "/workspace"));
        views.setViewVisibility(R.id.widget_empty, resume.length() + channels.length() == 0 ? View.VISIBLE : View.GONE);
        for (int i = 0; i < ROWS.length; i++) {
            JSONObject item = resume.optJSONObject(i);
            views.setViewVisibility(ROWS[i], item == null ? View.GONE : View.VISIBLE);
            if (item == null) continue;
            views.setTextViewText(TITLES[i], item.optString("title"));
            views.setTextViewText(DETAILS[i], item.optString("detail"));
            views.setViewVisibility(DETAILS[i], item.optString("detail").isEmpty() ? View.GONE : View.VISIBLE);
            views.setProgressBar(BARS[i], 100, item.optInt("progress"), false);
            views.setViewVisibility(BARS[i], item.optInt("progress") > 0 ? View.VISIBLE : View.GONE);
            picture(context, views, POSTERS[i], item);
            views.setOnClickPendingIntent(ROWS[i], open(context, item.optString("open")));
        }
        views.setViewVisibility(R.id.widget_channels, channels.length() == 0 ? View.GONE : View.VISIBLE);
        for (int i = 0; i < CHANNELS.length; i++) {
            JSONObject item = channels.optJSONObject(i);
            // Invisible, not gone: the others keep their width.
            views.setViewVisibility(CHANNELS[i], item == null ? View.INVISIBLE : View.VISIBLE);
            if (item == null) continue;
            views.setTextViewText(NAMES[i], item.optString("title"));
            views.setContentDescription(CHANNELS[i], item.optString("title"));
            picture(context, views, LOGOS[i], item);
            views.setOnClickPendingIntent(CHANNELS[i], open(context, item.optString("open")));
        }
        return views;
    }

    private static JSONArray list(JSONObject content, String key) {
        JSONArray list = content.optJSONArray(key);
        return list == null ? new JSONArray() : list;
    }

    private static PendingIntent open(Context context, String address) {
        return PendingIntent.getActivity(context, 0, MimetNotices.openIntent(context, address),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static File file(Context context, String url) {
        return new File(new File(context.getCacheDir(), "widget"), Integer.toHexString(url.hashCode()) + ".png");
    }

    private static void picture(Context context, RemoteViews views, int view, JSONObject item) {
        String url = item.optString("image");
        Bitmap bitmap = url.isEmpty() ? null : BitmapFactory.decodeFile(file(context, url).getPath());
        if (bitmap == null) views.setImageViewResource(view, R.drawable.mimet_ic_play);
        else views.setImageViewBitmap(view, bitmap);
    }

    /** Fetches the pictures that are missing, drops the old ones and draws again. */
    private static void loadPictures(Context context, JSONObject content, Runnable done) {
        PICTURES.execute(() -> {
            try {
                OkHttpClient http = new OkHttpClient.Builder().callTimeout(8, TimeUnit.SECONDS).build();
                Set<File> wanted = new HashSet<>();
                boolean fetched = false;
                for (String key : new String[] {"resume", "channels"}) {
                    JSONArray list = list(content, key);
                    for (int i = 0; i < list.length(); i++) {
                        JSONObject item = list.optJSONObject(i);
                        String url = item == null ? "" : item.optString("image");
                        if (url.isEmpty()) continue;
                        File file = file(context, url);
                        wanted.add(file);
                        if (!file.exists()) fetched |= fetch(http, url, file);
                    }
                }
                File[] kept = new File(context.getCacheDir(), "widget").listFiles();
                if (kept != null) for (File file : kept) if (!wanted.contains(file)) file.delete();
                if (fetched) draw(context);
            } finally {
                done.run();
            }
        });
    }

    private static boolean fetch(OkHttpClient http, String url, File file) {
        try (Response response = http.newCall(new Request.Builder().url(url).build()).execute()) {
            if (!response.isSuccessful() || response.body() == null) return false;
            byte[] bytes = response.peekBody(MAX_PICTURE_BYTES).bytes();
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
            int longest = Math.max(options.outWidth, options.outHeight);
            options.inJustDecodeBounds = false;
            options.inSampleSize = Math.max(1, longest / PICTURE_SIZE);
            Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
            if (bitmap == null) return false;
            float scale = Math.min(1f, (float) PICTURE_SIZE / Math.max(bitmap.getWidth(), bitmap.getHeight()));
            Bitmap small = Bitmap.createScaledBitmap(bitmap, Math.max(1, Math.round(bitmap.getWidth() * scale)),
                Math.max(1, Math.round(bitmap.getHeight() * scale)), true);
            File folder = file.getParentFile();
            if (folder == null || (!folder.isDirectory() && !folder.mkdirs())) return false;
            try (OutputStream out = new FileOutputStream(file)) {
                return small.compress(Bitmap.CompressFormat.PNG, 100, out);
            }
        } catch (IOException | RuntimeException e) {
            Log.i(ShellApp.TAG, "widget picture: " + e.getClass().getSimpleName());
            return false;
        }
    }
}
