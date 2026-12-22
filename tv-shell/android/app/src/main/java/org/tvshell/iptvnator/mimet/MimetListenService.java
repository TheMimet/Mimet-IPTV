package org.tvshell.iptvnator.mimet;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.annotation.OptIn;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaStyleNotificationHelper;

import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ShellApp;
import org.tvshell.iptvnator.ui.NativePlayerActivity;

/**
 * Mimet: lets the player's sound go on with the screen off. The player itself stays in its
 * activity; this service keeps the process awake and shows the controls. Main thread only.
 */
public final class MimetListenService extends Service {
    private static final int NOTIFICATION = 7102;
    private static final String TOGGLE = "toggle";
    private static final String STOP = "stop";

    /** The player on screen, or behind the lock screen. */
    public interface Listening {
        MediaSession session();
        String title();
        boolean playing();
        void toggle();
        void stopListening();
    }

    private static Listening owner;
    private static MimetListenService running;

    public static void start(Context context, Listening listening) {
        owner = listening;
        if (running != null) {
            running.show();
            return;
        }
        try {
            ContextCompat.startForegroundService(context, new Intent(context, MimetListenService.class));
        } catch (RuntimeException e) {
            Log.i(ShellApp.TAG, "listen service not started: " + e.getClass().getSimpleName());
        }
    }

    /** Shows whether it plays now. */
    public static void update(Listening listening) {
        if (owner == listening && running != null) running.show();
    }

    /** A service that is still starting ends itself: Android insists on its notification first. */
    public static void stop(Listening listening) {
        if (owner != listening) return;
        owner = null;
        if (running != null) running.end();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = this;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        show();
        Listening listening = owner;
        String action = intent == null ? null : intent.getAction();
        if (listening == null) end();
        else if (TOGGLE.equals(action)) listening.toggle();
        else if (STOP.equals(action)) listening.stopListening();
        return START_NOT_STICKY;
    }

    private void show() {
        try {
            ServiceCompat.startForeground(this, NOTIFICATION, notification(),
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0);
        } catch (RuntimeException e) {
            Log.i(ShellApp.TAG, "listen service refused: " + e.getClass().getSimpleName());
            stopSelf();
        }
    }

    private void end() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @OptIn(markerClass = UnstableApi.class)
    private Notification notification() {
        Listening listening = owner;
        boolean playing = listening != null && listening.playing();
        NotificationCompat.Builder notice = MimetNotices.build(this, MimetNotices.LISTENING,
            listening == null ? getString(R.string.app_name) : listening.title(), getString(R.string.native_playback_listen), "/workspace")
            .setAutoCancel(false).setOngoing(playing).setOnlyAlertOnce(true).setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, NativePlayerActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .addAction(playing ? R.drawable.mimet_ic_pause : R.drawable.mimet_ic_play,
                getString(playing ? R.string.listen_pause : R.string.listen_play), action(TOGGLE))
            .addAction(R.drawable.mimet_ic_stop, getString(R.string.listen_stop), action(STOP));
        MediaSession session = listening == null ? null : listening.session();
        if (session != null) {
            notice.setStyle(new MediaStyleNotificationHelper.MediaStyle(session).setShowActionsInCompactView(0, 1));
        }
        return notice.build();
    }

    private PendingIntent action(String name) {
        return PendingIntent.getService(this, 0, new Intent(this, MimetListenService.class).setAction(name),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Swiping the app away ends the sound too.
        Listening listening = owner;
        if (listening != null) listening.stopListening();
        end();
    }

    @Override
    public void onDestroy() {
        if (running == this) running = null;
        getSystemService(NotificationManager.class).cancel(NOTIFICATION);
        super.onDestroy();
    }
}
