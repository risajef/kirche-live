# Kirche Live für Android

Das Android-Handy in der Tischmitte erfasst **Schweizerdeutsch**. Es sendet Audio und Transkript an die in der App gewählten Cloud-Dienste. Französisch, Ukrainisch und Englisch sind vorausgewählt. Gäste treten im gemeinsamen WLAN per QR-Code bei und hören mit Kopfhörern über die gewählte Sprachausgabe.

## Cloud-Einstellungen

Öffne **Cloud-Einstellungen**, wähle **OpenAI**, gib den API-Schlüssel ein und tippe auf **Speichern**. Derselbe Schlüssel gilt für Transkription, Übersetzung, Protokollentwürfe und die optionale KI-Sprachausgabe. Die Standardmodelle sind `gpt-transcribe`, `gpt-6-luna` und `gpt-realtime-2.1-mini` mit der Stimme `marin`. [OpenAI-Transkription](https://developers.openai.com/api/docs/guides/speech-to-text) · [Sprachausgabe](https://developers.openai.com/api/docs/guides/text-to-speech)

Unter **Erweiterte Einstellungen** lassen sich die Modelle und die Stimme ändern. Leere Modellfelder verwenden die Standardwerte. Mit **Individuell** lassen sich die folgenden Anbieter pro Schritt auswählen. Bestehende Konfigurationen öffnen sich in diesem Profil. Schlüssel bleiben beim Profilwechsel verschlüsselt auf dem Gastgeber-Handy. Ein Live-Raum verwendet die Konfiguration vom Start bis zum Beenden.

| Stufe | Anbieter | Einstellungen |
| --- | --- | --- |
| Transkription | **Suisse Speech** | API-Schlüssel. Das Echtzeitmodell wählt der Anbieter. Die App sendet Schweizerdeutsch mit `de-CH`. |
| Transkription | **Microsoft Azure Speech** | Ressourcenname und Schlüssel der Speech-Ressource. Wähle **MAI-Transcribe-2.5** oder **MAI-Transcribe-2** sowie Deutsch oder automatische Spracherkennung. Wenn der Endpunkt `https://kirche-speech.cognitiveservices.azure.com` lautet, ist der Ressourcenname `kirche-speech`. |
| Transkription | **OpenAI-kompatibel** | HTTPS-Basis-URL, Modell, API-Schlüssel und optionaler Sprachcode. Der Anbieter braucht einen `/audio/transcriptions`-Endpunkt für WAV. |
| Übersetzung | **Microsoft Azure Translator** | Translator-Schlüssel und bei regionalen Ressourcen die Region. Ohne Kategorie gilt das Standardmodell. Eine Custom-Translator-Kategorie kann für ein eingerichtetes Modell eingetragen werden. |
| Übersetzung | **DeepL** | API-Schlüssel und Tarif des Kontos. Für API Pro stehen automatisches Routing, bevorzugte Qualität, Qualität und Geschwindigkeit zur Wahl. Die Modellverfügbarkeit kann je Sprachpaar abweichen. |
| Übersetzung | **OpenAI-kompatibles LLM** | HTTPS-Basis-URL, Modell oder Deployment-Name und API-Schlüssel für einen `/chat/completions`-Endpunkt. |

MAI und kompatible Transkriptionsanbieter verarbeiten in der App WAV-Abschnitte von etwa fünf Sekunden. Abschnitte unterhalb der Lautstärkeschwelle werden ausgelassen. Die Zeit für Transkription und Übersetzung kommt hinzu. Microsoft führt Deutsch als unterstützt. Einen eigenen Nachweis für eure Mundart gibt es hier noch nicht. Suisse Speech dokumentiert die Erkennung von Schweizerdeutsch und steht im individuellen Profil zur Verfügung. [MAI Fast Transcription](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/mai-transcribe) · [Suisse Speech](https://suisse-speech.ch/docs/speech-to-text/) · [DeepL-Modellwahl](https://developers.deepl.com/api-reference/translate/request-translation)

## Als Gastgeber starten

1. Lade `kirche-live-android.apk` unter **Assets** auf der Seite [GitHub Releases](https://github.com/risajef/kirche-live/releases/latest) herunter und installiere sie. Die Release-APK ist für Android 8 oder neuer gebaut und verwendet den dauerhaften Release-Schlüssel. Beim Start zeigt die App neuere stabile Versionen an. Mit **Herunterladen** öffnest du die APK auf GitHub. Danach bestätigt und installiert Android die Aktualisierung.
2. Wähle in den Cloud-Einstellungen **OpenAI** mit einem API-Schlüssel oder **Azure** mit Speech-Endpunkt, Speech-Schlüssel und Translator-Schlüssel. Die Translator-Region und individuelle Anbieter findest du unter **Erweiterte Einstellungen**.
3. Verbinde alle Geräte mit demselben WLAN. Das Gastgeber-Handy benötigt Internetzugang für die APIs. Das WLAN muss IPv4 und direkte Verbindungen zwischen Geräten zulassen.
4. Wähle bis zu drei Zielsprachen und tippe auf **Raum starten**. Erlaube den Mikrofonzugriff und lass die App geöffnet. Sie hält das Display wach und beendet den Raum, wenn du sie verlässt.
5. Gäste scannen den QR-Code, schliessen Kopfhörer an und tippen nach der Sprachwahl auf **Vorlesen einschalten**. Bei OpenAI erzeugt das Gastgeber-Handy die KI-Stimme bei Bedarf. Im individuellen Profil verwendet das Gästehandy eine verfügbare lokale Stimme. Deutsch ist als Transkript verfügbar. Spanisch, Arabisch und Polnisch stehen zusätzlich zur Wahl.

## Privates Sitzungsprotokoll

Öffne **Sitzungsprotokoll** in der App. Das Handy startet dafür einen lokalen Server und zeigt dieselbe Oberfläche wie Windows und Linux. Die App nimmt direkt über Android auf. Erlaube beim ersten Aufnehmen den Mikrofonzugriff und lass Kirche Live während der Aufnahme im Vordergrund. Du kannst bis zu vier Stunden mit dem Mikrofon aufnehmen oder WAV, MP3, FLAC und Ogg im Präzisionsmodus importieren. **Live** zeigt ein vorläufiges Transkript während der Aufnahme. **Präzise** speichert die Aufnahme lokal, bis du die Verarbeitung startest.

Das OpenAI-Profil transkribiert sowohl im Live- als auch im Präzisionsmodus und erstellt auf Wunsch einen Protokollentwurf. Wenn du automatische Sprecherlabels brauchst, aktiviere unter **Erweiterte Einstellungen** Azure für die Sprecherzuordnung und hinterlege die Azure-Speech-Ressource und ihren Schlüssel. Im individuellen Profil verarbeitet Azure Speech das Aufnahmeaudio wie bisher. Für den Entwurf verwendest du dort das separat konfigurierte LLM.

Das Protokoll behält Audio und Notizen im privaten App-Speicher. Tippe auf eine Zeitmarke, um die betreffende Stelle abzuspielen. Beim Textexport wählst du den Zielordner über die Android-Dateiauswahl. [Anforderungen an das Protokoll](../openspec/specs/private-meeting-protocol/spec.md) · [Anforderungen an die Anbieterwahl](../openspec/specs/android-provider-settings/spec.md)

## Übersetzungen vergleichen

1. Hinterlege **Microsoft Azure Translator** unter **Individuell**. Der Vergleich verwendet dazu das konfigurierte OpenAI-Profil oder das LLM aus den individuellen Einstellungen.
2. Wähle im Hauptfenster die Zielsprachen, tippe auf **Übersetzungen vergleichen** und füge einen kurzen Transkriptausschnitt ein. Optional gibst du die vorherigen Sätze als Kontext mit.
3. Tippe auf **Vergleichen**. Beide Dienste erhalten denselben Ausschnitt. Nur das LLM erhält den vorherigen Kontext. Die App zeigt beide Antworten und ihre Antwortzeiten. Der Vergleich erzeugt API-Aufrufe bei beiden Anbietern.

Für OpenAI lautet die Basis-URL `https://api.openai.com/v1`. Bei Azure OpenAI v1 wählst du **Azure-Authentifizierung (api-key)** und verwendest den Deployment-Namen als Modell. Basis-URLs enthalten keine Route wie `/chat/completions` oder `/audio/transcriptions`. Du kannst zu jedem Anbieter wechseln, der das jeweilige API-Format unterstützt. Die Sprachvorgabe `de` ist für generisches STT vorausgefüllt. Lass sie leer, wenn der Dienst die Sprache automatisch erkennen soll, oder trage einen unterstützten Sprachcode ein.

Im Live-Raum sieht das LLM zusätzlich bis zu 1’200 Zeichen aus vorherigen Transkriptabschnitten. Es soll nur den neuen Abschnitt übersetzen und Namen, Zahlen und Bibelstellen erhalten. Kann eine Übersetzung nicht gelesen werden, bleibt der Originaltext für die Gäste sichtbar.

## Kosten und Daten

Microsoft veröffentlicht einen Aktionspreis von USD 0.10 pro Audiostunde für MAI Transcribe 2.5 bis Ende 2026. Prüfe den Preis für deine Azure-Ressource vor dem Einsatz. Suisse Speech bietet Neukunden einmaliges Startguthaben. Danach kostet die Echtzeit-Transkription laut Preisliste CHF 2.20 pro gesendete Audiostunde (exkl. MWST). Ein Suisse-Speech-Sandbox-Schlüssel (`sv_test_…`) liefert synthetische Beispieltexte. Azure Translator F0 enthält bis zu zwei Millionen Zeichen pro Monat. Bei DeepL gilt das Kontingent des gewählten Tarifs. Übersetzung zählt je Zielsprache. Lokale Stimmen verursachen keine Sprachausgabe-API-Kosten. Die OpenAI-KI-Stimme wird nur bei Wiedergabebedarf erzeugt. Mehrere Gäste können denselben erzeugten Audioabschnitt abrufen. [Microsoft MAI](https://microsoft.ai/models/mai-transcribe-2-5/) · [Suisse Speech](https://suisse-speech.ch/de/pricing/) · [Azure Translator](https://azure.microsoft.com/de-de/pricing/details/translator/) · [DeepL API](https://www.deepl.com/pro-api)

Das Gastgeber-Handy sendet Audio und Text nur an die für den jeweiligen Verarbeitungsschritt gewählten Dienste. Gäste erhalten Text und Übersetzungen im lokalen WLAN. Der zufällige Raumlink dient als Zugang. Für sensible Gespräche eignet sich ein privates WLAN, da der lokale Abruf über HTTP läuft. Das Gastgeber-Handy hält bis zu 20 Abschnitte im Arbeitsspeicher und verwirft sie beim Beenden.

## APK bauen

Mit Node.js, JDK 17 und Android SDK 35 auf Linux oder in GitHub Actions:

```sh
npm ci
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

Die APK liegt unter `app/build/outputs/apk/debug/app-debug.apk`. Die Tests simulieren die Anbieteranfragen und prüfen das OpenAI-Profil sowie die Kompatibilität mit individuellen Einstellungen. Der Workflow prüft zusätzlich die Signatur und die Gastoberfläche in der APK.
