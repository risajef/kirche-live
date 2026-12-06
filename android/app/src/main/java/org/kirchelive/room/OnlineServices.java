package org.kirchelive.room;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

final class OnlineServices {
    private static final MediaType JSON = MediaType.get("application/json; charset=utf-8");
    private final OkHttpClient client;
    private final HttpUrl speechEndpoint;
    private final HttpUrl translationEndpoint;

    interface SpeechEvents {
        void ready();
        void transcript(String text);
        void failed(String issue);
    }

    interface TranslationEvents {
        void complete(Map<String, String> result, String issue);
    }

    OnlineServices() {
        this(new OkHttpClient.Builder().connectTimeout(12, TimeUnit.SECONDS)
                        .callTimeout(18, TimeUnit.SECONDS).pingInterval(20, TimeUnit.SECONDS)
                        .followRedirects(false).followSslRedirects(false).build(),
                HttpUrl.get("https://api.suisse-speech.ch/v1/stt/stream"),
                HttpUrl.get("https://api.cognitive.microsofttranslator.com/translate"));
    }

    OnlineServices(OkHttpClient client, HttpUrl speechEndpoint, HttpUrl translationEndpoint) {
        this.client = client;
        this.speechEndpoint = speechEndpoint;
        this.translationEndpoint = translationEndpoint;
    }

    WebSocket speech(String key, SpeechEvents events) {
        Request request = new Request.Builder().url(speechEndpoint).header("X-API-Key", key).build();
        return client.newWebSocket(request, new WebSocketListener() {
            @Override
            public void onOpen(WebSocket socket, Response response) {
                socket.send("{\"type\":\"config\",\"lang\":\"de-CH\",\"finalize_on_pause\":true}");
            }

            @Override
            public void onMessage(WebSocket socket, String message) {
                try {
                    JSONObject event = new JSONObject(message);
                    switch (event.optString("type")) {
                        case "session.ready" -> events.ready();
                        case "transcript.final" -> {
                            String text = event.optString("text").trim();
                            if (!text.isEmpty()) events.transcript(text);
                        }
                        case "error" -> events.failed("Suisse Speech hat die Aufnahme beendet. Prüfe Schlüssel und Guthaben.");
                        case "session.complete" -> events.failed("Suisse Speech hat die Aufnahme beendet.");
                        default -> {}
                    }
                } catch (JSONException error) {
                    events.failed("Suisse Speech hat eine unerwartete Antwort gesendet.");
                }
            }

            @Override
            public void onClosing(WebSocket socket, int code, String reason) {
                socket.close(1000, null);
                events.failed("Die Verbindung zu Suisse Speech wurde geschlossen.");
            }

            @Override
            public void onFailure(WebSocket socket, Throwable error, Response response) {
                events.failed(response == null ? "Suisse Speech ist nicht erreichbar. Prüfe den Internetzugang."
                        : serviceError("Suisse Speech", response.code()));
            }
        });
    }

    Call translate(String key, String region, String text, Set<String> languages, TranslationEvents events) {
        HttpUrl.Builder url = translationEndpoint.newBuilder()
                .addQueryParameter("api-version", "3.0").addQueryParameter("from", "de");
        languages.forEach(language -> url.addQueryParameter("to", language));
        Request.Builder request = new Request.Builder().url(url.build())
                .header("Ocp-Apim-Subscription-Key", key)
                .post(RequestBody.create("[{\"Text\":" + JSONObject.quote(text) + "}]", JSON));
        if (!region.isEmpty()) request.header("Ocp-Apim-Subscription-Region", region);

        Call call = client.newCall(request.build());
        call.enqueue(new Callback() {
            @Override
            public void onFailure(Call call, IOException error) {
                events.complete(Collections.emptyMap(), "Azure Translator ist nicht erreichbar.");
            }

            @Override
            public void onResponse(Call call, Response response) {
                try (response) {
                    if (!response.isSuccessful()) {
                        events.complete(Collections.emptyMap(), serviceError("Azure Translator", response.code()));
                        return;
                    }
                    JSONArray items = new JSONArray(response.body().string()).getJSONObject(0).getJSONArray("translations");
                    Map<String, String> result = new LinkedHashMap<>();
                    for (int i = 0; i < items.length(); i++) {
                        JSONObject item = items.getJSONObject(i);
                        String language = item.getString("to");
                        String value = item.getString("text").trim();
                        if (languages.contains(language) && !value.isEmpty()) result.put(language, value);
                    }
                    events.complete(result, result.size() == languages.size() ? "" : "Eine Übersetzung fehlt.");
                } catch (IOException | JSONException error) {
                    events.complete(Collections.emptyMap(), "Azure Translator hat keine verwertbare Übersetzung geliefert.");
                }
            }
        });
        return call;
    }

    private static String serviceError(String service, int status) {
        return switch (status) {
            case 401, 403 -> service + " hat den API-Schlüssel oder die Region abgelehnt.";
            case 402, 429 -> service + " hat ein Guthaben- oder Nutzungslimit erreicht.";
            default -> service + " ist vorübergehend nicht verfügbar (HTTP " + status + ").";
        };
    }
}
