package org.tvshell.iptvnator.mimet;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ShellApp;

import java.io.IOException;
import java.text.DateFormat;
import java.util.Date;
import java.util.Iterator;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * Mimet: tells about programme reminders and new episodes while the app is
 * closed. The page hands over what it follows; Android wakes this up. The
 * provider addresses stay in the app's private storage, where backups are off.
 */
public final class MimetAlerts {
    private static final String STORE = "mimet_alerts";
    private static final int JOB = 7301;
    private static final long CHECK_EVERY_MS = 6 * 60 * 60_000L;
    private static final long MAX_ANSWER_BYTES = 12L * 1024 * 1024;
    /** The page is on screen and shows its own notice. */
    private static volatile boolean appVisible;

    private MimetAlerts() {}

    public static void setAppVisible(boolean visible) {
        appVisible = visible;
    }

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences(STORE, Context.MODE_PRIVATE);
    }

    private static JSONArray list(SharedPreferences store, String key) {
        try {
            return new JSONArray(store.getString(key, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    // ------------------------------------------------------------ reminders

    /** The page's reminders. One that is due right now stays, although the page may have ticked it off. */
    public static synchronized void setReminders(Context context, JSONArray reminders) throws JSONException {
        SharedPreferences store = store(context);
        long now = System.currentTimeMillis();
        JSONArray kept = new JSONArray();
        JSONArray before = list(store, "reminders");
        for (int i = 0; i < before.length(); i++) {
            JSONObject old = before.getJSONObject(i);
            if (DownloadRules.reminderDue(old.optLong("start"), now)) kept.put(old);
        }
        for (int i = 0; i < reminders.length() && i < 200; i++) {
            JSONObject reminder = reminders.getJSONObject(i);
            if (DownloadRules.reminderAhead(reminder.optLong("start"), now)) kept.put(reminder);
        }
        store.edit().putString("reminders", kept.toString()).apply();
        schedule(context);
    }

    static synchronized void schedule(Context context) {
        long now = System.currentTimeMillis();
        long next = Long.MAX_VALUE;
        JSONArray reminders = list(store(context), "reminders");
        for (int i = 0; i < reminders.length(); i++) {
            JSONObject reminder = reminders.optJSONObject(i);
            if (reminder != null) next = Math.min(next, reminder.optLong("start") - DownloadRules.REMINDER_LEAD_MS);
        }
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent wake = PendingIntent.getBroadcast(context, 0, new Intent(context, Receiver.class),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (alarms == null) return;
        alarms.cancel(wake);
        if (next == Long.MAX_VALUE) return;
        // A second later, so the app's own notice, when open, comes first.
        long at = Math.max(next, now) + 1000;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms())
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, wake);
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, wake);
    }

    static synchronized void remind(Context context) {
        SharedPreferences store = store(context);
        long now = System.currentTimeMillis();
        JSONArray ahead = new JSONArray();
        JSONArray reminders = list(store, "reminders");
        for (int i = 0; i < reminders.length(); i++) {
            JSONObject reminder = reminders.optJSONObject(i);
            if (reminder == null) continue;
            long start = reminder.optLong("start");
            if (DownloadRules.reminderAhead(start, now)) {
                ahead.put(reminder);
            } else if (DownloadRules.reminderDue(start, now) && !appVisible) {
                String time = DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(start));
                MimetNotices.post(context, 7400 + (reminder.optString("id").hashCode() & 0xfff),
                    MimetNotices.build(context, MimetNotices.REMINDERS, reminder.optString("title"),
                        time + " · " + reminder.optString("channel"), reminder.optString("open")).build());
            }
        }
        store.edit().putString("reminders", ahead.toString()).apply();
        schedule(context);
    }

    // ------------------------------------------------------------ new episodes

    /** The followed series of one source: `{id, name, url, open, count}` each. */
    public static synchronized void setSeries(Context context, String source, JSONArray series) throws JSONException {
        SharedPreferences store = store(context);
        JSONArray before = list(store, "series");
        JSONArray kept = new JSONArray();
        JSONObject known = new JSONObject();
        for (int i = 0; i < before.length(); i++) {
            JSONObject old = before.getJSONObject(i);
            if (source.equals(old.optString("source"))) known.put(old.optString("id"), old);
            else kept.put(old);
        }
        for (int i = 0; i < series.length() && kept.length() < 60; i++) {
            JSONObject entry = series.getJSONObject(i).put("source", source);
            JSONObject old = known.optJSONObject(entry.optString("id"));
            if (old != null) entry.put("count", Math.max(old.optInt("count"), entry.optInt("count")));
            kept.put(entry);
        }
        store.edit().putString("series", kept.toString()).apply();
        scheduleChecks(context);
    }

    /** The look for new episodes and awaited titles, as long as there is something to look for. */
    static void scheduleChecks(Context context) {
        JobScheduler jobs = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (jobs == null) return;
        if (list(store(context), "series").length() == 0 && !MimetWishes.waiting(context)) {
            jobs.cancel(JOB);
            return;
        }
        for (JobInfo job : jobs.getAllPendingJobs()) if (job.getId() == JOB) return;
        jobs.schedule(new JobInfo.Builder(JOB, new ComponentName(context, MimetEpisodeJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).setPeriodic(CHECK_EVERY_MS).build());
    }

    /** One quiet request per series. Runs on the job's own thread. */
    static void checkSeries(Context context, java.util.function.BooleanSupplier stopped) {
        OkHttpClient http = new OkHttpClient.Builder().callTimeout(60, TimeUnit.SECONDS).build();
        JSONArray series = list(store(context), "series");
        for (int i = 0; i < series.length() && !stopped.getAsBoolean(); i++) {
            JSONObject entry = series.optJSONObject(i);
            if (entry == null) continue;
            int count = countEpisodes(http, entry);
            int known = entry.optInt("count");
            if (count <= known) continue;
            remember(context, entry, count);
            // The first look only learns the number.
            if (known == 0 || appVisible) continue;
            MimetNotices.post(context, 8500 + (entry.optString("id").hashCode() & 0xfff),
                MimetNotices.build(context, MimetNotices.EPISODES, entry.optString("name"),
                    context.getString(R.string.new_episode), entry.optString("open")).build());
        }
    }

    private static int countEpisodes(OkHttpClient http, JSONObject entry) {
        Request.Builder request;
        try {
            request = new Request.Builder().url(entry.optString("url"))
                .header("User-Agent", entry.optString("userAgent", "VLC/3.0.18 LibVLC/3.0.18"));
        } catch (IllegalArgumentException e) {
            return 0;
        }
        try (Response response = http.newCall(request.build()).execute()) {
            if (!response.isSuccessful() || response.body() == null || response.body().contentLength() > MAX_ANSWER_BYTES)
                return 0;
            Object episodes = new JSONObject(response.peekBody(MAX_ANSWER_BYTES).string()).opt("episodes");
            if (episodes instanceof JSONArray) {
                int total = 0;
                for (int i = 0; i < ((JSONArray) episodes).length(); i++) {
                    JSONArray season = ((JSONArray) episodes).optJSONArray(i);
                    total += season == null ? 1 : season.length();
                }
                return total;
            }
            int total = 0;
            if (episodes instanceof JSONObject) {
                for (Iterator<String> keys = ((JSONObject) episodes).keys(); keys.hasNext(); ) {
                    JSONArray season = ((JSONObject) episodes).optJSONArray(keys.next());
                    if (season != null) total += season.length();
                }
            }
            return total;
        } catch (IOException | JSONException | RuntimeException e) {
            Log.i(ShellApp.TAG, "episode check failed: " + e.getClass().getSimpleName());
            return 0;
        }
    }

    private static synchronized void remember(Context context, JSONObject entry, int count) {
        SharedPreferences store = store(context);
        JSONArray series = list(store, "series");
        for (int i = 0; i < series.length(); i++) {
            JSONObject current = series.optJSONObject(i);
            if (current == null || !current.optString("id").equals(entry.optString("id"))
                || !current.optString("source").equals(entry.optString("source"))) continue;
            try {
                current.put("count", count);
            } catch (JSONException e) {
                return;
            }
        }
        store.edit().putString("series", series.toString()).apply();
    }

    /** The alarm, and the phone's restart, which clears every alarm. */
    public static final class Receiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            remind(context);
        }
    }
}
