package org.tvshell.iptvnator.ui;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Rational;

import androidx.annotation.OptIn;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;

import org.tvshell.iptvnator.Prefs;

/** Mimet: the player goes on in a small window when the phone's Home gesture is used. */
@OptIn(markerClass = UnstableApi.class)
final class NativePlayerPip {
    private final Activity activity;
    private final boolean supported;
    /** Leaving goes on with the sound alone instead. */
    private boolean off;

    NativePlayerPip(Activity activity) {
        this.activity = activity;
        supported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
            && !Prefs.isTvDevice(activity);
    }

    boolean isSupported() {
        return supported;
    }

    void setOff(boolean off) {
        this.off = off;
    }

    boolean isActive() {
        return supported && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && activity.isInPictureInPictureMode();
    }

    /** Whether leaving the screen now should keep the picture. */
    boolean keeps(Player player, boolean failed) {
        return supported && !off && player != null && !failed && !activity.isFinishing() && player.getPlayWhenReady()
            && (player.getPlaybackState() == Player.STATE_READY || player.getPlaybackState() == Player.STATE_BUFFERING);
    }

    /** Android 12 and newer enters by itself on the Home gesture; tell it when that is right. */
    void update(Player player, boolean failed) {
        if (!supported || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return;
        try {
            activity.setPictureInPictureParams(params(player).setAutoEnterEnabled(keeps(player, failed)).build());
        } catch (IllegalStateException | IllegalArgumentException ignored) {
            // The person turned the small window off for this app.
        }
    }

    boolean enter(Player player) {
        if (!supported || player == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        try {
            return activity.enterPictureInPictureMode(params(player).build());
        } catch (IllegalStateException | IllegalArgumentException ignored) {
            return false;
        }
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.O)
    private static PictureInPictureParams.Builder params(Player player) {
        PictureInPictureParams.Builder params = new PictureInPictureParams.Builder();
        VideoSize size = player == null ? VideoSize.UNKNOWN : player.getVideoSize();
        float ratio = size.height == 0 ? 16f / 9f : size.width * size.pixelWidthHeightRatio / size.height;
        // Android refuses windows narrower or wider than 1:2.39.
        ratio = Math.max(0.42f, Math.min(2.38f, ratio));
        return params.setAspectRatio(new Rational(Math.round(ratio * 1000), 1000));
    }
}
