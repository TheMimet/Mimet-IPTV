package org.tvshell.iptvnator.mimet;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ShellApp;

/** Mimet: keeps downloads going while the app is in the background, with a notification. */
public final class MimetDownloadService extends Service implements MimetDownloads.Progress {
    private static final int NOTIFICATION = 7101;
    private static final int RESULT_NOTIFICATIONS = 7200;
    private volatile boolean stopped;
    private boolean working;
    private int lastStart;
    private PowerManager.WakeLock wakeLock;

    static void start(Context context) {
        try {
            ContextCompat.startForegroundService(context, new Intent(context, MimetDownloadService.class));
        } catch (RuntimeException e) {
            // Android refuses this from the background: the queue goes on when the app opens.
            Log.i(ShellApp.TAG, "download service not started: " + e.getClass().getSimpleName());
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        lastStart = startId;
        try {
            ServiceCompat.startForeground(this, NOTIFICATION, progress(getString(R.string.download_starting), -1, 0),
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0);
        } catch (RuntimeException e) {
            Log.i(ShellApp.TAG, "download service refused: " + e.getClass().getSimpleName());
            stopSelf();
            return START_NOT_STICKY;
        }
        if (working) MimetDownloads.get(this).wake();
        else work();
        return START_NOT_STICKY;
    }

    private void work() {
        MimetDownloads downloads = MimetDownloads.get(this);
        if (!downloads.begin()) {
            stopSelf(lastStart);
            return;
        }
        working = true;
        PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "mimet:downloads");
        wakeLock.setReferenceCounted(false);
        new Thread(() -> {
            downloads.run(this);
            ContextCompat.getMainExecutor(this).execute(() -> {
                working = false;
                if (wakeLock.isHeld()) wakeLock.release();
                // Something may have been added while the last one ended.
                if (!stopped && downloads.hasQueued()) {
                    work();
                    return;
                }
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
                stopSelf(lastStart);
            });
        }, "mimet-downloads").start();
    }

    /** Android 15 allows six hours a day in the background; the rest waits for the app. */
    @Override
    public void onTimeout(int startId, int type) {
        stopped = true;
        MimetDownloads.get(this).wake();
        stopSelf();
    }

    @Override
    public void onDestroy() {
        stopped = true;
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    @Override
    public boolean stopped() {
        return stopped;
    }

    @Override
    public void show(String title, int percent, int waitingText) {
        if (stopped) return;
        // Asleep while waiting; awake, with a limit, while bytes arrive.
        if (waitingText == 0) wakeLock.acquire(2 * 60_000L);
        else if (wakeLock.isHeld()) wakeLock.release();
        MimetNotices.post(this, NOTIFICATION, progress(title, percent, waitingText));
    }

    @Override
    public void finished(String title, boolean ok) {
        MimetNotices.post(this, RESULT_NOTIFICATIONS + (title.hashCode() & 0xff),
            MimetNotices.build(this, MimetNotices.DOWNLOADS,
                getString(ok ? R.string.download_done : R.string.download_failed), title, "/workspace/downloads").build());
    }

    private Notification progress(String title, int percent, int waitingText) {
        NotificationCompat.Builder notice =
            MimetNotices.build(this, MimetNotices.DOWNLOADS, title, null, "/workspace/downloads")
                .setAutoCancel(false).setOngoing(true).setOnlyAlertOnce(true).setSilent(true);
        if (waitingText != 0) notice.setContentText(getString(waitingText));
        else if (percent >= 0) notice.setContentText("%" + percent).setProgress(100, percent, false);
        else notice.setProgress(0, 0, true);
        return notice.build();
    }
}
