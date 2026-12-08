package org.kirchelive.room;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.MultipartBody;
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
    private final HttpUrl maiEndpoint;
    private final HttpUrl deepLEndpoint;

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
        this(client, speechEndpoint, translationEndpoint, null, null);
    }

    OnlineServices(OkHttpClient client, HttpUrl speechEndpoint, HttpUrl translationEndpoint,
                   HttpUrl maiEndpoint, HttpUrl deepLEndpoint) {
        this.client = client;
        this.speechEndpoint = speechEndpoint;
        this.translationEndpoint = translationEndpoint;
        this.maiEndpoint = maiEndpoint;
        this.deepLEndpoint = deepLEndpoint;
    }

    byte[] narrate(BackendSettings.Narration config, String text, String language) throws IOException {
        if (!config.azureEndpoint().isEmpty()) {
            String locale = switch (language) {
                case "en" -> "en-GB";
                case "fr" -> "fr-FR";
                case "uk" -> "uk-UA";
                case "es" -> "es-ES";
                case "ar" -> "ar-SA";
                case "pl" -> "pl-PL";
                default -> "de-DE";
            };
            String escaped = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
            String body = "<speak version=\"1.0\" xmlns=\"http://www.w3.org/2001/10/synthesis\" xml:lang=\""
                    + locale + "\"><voice name=\"" + config.voice() + "\"><lang xml:lang=\"" + locale + "\">"
                    + escaped + "</lang></voice></speak>";
            Request request = new Request.Builder().url(config.azureEndpoint() + "/tts/cognitiveservices/v1")
                    .header("Ocp-Apim-Subscription-Key", config.key()).header("User-Agent", "Kirche Live")
                    .header("X-Microsoft-OutputFormat", "riff-24khz-16bit-mono-pcm")
                    .post(RequestBody.create(body, MediaType.get("application/ssml+xml"))).build();
            try (Response response = client.newCall(request).execute()) {
                if (!response.isSuccessful() || response.body() == null) throw new IOException("Azure Speech HTTP " + response.code());
                return response.body().bytes();
            }
        }
        return OpenAINarration.speak(client, HttpUrl.get("https://api.openai.com/v1/realtime"), config, text, language);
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

    Call transcribe(BackendSettings.Speech config, byte[] wav, BiConsumer<String, String> result) {
        if (config.provider() == BackendSettings.SpeechProvider.AZURE) return transcribeMai(config, wav, result);
        var endpoint = config.endpoint();
        if (endpoint == null) throw new IllegalArgumentException("Der Anbieter benötigt einen Live-Stream.");
        RequestBody audio = RequestBody.create(wav, MediaType.get("audio/wav"));
        Request request = transcriptionRequest(endpoint, audio, "clip.wav", config.locale(),
                config.provider() == BackendSettings.SpeechProvider.OPENAI);
        return request(request, endpoint.model(), json -> new JSONObject(json).getString("text").trim(), result);
    }

    private static Request transcriptionRequest(BackendSettings.Endpoint endpoint, RequestBody audio, String filename,
                                                String locale, boolean openai) {
        var form = new MultipartBody.Builder().setType(MultipartBody.FORM)
                .addFormDataPart("model", endpoint.model()).addFormDataPart("file", filename, audio);
        if (!locale.isEmpty()) form.addFormDataPart(openai && endpoint.model().startsWith("gpt-transcribe") ? "languages[]" : "language", locale);
        return compatibleRequest(endpoint, endpoint.route("audio", "transcriptions")).post(form.build()).build();
    }

    JSONArray openaiMeetingTranscription(BackendSettings.Endpoint endpoint, File audio, String type)
            throws IOException, JSONException {
        Request request = transcriptionRequest(endpoint, RequestBody.create(audio, MediaType.get(type)), audio.getName(), "", true);
        var meetingClient = client.newBuilder().readTimeout(120, TimeUnit.SECONDS).callTimeout(120, TimeUnit.SECONDS).build();
        try (Response response = meetingClient.newCall(request).execute()) {
            if (!response.isSuccessful() || response.body() == null) throw new IOException("OpenAI HTTP " + response.code());
            String text = new JSONObject(response.body().string()).getString("text").trim();
            JSONArray turns = new JSONArray();
            if (!text.isEmpty()) turns.put(new JSONObject().put("text", text).put("speaker", "Unbekannt").put("start", 0));
            return turns;
        }
    }

    Call transcribeMai(BackendSettings.Speech config, byte[] wav, BiConsumer<String, String> result) {
        HttpUrl endpoint = maiEndpoint != null ? maiEndpoint : HttpUrl.get(
                BackendSettings.azureEndpoint(config.resource()) + "/speechtotext/transcriptions:transcribe");
        HttpUrl url = endpoint.newBuilder().addQueryParameter("api-version", "2025-10-15").build();
        String locale = config.locale().isEmpty() ? "" : ",\"locales\":[" + JSONObject.quote(config.locale()) + "]";
        String definition = "{\"enhancedMode\":{\"enabled\":true,\"model\":" + JSONObject.quote(config.model()) + "}" + locale + "}";
        RequestBody body = new MultipartBody.Builder().setType(MultipartBody.FORM)
                .addFormDataPart("definition", definition)
                .addFormDataPart("audio", "clip.wav", RequestBody.create(wav, MediaType.get("audio/wav")))
                .build();
        Request request = new Request.Builder().url(url).header("Ocp-Apim-Subscription-Key", config.key()).post(body).build();
        return request(request, config.model(), json -> {
            JSONArray phrases = new JSONObject(json).getJSONArray("combinedPhrases");
            StringBuilder text = new StringBuilder();
            for (int i = 0; i < phrases.length(); i++) {
                String phrase = phrases.getJSONObject(i).getString("text").trim();
                if (phrase.isEmpty()) continue;
                if (text.length() > 0) text.append(' ');
                text.append(phrase);
            }
            return text.toString();
        }, result);
    }

    JSONArray diarizeMai(String resource, String key, File audio, String type) throws IOException, JSONException {
        return meetingTranscription(resource, key, audio, type, true);
    }

    JSONArray meetingTranscription(String resource, String key, File audio, String type, boolean diarization)
            throws IOException, JSONException {
        HttpUrl endpoint = maiEndpoint != null ? maiEndpoint : HttpUrl.get(
                BackendSettings.azureEndpoint(resource) + "/speechtotext/transcriptions:transcribe");
        String definition = "{\"enhancedMode\":{\"enabled\":true,\"model\":\"MAI-Transcribe-2.5\","
                + "\"modelOptions\":{\"timestamps\":\"segment\"}},\"diarization\":{\"enabled\":" + diarization + "}}";
        RequestBody body = new MultipartBody.Builder().setType(MultipartBody.FORM)
                .addFormDataPart("definition", definition)
                .addFormDataPart("audio", audio.getName(), RequestBody.create(audio, MediaType.get(type)))
                .build();
        Request request = new Request.Builder()
                .url(endpoint.newBuilder().addQueryParameter("api-version", "2025-10-15").build())
                .header("Ocp-Apim-Subscription-Key", key).post(body).build();
        var meetingClient = client.newBuilder().callTimeout(5, TimeUnit.MINUTES)
                .readTimeout(5, TimeUnit.MINUTES).writeTimeout(2, TimeUnit.MINUTES).build();
        try (Response response = meetingClient.newCall(request).execute()) {
            if (!response.isSuccessful() || response.body() == null) throw new IOException("Azure Speech HTTP " + response.code());
            JSONArray phrases = new JSONObject(response.body().string()).getJSONArray("phrases");
            var turns = new ArrayList<JSONObject>();
            for (int i = 0; i < phrases.length(); i++) {
                JSONObject phrase = phrases.getJSONObject(i);
                String text = phrase.optString("text").trim();
                if (text.isEmpty()) continue;
                int speaker = phrase.optInt("speaker", -1);
                turns.add(new JSONObject().put("start", Math.max(0, phrase.optLong("offsetMilliseconds")))
                        .put("speaker", speaker >= 0 ? "Sprecher " + speaker : "Unbekannt").put("text", text));
            }
            turns.sort(Comparator.comparingLong(turn -> turn.optLong("start")));
            return new JSONArray(turns);
        }
    }

    JSONObject meetingDraft(BackendSettings.Endpoint endpoint, String prompt, JSONArray transcript) throws IOException, JSONException {
        JSONArray messages = new JSONArray()
                .put(new JSONObject().put("role", "system").put("content", prompt))
                .put(new JSONObject().put("role", "user").put("content", transcript.toString()));
        String body = new JSONObject().put("model", endpoint.model()).put("messages", messages).toString();
        Request request = compatibleRequest(endpoint, endpoint.route("chat", "completions")).post(RequestBody.create(body, JSON)).build();
        var draftClient = client.newBuilder().readTimeout(90, TimeUnit.SECONDS).callTimeout(90, TimeUnit.SECONDS).build();
        try (Response response = draftClient.newCall(request).execute()) {
            if (!response.isSuccessful() || response.body() == null) throw new IOException("LLM HTTP " + response.code());
            String content = new JSONObject(response.body().string()).getJSONArray("choices").getJSONObject(0)
                    .getJSONObject("message").getString("content").trim().replaceAll("(?s)^```(?:json)?\\s*|\\s*```$", "");
            JSONObject raw = new JSONObject(content);
            JSONObject draft = new JSONObject();
            for (String group : new String[]{"decisions", "tasks", "openQuestions"}) {
                JSONArray entries = raw.getJSONArray(group);
                JSONArray items = new JSONArray();
                for (int i = 0; i < entries.length() && items.length() < 40; i++) {
                    JSONObject entry = entries.optJSONObject(i);
                    if (entry == null) continue;
                    int source = entry.optInt("source");
                    String text = entry.optString("text").trim();
                    if (source < 1 || source > transcript.length() || text.isEmpty()) continue;
                    items.put(new JSONObject().put("text", text.substring(0, Math.min(600, text.length()))).put("source", source));
                }
                draft.put(group, items);
            }
            return draft;
        }
    }

    Runnable translate(BackendSettings.Translator config, String text, String context, Set<String> languages, TranslationEvents events) {
        return switch (config.provider()) {
            case AZURE -> translateAzure(config.key(), config.region(), config.category(), text, languages, events)::cancel;
            case DEEPL -> translateDeepL(config, text, languages, events);
            case LLM -> translateLlm(config.endpoint(), text, context, languages, events)::cancel;
        };
    }

    private Call translateLlm(BackendSettings.Endpoint endpoint, String text, String context,
                              Set<String> languages, TranslationEvents events) {
        String body = LlmTranslation.requestBody(endpoint.model(), text, context, languages);
        Request request = compatibleRequest(endpoint, endpoint.route("chat", "completions"))
                .post(RequestBody.create(body, JSON)).build();
        return request(request, "LLM", json -> LlmTranslation.translations(json, languages), (result, issue) -> {
            if (result == null) events.complete(Collections.emptyMap(), issue);
            else events.complete(result, result.size() == languages.size() ? "" : "Eine LLM-Übersetzung fehlt.");
        });
    }

    private static Request.Builder compatibleRequest(BackendSettings.Endpoint endpoint, HttpUrl url) {
        return new Request.Builder().url(url).header(endpoint.azureKey() ? "api-key" : "Authorization",
                endpoint.azureKey() ? endpoint.key() : "Bearer " + endpoint.key());
    }

    private Runnable translateDeepL(BackendSettings.Translator config, String text, Set<String> languages, TranslationEvents events) {
        HttpUrl url = deepLEndpoint != null ? deepLEndpoint : HttpUrl.get(config.pro()
                ? "https://api.deepl.com/v2/translate" : "https://api-free.deepl.com/v2/translate");
        List<Call> calls = new ArrayList<>();
        final class Batch {
            private final Map<String, String> result = new LinkedHashMap<>();
            private int pending = languages.size();
            private String issue = "";

            synchronized void complete(String target, String value, String error) {
                if (value != null && !value.isEmpty()) result.put(target, value);
                else if (issue.isEmpty()) issue = error.isEmpty() ? "Eine DeepL-Übersetzung fehlt." : error;
                if (--pending == 0) events.complete(result, issue);
            }
        }
        Batch batch = new Batch();
        for (String language : languages) {
            String code = language.equals("en") ? "EN-GB" : language.toUpperCase(java.util.Locale.ROOT);
            String model = config.pro() && !config.model().isEmpty()
                    ? ",\"model_type\":" + JSONObject.quote(config.model()) : "";
            String input = "{\"text\":[" + JSONObject.quote(text)
                    + "],\"source_lang\":\"DE\",\"target_lang\":" + JSONObject.quote(code) + model + "}";
            Request request = new Request.Builder().url(url).header("Authorization", "DeepL-Auth-Key " + config.key())
                    .post(RequestBody.create(input, JSON)).build();
            calls.add(request(request, "DeepL",
                    json -> new JSONObject(json).getJSONArray("translations").getJSONObject(0).getString("text").trim(),
                    (translated, issue) -> batch.complete(language, translated, issue)));
        }
        return () -> calls.forEach(Call::cancel);
    }

    Call translateAzure(String key, String region, String category, String text, Set<String> languages, TranslationEvents events) {
        HttpUrl.Builder url = translationEndpoint.newBuilder()
                .addQueryParameter("api-version", "3.0").addQueryParameter("from", "de");
        languages.forEach(language -> url.addQueryParameter("to", language));
        if (!category.isEmpty()) url.addQueryParameter("category", category);
        Request.Builder request = new Request.Builder().url(url.build())
                .header("Ocp-Apim-Subscription-Key", key)
                .post(RequestBody.create("[{\"Text\":" + JSONObject.quote(text) + "}]", JSON));
        if (!region.isEmpty()) request.header("Ocp-Apim-Subscription-Region", region);
        return request(request.build(), "Azure Translator", json -> {
            JSONArray items = new JSONArray(json).getJSONObject(0).getJSONArray("translations");
            Map<String, String> result = new LinkedHashMap<>();
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.getJSONObject(i);
                String language = item.getString("to");
                String value = item.getString("text").trim();
                if (languages.contains(language) && !value.isEmpty()) result.put(language, value);
            }
            return result;
        }, (result, issue) -> {
            if (result == null) events.complete(Collections.emptyMap(), issue);
            else events.complete(result, result.size() == languages.size() ? "" : "Eine Übersetzung fehlt.");
        });
    }

    private interface Decoder<T> {
        T decode(String text) throws JSONException;
    }

    private <T> Call request(Request request, String provider, Decoder<T> decoder, BiConsumer<T, String> result) {
        Call call = client.newCall(request);
        call.enqueue(new Callback() {
            @Override
            public void onFailure(Call call, IOException error) {
                result.accept(null, provider + " ist nicht erreichbar.");
            }

            @Override
            public void onResponse(Call call, Response response) {
                try (response) {
                    if (!response.isSuccessful()) {
                        result.accept(null, serviceError(provider, response.code()));
                        return;
                    }
                    result.accept(decoder.decode(response.body().string()), "");
                } catch (IOException | JSONException error) {
                    result.accept(null, provider + " hat keine verwertbare Antwort geliefert.");
                }
            }
        });
        return call;
    }

    private static String serviceError(String service, int status) {
        return switch (status) {
            case 401, 403 -> service + " hat den API-Schlüssel oder die Region abgelehnt.";
            case 402, 429, 456 -> service + " hat ein Guthaben- oder Nutzungslimit erreicht.";
            default -> service + " ist vorübergehend nicht verfügbar (HTTP " + status + ").";
        };
    }
}
