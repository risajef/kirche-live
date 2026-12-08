package org.kirchelive.room;

import android.Manifest;
import android.app.Activity;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.io.ByteArrayOutputStream;
import java.util.Base64;

import org.json.JSONObject;

public final class MeetingDialog {
    private static final int MICROPHONE = 20;
    private static final int IMPORT = 21;
    private static final int EXPORT = 22;
    private final Activity activity;
    private final MeetingServer server;
    private final Dialog dialog;
    private final WebView web;
    private int pendingMicrophone;
    private int microphoneId;
    private OnlineMicrophone microphone;
    private String microphoneStopMessage;
    private boolean closed;
    private ValueCallback<Uri[]> files;
    private String export;

    MeetingDialog(Activity activity, BackendSettings settings, OnlineServices online, Runnable onDismiss) throws IOException {
        this.activity = activity;
        server = new MeetingServer(activity.getAssets(), activity.getFilesDir().toPath().resolve("meetings"), settings, online);
        server.start(15_000, true);
        web = new WebView(activity);
        dialog = new Dialog(activity, android.R.style.Theme_Material_Light_NoActionBar) {
            @Override public void onBackPressed() {
                web.evaluateJavascript("document.getElementById(\"protocol-home\").click()", null);
            }
        };
        dialog.setContentView(web);
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        dialog.setOnDismissListener(ignored -> {
            closed = true;
            pendingMicrophone = 0;
            if (microphone != null) microphone.stop();
            if (files != null) files.onReceiveValue(null);
            web.stopLoading();
            web.destroy();
            server.stop();
            onDismiss.run();
        });

        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                dialog.dismiss();
                return true;
            }
        });
        web.addJavascriptInterface(this, "KircheLiveAndroid");
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (files != null) files.onReceiveValue(null);
                files = result;
                var intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("audio/*");
                if (!launch(intent, IMPORT)) {
                    files = null;
                    result.onReceiveValue(null);
                }
                return true;
            }
        });
        dialog.show();
        web.loadUrl(server.url());
    }

    @JavascriptInterface
    public void closeProtocol() {
        activity.runOnUiThread(this::close);
    }

    @JavascriptInterface
    public void saveProtocol(String text) {
        activity.runOnUiThread(() -> {
            if (!dialog.isShowing()) return;
            export = text;
            var intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("text/plain").putExtra(Intent.EXTRA_TITLE, "sitzungsprotokoll.txt");
            if (!launch(intent, EXPORT)) export = null;
        });
    }

    private boolean launch(Intent intent, int code) {
        try {
            activity.startActivityForResult(intent, code);
            return true;
        } catch (ActivityNotFoundException error) {
            Toast.makeText(activity, "Dateiauswahl ist auf diesem Gerät nicht verfügbar.", Toast.LENGTH_LONG).show();
            return false;
        }
    }

    @JavascriptInterface
    public void startMeetingMicrophone(int id) {
        activity.runOnUiThread(() -> {
            if (closed || id <= 0) return;
            if (microphone != null || pendingMicrophone != 0) {
                microphoneEvent(id, "error", "Eine Mikrofonaufnahme läuft bereits.");
                microphoneEvent(id, "done", "");
            } else if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                pendingMicrophone = id;
                activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE);
            } else {
                beginMicrophone(id);
            }
        });
    }

    private void beginMicrophone(int id) {
        microphoneId = id;
        microphoneStopMessage = null;
        // Publish short groups rather than calling into WebView for every AudioRecord read.
        var group = new ByteArrayOutputStream(WaveClips.SAMPLE_RATE);
        Runnable flush = () -> {
            if (group.size() == 0) return;
            microphoneEvent(id, "audio", Base64.getEncoder().encodeToString(group.toByteArray()));
            group.reset();
        };
        microphone = new OnlineMicrophone(true, (pcm, length) -> {
            group.write(pcm, 0, length);
            if (group.size() >= WaveClips.SAMPLE_RATE) flush.run();
            return true;
        }, () -> microphoneEvent(id, "ready", ""),
                message -> {
                    flush.run();
                    microphoneEvent(id, "error", message);
                }, () -> {
                    flush.run();
                    activity.runOnUiThread(() -> {
                        if (microphoneId != id) return;
                        microphone = null;
                        microphoneId = 0;
                        if (microphoneStopMessage != null) microphoneEvent(id, "error", microphoneStopMessage);
                        microphoneStopMessage = null;
                        microphoneEvent(id, "done", "");
                    });
                });
    }

    @JavascriptInterface
    public void stopMeetingMicrophone(int id) {
        activity.runOnUiThread(() -> {
            if (microphone != null && microphoneId == id) microphone.stop();
        });
    }

    void stopMicrophoneInBackground() {
        if (microphone != null) {
            microphoneStopMessage = "Die Mikrofonaufnahme wurde beim Wechsel in den Hintergrund beendet.";
            microphone.stop();
        }
    }

    private void microphoneEvent(int id, String event, String value) {
        activity.runOnUiThread(() -> {
            if (!closed) {
                web.evaluateJavascript("window.kircheMeetingMic?.(" + id + "," + JSONObject.quote(event) +
                        "," + JSONObject.quote(value) + ")", null);
            }
        });
    }

    void onPermissions(int code, int[] grants) {
        if (code != MICROPHONE || pendingMicrophone == 0 || closed) return;
        int id = pendingMicrophone;
        pendingMicrophone = 0;
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) {
            beginMicrophone(id);
        } else {
            microphoneEvent(id, "error", "Erlaube Kirche Live den Mikrofonzugriff in den Android-Einstellungen.");
            microphoneEvent(id, "done", "");
        }
    }

    void onActivityResult(int code, int result, Intent data) {
        if (code == IMPORT && files != null) {
            files.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            files = null;
        }
        if (code == EXPORT && export != null) {
            String text = export;
            export = null;
            if (result != Activity.RESULT_OK || data == null || data.getData() == null) return;
            try (var output = activity.getContentResolver().openOutputStream(data.getData(), "wt")) {
                if (output == null) throw new IOException("Datei nicht verfügbar");
                output.write(text.getBytes(StandardCharsets.UTF_8));
            } catch (IOException error) {
                Toast.makeText(activity, "Das Protokoll konnte nicht exportiert werden.", Toast.LENGTH_LONG).show();
            }
        }
    }

    void close() {
        dialog.dismiss();
    }
}
