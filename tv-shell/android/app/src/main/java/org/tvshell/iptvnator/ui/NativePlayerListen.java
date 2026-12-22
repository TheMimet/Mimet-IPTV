package org.tvshell.iptvnator.ui;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.view.View;
import android.widget.ImageButton;
import android.widget.Toast;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaSession;

import org.tvshell.iptvnator.Prefs;
import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.mimet.MimetListenService;

/** Mimet: the sound goes on with the screen off, when the headphone button is on. */
@OptIn(markerClass = UnstableApi.class)
final class NativePlayerListen implements MimetListenService.Listening {
    interface Host {
        /** Null once playback failed. */
        ExoPlayer player();
        MediaSession session();
        void changed(boolean on);
    }

    private static final String PREFS = "mimet_player";
    private static final String KEY = "listen";
    private final Activity activity;
    private final Host host;
    private final SharedPreferences prefs;
    private boolean on;
    private boolean away;

    NativePlayerListen(Activity activity, Host host) {
        this.activity = activity;
        this.host = host;
        prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (Prefs.isTvDevice(activity)) return;
        on = prefs.getBoolean(KEY, false);
        ImageButton button = activity.findViewById(R.id.native_listen);
        button.setVisibility(View.VISIBLE);
        button.setOnClickListener(pressed -> {
            on = !on;
            prefs.edit().putBoolean(KEY, on).apply();
            Toast.makeText(activity, on ? R.string.listen_on : R.string.listen_off, Toast.LENGTH_LONG).show();
            show(button);
            if (on) ready();
            else end();
        });
        show(button);
    }

    private void show(ImageButton button) {
        button.setSelected(on);
        button.setAlpha(on ? 1f : 0.55f);
        host.changed(on);
    }

    /** The service starts while the player is on screen; Android refuses it later. */
    void ready() {
        ExoPlayer player = host.player();
        if (!on || player == null) return;
        player.setWakeMode(C.WAKE_MODE_NETWORK);
        MimetListenService.start(activity, this);
    }

    void end() {
        MimetListenService.stop(this);
    }

    void update() {
        MimetListenService.update(this);
    }

    /** Whether leaving the screen now should keep the sound. */
    boolean keeps() {
        ExoPlayer player = host.player();
        return on && player != null && !activity.isFinishing() && player.getPlayWhenReady()
            && player.getPlaybackState() != Player.STATE_IDLE && player.getPlaybackState() != Player.STATE_ENDED;
    }

    /** Off the screen: no picture to decode. False when nothing goes on. */
    boolean leave() {
        ExoPlayer player = host.player();
        if (!on || player == null || activity.isFinishing()) return false;
        away = true;
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, true).build());
        return true;
    }

    void comeBack() {
        away = false;
        ExoPlayer player = host.player();
        if (player != null) player.setTrackSelectionParameters(withPicture(player.getTrackSelectionParameters()));
    }

    boolean isAway() {
        return away;
    }

    TrackSelectionParameters withPicture(TrackSelectionParameters tracks) {
        return tracks.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, false).build();
    }

    @Override
    public MediaSession session() {
        return host.session();
    }

    @Override
    public String title() {
        String title = activity.getIntent().getStringExtra("title");
        return title == null || title.isEmpty() ? activity.getString(R.string.app_name) : title;
    }

    @Override
    public boolean playing() {
        ExoPlayer player = host.player();
        return player != null && player.getPlayWhenReady();
    }

    @Override
    public void toggle() {
        ExoPlayer player = host.player();
        if (player == null) return;
        if (player.getPlayWhenReady()) player.pause();
        else player.play();
        update();
    }

    @Override
    public void stopListening() {
        activity.finish();
    }
}
