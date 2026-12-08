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
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

import org.json.JSONException;
import org.json.JSONObject;

final class BackendSettingsDialog {
    private static final String[] SPEECH_PROVIDERS = {"suisse", "azure", "compatible"};
    private static final String[] TRANSLATORS = {"azure", "deepl", "llm"};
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

        BackendSettings.Profile currentProfile = BackendSettings.profile(draft);
        boolean customAzure = "azure".equals(draft.optString("speech")) || "azure".equals(draft.optString("translator"));
        Spinner profile = spinner(form, "Anbieter", new String[]{"OpenAI", "Azure"},
                currentProfile == BackendSettings.Profile.AZURE || (currentProfile == BackendSettings.Profile.CUSTOM && customAzure) ? 1 : 0);
        LinearLayout openaiBasic = group(activity, form);
        EditText openaiKey = field(openaiBasic, "OpenAI API-Schlüssel", BackendSettings.openaiKey(draft), true);
        LinearLayout azureBasic = group(activity, form);
        EditText resource = field(azureBasic, "Azure-Speech-Endpunkt", draft.optString("azureResource"), false);
        resource.setHint("https://deine-ressource.cognitiveservices.azure.com");
        EditText speechKey = field(azureBasic, "Azure-Speech-Schlüssel", draft.optString("azureSpeechKey"), true);
        EditText azureKey = field(azureBasic, "Azure-Translator-Schlüssel", draft.optString("azureTranslatorKey"), true);
        TextView customNote = label(form, "Individuelle Anbieter sind aktiv.");
        Button advancedButton = new Button(activity);
        advancedButton.setText("Erweiterte Einstellungen");
        form.addView(advancedButton);
        LinearLayout advanced = group(activity, form);
        advanced.setVisibility(View.GONE);
        CheckBox individual = new CheckBox(activity);
        individual.setText("Individuelle Anbieter verwenden");
        individual.setChecked(currentProfile == BackendSettings.Profile.CUSTOM);
        advanced.addView(individual);
        LinearLayout openai = group(activity, advanced);
        EditText openaiTranscription = defaultField(openai, "Transkriptionsmodell", draft.optString("openaiTranscription"), BackendSettings.OPENAI_TRANSCRIPTION);
        EditText openaiText = defaultField(openai, "Übersetzungsmodell", draft.optString("openaiText"), BackendSettings.OPENAI_TEXT);
        EditText openaiDraft = defaultField(openai, "Modell für Protokollentwürfe", draft.optString("openaiDraft"), "Wie Übersetzungsmodell");
        EditText openaiNarration = defaultField(openai, "Vorlesemodell (Realtime)", draft.optString("openaiNarration"), BackendSettings.OPENAI_NARRATION);
        EditText openaiVoice = defaultField(openai, "Vorlesestimme", draft.optString("openaiVoice"), BackendSettings.OPENAI_VOICE);
        CheckBox diarization = new CheckBox(activity);
        diarization.setText("Azure für die Sprecherzuordnung im Protokoll verwenden");
        diarization.setChecked(draft.optBoolean("openaiAzureDiarization"));
        openai.addView(diarization);
        LinearLayout azureDiarization = group(activity, openai);
        EditText diarizationResource = field(azureDiarization, "Azure-Speech-Ressourcenname", draft.optString("openaiDiarizationResource", draft.optString("azureResource")), false);
        EditText diarizationKey = field(azureDiarization, "Azure-Speech-Schlüssel", draft.optString("openaiDiarizationKey", draft.optString("azureSpeechKey")), true);
        diarization.setOnCheckedChangeListener((button, checked) -> azureDiarization.setVisibility(checked ? View.VISIBLE : View.GONE));
        azureDiarization.setVisibility(diarization.isChecked() ? View.VISIBLE : View.GONE);

        LinearLayout azureOptions = group(activity, advanced);
        EditText region = field(azureOptions, "Azure-Translator-Region (optional)", draft.optString("azureRegion"), false);
        EditText category = field(azureOptions, "Custom-Translator-Kategorie (optional)", draft.optString("azureCategory"), false);
        LinearLayout custom = group(activity, advanced);
        Runnable updateVisibility = () -> {
            boolean usingOpenAI = profile.getSelectedItemPosition() == 0;
            boolean customMode = individual.isChecked();
            profile.setEnabled(!customMode);
            customNote.setVisibility(customMode ? View.VISIBLE : View.GONE);
            openaiBasic.setVisibility(usingOpenAI && !customMode ? View.VISIBLE : View.GONE);
            azureBasic.setVisibility((!usingOpenAI && !customMode) || (customMode && advanced.getVisibility() == View.VISIBLE)
                    ? View.VISIBLE : View.GONE);
            openai.setVisibility(usingOpenAI && !customMode ? View.VISIBLE : View.GONE);
            azureOptions.setVisibility(!usingOpenAI || customMode ? View.VISIBLE : View.GONE);
            custom.setVisibility(customMode ? View.VISIBLE : View.GONE);
        };
        profile.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long id) { updateVisibility.run(); }
            @Override public void onNothingSelected(AdapterView<?> parent) {}
        });
        individual.setOnCheckedChangeListener((button, checked) -> updateVisibility.run());
        updateVisibility.run();
        advancedButton.setOnClickListener(view -> {
            boolean expand = advanced.getVisibility() != View.VISIBLE;
            advanced.setVisibility(expand ? View.VISIBLE : View.GONE);
            advancedButton.setText(expand ? "Erweiterte Einstellungen schliessen" : "Erweiterte Einstellungen");
            updateVisibility.run();
        });

        Spinner speech = spinner(custom, "Transkriptionsanbieter", new String[]{"Suisse Speech", "Microsoft Azure Speech", "OpenAI-kompatibel"},
                index(SPEECH_PROVIDERS, draft.optString("speech")));
        LinearLayout suisse = group(activity, custom);
        label(suisse, "Echtzeitmodell von Suisse Speech");
        EditText suisseKey = field(suisse, "API-Schlüssel für Suisse Speech", draft.optString("suisseKey"), true);
        LinearLayout mai = group(activity, azureOptions);
        Spinner model = spinner(mai, "Sprachmodell", MAI_MODELS, index(MAI_MODELS, draft.optString("azureModel")));
        Spinner locale = spinner(mai, "Sprachvorgabe für MAI", new String[]{"Deutsch", "Automatische Erkennung"},
                index(MAI_LOCALES, draft.optString("azureLocale", "de")));
        LinearLayout compatibleStt = group(activity, custom);
        CompatibleFields sttFields = new CompatibleFields(compatibleStt, draft, "compatibleStt");
        EditText sttLocale = field(compatibleStt, "Sprachcode (leer für automatische Erkennung)",
                draft.optString("compatibleSttLocale", "de"), false);
        visibility(speech, suisse, null, compatibleStt);

        Spinner translator = spinner(custom, "Übersetzungsanbieter", new String[]{"Microsoft Azure Translator", "DeepL", "OpenAI-kompatibles LLM"},
                index(TRANSLATORS, draft.optString("translator")));
        LinearLayout deepL = group(activity, custom);
        EditText deepLKey = field(deepL, "DeepL-API-Schlüssel", draft.optString("deepLKey"), true);
        Spinner plan = spinner(deepL, "DeepL-Tarif", new String[]{"API Free", "API Pro"}, draft.optBoolean("deepLPro") ? 1 : 0);
        LinearLayout modelGroup = group(activity, deepL);
        Spinner deepLModel = spinner(modelGroup, "DeepL-Modell (API Pro)",
                new String[]{"Automatisch", "Qualität bevorzugen", "Qualität", "Geschwindigkeit"},
                index(DEEPL_MODELS, draft.optString("deepLModel")));
        visibility(plan, null, modelGroup);
        LinearLayout llm = group(activity, custom);
        CompatibleFields llmFields = new CompatibleFields(llm, draft, "llm");
        visibility(translator, null, deepL, llm);

        TextView issue = label(form, loadFailed ? "Die gespeicherten Einstellungen konnten nicht gelesen werden." : "");
        issue.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        AlertDialog dialog = new AlertDialog.Builder(activity).setTitle("Cloud-Einstellungen")
                .setView(scroll).setNegativeButton("Abbrechen", null).setPositiveButton("Speichern", null).create();
        dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            try {
                boolean usingOpenAI = profile.getSelectedItemPosition() == 0;
                boolean customMode = individual.isChecked();
                if (!customMode && usingOpenAI && !BackendSettings.validKey(value(openaiKey))) {
                    issue.setText("Gib einen gültigen OpenAI API-Schlüssel ein.");
                    openaiKey.requestFocus();
                    return;
                }
                draft.put("profile", customMode ? "custom" : usingOpenAI ? "openai" : "azure");
                draft.put("openaiKey", value(openaiKey));
                draft.put("openaiTranscription", value(openaiTranscription));
                draft.put("openaiText", value(openaiText));
                draft.put("openaiDraft", value(openaiDraft));
                draft.put("openaiNarration", value(openaiNarration));
                draft.put("openaiVoice", value(openaiVoice));
                draft.put("openaiAzureDiarization", diarization.isChecked());
                draft.put("openaiDiarizationResource", value(diarizationResource).toLowerCase(java.util.Locale.ROOT));
                draft.put("openaiDiarizationKey", value(diarizationKey));
                draft.put("speech", SPEECH_PROVIDERS[speech.getSelectedItemPosition()]);
                draft.put("suisseKey", value(suisseKey));
                draft.put("azureModel", MAI_MODELS[model.getSelectedItemPosition()]);
                draft.put("azureLocale", MAI_LOCALES[locale.getSelectedItemPosition()]);
                draft.put("azureResource", value(resource).toLowerCase(java.util.Locale.ROOT));
                draft.put("azureSpeechKey", value(speechKey));
                sttFields.save(draft);
                draft.put("compatibleSttLocale", value(sttLocale));
                draft.put("translator", TRANSLATORS[translator.getSelectedItemPosition()]);
                draft.put("azureTranslatorKey", value(azureKey));
                draft.put("azureRegion", value(region).toLowerCase(java.util.Locale.ROOT));
                draft.put("azureCategory", value(category));
                draft.put("deepLKey", value(deepLKey));
                draft.put("deepLPro", plan.getSelectedItemPosition() == 1);
                draft.put("deepLModel", DEEPL_MODELS[deepLModel.getSelectedItemPosition()]);
                llmFields.save(draft);
                if (!customMode && !usingOpenAI) {
                    String validation = BackendSettings.validate(BackendSettings.selection(draft));
                    if (!validation.isEmpty()) {
                        issue.setText(validation);
                        return;
                    }
                }
                settings.save(draft);
                dialog.dismiss();
                saved.run();
            } catch (Exception error) {
                issue.setText("Die Einstellungen konnten nicht sicher gespeichert werden.");
            }
        });
    }

    private record CompatibleFields(String prefix, EditText base, EditText model, EditText key, CheckBox azureKey) {
        CompatibleFields(LinearLayout parent, JSONObject draft, String prefix) {
            this(prefix, field(parent, "HTTPS-Basis-URL", draft.optString(prefix + "Base", BackendSettings.OPENAI_BASE), false),
                    field(parent, "Modellname oder Deployment-Name", draft.optString(prefix + "Model"), false),
                    field(parent, "API-Schlüssel", draft.optString(prefix + "Key"), true),
                    azureKey(parent, draft.optBoolean(prefix + "AzureKey")));
        }

        void save(JSONObject draft) throws JSONException {
            draft.put(prefix + "Base", value(base));
            draft.put(prefix + "Model", value(model));
            draft.put(prefix + "Key", value(key));
            draft.put(prefix + "AzureKey", azureKey.isChecked());
        }

        private static CheckBox azureKey(LinearLayout parent, boolean selected) {
            CheckBox box = new CheckBox(parent.getContext());
            box.setText("Azure-Authentifizierung (api-key)");
            box.setChecked(selected);
            parent.addView(box);
            return box;
        }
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

    private static EditText defaultField(LinearLayout parent, String text, String value, String fallback) {
        EditText field = field(parent, text, value, false);
        field.setHint(fallback);
        return field;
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

    private static void visibility(Spinner picker, View... sections) {
        AdapterView.OnItemSelectedListener listener = new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                for (int i = 0; i < sections.length; i++) {
                    if (sections[i] != null) sections[i].setVisibility(position == i ? View.VISIBLE : View.GONE);
                }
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
