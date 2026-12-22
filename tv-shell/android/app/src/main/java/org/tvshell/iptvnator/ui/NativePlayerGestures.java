package org.tvshell.iptvnator.ui;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.media.AudioManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.TextView;

import androidx.annotation.OptIn;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;

import org.tvshell.iptvnator.R;

import java.util.function.Consumer;

/**
 * Mimet: touch gestures of the built-in player. A double tap on either side
 * jumps 10 seconds, sliding on the left sets brightness and on the right
 * volume, holding plays at double speed, and the lock ignores every touch
 * until it is opened again.
 */
@OptIn(markerClass = UnstableApi.class)
final class NativePlayerGestures extends GestureDetector.SimpleOnGestureListener implements View.OnTouchListener {
    private static final long STEP_MS = 10_000;
    private static final long STEP_CHAIN_MS = 700;
    private static final int NONE = 0;
    private static final int BRIGHTNESS = 1;
    private static final int VOLUME = 2;
    private static final int IGNORED = 3;

    private final Activity activity;
    private final NativePlayerView view;
    private final boolean live;
    private final TextView feedback;
    private final View unlock;
    private final GestureDetector detector;
    private final AudioManager audio;
    private final Runnable hideFeedback;
    private final Runnable hideUnlock;
    private final float edge;
    private final Consumer<Boolean> onLock;
    private int slide = NONE;
    private float level;
    private boolean fast;
    private boolean locked;
    private long lastStepAt;
    private long stepped;

    @SuppressLint("ClickableViewAccessibility")
    NativePlayerGestures(Activity activity, NativePlayerView view, boolean live, Consumer<Boolean> onLock) {
        this.activity = activity;
        this.view = view;
        this.live = live;
        this.onLock = onLock;
        feedback = activity.findViewById(R.id.native_feedback);
        unlock = activity.findViewById(R.id.native_unlock);
        audio = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
        edge = 40 * activity.getResources().getDisplayMetrics().density;
        hideFeedback = () -> feedback.setVisibility(View.GONE);
        hideUnlock = () -> unlock.setVisibility(View.GONE);
        detector = new GestureDetector(activity, this);
        activity.findViewById(R.id.native_lock).setOnClickListener(button -> setLocked(true));
        unlock.setOnClickListener(button -> setLocked(false));
        view.setOnTouchListener(this);
    }

    boolean isLocked() {
        return locked;
    }

    /** Back answers with the unlock button instead of leaving. */
    void showUnlock() {
        unlock.setVisibility(View.VISIBLE);
        unlock.removeCallbacks(hideUnlock);
        unlock.postDelayed(hideUnlock, 2500);
    }

    void setLocked(boolean value) {
        locked = value;
        onLock.accept(value);
        view.setUseController(!value);
        activity.findViewById(R.id.native_controls).setVisibility(View.GONE);
        if (value) {
            showUnlock();
        } else {
            unlock.removeCallbacks(hideUnlock);
            hideUnlock.run();
            view.showController();
        }
    }

    /** The small window has no room for messages or buttons. */
    void reset() {
        endHold();
        feedback.removeCallbacks(hideFeedback);
        hideFeedback.run();
        unlock.removeCallbacks(hideUnlock);
        hideUnlock.run();
    }

    @SuppressLint("ClickableViewAccessibility")
    @Override
    public boolean onTouch(View touched, MotionEvent event) {
        // After an error only the message and Back remain.
        if (!locked && !view.getUseController()) return false;
        int action = event.getActionMasked();
        if (locked) {
            if (action == MotionEvent.ACTION_DOWN) showUnlock();
            return true;
        }
        if (action == MotionEvent.ACTION_DOWN) slide = NONE;
        detector.onTouchEvent(event);
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            endHold();
            if (slide != NONE) feedback.postDelayed(hideFeedback, 500);
        }
        return true;
    }

    @Override
    public boolean onDown(MotionEvent event) {
        return true;
    }

    @Override
    public boolean onSingleTapConfirmed(MotionEvent event) {
        if (stepping()) return true;
        if (view.isControllerFullyVisible()) view.hideController();
        else view.showController();
        return true;
    }

    @Override
    public boolean onSingleTapUp(MotionEvent event) {
        // Further taps after a double tap jump further.
        if (stepping()) step(event);
        return true;
    }

    @Override
    public boolean onDoubleTap(MotionEvent event) {
        float place = event.getX() / Math.max(1, view.getWidth());
        if (live || (place > 0.35f && place < 0.65f)) {
            Player player = view.getPlayer();
            if (player != null) player.setPlayWhenReady(!player.getPlayWhenReady());
            return true;
        }
        step(event);
        return true;
    }

    private boolean stepping() {
        return SystemClock.uptimeMillis() - lastStepAt < STEP_CHAIN_MS;
    }

    private void step(MotionEvent event) {
        Player player = view.getPlayer();
        if (live || player == null || !player.isCurrentMediaItemSeekable()) return;
        long jump = event.getX() < view.getWidth() / 2f ? -STEP_MS : STEP_MS;
        stepped = stepping() && Long.signum(stepped) == Long.signum(jump) ? stepped + jump : jump;
        lastStepAt = SystemClock.uptimeMillis();
        long target = Math.max(0, player.getCurrentPosition() + jump);
        if (player.getDuration() > 0) target = Math.min(target, Math.max(0, player.getDuration() - 1000));
        player.seekTo(target);
        long seconds = stepped / 1000;
        show(activity.getString(R.string.native_playback_jump, (seconds > 0 ? "+" : "−") + Math.abs(seconds)));
        feedback.postDelayed(hideFeedback, STEP_CHAIN_MS);
    }

    @Override
    public void onLongPress(MotionEvent event) {
        Player player = view.getPlayer();
        if (live || slide != NONE || player == null || !player.isPlaying()) return;
        fast = true;
        player.setPlaybackSpeed(2f);
        show("2×");
    }

    private void endHold() {
        if (!fast) return;
        fast = false;
        if (view.getPlayer() != null) view.getPlayer().setPlaybackSpeed(1f);
        hideFeedback.run();
    }

    @Override
    public boolean onScroll(MotionEvent start, MotionEvent now, float distanceX, float distanceY) {
        if (start == null || fast) return false;
        if (slide == NONE) {
            // The screen's edges belong to the system bars and the Back gesture.
            boolean inside = start.getY() > edge && start.getY() < view.getHeight() - edge;
            boolean vertical = Math.abs(now.getY() - start.getY()) > Math.abs(now.getX() - start.getX());
            slide = !inside || !vertical || now.getPointerCount() > 1 ? IGNORED
                : start.getX() < view.getWidth() / 2f ? BRIGHTNESS : VOLUME;
            level = slide == BRIGHTNESS ? brightness() : volume();
        }
        if (slide == IGNORED) return false;
        // Two thirds of the height covers the whole range.
        level = Math.max(0f, Math.min(1f, level + distanceY / (view.getHeight() * 0.66f)));
        if (slide == BRIGHTNESS) setBrightness(level);
        else setVolume(level);
        return true;
    }

    private float brightness() {
        float value = activity.getWindow().getAttributes().screenBrightness;
        if (value >= 0) return value;
        return Settings.System.getInt(activity.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, 128) / 255f;
    }

    private void setBrightness(float value) {
        WindowManager.LayoutParams window = activity.getWindow().getAttributes();
        window.screenBrightness = Math.max(0.01f, value);
        activity.getWindow().setAttributes(window);
        show(activity.getString(R.string.native_playback_brightness, Math.round(value * 100)));
    }

    private float volume() {
        int max = audio == null ? 0 : audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        return max == 0 ? 0f : audio.getStreamVolume(AudioManager.STREAM_MUSIC) / (float) max;
    }

    private void setVolume(float value) {
        if (audio == null) return;
        int wanted = Math.round(value * audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        try {
            if (audio.getStreamVolume(AudioManager.STREAM_MUSIC) != wanted)
                audio.setStreamVolume(AudioManager.STREAM_MUSIC, wanted, 0);
        } catch (SecurityException ignored) {
            // Do Not Disturb can forbid a change to silence.
        }
        show(activity.getString(R.string.native_playback_volume, Math.round(value * 100)));
    }

    private void show(String text) {
        feedback.removeCallbacks(hideFeedback);
        feedback.setText(text);
        feedback.setVisibility(View.VISIBLE);
    }
}
