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
