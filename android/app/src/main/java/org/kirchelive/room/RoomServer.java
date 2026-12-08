package org.kirchelive.room;

import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.ArrayBlockingQueue;

import fi.iki.elonen.NanoHTTPD;

final class RoomServer extends NanoHTTPD {
    private static final int HISTORY_LIMIT = 20;
    private static final Pattern SPEECH = Pattern.compile("speech/([0-9]{1,9})/([a-z]{2})");
    interface Narrator { byte[] speak(String text, String language) throws IOException; }
    private record SpeechKey(int caption, String language) {}
    private final Narrator narrator;
    private final Semaphore speechJobs = new Semaphore(2);
    private final Map<SpeechKey, CompletableFuture<byte[]>> speech = new ConcurrentHashMap<>();
    private final AssetManager assets;
    private final String host;
    private final String path = "/room/" + UUID.randomUUID() + "/";
    private final Map<String, String> targets;
    private final ArrayDeque<JSONObject> captions = new ArrayDeque<>();
    private int sequence;
    private volatile String snapshot;

    RoomServer(AssetManager assets, String host, Map<String, String> targets, Narrator narrator) {
        super(host, 0);
        this.assets = assets;
        this.host = host;
        this.targets = targets;
        this.narrator = narrator;
        setAsyncRunner(new LimitedConnections());
        snapshot = state("live");
    }

    String joinUrl() {
        return "http://" + host + ":" + getListeningPort() + path;
    }

    synchronized void publish(String text, Map<String, String> translations) {
        captions.addLast(object("id", ++sequence, "text", text, "translations", new JSONObject(translations)));
        if (captions.size() > HISTORY_LIMIT) {
            int removed = captions.removeFirst().optInt("id");
            speech.keySet().removeIf(key -> key.caption() == removed);
        }
        snapshot = state("live");
    }

    synchronized void end() {
        captions.clear();
        speech.clear();
        snapshot = state("ended");
    }

    private String state(String status) {
        return object("status", status, "serverSpeech", narrator != null, "targets", new JSONObject(targets), "captions", new JSONArray(captions)).toString();
    }

    private static JSONObject object(Object... pairs) {
        JSONObject object = new JSONObject();
        try {
            for (int i = 0; i < pairs.length; i += 2) object.put((String) pairs[i], pairs[i + 1]);
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
        return object;
    }

    @Override
    public Response serve(IHTTPSession request) {
        String uri = request.getUri();
        if (request.getMethod() != Method.GET || !uri.startsWith(path)) {
            return secure(newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Raum nicht gefunden"));
        }
        String resource = uri.substring(path.length());
        var spoken = SPEECH.matcher(resource);
        if (spoken.matches() && narrator != null) return secure(spokenCaption(Integer.parseInt(spoken.group(1)), spoken.group(2)));
        return secure(switch (resource) {
            case "" -> asset("index.html", "text/html; charset=utf-8");
            case "guest.js" -> asset("guest.js", "text/javascript; charset=utf-8");
            case "kirche-live-icon.svg" -> asset(resource, "image/svg+xml");
            case "kirche-live-mark.png", "kirche-live-icon.png" -> asset(resource, "image/png");
            case "guest.css" -> asset("guest.css", "text/css; charset=utf-8");
            case "state" -> newFixedLengthResponse(Response.Status.OK, "application/json; charset=utf-8", snapshot);
            default -> newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Nicht gefunden");
        });
    }

    private Response spokenCaption(int id, String language) {
        SpeechKey key = new SpeechKey(id, language);
        String text = null;
        CompletableFuture<byte[]> audio;
        boolean start;
        synchronized (this) {
            for (JSONObject caption : captions) {
                if (caption.optInt("id") != id) continue;
                text = "de".equals(language) ? caption.optString("text") : caption.optJSONObject("translations").optString(language);
                break;
            }
            if (text == null || text.isEmpty()) {
                return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Audioabschnitt nicht gefunden.");
            }
            audio = speech.get(key);
            start = audio == null;
            if (start) {
                if (!speechJobs.tryAcquire()) {
                    return newFixedLengthResponse(Response.Status.SERVICE_UNAVAILABLE, MIME_PLAINTEXT, "Sprachausgabe ist ausgelastet.");
                }
                audio = new CompletableFuture<>();
                speech.put(key, audio);
            }
        }
        if (start) {
            try {
                audio.complete(narrator.speak(text, language));
            } catch (IOException | RuntimeException error) {
                audio.completeExceptionally(error);
                speech.remove(key, audio);
            } finally {
                speechJobs.release();
            }
        }
        try {
            byte[] bytes = audio.get(20, TimeUnit.SECONDS);
            return newFixedLengthResponse(Response.Status.OK, "audio/wav", new ByteArrayInputStream(bytes), bytes.length);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        } catch (ExecutionException | TimeoutException ignored) {}
        return newFixedLengthResponse(Response.Status.SERVICE_UNAVAILABLE, MIME_PLAINTEXT, "Die KI-Sprachausgabe ist nicht verfügbar.");
    }

    private Response asset(String filename, String type) {
        try {
            InputStream input = assets.open("guest/" + filename);
            return newChunkedResponse(Response.Status.OK, type, input);
        } catch (IOException error) {
            return newFixedLengthResponse(Response.Status.INTERNAL_ERROR, MIME_PLAINTEXT, "Datei fehlt");
        }
    }

    private static Response secure(Response response) {
        response.closeConnection(true);
        response.addHeader("Cache-Control", "no-store");
        response.addHeader("Referrer-Policy", "no-referrer");
        response.addHeader("X-Content-Type-Options", "nosniff");
        response.addHeader("X-Robots-Tag", "noindex");
        response.addHeader("Content-Security-Policy", "default-src 'self'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        return response;
    }

    static final class LimitedConnections implements AsyncRunner {
        private final Set<ClientHandler> clients = ConcurrentHashMap.newKeySet();
        private final ThreadPoolExecutor pool = new ThreadPoolExecutor(
                12, 12, 15, TimeUnit.SECONDS, new ArrayBlockingQueue<>(24));

        @Override
        public synchronized void exec(ClientHandler client) {
            clients.add(client);
            try {
                pool.execute(client);
            } catch (RejectedExecutionException error) {
                client.close();
                clients.remove(client);
            }
        }

        @Override
        public void closed(ClientHandler client) {
            clients.remove(client);
        }

        @Override
        public synchronized void closeAll() {
            pool.shutdownNow();
            for (ClientHandler client : clients) client.close();
            clients.clear();
        }
    }
}
