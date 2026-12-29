package org.tvshell.iptvnator.ui;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.SystemClock;
import android.speech.RecognizerIntent;

import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONArray;
import org.tvshell.iptvnator.mimet.MimetVoice;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

import junit.framework.TestCase;

/** Search by voice: the phone's speech screen is asked, and its answer reaches the page. */
public class MimetVoiceSmokeTest extends TestCase {
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();

    public void testSpokenTitleReachesThePage() throws Exception {
        MainActivity page = (MainActivity) instrumentation.startActivitySync(
            new Intent(instrumentation.getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        // Only now: this filter also catches intents without an action, such as the page's own start.
        Instrumentation.ActivityMonitor speech = instrumentation.addMonitor(
            new IntentFilter(RecognizerIntent.ACTION_RECOGNIZE_SPEECH),
            new Instrumentation.ActivityResult(Activity.RESULT_OK, new Intent().putStringArrayListExtra(
                RecognizerIntent.EXTRA_RESULTS, new ArrayList<>(Collections.singletonList("Deneme \"dizisi\"")))),
            true);
        try {
            until(() -> page(page, "typeof window.__tvShell").contains("object"));
            page(page, "window.addEventListener('iptvnator:android-voice',function(e){window.heard=e.detail.text+'|'+e.detail.error})");
            String request = new JSONArray().put("mimet.voice").put("tr-TR").put("Söyle").toString();
            instrumentation.runOnMainSync(() -> page.onMimetRequest("voice", request));
            until(() -> page(page, "window.heard").contains("Deneme"));
            assertEquals("[\"Deneme \\\"dizisi\\\"|\"]", "[" + page(page, "window.heard") + "]");
            assertEquals(1, speech.getHits());
        } finally {
            instrumentation.removeMonitor(speech);
            instrumentation.runOnMainSync(page::finish);
        }
    }

    public void testMissingAnswersAreExplained() {
        List<String> answers = new CopyOnWriteArrayList<>();
        MimetVoice voice = new MimetVoice(null, answer -> answers.add(answer.optString("error")));
        assertFalse("another screen's result", voice.onActivityResult(1, Activity.RESULT_OK, null));
        assertTrue(voice.onActivityResult(MimetVoice.REQUEST_CODE, Activity.RESULT_CANCELED, null));
        assertTrue(voice.onActivityResult(MimetVoice.REQUEST_CODE, Activity.RESULT_OK, null));
        assertTrue(voice.onActivityResult(MimetVoice.REQUEST_CODE, RecognizerIntent.RESULT_NETWORK_ERROR, null));
        assertEquals("[cancelled, empty, network]", answers.toString());
    }

    private interface Check {
        boolean done() throws Exception;
    }

    private void until(Check check) throws Exception {
        long end = SystemClock.uptimeMillis() + 60_000;
        while (!check.done()) {
            assertTrue("in time", SystemClock.uptimeMillis() < end);
            SystemClock.sleep(300);
        }
    }

    private String page(MainActivity activity, String script) throws Exception {
        java.lang.reflect.Field field = MainActivity.class.getDeclaredField("webView");
        field.setAccessible(true);
        android.webkit.WebView view = (android.webkit.WebView) field.get(activity);
        if (view == null) return "";
        String[] result = {""};
        java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        instrumentation.runOnMainSync(() -> view.evaluateJavascript(script, value -> {
            result[0] = String.valueOf(value);
            done.countDown();
        }));
        done.await(10, java.util.concurrent.TimeUnit.SECONDS);
        return result[0];
    }
}
