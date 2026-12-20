# operator-sessions Specification

## Purpose
Die Technik kann Aufnahmen und Dateien in einer dauerhaften lokalen Sitzung sammeln und dieselbe Publikumsadresse für aktuelle und frühere Sitzungen verwenden.

## Requirements

### Requirement: OS-01 Kompakte Technikansicht
Die Technikansicht SHALL die Aufnahme, den Upload und die kompakten Einstellungen für Ausgangssprache, Spracherkennung, Übersetzung und Audioeingang anbieten. Die Ausgangssprache SHALL über eine Flagge und einen lesbaren Namen erkennbar sein. Der Publikumslink SHALL im Seitenkopf stehen. Technik- und Publikumsansicht SHALL lokal gebündeltes DM Sans, helle Flächen und rote Akzente im Stil von Vineyard Bülach verwenden.

#### Scenario: Technik bereitet eine Aufnahme vor
- **WHEN** der Technik-Tab mit dem Technikkennwort freigeschaltet wird
- **THEN** das Kennwortfeld verschwindet, die Anbieterschlüssel sind aufklappbar und Aufnahme sowie Upload sind über eindeutige Symbole erreichbar

#### Scenario: Audioeingang auswählen
- **WHEN** die Technik die Geräteauswahl aufklappt und die Mikrofonfreigabe erteilt
- **THEN** die Eingänge werden geladen und der Pegel des gewählten Eingangs ist vor dem Aufnahmestart sichtbar

#### Scenario: Darstellung im lokalen Netz
- **WHEN** die Technik- oder Publikumsansicht auf dem lokalen Server geöffnet wird
- **THEN** die verwendete Schrift wird vom lokalen Server geladen

### Requirement: OS-02 Sitzungen lokal speichern und fortsetzen
Der Server SHALL jede Sitzung mit geordneten Audioabschnitten, Transkripten, Übersetzungen und erzeugten Vorlesedateien lokal speichern. Aufnahme stoppen SHALL die Sitzung pausieren. Eine erneute Aufnahme oder ein Upload SHALL an die ausgewählte Sitzung anhängen.

#### Scenario: Aufnahme nach einer Pause fortsetzen
- **WHEN** die Technik die Aufnahme stoppt und in derselben Sitzung erneut startet
- **THEN** frühere Abschnitte bleiben erhalten und neue folgen in der Reihenfolge ihres Eingangs

#### Scenario: Sitzung nach Neustart anzeigen
- **WHEN** der Server neu startet und die Technik eine gespeicherte Sitzung auswählt
- **THEN** die bisher gespeicherten Daten werden angezeigt und können fortgesetzt werden

### Requirement: OS-03 Stabiler Publikumslink im lokalen Netz
Gäste SHALL dieselbe Adresse für die jeweils ausgewählte Sitzung verwenden können. Der Server SHALL nach einem Neustart ohne ausgewählte Sitzung starten.

#### Scenario: Gast wartet auf die Auswahl
- **WHEN** ein Gast den festen Publikumslink öffnet und die Technik danach eine Sitzung auswählt
- **THEN** dieselbe Seite zeigt die gewählte Sitzung ohne neuen Link

### Requirement: OS-04 Sprachnachfrage im Überblick
Die Technikansicht SHALL die derzeit nachgefragten und alle bereits nachgefragten Zielsprachen einer Sitzung anzeigen. Für jeden Abschnitt SHALL sie alle angefragten Zielsprachen mit ihren Übersetzungen neben dem Original anzeigen. Die Technikansicht MUST die Sprachwahl des Publikums nicht durch einen eigenen Übersetzungswähler einschränken.

#### Scenario: Der letzte Gast einer Sprache geht
- **WHEN** ihre letzte Nachfrage ausläuft oder freigegeben wird
- **THEN** die Sprache verschwindet aus der aktuellen Liste und bleibt im Sitzungsverlauf

#### Scenario: Gäste wählen unterschiedliche Zielsprachen
- **WHEN** Gäste für einen Abschnitt unterschiedliche Sprachen anfordern
- **THEN** die Technik sieht die angefragten Fassungen nebeneinander mit demselben Originalabschnitt, ohne eine Sprache auszuwählen

### Requirement: OS-05 Recognisable translation session names
The host SHALL be able to provide an optional name for a new translation session. If the name is blank, the host SHALL use `Übersetzung-yyyy-mm-dd-hh-mm-ss` in the host's local time. The desktop archive SHALL retain new session names and display a name derived from the original creation time for older sessions without a stored name.

#### Scenario: The host starts without a selected session
- **WHEN** a recording or upload automatically creates a translation session
- **THEN** the generated name appears in the archive and remains available after restarting

#### Scenario: The host names a new translation session
- **WHEN** the host creates a session with a custom name
- **THEN** the host interface displays that name

### Requirement: OS-06 Translation comparison starts on request
The browser comparison SHALL send its text to Azure Translator and the configured language model only when the host submits the comparison. Browser live recordings SHALL continue to translate using audience demand.

#### Scenario: The comparison has selected languages when a recording starts
- **WHEN** the host starts a browser recording with the default comparison languages selected
- **THEN** the live room transcribes and only translates to languages requested by the audience

### Requirement: OS-07 Basic provider presets
The browser host settings SHALL offer an OpenAI preset with one API key and an Azure preset with a Speech endpoint, Speech key and Translator key. The saved choice SHALL set the default transcription, translation and server narration provider. The advanced settings SHALL retain the option to use provider choices from the environment and configure the Translator region.

#### Scenario: The host switches between presets
- **WHEN** the host saves one preset and later selects the other
- **THEN** each preset's stored credentials remain available and the new choice supplies the defaults for subsequent recordings

### Requirement: OS-08 Portables Sitzungsarchiv
Die authentifizierte Technikansicht SHALL eine pausierte Übersetzungssitzung als ZIP mit versionierter JSON-Datei (Metadaten, geordnete Transkripte und Übersetzungen), Originalton als MP3 und bereits gespeicherten Vorlesedateien als MP3 je Sprache exportieren. Die JSON-Datei SHALL die MP3-Bytebereiche den einzelnen Abschnitten zuordnen. Der Export MUST keine zusätzlichen Cloud-Anfragen auslösen und ohne FFmpeg oder andere zusätzlich installierte Programme funktionieren. Vorhandene MP3-Sprachausgaben SHALL ohne erneute Codierung übernommen werden. Der Import SHALL sowohl die bisherige Archivversion 1 als auch Version 2 lesen.

#### Scenario: Export in ein extern lesbares Archiv
- **WHEN** die Technik eine Sitzung mit Aufnahme, Übersetzungen und gespeicherten Vorlesedateien exportiert
- **THEN** die ZIP-Datei enthält `session.json`, `recording.mp3` (falls Originalton vorhanden) und `tts/<Sprachcode>.mp3` je vorhandener Vorlesesprache
- **AND** die MP3-Dateien sind unabhängig von Kirche Live abspielbar

#### Scenario: Import einer Sitzung
- **WHEN** die Technik ein gültiges Kirche-Live-Archiv importiert
- **THEN** eine neue, pausierte Sitzung mit eigener ID wird gewählt; Texte, Sprachhistorie, Reihenfolge und abschnittsweise Wiedergabe bleiben erhalten
- **AND** bestehende Sitzungen bleiben unverändert und die importierte Sitzung kann fortgesetzt werden

#### Scenario: Ungültiges Archiv oder aktive Aufnahme
- **WHEN** das Archiv beschädigt, zu gross (über 256 MiB) oder nicht unterstützt ist, oder eine Aufnahme läuft
- **THEN** der Import wird abgelehnt, ohne eine unvollständige Sitzung anzulegen

Prüfnachweis: `test/service.test.js` (OS-08) prüft Authentifizierung, Export/Import/Re-Export ohne FFmpeg, beschädigte Archive und Fortsetzen. `test/mp3-encoder.test.js` prüft beide WAV-Abtastraten, MP3-Übernahme sowie Archivversion 1 und 2; `scripts/smoke-executable.js` prüft den MP3-Export mit der alleinstehenden EXE und isoliertem PATH auf Windows und Linux.
