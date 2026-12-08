package org.kirchelive.room;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.SystemClock;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

final class CompareTranslations {
    static AlertDialog show(Activity activity, OnlineServices online, JSONObject configuration, Map<String, String> targets) {
        var azure = BackendSettings.translator(configuration, BackendSettings.TranslatorProvider.AZURE);
        var llm = BackendSettings.profile(configuration) == BackendSettings.Profile.OPENAI
                ? BackendSettings.selection(configuration).translator()
                : BackendSettings.translator(configuration, BackendSettings.TranslatorProvider.LLM);
        ScrollView scroll = new ScrollView(activity);
        LinearLayout form = new LinearLayout(activity);
        form.setOrientation(LinearLayout.VERTICAL);
        int padding = Math.round(22 * activity.getResources().getDisplayMetrics().density);
        form.setPadding(padding, 0, padding, padding);
        scroll.addView(form);

        label(form, "Beide Anbieter erhalten denselben Ausschnitt. Nur das LLM erhält den optionalen Kontext.");
        label(form, "Zielsprachen · " + String.join(", ", targets.values()));
        EditText source = input(form, "Neuer Transkriptausschnitt", 1800);
        EditText context = input(form, "Vorheriger Kontext (optional)", TranslationContext.LIMIT);
        TextView issue = label(form, "");
        issue.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        TextView azureResult = label(form, "");
        TextView llmResult = label(form, "");
        azureResult.setTextIsSelectable(true);
        llmResult.setTextIsSelectable(true);

        AlertDialog dialog = new AlertDialog.Builder(activity).setTitle("Übersetzungen vergleichen")
                .setView(scroll).setNegativeButton("Schliessen", null).setPositiveButton("Vergleichen", null).create();
        List<Runnable> cancel = new ArrayList<>();
        dialog.setOnDismissListener(ignored -> cancel.forEach(Runnable::run));
        dialog.show();
        var button = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        button.setOnClickListener(view -> {
            String text = source.getText().toString().trim();
            if (text.isEmpty()) {
                issue.setText("Füge einen kurzen Transkriptausschnitt ein.");
                return;
            }
            String problem = BackendSettings.validateTranslator(azure);
            if (problem.isEmpty()) problem = BackendSettings.validateTranslator(llm);
            if (!problem.isEmpty()) {
                issue.setText(problem + " Öffne dafür die Cloud-Einstellungen.");
                return;
            }
            String earlier = context.getText().toString().trim();
            cancel.clear();
            issue.setText("Beide Übersetzungen werden angefragt …");
            azureResult.setText("");
            llmResult.setText("");
            button.setEnabled(false);
            int[] pending = {2};
            BackendSettings.Translator[] providers = {azure, llm};
            TextView[] outputs = {azureResult, llmResult};
            for (int i = 0; i < providers.length; i++) {
                var provider = providers[i];
                var output = outputs[i];
                long started = SystemClock.elapsedRealtime();
                cancel.add(online.translate(provider, text, earlier, targets.keySet(), (result, error) -> {
                    long elapsed = SystemClock.elapsedRealtime() - started;
                    activity.runOnUiThread(() -> {
                        if (!dialog.isShowing()) return;
                        output.setText(format(provider.label(), elapsed, targets, result, error));
                        if (--pending[0] == 0) {
                            issue.setText("");
                            button.setEnabled(true);
                        }
                    });
                }));
            }
        });
        return dialog;
    }

    private static String format(String label, long milliseconds, Map<String, String> targets,
                                 Map<String, String> result, String issue) {
        StringBuilder display = new StringBuilder(label).append(" · ")
                .append(String.format(Locale.GERMAN, "%.2f s", milliseconds / 1000.0));
        for (var entry : targets.entrySet()) {
            String text = result.get(entry.getKey());
            if (text != null) display.append("\n\n").append(entry.getValue()).append("\n").append(text);
        }
        if (!issue.isEmpty()) display.append("\n\n").append(issue);
        return display.toString();
    }

    private static TextView label(LinearLayout parent, String text) {
        TextView label = new TextView(parent.getContext());
        label.setText(text);
        parent.addView(label);
        return label;
    }

    private static EditText input(LinearLayout parent, String hint, int limit) {
        EditText input = new EditText(parent.getContext());
        input.setHint(hint);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        input.setMinLines(2);
        input.setMaxLines(5);
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(limit)});
        parent.addView(input);
        return input;
    }
}
