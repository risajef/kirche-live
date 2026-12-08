package org.kirchelive.room;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

final class ReleaseUpdate {
    private static final String REPO = "risajef/kirche-live";
    private static final String APK = "kirche-live-android.apk";
    private static final String VERSION = "[0-9]{1,4}\\.[0-9]{1,3}\\.[0-9]{1,3}";
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder().callTimeout(8, TimeUnit.SECONDS)
            .followRedirects(false).build();

    record Available(String version, String url) {}

    static Call check(String current, Consumer<Available> update) {
        var request = new Request.Builder().url("https://api.github.com/repos/" + REPO + "/releases/latest")
                .header("User-Agent", "Kirche-Live-Android").build();
        Call call = CLIENT.newCall(request);
        call.enqueue(new Callback() {
            @Override public void onFailure(Call ignored, IOException error) {}

            @Override public void onResponse(Call ignored, Response response) throws IOException {
                try (response) {
                    if (!response.isSuccessful() || response.body() == null) return;
                    Available found = parse(response.body().string(), current);
                    if (found != null) update.accept(found);
                } catch (JSONException ignoredError) {}
            }
        });
        return call;
    }

    static Available parse(String json, String current) throws JSONException {
        JSONObject release = new JSONObject(json);
        String tag = release.optString("tag_name");
        if (release.optBoolean("draft") || release.optBoolean("prerelease") ||
                !tag.matches("v" + VERSION) || !current.matches(VERSION)) return null;
        String version = tag.substring(1);
        if (!newer(version, current)) return null;
        String download = "https://github.com/" + REPO + "/releases/download/" + tag + "/" + APK;
        JSONArray assets = release.optJSONArray("assets");
        if (assets != null) for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.getJSONObject(i);
            if (APK.equals(asset.optString("name")) && download.equals(asset.optString("browser_download_url"))) {
                return new Available(version, download);
            }
        }
        return null;
    }

    private static boolean newer(String candidate, String installed) {
        String[] left = candidate.split("\\.");
        String[] right = installed.split("\\.");
        for (int i = 0; i < left.length; i++) {
            int comparison = Integer.compare(Integer.parseInt(left[i]), Integer.parseInt(right[i]));
            if (comparison != 0) return comparison > 0;
        }
        return false;
    }
}
