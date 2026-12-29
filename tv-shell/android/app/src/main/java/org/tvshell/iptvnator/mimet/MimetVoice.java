package org.tvshell.iptvnator.mimet;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.speech.RecognizerIntent;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.function.Consumer;

/**
 * Speech for the page's search fields, through the phone's own speech screen. That screen listens
 * itself, so the app needs no microphone permission.
 */
public final class MimetVoice {
    public static final int REQUEST_CODE = 1207;
    private final Activity activity;
    private final Consumer<JSONObject> answer;

    public MimetVoice(Activity activity, Consumer<JSONObject> answer) {
        this.activity = activity;
        this.answer = answer;
    }

    public void listen(String language, String prompt) {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
            .putExtra(RecognizerIntent.EXTRA_PROMPT, prompt)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        try {
            activity.startActivityForResult(intent, REQUEST_CODE);
        } catch (ActivityNotFoundException | SecurityException e) {
            reply("", "unavailable");
        }
    }

    public boolean onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQUEST_CODE) return false;
        if (resultCode == Activity.RESULT_CANCELED) {
            reply("", "cancelled");
            return true;
        }
        ArrayList<String> texts = resultCode == Activity.RESULT_OK && data != null
            ? data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS) : null;
        String text = texts == null || texts.isEmpty() || texts.get(0) == null ? "" : texts.get(0).trim();
        // The speech screen reports a missing network with its own result code.
        reply(text, !text.isEmpty() ? "" : resultCode == RecognizerIntent.RESULT_NETWORK_ERROR ? "network" : "empty");
        return true;
    }

    private void reply(String text, String error) {
        try {
            answer.accept(new JSONObject().put("text", text).put("error", error));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
