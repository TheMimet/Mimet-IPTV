package org.tvshell.iptvnator.mimet;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.JsonReader;
import android.util.JsonToken;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ShellApp;

import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * Mimet "Gelince haber ver" while the app is closed: reads the source's list
 * of films and series and looks for the awaited ones in it. The list is read
 * as a stream, never kept, so its size does not matter to the phone.
 */
public final class MimetWishes {
    private static final String STORE = "mimet_wishes";

    private MimetWishes() {}

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences(STORE, Context.MODE_PRIVATE);
    }

    private static JSONObject read(Context context, String key) {
        try {
            return new JSONObject(store(context).getString(key, "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    /**
     * What the page waits for: `{lists: [{kind, url, open, search, userAgent}],
     * titles: [{key, kind, names, year, label}], seasons: [{key, season,
     * label, id, url, open, userAgent}]}`. Answers what was found meanwhile.
     */
    public static synchronized JSONArray set(Context context, JSONObject wanted) throws JSONException {
        Set<String> keys = new HashSet<>();
        for (String part : new String[] {"titles", "seasons"}) {
            JSONArray list = wanted.optJSONArray(part);
            for (int i = 0; list != null && i < list.length(); i++) keys.add(list.getJSONObject(i).optString("key"));
        }
        JSONObject found = read(context, "found");
        JSONArray answer = new JSONArray();
        for (Iterator<String> known = found.keys(); known.hasNext(); ) {
            String key = known.next();
            if (keys.contains(key)) answer.put(found.getJSONObject(key));
            else known.remove();
        }
        store(context).edit().putString("wanted", wanted.toString()).putString("found", found.toString()).apply();
        MimetAlerts.scheduleChecks(context);
        return answer;
    }

    public static boolean waiting(Context context) {
        JSONObject wanted = read(context, "wanted");
        JSONArray titles = wanted.optJSONArray("titles");
        JSONArray seasons = wanted.optJSONArray("seasons");
        return (titles != null && titles.length() > 0) || (seasons != null && seasons.length() > 0);
    }

    private static final class Wanted {
        String key;
        String label;
        int year;
        final Set<String> names = new HashSet<>();
    }

    /** Runs on the job's own thread. */
    static void check(Context context, BooleanSupplier stopped) {
        if (!waiting(context)) return;
        JSONObject wanted = read(context, "wanted");
        OkHttpClient http = new OkHttpClient.Builder().callTimeout(5, TimeUnit.MINUTES).readTimeout(60, TimeUnit.SECONDS).build();
        JSONArray lists = wanted.optJSONArray("lists");
        for (int i = 0; lists != null && i < lists.length() && !stopped.getAsBoolean(); i++) {
            JSONObject list = lists.optJSONObject(i);
            if (list == null) continue;
            List<Wanted> titles = titles(context, wanted, list.optString("kind"));
            if (titles.isEmpty()) continue;
            try (Response response = http.newCall(request(list)).execute()) {
                if (!response.isSuccessful() || response.body() == null) continue;
                walk(context, list, titles, new JsonReader(new InputStreamReader(response.body().byteStream(), StandardCharsets.UTF_8)), stopped);
            } catch (IOException | RuntimeException e) {
                Log.i(ShellApp.TAG, "wish check failed: " + e.getClass().getSimpleName());
            }
        }
        JSONArray seasons = wanted.optJSONArray("seasons");
        for (int i = 0; seasons != null && i < seasons.length() && !stopped.getAsBoolean(); i++) {
            JSONObject season = seasons.optJSONObject(i);
            if (season == null || read(context, "found").has(season.optString("key"))) continue;
            try (Response response = http.newCall(request(season)).execute()) {
                if (!response.isSuccessful() || response.body() == null) continue;
                JSONObject episodes = new JSONObject(response.peekBody(12L * 1024 * 1024).string()).optJSONObject("episodes");
                if (hasSeason(episodes, season.optInt("season")))
                    arrived(context, season.optString("key"), season.optString("label"), season.optString("open"),
                        season.optString("id"), "", season.optString("label"));
            } catch (IOException | JSONException | RuntimeException e) {
                Log.i(ShellApp.TAG, "season check failed: " + e.getClass().getSimpleName());
            }
        }
    }

    private static boolean hasSeason(JSONObject episodes, int wanted) {
        if (episodes == null) return false;
        for (Iterator<String> keys = episodes.keys(); keys.hasNext(); ) {
            String season = keys.next();
            JSONArray list = episodes.optJSONArray(season);
            if (season.matches("\\d{1,4}") && Integer.parseInt(season) >= wanted && list != null && list.length() > 0)
                return true;
        }
        return false;
    }

    private static Request request(JSONObject target) {
        return new Request.Builder().url(target.optString("url"))
            .header("User-Agent", target.optString("userAgent", "VLC/3.0.18 LibVLC/3.0.18")).build();
    }

    /** The awaited titles of one kind that were not found yet. */
    private static List<Wanted> titles(Context context, JSONObject wanted, String kind) {
        JSONObject found = read(context, "found");
        JSONArray titles = wanted.optJSONArray("titles");
        List<Wanted> open = new ArrayList<>();
        for (int i = 0; titles != null && i < titles.length(); i++) {
            JSONObject title = titles.optJSONObject(i);
            if (title == null || !kind.equals(title.optString("kind")) || found.has(title.optString("key"))) continue;
            Wanted entry = new Wanted();
            entry.key = title.optString("key");
            entry.label = title.optString("label");
            entry.year = title.optInt("year");
            JSONArray names = title.optJSONArray("names");
            for (int n = 0; names != null && n < names.length(); n++) {
                String name = WishRules.key(names.optString(n));
                if (!name.isEmpty()) entry.names.add(name);
            }
            open.add(entry);
        }
        return open;
    }

    private static void walk(Context context, JSONObject list, List<Wanted> wanted, JsonReader json, BooleanSupplier stopped)
        throws IOException {
        json.setLenient(true);
        if (json.peek() != JsonToken.BEGIN_ARRAY) return;
        json.beginArray();
        while (json.hasNext() && !wanted.isEmpty() && !stopped.getAsBoolean()) {
            if (json.peek() != JsonToken.BEGIN_OBJECT) {
                json.skipValue();
                continue;
            }
            String id = "";
            String name = "";
            String category = "";
            String year = "";
            json.beginObject();
            while (json.hasNext()) {
                String field = json.nextName();
                JsonToken type = json.peek();
                if (type != JsonToken.STRING && type != JsonToken.NUMBER) {
                    json.skipValue();
                    continue;
                }
                switch (field) {
                    case "stream_id": case "series_id": id = json.nextString(); break;
                    case "name": name = json.nextString(); break;
                    case "category_id": category = json.nextString(); break;
                    case "year": year = json.nextString(); break;
                    default: json.skipValue();
                }
            }
            json.endObject();
            if (id.isEmpty() || name.isEmpty()) continue;
            for (Iterator<Wanted> each = wanted.iterator(); each.hasNext(); ) {
                Wanted title = each.next();
                if (!WishRules.matches(title.names, title.year, name, year)) continue;
                String open = category.isEmpty() ? list.optString("search") + "?q=" + Uri.encode(name)
                    : list.optString("open") + "/" + Uri.encode(category) + "/" + Uri.encode(id);
                arrived(context, title.key, title.label, open, id, category, name);
                each.remove();
            }
        }
    }

    private static synchronized void arrived(Context context, String key, String label, String open, String id, String category, String title) {
        try {
            JSONObject found = read(context, "found");
            found.put(key, new JSONObject().put("key", key).put("id", id).put("category", category).put("title", title));
            store(context).edit().putString("found", found.toString()).apply();
        } catch (JSONException e) {
            return;
        }
        MimetNotices.post(context, 9600 + (key.hashCode() & 0xfff),
            MimetNotices.build(context, MimetNotices.EPISODES, label, context.getString(R.string.wish_arrived), open).build());
    }
}
