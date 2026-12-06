# Kirche Live

Eine selbst betreibbare Web-App für übersetzte Untertitel im Gottesdienst. Die Technik wählt am Computer den Mischpult- oder Mikrofoneingang. Gäste öffnen den QR-Code auf ihrem Handy und wählen eine Sprache. Falls ihr Browser eine passende lokale Stimme hat, können sie sich die Untertitel vorlesen lassen.

## Windows und Linux ohne Node.js

Öffne den letzten erfolgreichen [Executable-Build in GitHub Actions](https://github.com/risajef/kirche-live/actions/workflows/executables.yml). Lade unter **Artifacts** das Paket für dein System herunter. Beide Pakete sind für 64-Bit-Prozessoren von Intel und AMD ausgelegt.

- **Windows:** Entpacke die ZIP-Datei und starte `kirche-live.exe` per Doppelklick oder mit `.\kirche-live.exe` in PowerShell. Die Anwendung ist unsigniert.
- **Linux:** Entpacke zuerst den Actions-Download und dann `tar -xzf kirche-live-linux-x64.tar.gz`. Starte die App mit `./kirche-live`. Der Build ist für glibc-basierte Distributionen vorgesehen.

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

## Mit dem Mischpult verbinden

1. Lege eine Azure-Speech-Ressource in einer unterstützten Region und eine Azure-Translator-Ressource an. Trage die Schlüssel, den Speech-Endpunkt und gegebenenfalls die Translator-Region in `.env` ein. Setze `APP_MODE=live` und ein zufälliges Technikkennwort mit mindestens 16 ASCII-Zeichen.
2. Starte einen Node-Prozess hinter einem HTTPS-Reverse-Proxy. Setze `PUBLIC_URL` auf die HTTPS-Adresse, die der Technikrechner und die Handys der Gemeinde erreichen. Der Proxy muss Server-Sent Events ungepuffert weiterreichen. GitHub Pages kann den Node-Server nicht ausführen.
3. Schließe das Mischpult als USB-Audioquelle oder über ein Audiointerface an. Wähle den Eingang in der Technikansicht, stelle Quell- und Zielsprachen ein und prüfe den Mikrofonpegel. Teste die Übersetzung am Handy mit dem echten Mischpultsignal.
4. Zeige den QR-Code während der Übertragung. **Beenden** stoppt die Aufnahme und schließt den Raum nach den verbleibenden Abschnitten.

Die App sendet ungefähr fünf Sekunden lange WAV-Abschnitte an Azure Fast Transcription. Das ist zeitversetzter Text. Zu den fünf Sekunden kommen die Dauer der Anbieteranfragen und bei hoher Last Wartezeit hinzu. Abschnittsgrenzen können Wörter trennen. Stille Abschnitte werden verworfen. Bei anhaltender Überlastung kann die App Abschnitte überspringen und zeigt das in der Technikansicht an.

Ein Prozess bedient einen Gottesdienst gleichzeitig und bis zu 250 gleichzeitige Verbindungen, einschließlich Technikansicht. Der Raum endet durch die Technik, nach längerer fehlender Verbindung oder beim konfigurierten Zeitlimit. Gäste brauchen kein Konto. Wer den zufällig erzeugten Raumlink kennt, kann während des Gottesdienstes mitlesen. Die App hält die letzten 40 Abschnitte im Arbeitsspeicher und verwirft sie nach der Übertragung. In der Standardkonfiguration verarbeitet Azure das Audio und den Text. Prüft vor dem Einsatz die für eure Gemeinde geltenden Einwilligungen und eure Anbietervereinbarungen.

## Anbieter wechseln

| Stufe | Konfiguration | Optionen |
| --- | --- | --- |
| Transkription | `STT_PROVIDER` | `azure-mai` mit MAI Transcribe 2.5 oder `openai-compatible` mit einem kompatiblen Transkriptionsendpunkt |
| Übersetzung | `MT_PROVIDER` | `azure-translator` oder `libretranslate` mit eigener Instanz oder einem kompatiblen Hosting |

Bearbeite die jeweilige Zeile samt Zugangsdaten in `.env` und starte den Server vor dem nächsten Gottesdienst neu. Die andere Stufe behält ihre Konfiguration. Bei LibreTranslate müssen die verwendeten Sprachpaare in der Instanz installiert sein. Für europäisches Portugiesisch wird bei LibreTranslate der allgemeine Sprachcode `pt` verwendet.

Neue Adapter werden in [providers.js](providers.js) registriert. Die Transkription nimmt einen WAV-Abschnitt mit gewählter Ausgangssprache und liefert Text. Die Übersetzung nimmt Text und Zielsprachen und liefert eine Zuordnung von Sprachcode zu Übersetzung. Fehlt eine Übersetzung, sehen Gäste den gekennzeichneten Originaltext.

## Kosten abschätzen

Audio wird einmal transkribiert. Die Übersetzung wird pro eingestellter Zielsprache einmal angefragt und an alle Gäste verteilt. Die Technikansicht zeigt die Audiosekunden und Übersetzungszeichen, die die App zur Verarbeitung eingereicht hat. Anbieterabrechnungen können abweichen.

Beispiel mit acht abgerechneten Audiostunden pro Monat, 45.000 Zeichen pro Stunde und drei Zielsprachen. Das ergibt 1,08 Millionen Übersetzungszeichen. Beim veröffentlichten Aktionspreis von 0,10 USD pro Audiostunde wären das etwa 0,80 USD für Transkription zuzüglich Hosting. Azure-Translator-Kosten fallen in diesem Beispiel nur an, wenn das verfügbare Kontingent des F0-Tarifs bereits verbraucht ist oder ein kostenpflichtiger Tarif genutzt wird. Region, Tarif, Abrechnungsrundung und Preise nach dem Aktionszeitraum können die Rechnung ändern. Legt zum Vergleich die tatsächlichen Anbieterrechnungen und Hostingkosten neben eure bisherigen Ausgaben. [Microsoft zum MAI-Preis](https://microsoft.ai/models/mai-transcribe-2-5/) · [Azure-Translator-Tarife](https://azure.microsoft.com/en-us/pricing/details/cognitive-services/translator/)

## Tests

```sh
npm test
```

Die Tests prüfen Raumstart, Zugriffsschutz, Live-Ereignisse, QR-Code, Reihenfolge und Ausfallverhalten. Die Azure-Anfrageformate werden mit simulierten Providerantworten geprüft. Für einen Test mit echten Azure-Ressourcen wird eine Live-Konfiguration benötigt. [MAI Fast Transcription](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/mai-transcribe) · [Azure Translator REST](https://learn.microsoft.com/en-us/azure/ai-services/translator/text-translation/how-to/use-rest-api)
