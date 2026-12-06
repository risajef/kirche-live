package org.kirchelive.room;

import android.app.Activity;
import android.app.AlertDialog;
import android.text.InputFilter;
import android.text.InputType;
import android.text.method.PasswordTransformationMethod;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

import org.json.JSONObject;

final class BackendSettingsDialog {
    private static final String[] MAI_MODELS = {"MAI-Transcribe-2.5", "MAI-Transcribe-2"};
    private static final String[] MAI_LOCALES = {"de", ""};
    private static final String[] DEEPL_MODELS = {"", "prefer_quality_optimized", "quality_optimized", "latency_optimized"};

    static void show(Activity activity, BackendSettings settings, Runnable saved) {
        JSONObject current;
        boolean loadFailed = false;
        try {
            current = settings.load();
        } catch (Exception error) {
            current = new JSONObject();
            loadFailed = true;
        }
        final JSONObject draft = current;
        ScrollView scroll = new ScrollView(activity);
        LinearLayout form = group(activity, null);
        int padding = Math.round(22 * activity.getResources().getDisplayMetrics().density);
        form.setPadding(padding, 0, padding, padding);
        scroll.addView(form);

        Spinner speech = spinner(form, "Transkriptionsanbieter", new String[]{"Suisse Speech", "Microsoft Azure Speech"},
                "azure".equals(draft.optString("speech")) ? 1 : 0);
        LinearLayout suisse = group(activity, form);
        label(suisse, "Echtzeitmodell von Suisse Speech");
        EditText suisseKey = field(suisse, "API-Schlüssel für Suisse Speech", draft.optString("suisseKey"), true);
        LinearLayout mai = group(activity, form);
        Spinner model = spinner(mai, "Sprachmodell", MAI_MODELS, index(MAI_MODELS, draft.optString("azureModel")));
        Spinner locale = spinner(mai, "Sprachvorgabe für MAI", new String[]{"Deutsch", "Automatische Erkennung"},
                index(MAI_LOCALES, draft.optString("azureLocale", "de")));
        EditText resource = field(mai, "Azure-Speech-Ressourcenname", draft.optString("azureResource"), false);
        EditText speechKey = field(mai, "Azure-Speech-Schlüssel", draft.optString("azureSpeechKey"), true);
        visibility(speech, suisse, mai);

        Spinner translator = spinner(form, "Übersetzungsanbieter", new String[]{"Microsoft Azure Translator", "DeepL"},
                "deepl".equals(draft.optString("translator")) ? 1 : 0);
        LinearLayout azure = group(activity, form);
        EditText azureKey = field(azure, "Azure-Translator-Schlüssel", draft.optString("azureTranslatorKey"), true);
        EditText region = field(azure, "Azure-Translator-Region (optional)", draft.optString("azureRegion"), false);
        EditText category = field(azure, "Custom-Translator-Kategorie (optional)", draft.optString("azureCategory"), false);
        label(azure, "Ohne Kategorie verwendet Azure das Standardmodell.");
        LinearLayout deepL = group(activity, form);
        EditText deepLKey = field(deepL, "DeepL-API-Schlüssel", draft.optString("deepLKey"), true);
        Spinner plan = spinner(deepL, "DeepL-Tarif", new String[]{"API Free", "API Pro"}, draft.optBoolean("deepLPro") ? 1 : 0);
        LinearLayout modelGroup = group(activity, deepL);
        Spinner deepLModel = spinner(modelGroup, "DeepL-Modell (API Pro)",
                new String[]{"Automatisch", "Qualität bevorzugen", "Qualität", "Geschwindigkeit"},
                index(DEEPL_MODELS, draft.optString("deepLModel")));
        visibility(plan, null, modelGroup);
        visibility(translator, azure, deepL);

        TextView issue = label(form, loadFailed ? "Die gespeicherten Einstellungen konnten nicht gelesen werden." : "");
        issue.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        AlertDialog dialog = new AlertDialog.Builder(activity).setTitle("Cloud-Einstellungen")
                .setView(scroll).setNegativeButton("Abbrechen", null).setPositiveButton("Speichern", null).create();
        dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            try {
                draft.put("speech", speech.getSelectedItemPosition() == 1 ? "azure" : "suisse");
                draft.put("suisseKey", value(suisseKey));
                draft.put("azureModel", MAI_MODELS[model.getSelectedItemPosition()]);
                draft.put("azureLocale", MAI_LOCALES[locale.getSelectedItemPosition()]);
                draft.put("azureResource", value(resource).toLowerCase(java.util.Locale.ROOT));
                draft.put("azureSpeechKey", value(speechKey));
                draft.put("translator", translator.getSelectedItemPosition() == 1 ? "deepl" : "azure");
                draft.put("azureTranslatorKey", value(azureKey));
                draft.put("azureRegion", value(region).toLowerCase(java.util.Locale.ROOT));
                draft.put("azureCategory", value(category));
                draft.put("deepLKey", value(deepLKey));
                draft.put("deepLPro", plan.getSelectedItemPosition() == 1);
                draft.put("deepLModel", DEEPL_MODELS[deepLModel.getSelectedItemPosition()]);
                settings.save(draft);
                dialog.dismiss();
                saved.run();
            } catch (Exception error) {
                issue.setText("Die Einstellungen konnten nicht sicher gespeichert werden.");
            }
        });
    }

    private static LinearLayout group(Activity activity, LinearLayout parent) {
        LinearLayout group = new LinearLayout(activity);
        group.setOrientation(LinearLayout.VERTICAL);
        if (parent != null) parent.addView(group);
        return group;
    }

    private static TextView label(LinearLayout parent, String text) {
        TextView label = new TextView(parent.getContext());
        label.setText(text);
        parent.addView(label);
        return label;
    }

    private static EditText field(LinearLayout parent, String text, String value, boolean secret) {
        EditText field = new EditText(parent.getContext());
        label(parent, text).setLabelFor(fieldId(field));
        field.setInputType(InputType.TYPE_CLASS_TEXT |
                (secret ? InputType.TYPE_TEXT_VARIATION_PASSWORD : InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS));
        field.setSingleLine();
        if (secret) field.setTransformationMethod(PasswordTransformationMethod.getInstance());
        field.setSaveEnabled(false);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        field.setFilters(new InputFilter[]{new InputFilter.LengthFilter(512)});
        field.setText(value);
        parent.addView(field, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return field;
    }

    private static int fieldId(View view) {
        int id = View.generateViewId();
        view.setId(id);
        return id;
    }

    private static Spinner spinner(LinearLayout parent, String text, String[] options, int selected) {
        Spinner spinner = new Spinner(parent.getContext());
        label(parent, text).setLabelFor(fieldId(spinner));
        ArrayAdapter<String> adapter = new ArrayAdapter<>(parent.getContext(), android.R.layout.simple_spinner_item, options);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        spinner.setAdapter(adapter);
        spinner.setSelection(selected);
        parent.addView(spinner);
        return spinner;
    }

    private static void visibility(Spinner picker, View first, View second) {
        AdapterView.OnItemSelectedListener listener = new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (first != null) first.setVisibility(position == 0 ? View.VISIBLE : View.GONE);
                second.setVisibility(position == 1 ? View.VISIBLE : View.GONE);
            }
            @Override public void onNothingSelected(AdapterView<?> parent) {}
        };
        picker.setOnItemSelectedListener(listener);
        listener.onItemSelected(picker, null, picker.getSelectedItemPosition(), 0);
    }

    private static int index(String[] values, String selected) {
        for (int i = 0; i < values.length; i++) if (values[i].equals(selected)) return i;
        return 0;
    }

    private static String value(EditText field) {
        return field.getText().toString().trim();
    }
}
