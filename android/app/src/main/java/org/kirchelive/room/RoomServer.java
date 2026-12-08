package org.kirchelive.room;

import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.ArrayBlockingQueue;

import fi.iki.elonen.NanoHTTPD;

final class RoomServer extends NanoHTTPD {
    private static final int HISTORY_LIMIT = 20;
    private final AssetManager assets;
    private final String host;
    private final String path = "/room/" + UUID.randomUUID() + "/";
    private final Map<String, String> targets;
    private final ArrayDeque<JSONObject> captions = new ArrayDeque<>();
    private int sequence;
    private volatile String snapshot;

    RoomServer(AssetManager assets, String host, Map<String, String> targets) {
        super(host, 0);
        this.assets = assets;
        this.host = host;
        this.targets = targets;
        setAsyncRunner(new LimitedConnections());
        snapshot = state("live");
    }

    String joinUrl() {
        return "http://" + host + ":" + getListeningPort() + path;
    }

    void publish(String text, Map<String, String> translations) {
        captions.addLast(object("id", ++sequence, "text", text, "translations", new JSONObject(translations)));
        if (captions.size() > HISTORY_LIMIT) captions.removeFirst();
        snapshot = state("live");
    }

    void end() {
        captions.clear();
        snapshot = state("ended");
    }

    private String state(String status) {
        return object("status", status, "targets", new JSONObject(targets), "captions", new JSONArray(captions)).toString();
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
        response.addHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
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
