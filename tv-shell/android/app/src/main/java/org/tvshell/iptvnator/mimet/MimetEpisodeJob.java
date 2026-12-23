package org.tvshell.iptvnator.mimet;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Mimet: a few times a day, looks whether the followed series got an episode and an awaited title arrived. */
public final class MimetEpisodeJob extends JobService {
    private volatile boolean stopped;

    @Override
    public boolean onStartJob(JobParameters job) {
        stopped = false;
        new Thread(() -> {
            MimetAlerts.checkSeries(getApplicationContext(), () -> stopped);
            MimetWishes.check(getApplicationContext(), () -> stopped);
            jobFinished(job, false);
        }, "mimet-episodes").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters job) {
        stopped = true;
        return false;
    }
}
