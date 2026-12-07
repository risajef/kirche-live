# Kirche Live

Eine selbst betreibbare Web-App für übersetzte Untertitel im Gottesdienst. Die Technik wählt am Computer den Mischpult- oder Mikrofoneingang. Gäste öffnen den QR-Code auf ihrem Handy und wählen eine Sprache. Falls ihr Browser eine passende lokale Stimme hat, können sie sich die Untertitel vorlesen lassen.

## Android-Handy als Tischdolmetscher

Der Gastgeber legt ein Android-Handy in die Tischmitte. Die App transkribiert Schweizerdeutsch und übersetzt das Transkript über konfigurierbare Cloud-Anbieter. Dazu zählen Suisse Speech, Microsoft MAI Transcribe, Azure Translator, DeepL und OpenAI-kompatible Dienste. Im gemeinsamen WLAN treten Gäste im Browser per QR-Code bei und hören mit ihren eigenen Kopfhörern, standardmässig auf Französisch, Ukrainisch oder Englisch. [Android-APK und Anleitung](android/README.md)

## Windows und Linux ohne Node.js

Lade unter **Assets** auf der Seite [GitHub Releases](https://github.com/risajef/kirche-live/releases/latest) das Paket für dein System herunter. Beide Pakete sind für 64-Bit-Prozessoren von Intel und AMD ausgelegt.

- **Windows:** Entpacke die ZIP-Datei und starte `kirche-live.exe` per Doppelklick oder mit `.\kirche-live.exe` in PowerShell. Die Anwendung ist unsigniert.
- **Linux:** Entpacke das Paket mit `tar -xzf kirche-live-linux-x64.tar.gz`. Starte die App mit `./kirche-live`. Der Build ist für glibc-basierte Distributionen vorgesehen.

Öffne [die Technikansicht](http://localhost:3000) im Browser. Lass das Fenster der Anwendung während der Übertragung offen. Ohne Konfiguration startet die Demo mit Kennwort `demo`.

Für den Live-Betrieb kopiere `config.env.example` im selben Ordner wie das Programm zu `.env` und ergänze die Zugangsdaten wie unten beschrieben. Das Programm liest die Datei neben seiner ausführbaren Datei. Standardmäßig ist es nur auf dem Rechner erreichbar, auf dem es läuft. Für die Handys der Gemeinde nutze einen HTTPS-Reverse-Proxy und setze `PUBLIC_URL` auf dessen Adresse.

### Executables selbst bauen

Auf Windows x64 oder Linux x64 mit einer Node.js-26-Distribution:

```sh
npm ci
npm run build:exe
npm run test:exe
```

Das Paket liegt in `dist/`. Bei einer Node-Installation mit separater Lizenzdatei setze `NODE_LICENSE_FILE` auf deren Pfad. GitHub Actions baut und startet beide Dateien automatisch mit jedem Push auf `main`, bei Pull Requests und bei manueller Ausführung.

## Demo aus dem Quellcode starten

Node.js 24 und npm werden benötigt.

```sh
npm ci
cp .env.example .env
npm start
```

Öffne [die Technikansicht](http://localhost:3000), starte die Demo mit dem Kennwort `demo` und öffne die Publikumsansicht. **Beispielsatz senden** speist einen Beispielsatz samt Beispielübersetzungen ein. Die Demo braucht weder Mikrofon noch API-Schlüssel.

## Sprachprobe mit Groq und Azure Translator F0

Mit dem Groq-Free-Tarif und dem kostenlosen Azure-Translator-Tarif **F0** kannst du kurze Sprachproben innerhalb der jeweiligen Kontingente transkribieren und übersetzen lassen. Erstelle einen Groq-API-Schlüssel und eine Azure-Translator-Ressource im Tarif **F0**. [Groq-API-Schlüssel](https://console.groq.com/keys) · [Groq-Nutzungslimits](https://console.groq.com/docs/rate-limits) · [Azure-Translator-Tarife](https://azure.microsoft.com/de-de/pricing/details/translator/)

Trage diese Werte in `.env` ein. Für die ausführbare Datei liegt `.env` neben dem Programm. Für `npm start` liegt sie im Projektordner.

```dotenv
APP_MODE=live
OPERATOR_PASSWORD="hier-ein-eigenes-langes-kennwort-eintragen"
STT_PROVIDER=groq
GROQ_API_KEY=hier-den-groq-schluessel-eintragen
MT_PROVIDER=azure-translator
AZURE_TRANSLATOR_KEY=hier-den-azure-translator-schluessel-eintragen
# Bei einer regionalen Azure-Ressource die tatsächliche Region eintragen.
# AZURE_TRANSLATOR_REGION=westeurope
```

Starte Kirche Live neu und öffne [die Technikansicht](http://localhost:3000). Wähle unter **Audioeingang** das Mikrofon oder den Mischpulteingang, starte die Übertragung und öffne die Publikumsansicht. Sprich oder spiele 30–60 Sekunden ein. Wenn Gäste mit einem anderen Gerät teilnehmen, muss der Raum über die unter [Mischpultbetrieb](#mit-dem-mischpult-verbinden) beschriebene HTTPS-Adresse erreichbar sein.

Groq verarbeitet in diesem Profil WAV-Abschnitte von etwa fünf Sekunden. Bei kostenpflichtiger Nutzung gilt bei Groq eine Mindestabrechnung von zehn Sekunden je Anfrage. Für Azure Translator wird F0 beim Anlegen der Azure-Ressource ausgewählt. F0 umfasst bis zu zwei Millionen Zeichen pro Monat. [Groq Audio-Dokumentation](https://console.groq.com/docs/speech-to-text) · [Azure Translator F0](https://azure.microsoft.com/de-de/pricing/details/translator/)

## Mit dem Mischpult verbinden

1. Für MAI Transcribe 2.5 lege eine Azure-Speech-Ressource in einer unterstützten Region und eine Azure-Translator-Ressource an. Trage die Schlüssel, den Speech-Endpunkt und gegebenenfalls die Translator-Region in `.env` ein. Alternativ übernimm die Konfiguration der [Sprachprobe mit Groq](#sprachprobe-mit-groq-und-azure-translator-f0). Setze `APP_MODE=live` und ein zufälliges Technikkennwort mit mindestens 16 ASCII-Zeichen.
2. Starte einen Node-Prozess hinter einem HTTPS-Reverse-Proxy. Setze `PUBLIC_URL` auf die HTTPS-Adresse, die der Technikrechner und die Handys der Gemeinde erreichen. Der Proxy muss Server-Sent Events ungepuffert weiterreichen. GitHub Pages kann den Node-Server nicht ausführen.
3. Schließe das Mischpult als USB-Audioquelle oder über ein Audiointerface an. Wähle den Eingang in der Technikansicht, stelle Quell- und Zielsprachen ein und prüfe den Mikrofonpegel. Teste die Übersetzung am Handy mit dem echten Mischpultsignal.
4. Zeige den QR-Code während der Übertragung. **Beenden** stoppt die Aufnahme und schließt den Raum nach den verbleibenden Abschnitten.

Die App sendet ungefähr fünf Sekunden lange WAV-Abschnitte an den gewählten Transkriptionsanbieter. Zu den fünf Sekunden kommen die Dauer der Anbieteranfragen und bei hoher Last Wartezeit hinzu. Abschnittsgrenzen können Wörter trennen. Stille Abschnitte werden verworfen. Bei anhaltender Überlastung kann die App Abschnitte überspringen und zeigt das in der Technikansicht an.

Ein Prozess bedient einen Gottesdienst gleichzeitig und bis zu 250 gleichzeitige Verbindungen, einschließlich Technikansicht. Der Raum endet durch die Technik, nach längerer fehlender Verbindung oder beim konfigurierten Zeitlimit. Gäste brauchen kein Konto. Wer den zufällig erzeugten Raumlink kennt, kann während des Gottesdienstes mitlesen. Die App hält die letzten 40 Abschnitte im Arbeitsspeicher und verwirft sie nach der Übertragung. In der Standardkonfiguration verarbeitet Azure das Audio und den Text. Prüft vor dem Einsatz die für eure Gemeinde geltenden Einwilligungen und eure Anbietervereinbarungen.

## Anbieter wechseln

| Stufe | Konfiguration | Optionen |
| --- | --- | --- |
| Transkription | `STT_PROVIDER` | `azure-mai` mit MAI Transcribe 2.5, `groq` mit Whisper Large v3 Turbo oder `openai-compatible` mit einem kompatiblen Transkriptionsendpunkt |
| Übersetzung | `MT_PROVIDER` | `azure-translator`, `llm` mit OpenAI-kompatiblem Chat-Endpunkt oder `libretranslate` |

Bearbeite die jeweilige Zeile samt Zugangsdaten in `.env` und starte den Server vor dem nächsten Gottesdienst neu. Die andere Stufe behält ihre Konfiguration. Bei LibreTranslate müssen die verwendeten Sprachpaare in der Instanz installiert sein. Für europäisches Portugiesisch wird bei LibreTranslate der allgemeine Sprachcode `pt` verwendet.

Neue Adapter werden in [providers.js](providers.js) registriert. Die Transkription nimmt einen WAV-Abschnitt mit gewählter Ausgangssprache und liefert Text. Die Übersetzung nimmt Text und Zielsprachen und liefert eine Zuordnung von Sprachcode zu Übersetzung. Fehlt eine Übersetzung, sehen Gäste den gekennzeichneten Originaltext.

## LLM testen auf Windows und Linux

Die Windows- und Linux-Builds nutzen dieselbe Konfiguration. Ergänze in `.env` diese Werte und starte die App neu. Wenn du das LLM nur mit Azure Translator vergleichen willst, kannst du deinen aktuellen Wert für `MT_PROVIDER` beibehalten.

```dotenv
APP_MODE=live
MT_PROVIDER=llm
MT_LLM_BASE_URL=https://api.openai.com/v1
MT_LLM_MODEL=dein-modellname
MT_LLM_API_KEY=dein-schluessel
# Für den Vergleich zusätzlich den Azure-Translator-Schlüssel eintragen.
AZURE_TRANSLATOR_KEY=dein-azure-translator-schluessel
```

Der LLM-Anbieter muss `/chat/completions` mit Textantworten unterstützen. Gib die Basis-URL ohne die Route ein. Ein anderes kompatibles Modell kannst du über den Modellnamen, die URL und den Schlüssel wählen. Für Endpunkte mit `api-key` statt Bearer-Authentifizierung setze `MT_LLM_AUTH_HEADER=api-key`. Für Azure OpenAI v1 trägst du den Deployment-Namen ein.

Gib in der Technikansicht dein Kennwort ein, wähle die Sprachen und öffne **Übersetzungen vergleichen**. Füge einen Transkriptausschnitt und bei Bedarf den vorherigen Kontext ein. Azure Translator und das LLM erhalten denselben Ausschnitt. Die App zeigt für beide Resultate und Antwortzeiten. Nur das LLM erhält den optionalen Kontext. Im Live-Betrieb erhält es bis zu 1’200 Zeichen des vorherigen Transkripts. Es soll nur den neuen Abschnitt übersetzen. Ein Vergleich erzeugt API-Aufrufe bei beiden Anbietern.

Auch die Spracherkennung ist austauschbar. Mit `STT_PROVIDER=openai-compatible` setzt du `STT_BASE_URL`, `STT_MODEL` und `STT_API_KEY` für einen kompatiblen `/audio/transcriptions`-Endpunkt. Optional kannst du `STT_LANGUAGE=auto` oder einen vom Anbieter unterstützten Sprachcode setzen. `STT_AUTH_HEADER=api-key` aktiviert die entsprechende Authentifizierung. MAI und Groq bleiben als eigene Voreinstellungen verfügbar.

## Kosten abschätzen

Audio wird einmal transkribiert. Die Übersetzung wird pro eingestellter Zielsprache einmal angefragt und an alle Gäste verteilt. Die Technikansicht zeigt die Audiosekunden und Übersetzungszeichen, die die App zur Verarbeitung eingereicht hat. Anbieterabrechnungen können abweichen.

Beispiel mit acht abgerechneten Audiostunden pro Monat, 45.000 Zeichen pro Stunde und drei Zielsprachen. Das ergibt 1,08 Millionen Übersetzungszeichen. Beim veröffentlichten Aktionspreis von 0,10 USD pro Audiostunde wären das etwa 0,80 USD für Transkription zuzüglich Hosting. Azure-Translator-Kosten fallen in diesem Beispiel nur an, wenn das verfügbare Kontingent des F0-Tarifs bereits verbraucht ist oder ein kostenpflichtiger Tarif genutzt wird. Region, Tarif, Abrechnungsrundung und Preise nach dem Aktionszeitraum können die Rechnung ändern. Legt zum Vergleich die tatsächlichen Anbieterrechnungen und Hostingkosten neben eure bisherigen Ausgaben. [Microsoft zum MAI-Preis](https://microsoft.ai/models/mai-transcribe-2-5/) · [Azure-Translator-Tarife](https://azure.microsoft.com/en-us/pricing/details/cognitive-services/translator/)

## Tests

```sh
npm test
```

Die Tests prüfen Raumstart, Zugriffsschutz, Live-Ereignisse, QR-Code, Reihenfolge und Ausfallverhalten. Die Anbieteranfragen werden mit simulierten Antworten geprüft, einschließlich der Verarbeitung von Groq-Transkripten bis zum Untertitel. Für einen API-Probelauf werden gültige Zugangsdaten benötigt. [MAI Fast Transcription](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/mai-transcribe) · [Azure Translator REST](https://learn.microsoft.com/en-us/azure/ai-services/translator/text-translation/how-to/use-rest-api)
