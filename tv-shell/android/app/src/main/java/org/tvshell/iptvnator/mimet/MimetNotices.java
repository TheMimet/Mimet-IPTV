package org.tvshell.iptvnator.mimet;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ui.MainActivity;

/** Mimet: the app's system notifications. A tap opens one of the app's own pages. */
public final class MimetNotices {
    static final String DOWNLOADS = "mimet_downloads";
    static final String REMINDERS = "mimet_reminders";
    static final String LISTENING = "mimet_listening";
    static final String EPISODES = "mimet_episodes";
    public static final String EXTRA_OPEN = "mimetOpen";

    private MimetNotices() {}

    static NotificationCompat.Builder build(Context context, String channel, String title, String text, String open) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            boolean alert = REMINDERS.equals(channel);
            NotificationChannel entry = new NotificationChannel(channel, context.getString(
                alert ? R.string.channel_reminders
                    : EPISODES.equals(channel) ? R.string.channel_episodes
                    : LISTENING.equals(channel) ? R.string.native_playback_listen : R.string.channel_downloads),
                alert ? NotificationManager.IMPORTANCE_HIGH
                    : EPISODES.equals(channel) ? NotificationManager.IMPORTANCE_DEFAULT : NotificationManager.IMPORTANCE_LOW);
            context.getSystemService(NotificationManager.class).createNotificationChannel(entry);
        }
        Intent intent = openIntent(context, open);
        return new NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.mimet_ic_notice)
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setPriority(REMINDERS.equals(channel) ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(PendingIntent.getActivity(context, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    /** Opens the app on one of its own pages. */
    static Intent openIntent(Context context, String open) {
        // The address only tells two of them apart; Android ignores extras for that.
        return new Intent(context, MainActivity.class)
            .setAction("org.tvshell.iptvnator.OPEN")
            .setData(new Uri.Builder().scheme("mimet-open").path(open).build())
            .putExtra(EXTRA_OPEN, open)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    static void post(Context context, int id, Notification notification) {
        if (!allowed(context)) return;
        try {
            NotificationManagerCompat.from(context).notify(id, notification);
        } catch (SecurityException e) {
            // Turned off in the meantime.
        }
    }

    private static boolean allowed(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    /** Android 13 asks the person; the app asks once, when there is something to tell. */
    public static void askOnce(Activity activity) {
        if (allowed(activity)) return;
        SharedPreferences prefs = activity.getSharedPreferences("mimet_notices", Context.MODE_PRIVATE);
        if (prefs.getBoolean("asked", false)) return;
        prefs.edit().putBoolean("asked", true).apply();
        activity.requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 7100);
    }

    /** The page a notification asks for, once; only the app's own routes. */
    public static String takeOpen(Intent intent) {
        String open = intent == null ? null : intent.getStringExtra(EXTRA_OPEN);
        if (open == null) return null;
        intent.removeExtra(EXTRA_OPEN);
        return open.startsWith("/workspace") && open.length() < 2000 ? open : null;
    }
}
