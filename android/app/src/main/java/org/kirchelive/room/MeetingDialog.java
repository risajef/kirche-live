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
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

public final class MeetingDialog {
    private static final int MICROPHONE = 20;
    private static final int IMPORT = 21;
    private static final int EXPORT = 22;
    private final Activity activity;
    private final MeetingServer server;
    private final Dialog dialog;
    private final WebView web;
    private PermissionRequest permission;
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
            if (permission != null) permission.deny();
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
            @Override public void onPermissionRequest(PermissionRequest request) {
                String origin = request.getOrigin().toString().replaceFirst("/$", "");
                if (!server.origin().equals(origin) ||
                        !Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    request.deny();
                } else if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                } else {
                    if (permission != null) permission.deny();
                    permission = request;
                    activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE);
                }
            }

            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (permission == request) permission = null;
            }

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

    void onPermissions(int code, int[] grants) {
        if (code != MICROPHONE || permission == null) return;
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) {
            permission.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else {
            permission.deny();
        }
        permission = null;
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
