# Kirche Live

Eine selbst betreibbare Web-App für übersetzte Untertitel im Gottesdienst. Die Technik wählt am Computer den Mischpult- oder Mikrofoneingang. Gäste öffnen den QR-Code auf ihrem Handy und tippen eine Sprache ein. Mit **Vorlesen einschalten** hören sie neu eintreffende Untertitel in dieser Sprache. Ein Klick auf einen übersetzten Abschnitt startet das Vorlesen an dieser Stelle und liest danach weiter. Der Server erzeugt die KI-Stimme mit dem hinterlegten OpenAI-Schlüssel oder mit Azure Speech. Ohne serverseitige Sprachausgabe verwendet der Browser eine passende lokale Stimme, falls verfügbar.

## Android-Handy als Tischdolmetscher

Der Gastgeber legt ein Android-Handy in die Tischmitte. Die App transkribiert Schweizerdeutsch und übersetzt das Transkript über konfigurierbare Cloud-Anbieter. Dazu zählen Suisse Speech, Microsoft MAI Transcribe, Azure Translator, DeepL und OpenAI-kompatible Dienste. Im gemeinsamen WLAN treten Gäste im Browser per QR-Code bei und hören mit ihren eigenen Kopfhörern, standardmässig auf Französisch, Ukrainisch oder Englisch. [Android-APK und Anleitung](android/README.md)

## Windows und Linux ohne Node.js

Lade unter **Assets** auf der Seite [GitHub Releases](https://github.com/risajef/kirche-live/releases/latest) das Paket für dein System herunter. Beide Pakete sind für 64-Bit-Prozessoren von Intel und AMD ausgelegt.

- **Windows:** Entpacke die ZIP-Datei und starte `kirche-live.exe` per Doppelklick oder mit `.\kirche-live.exe` in PowerShell. Die Anwendung ist unsigniert.
- **Linux:** Entpacke das Paket mit `tar -xzf kirche-live-linux-x64.tar.gz`. Starte die App mit `./kirche-live`. Der Build ist für glibc-basierte Distributionen vorgesehen.

Das Serverfenster zeigt dir die Adressen. Öffne [die Technikansicht](http://localhost:3000/) oder [das private Sitzungsprotokoll](http://localhost:3000/protocol) im Browser. Lass das Serverfenster geöffnet. Ohne Konfiguration startet die Demo mit Kennwort `demo`. Eine Kurzanleitung liegt im Paket als `START.txt`.

Für den Live-Betrieb kopiere `config.env.example` im selben Ordner wie das Programm zu `.env` und ergänze die Zugangsdaten wie unten beschrieben. Das Programm liest die Datei neben seiner ausführbaren Datei. Standardmäßig ist es nur auf dem Rechner erreichbar, auf dem es läuft. Für Gäste im selben WLAN setze `HOST=0.0.0.0` und starte den Server neu. Die angezeigte WLAN-Adresse mit `/listen` ist für die Gäste. Die Technik verwendet weiterhin `localhost`. Wenn du einen HTTPS-Reverse-Proxy betreibst, setze `PUBLIC_URL` auf dessen Adresse.

### Updates

Starte das Programm aus einem Ordner, in dem dein Benutzer Schreibrechte hat. Bei einer neueren stabilen GitHub-Version erscheint **Update installieren** in der lokalen Technikansicht. Die Technik muss entsperrt sein. Während einer Aufnahme oder Verarbeitung bleibt die bisherige Version aktiv. Kirche Live verifiziert das Update, ersetzt die Programmdatei und startet den Server an derselben Adresse. Wenn die neue Programmversion den Starttest nicht besteht, stellt der Helfer die vorige wieder her. Einstellungen und Sitzungsdaten bleiben im bisherigen Ordner. Auf Android führt der Hinweis in der App zur neuen APK auf GitHub.

Der erste Build mit dieser Funktion wird einmal manuell installiert. [OpenSpec](openspec/specs/app-updates/spec.md)

### Executables selbst bauen

Auf Windows x64 oder Linux x64 mit einer Node.js-26-Distribution:

```sh
npm ci
npm run build:exe
npm run test:exe
```

Das Paket liegt in `dist/`. Bei einer Node-Installation mit separater Lizenzdatei setze `NODE_LICENSE_FILE` auf deren Pfad. GitHub Actions baut und startet beide Dateien automatisch mit jedem Push auf `main`, bei Pull Requests und bei manueller Ausführung.

## Privates Sitzungsprotokoll

1. Öffne **Sitzungsprotokoll** in der Technikansicht auf dem Aufnahmerechner. Auf Android öffnest du die gleichnamige Ansicht in der App. Beide Geräte starten ihren eigenen Server und speichern ihre Sitzungen im eigenen Archiv.
2. Gib einen Titel ein. Mikrofonaufnahmen und Importe von WAV, MP3, FLAC und Ogg können bis zu vier Stunden dauern. Der Browser speichert das Audio laufend als Mono-WAV mit 16 kHz auf dem Gastgebergerät. Ein längerer Import hängt von den unterstützten Audiocodecs des Browsers ab. Die gespeicherten Audiodaten bleiben im Archiv, auch wenn eine Verarbeitung fehlschlägt.
3. Wähle **Live** für vorläufige Untertitel während der Aufnahme oder **Präzise** für lokale Speicherung ohne laufende Cloud-Transkription. Dateiimporte verwenden den Präzisionsmodus.
4. Hinterlege in der Technikansicht unter **Anbieterschlüssel** die Ressourcenadresse und den Schlüssel für **Azure Speech**. Dafür braucht das Technikkennwort mindestens 16 Zeichen. Für einen reinen Protokollrechner kannst du `APP_MODE=demo` beibehalten und ausschliesslich Azure Speech konfigurieren. Auf Android stehen die Azure-Speech-Daten in den **Cloud-Einstellungen**.
5. Klicke nach dem Speichern auf **Sprecher zuordnen**. Bei langen Sitzungen verarbeitet MAI-Transcribe 2.5 Abschnitte bis zu 20 Minuten. Das Audio bleibt in einem Stück und die Zeitmarken gelten für die ganze Sitzung. Sprecher erhalten abschnittsweise Labels, die du derselben Person zuordnen kannst. Zeitmarken spielen die betreffende Stelle ab. Sprecher lassen sich einzeln korrigieren oder für alle ihre Beiträge umbenennen. [MAI-Transcribe 2.5 und Diarisierung](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/mai-transcribe)
6. Speichere die Notizen oder exportiere das Protokoll als Text. **Entwurf mit LLM erstellen** sendet auf Wunsch das Transkript an das konfigurierte LLM. Der Entwurf enthält Beschlüsse, Aufgaben und offene Punkte mit Sprüngen zum Originalton. Prüfe ihn und übernimm ihn dann in die Notizen. Ein in der Technikansicht hinterlegter OpenAI-Schlüssel nutzt das vorkonfigurierte Modell. Andere Chat-Endpunkte und Modelle lassen sich in `.env` einstellen.

Das Protokoll ist nur auf dem Gastgebergerät erreichbar. Es verwendet weder den Publikumslink noch die öffentliche Sitzungsablage. Auf dem Computer liegen die Aufnahmen und Protokolle in `.kirche-live/meetings/`. Auf Android liegen sie im privaten App-Speicher. [OpenSpec](openspec/specs/private-meeting-protocol/spec.md) · [Mediabunny-Quellcode für den Dateiimport](https://www.npmjs.com/package/mediabunny/v/1.66.5)

## Demo aus dem Quellcode starten

Node.js 24 und npm werden benötigt.

```sh
npm ci
cp .env.example .env
npm start
```

Öffne [die Technikansicht](http://localhost:3000), entsperre sie mit dem Kennwort `demo` und starte die Aufnahme. Öffne die Publikumsansicht und wähle dort die Zielsprache. **Beispielsatz senden** speist einen Beispielsatz ein. Die Demo braucht weder Mikrofon noch API-Schlüssel.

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

Starte Kirche Live neu und öffne [die Technikansicht](http://localhost:3000). Wähle unter **Audioeingang** das Mikrofon oder den Mischpulteingang. Starte die Aufnahme, öffne die Publikumsansicht und wähle dort eine Zielsprache. Sprich oder spiele 30–60 Sekunden ein.

Bei kostenpflichtiger Nutzung gilt bei Groq eine Mindestabrechnung von zehn Sekunden je Anfrage. Für Azure Translator wird F0 beim Anlegen der Azure-Ressource ausgewählt. F0 umfasst bis zu zwei Millionen Zeichen pro Monat. [Groq Audio-Dokumentation](https://console.groq.com/docs/speech-to-text) · [Azure Translator F0](https://azure.microsoft.com/de-de/pricing/details/translator/)

## Mit dem Mischpult verbinden

1. Für MAI Transcribe 2.5 lege eine Azure-Speech-Ressource in einer unterstützten Region und eine Azure-Translator-Ressource an. Trage die Schlüssel, den Speech-Endpunkt und gegebenenfalls die Translator-Region in `.env` ein. Alternativ übernimm die Konfiguration der [Sprachprobe mit Groq](#sprachprobe-mit-groq-und-azure-translator-f0). Setze `APP_MODE=live` und ein zufälliges Technikkennwort mit mindestens 16 ASCII-Zeichen.
2. Für Gäste im selben Netz setze `HOST=0.0.0.0` und öffne die Technikansicht über `localhost` auf dem Aufnahmerechner. Der Publikumslink verwendet dessen lokale IP-Adresse. Bei mehreren Netzschnittstellen oder einer festen Adresse kannst du in `PUBLIC_URL` zum Beispiel `http://192.168.1.20:3000` eintragen. Bei einem HTTPS-Reverse-Proxy setze die erreichbare HTTPS-Adresse und leite Server-Sent Events ungepuffert weiter.
3. Schließe das Mischpult als USB-Audioquelle oder über ein Audiointerface an. Klappe **Audioeingang** auf, erteile die Mikrofonfreigabe und prüfe den Pegel am ausgewählten Eingang. Die Technik wählt die Ausgangssprache beim Anlegen der Sitzung. Die Gäste wählen ihre Zielsprachen.
4. Teile den festen Link unter **Link für die Gemeinde** oder den QR-Code im Kopf. Der rote Knopf startet und stoppt die Aufnahme in derselben Sitzung. Nach dem Stoppen bleibt sie sichtbar.

**Aufnahme starten** nimmt vom gewählten Eingang auf. Die App sammelt kurze Sprechpausen im selben WAV-Abschnitt und schickt ihn bei einer längeren Pause oder spätestens nach acht Sekunden zur Transkription. Bei durchgehendem Sprechen kann die Acht-Sekunden-Grenze ein Wort trennen. Stille wird weitgehend verworfen. Bei anhaltender Überlastung kann die App live Abschnitte überspringen und zeigt das in der Technikansicht an.

Gäste wählen die Live-Zielsprache selbst. Der Katalog umfasst im Live-Modus mehr als 150 Zielsprachen und lässt sich nach Name, Eigenbezeichnung oder Sprachcode durchsuchen. Nach der Wahl beginnt die Übersetzung beim nächsten vom Server angenommenen Abschnitt. Die Publikumsansicht sendet alle zehn Sekunden einen Ping. Eine Sprache fällt nach 30 Sekunden ohne Ping des letzten Gasts aus der Übersetzung. Das Original und alle für den Abschnitt bereits angefragten Übersetzungen erscheinen nebeneinander in der Technikansicht. [OpenSpec-Anforderungen](openspec/specs/audience-translation/spec.md)

**Audiodatei hochladen** hängt Dateien wie WAV oder MP3 bis 50 MB an die gewählte Sitzung an. Der Browser kürzt stille Stellen vor dem Senden. Auch beim Upload bestimmen die Gäste, welche neuen Abschnitte in welche Sprachen übersetzt werden. Die Technikansicht zeigt Original und gewählte Übersetzung nebeneinander. Ein Klick auf Original oder Übersetzung spielt den gespeicherten Ausschnitt ab oder erzeugt die Vorlesedatei. Der separate Dateiplayer gibt im selben Tab die vollständige Upload-Datei wieder.

Sitzungen liegen mit ihren Audioabschnitten, Transkripten, Übersetzungen und erzeugten Vorlesedateien in `.kirche-live/sessions.sqlite`. Nach einem Neustart wartet `/listen`, bis die Technik unter **Sitzung** ein Archiv auswählt oder eine neue Sitzung anlegt. Aufnahmen können an jede ausgewählte Sitzung angehängt werden. Das Technikkennwort gilt jeweils für den geöffneten Technik-Tab. Die App selbst und das Archiv laufen lokal, während die gewählten Cloud-Anbieter die eingesendeten Audio- und Textabschnitte verarbeiten. [OpenSpec-Sitzungen](openspec/specs/operator-sessions/spec.md)

### Übersetzungssitzungen exportieren und importieren

Stoppe die Aufnahme und wähle die gewünschte Sitzung. **Exportieren** lädt eine ZIP-Datei herunter:

- `session.json`: Sitzungsinformationen, Originaltexte, Übersetzungen, angefragte Sprachen und Audio-Zuordnung je Abschnitt.
- `recording.mp3`: alle archivierten Originalabschnitte in Reihenfolge (keine zuvor verworfenen Stillen oder übersprungenen Abschnitte).
- `tts/<Sprachcode>.mp3`: bereits serverseitig erzeugte und gespeicherte Vorlesedateien einer Sprache, in Abschnittsreihenfolge. Nicht erzeugte oder nur lokal im Browser vorgelesene Texte haben keine MP3-Datei. Es werden keine zusätzlichen kostenpflichtigen Cloud-Anfragen ausgelöst.

Die MP3-Codierung ist in Kirche Live eingebaut (LAME); weder Export noch Import benötigen FFmpeg, separate Programme oder einen zusätzlichen Download. Vorhandene MP3-Sprachausgaben werden ohne erneute Codierung übernommen. Version 2 des ZIP-Formats erlaubt verschiedene MP3-Bitraten innerhalb eines 24-kHz-Mono-Tracks; Kirche Live liest auch die bisherigen Version-1-Archive. Mit **Importieren** kannst du eine von Kirche Live exportierte ZIP wieder öffnen; sie wird als neue Sitzung angelegt. Vorhandene Sitzungen werden nicht überschrieben. Das Format unterstützt Archive bis 256 MiB. Importiere nur vertrauliche Aufnahmen, die du rechtmässig speichern und wiedergeben darfst.

Beim Vorlesen in der Publikumsansicht verändert die automatische oder manuelle Geschwindigkeit das Tempo der Server-Sprachdateien bei gleichbleibender Tonhöhe.


## Anbieter wechseln

Öffne in der Technikansicht **Anbieterschlüssel**. Für **OpenAI** genügt ein API-Schlüssel. Für **Azure** brauchst du den Speech-Endpunkt, den dazugehörigen Speech-Schlüssel und den Translator-Schlüssel. Für einen regionalen Translator trägst du die Region unter **Erweiterte Einstellungen** ein. Dort kannst du auch die Anbieterauswahl aus `.env` beibehalten. Die gespeicherten Werte liegen serverseitig in `.env.provider-credentials.json`, haben Vorrang vor den entsprechenden Werten aus `.env` und gelten für neue Übertragungen ohne Neustart.

| Stufe | Konfiguration | Optionen |
| --- | --- | --- |
| Transkription | `STT_PROVIDER` | `azure-mai` mit MAI Transcribe 2.5, `openai` mit GPT-Transcribe, `groq` mit Whisper Large v3 Turbo oder `openai-compatible` mit einem kompatiblen Transkriptionsendpunkt |
| Übersetzung | `MT_PROVIDER` | `azure-translator`, `llm` mit OpenAI-kompatiblem Chat-Endpunkt oder `libretranslate` |

Bearbeite die jeweilige Zeile samt Zugangsdaten in `.env` und starte den Server vor dem nächsten Gottesdienst neu. Die andere Stufe behält ihre Konfiguration. Bei LibreTranslate müssen die verwendeten Sprachpaare in der Instanz installiert sein. Für europäisches Portugiesisch wird bei LibreTranslate der allgemeine Sprachcode `pt` verwendet.

Mit einem OpenAI-Schlüssel steht **OpenAI GPT-Transcribe** in der Technikansicht unter **Spracherkennung** für die Live-Aufnahme und den Datei-Upload zur Auswahl. Die App verwendet `OPENAI_STT_API_KEY`, `OPENAI_API_KEY` oder den bereits für `https://api.openai.com/v1` konfigurierten `MT_LLM_API_KEY`. Mit `STT_PROVIDER=openai` ist OpenAI vorausgewählt. [OpenAI GPT-Transcribe](https://developers.openai.com/api/docs/models/gpt-transcribe)

Unter **Übersetzungsanbieter** kannst du pro Übertragung unabhängig von der Spracherkennung zwischen Azure Translator und dem konfigurierten OpenAI-Modell wählen. Die OpenAI-Option erscheint mit `MT_LLM_API_KEY` und `MT_LLM_MODEL`. `MT_PROVIDER` legt die Vorauswahl fest. Beide Optionen übersetzen das Transkript in die gewählten Zielsprachen.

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

Audio wird einmal transkribiert. Bei Live-Übertragungen wird jede nachgefragte Sprache pro Abschnitt einmal übersetzt und an alle Gäste verteilt. Die Technikansicht zeigt die Audiosekunden und Übersetzungszeichen, die die App zur Verarbeitung eingereicht hat. Anbieterabrechnungen können abweichen.

**OpenAI-Beispiel vom 7. Dezember 2026.** Für 60 gesendete Audiominuten kostet GPT-Transcribe 0,27 USD. Ein Testabschnitt mit drei Zielsprachen und 1’200 Zeichen vorherigem Kontext benötigte mit GPT-6 Luna 384 Eingabe- und 250 Ausgabetokens. Bei 450 bis 720 vergleichbaren Abschnitten ergeben sich rund 0,07 bis 0,12 USD für Textübersetzung. Server-Vorlesen mit GPT-Realtime-2.1 mini kostet zusätzlich rund 0,024 USD pro erzeugter Audiominute für die Audioausgabe. Bei je 60 tatsächlich erzeugten Audiominuten in drei Sprachen sind das 4,32 USD zuzüglich Texttokens. Die Schätzung hängt von Sprechdauer, Sprachen und Nutzung des Vorlesens ab. [GPT-Transcribe](https://developers.openai.com/api/docs/models/gpt-transcribe) · [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) · [GPT-Realtime-2.1 mini](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini) · [Realtime-Tokenabrechnung](https://developers.openai.com/api/docs/guides/voice-latency-cost?voice-api=realtime)

Beispiel mit acht abgerechneten Audiostunden pro Monat, 45.000 Zeichen pro Stunde und drei Zielsprachen. Das ergibt 1,08 Millionen Übersetzungszeichen. Beim veröffentlichten Aktionspreis von 0,10 USD pro Audiostunde wären das etwa 0,80 USD für Transkription zuzüglich Hosting. Azure-Translator-Kosten fallen in diesem Beispiel nur an, wenn das verfügbare Kontingent des F0-Tarifs bereits verbraucht ist oder ein kostenpflichtiger Tarif genutzt wird. Region, Tarif, Abrechnungsrundung und Preise nach dem Aktionszeitraum können die Rechnung ändern. Legt zum Vergleich die tatsächlichen Anbieterrechnungen und Hostingkosten neben eure bisherigen Ausgaben. [Microsoft zum MAI-Preis](https://microsoft.ai/models/mai-transcribe-2-5/) · [Azure-Translator-Tarife](https://azure.microsoft.com/en-us/pricing/details/cognitive-services/translator/)

## Tests

```sh
npm test
```

Die Tests prüfen Raumstart, Zugriffsschutz, Live-Ereignisse, QR-Code, Reihenfolge und Ausfallverhalten. Die Anbieteranfragen werden mit simulierten Antworten geprüft, einschließlich der Verarbeitung von Groq-Transkripten bis zum Untertitel. Für einen API-Probelauf werden gültige Zugangsdaten benötigt. [MAI Fast Transcription](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/mai-transcribe) · [Azure Translator REST](https://learn.microsoft.com/en-us/azure/ai-services/translator/text-translation/how-to/use-rest-api)

### MP3-Encoder: Quellcode und Neuaufbau

Die Desktop-EXE enthält den unveränderten JavaScript-Encoder [@breezystack/lamejs 1.2.7](https://github.com/shijinyu/lamejs/tree/1fb0ef5fa177413107e2e107d054a9b994e3f79c) (LGPL-3.0, basierend auf [LAME](https://lame.sourceforge.net/)). Lizenztexte stehen in `licenses/` und im Distributionspaket in `THIRD-PARTY-LICENSES.txt`. Zum Neuaufbauen mit einem eigenen oder geänderten kompatiblen Encoder: Repository auschecken, `npm ci` ausführen, das Modul `@breezystack/lamejs` in `node_modules` durch die gewünschte Version ersetzen und mit Node.js 26 `npm run build:exe` ausführen. Die Anwendung und die vollständigen Build-Skripte sind in diesem Repository verfügbar.
