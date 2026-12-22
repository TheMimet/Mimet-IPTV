package org.tvshell.iptvnator.ui;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;

import androidx.media3.common.Player;
import androidx.test.platform.app.InstrumentationRegistry;

import fi.iki.elonen.NanoHTTPD;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.concurrent.Callable;
import java.util.concurrent.FutureTask;
import junit.framework.TestCase;
import org.tvshell.iptvnator.R;

/** Mimet: the built-in player on a real Android, with a synthetic eleven minute episode. */
public class MimetPlayerSmokeTest extends TestCase {
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private NanoHTTPD provider;
    private Activity activity;

    @Override
    protected void setUp() throws Exception {
        ByteArrayOutputStream copy = new ByteArrayOutputStream();
        try (InputStream in = instrumentation.getContext().getAssets().open("episode.mp4")) {
            byte[] buffer = new byte[8192];
            for (int count; (count = in.read(buffer)) > 0; ) copy.write(buffer, 0, count);
        }
        byte[] clip = copy.toByteArray();
        provider = new NanoHTTPD("127.0.0.1", 0) {
            @Override
            public Response serve(IHTTPSession session) {
                String range = session.getHeaders().get("range");
                int from = range == null ? 0 : Integer.parseInt(range.replaceAll("^bytes=(\\d+)-.*$", "$1"));
                Response response = newFixedLengthResponse(range == null ? Response.Status.OK : Response.Status.PARTIAL_CONTENT,
                    "video/mp4", new ByteArrayInputStream(clip, from, clip.length - from), clip.length - from);
                response.addHeader("Accept-Ranges", "bytes");
                if (range != null) response.addHeader("Content-Range", "bytes " + from + "-" + (clip.length - 1) + "/" + clip.length);
                return response;
            }
        };
        provider.start();
        Context context = instrumentation.getTargetContext();
        activity = instrumentation.startActivitySync(new Intent(context, NativePlayerActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("url", "http://127.0.0.1:" + provider.getListeningPort() + "/episode.mp4")
            .putExtra("title", "Deneme dizisi")
            .putExtra("requestId", "smoke")
            .putExtra("episode", true)
            .putExtra("hasNext", true));
        until("the episode plays", () -> player() != null && player().isPlaying() && player().getCurrentPosition() > 3500);
    }

    @Override
    protected void tearDown() throws Exception {
        // The player belongs to the main thread.
        if (activity != null) ui(() -> { activity.finish(); return null; });
        if (provider != null) provider.stop();
        SystemClock.sleep(500);
    }

    public void testSkipIntroAndNextEpisode() throws Exception {
        until("skip intro shows", () -> shown(R.id.native_skip_intro));
        picture("intro");
        ui(() -> activity.findViewById(R.id.native_skip_intro).performClick());
        until("the intro is skipped", () -> player().getCurrentPosition() > 85_000);
        until("skip intro goes away", () -> !shown(R.id.native_skip_intro));
        assertFalse(ui(() -> shown(R.id.native_next)));
        ui(() -> { player().seekTo(player().getDuration() - 30_000); return null; });
        until("next episode shows", () -> shown(R.id.native_next));
        picture("next");
        ui(() -> activity.findViewById(R.id.native_next).performClick());
        until("the player closes", () -> activity.isFinishing());
    }

    public void testGesturesAndLock() throws Exception {
        View view = activity.findViewById(R.id.native_player);
        float right = view.getWidth() * 0.85f;
        float left = view.getWidth() * 0.15f;
        float middle = view.getHeight() * 0.5f;
        ui(() -> { player().seekTo(300_000); return null; });
        SystemClock.sleep(800);
        tap(right, middle);
        tap(right, middle);
        until("a double tap jumps ahead", () -> player().getCurrentPosition() >= 309_000);
        SystemClock.sleep(1200);
        long before = ui(() -> player().getCurrentPosition());
        tap(left, middle);
        tap(left, middle);
        until("a double tap jumps back", () -> player().getCurrentPosition() <= before - 6000);
        SystemClock.sleep(1200);

        touch(MotionEvent.ACTION_DOWN, right, middle);
        until("holding plays at double speed", () -> player().getPlaybackParameters().speed == 2f);
        touch(MotionEvent.ACTION_UP, right, middle);
        until("letting go returns to normal", () -> player().getPlaybackParameters().speed == 1f);

        long down = SystemClock.uptimeMillis();
        touch(down, MotionEvent.ACTION_DOWN, left, middle);
        for (int step = 1; step <= 10; step++) touch(down, MotionEvent.ACTION_MOVE, left, middle - step * view.getHeight() * 0.03f);
        assertTrue("sliding sets the brightness", ui(() -> activity.getWindow().getAttributes().screenBrightness) > 0);
        picture("brightness");
        touch(down, MotionEvent.ACTION_UP, left, middle - view.getHeight() * 0.3f);

        ui(() -> activity.findViewById(R.id.native_lock).performClick());
        until("the lock shows its button", () -> shown(R.id.native_unlock));
        picture("lock");
        instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
        SystemClock.sleep(500);
        assertFalse("Back does not leave a locked player", activity.isFinishing());
        ui(() -> activity.findViewById(R.id.native_unlock).performClick());
        SystemClock.sleep(500);
        picture("controls");
        instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
        until("Back leaves an open player", () -> activity.isFinishing());
    }

    public void testSmallWindow() throws Exception {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        assertTrue(ui(() -> shown(R.id.native_pip)));
        ui(() -> activity.findViewById(R.id.native_pip).performClick());
        until("the small window opens", () -> activity.isInPictureInPictureMode());
        SystemClock.sleep(2500);
        picture("small");
        assertTrue("it goes on playing", ui(() -> player() != null && player().getPlayWhenReady()));
        assertFalse(ui(() -> shown(R.id.native_controls)));
        assertFalse(ui(() -> shown(R.id.native_skip_intro)));
        // Back to the whole screen.
        instrumentation.getTargetContext().startActivity(new Intent(activity, NativePlayerActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
        SystemClock.sleep(1500);
        assertTrue("still the same playback", ui(() -> activity.isFinishing() || player() != null));
    }

    public void testHomeKeepsPlayingInTheSmallWindow() throws Exception {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        instrumentation.getUiAutomation().executeShellCommand("input keyevent KEYCODE_HOME").close();
        until("Home opens the small window", () -> activity.isInPictureInPictureMode());
        SystemClock.sleep(1500);
        picture("home");
        assertTrue(ui(() -> player() != null && player().getPlayWhenReady()));
    }

    public void testSoundGoesOnWithTheScreenOff() throws Exception {
        android.widget.ImageButton listen = activity.findViewById(R.id.native_listen);
        assertTrue(ui(() -> shown(R.id.native_listen)));
        if (!ui(listen::isSelected)) ui(listen::performClick);
        try {
            SystemClock.sleep(800);
            picture("listen");
            shell("input keyevent KEYCODE_SLEEP");
            until("the screen turns off", () -> !activity.getSystemService(android.os.PowerManager.class).isInteractive());
            SystemClock.sleep(1500);
            long before = ui(() -> player().getCurrentPosition());
            until("the sound goes on", () -> player() != null && player().isPlaying()
                && player().getCurrentPosition() > before + 3000);
            assertFalse("the picture is not decoded",
                ui(() -> player().getCurrentTracks().isTypeSelected(androidx.media3.common.C.TRACK_TYPE_VIDEO)));
            shell("input keyevent KEYCODE_WAKEUP");
            shell("wm dismiss-keyguard");
            until("the picture is back",
                () -> player().getCurrentTracks().isTypeSelected(androidx.media3.common.C.TRACK_TYPE_VIDEO));
            assertFalse(activity.isFinishing());
            shell("cmd statusbar expand-notifications");
            SystemClock.sleep(1500);
            picture("listen-notice");
            shell("cmd statusbar collapse");
        } finally {
            shell("input keyevent KEYCODE_WAKEUP");
            shell("wm dismiss-keyguard");
            // Remembered for the next playback, so the other tests need it off.
            if (ui(listen::isSelected)) ui(listen::performClick);
        }
    }

    private void shell(String command) throws Exception {
        try (InputStream out = new android.os.ParcelFileDescriptor.AutoCloseInputStream(
            instrumentation.getUiAutomation().executeShellCommand(command))) {
            while (out.read() >= 0) { /* until it ends */ }
        }
    }

    private Player player() {
        return ((NativePlayerView) activity.findViewById(R.id.native_player)).getPlayer();
    }

    private boolean shown(int id) {
        View view = activity.findViewById(id);
        return view != null && view.isShown();
    }

    private <T> T ui(Callable<T> task) throws Exception {
        FutureTask<T> future = new FutureTask<>(task);
        instrumentation.runOnMainSync(future);
        return future.get();
    }

    private void until(String what, Callable<Boolean> condition) throws Exception {
        long end = SystemClock.uptimeMillis() + 20_000;
        while (!ui(condition)) {
            if (SystemClock.uptimeMillis() > end) {
                picture("failed-" + getName());
                fail("Waited in vain: " + what);
            }
            SystemClock.sleep(100);
        }
    }

    private void tap(float x, float y) {
        long down = SystemClock.uptimeMillis();
        touch(down, MotionEvent.ACTION_DOWN, x, y);
        touch(down, MotionEvent.ACTION_UP, x, y);
        SystemClock.sleep(60);
    }

    private void touch(int action, float x, float y) {
        touch(SystemClock.uptimeMillis(), action, x, y);
    }

    private void touch(long down, int action, float x, float y) {
        MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0);
        instrumentation.sendPointerSync(event);
        event.recycle();
    }

    private void picture(String name) throws Exception {
        Bitmap screen = instrumentation.getUiAutomation().takeScreenshot();
        if (screen == null) return;
        File folder = new File(instrumentation.getTargetContext().getExternalFilesDir(null), "smoke");
        folder.mkdirs();
        Bitmap small = Bitmap.createScaledBitmap(screen, 640, 640 * screen.getHeight() / screen.getWidth(), true);
        try (FileOutputStream out = new FileOutputStream(new File(folder, name + ".jpg"))) {
            small.compress(Bitmap.CompressFormat.JPEG, 60, out);
        }
    }
}
