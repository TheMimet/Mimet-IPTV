package org.tvshell.iptvnator.ui;

import android.app.Activity;
import android.view.View;
import android.widget.Button;

import androidx.media3.common.Player;

import org.tvshell.iptvnator.Prefs;
import org.tvshell.iptvnator.R;

/** Mimet: "skip intro" and "next episode" over the picture, by the same rules as the TV and PC. */
final class NativePlayerEpisode {
    private static final long LOOK_MS = 500;
    private final NativePlayerView view;
    private final Button skip;
    private final Button next;
    private final boolean episode;
    private final boolean hasNext;
    private final boolean remote;
    private boolean skipped;
    private boolean hidden;
    private final Runnable look = new Runnable() {
        @Override
        public void run() {
            refresh();
            view.postDelayed(this, LOOK_MS);
        }
    };

    NativePlayerEpisode(Activity activity, NativePlayerView view, Runnable playNext) {
        this.view = view;
        skip = activity.findViewById(R.id.native_skip_intro);
        next = activity.findViewById(R.id.native_next);
        Button chip = activity.findViewById(R.id.native_next_chip);
        episode = activity.getIntent().getBooleanExtra("episode", false);
        hasNext = episode && activity.getIntent().getBooleanExtra("hasNext", false);
        remote = Prefs.isTvDevice(activity);
        chip.setVisibility(hasNext ? View.VISIBLE : View.GONE);
        chip.setOnClickListener(button -> playNext.run());
        next.setOnClickListener(button -> playNext.run());
        skip.setOnClickListener(button -> {
            Player player = view.getPlayer();
            if (player == null) return;
            skipped = true;
            player.seekTo(player.getCurrentPosition() + EpisodeMoments.INTRO_SKIP_MS);
            refresh();
        });
    }

    void start() {
        stop();
        if (episode) view.post(look);
    }

    void stop() {
        view.removeCallbacks(look);
    }

    /** Hidden in the small window, behind the lock and after an error. */
    void setHidden(boolean value) {
        hidden = value;
        refresh();
    }

    private void refresh() {
        Player player = view.getPlayer();
        boolean ready = !hidden && episode && player != null && player.isCurrentMediaItemSeekable();
        long position = ready ? player.getCurrentPosition() : 0;
        long duration = ready ? player.getDuration() : 0;
        show(skip, ready && !skipped && EpisodeMoments.inIntro(position, duration));
        show(next, ready && hasNext && EpisodeMoments.nearEnd(position, duration));
    }

    private void show(Button button, boolean visible) {
        if (visible == (button.getVisibility() == View.VISIBLE)) return;
        button.setVisibility(visible ? View.VISIBLE : View.GONE);
        if (!remote) return;
        if (visible) button.requestFocus();
        else view.requestFocus();
    }
}
