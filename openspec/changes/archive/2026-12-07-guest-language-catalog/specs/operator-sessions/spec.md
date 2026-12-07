## MODIFIED Requirements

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

### Requirement: OS-04 Sprachnachfrage im Überblick
Die Technikansicht SHALL die derzeit nachgefragten und alle bereits nachgefragten Zielsprachen einer Sitzung anzeigen. Für jeden Abschnitt SHALL sie alle angefragten Zielsprachen mit ihren Übersetzungen neben dem Original anzeigen. Die Technikansicht MUST die Sprachwahl des Publikums nicht durch einen eigenen Übersetzungswähler einschränken.

#### Scenario: Der letzte Gast einer Sprache geht
- **WHEN** ihre letzte Nachfrage ausläuft oder freigegeben wird
- **THEN** die Sprache verschwindet aus der aktuellen Liste und bleibt im Sitzungsverlauf

#### Scenario: Gäste wählen unterschiedliche Zielsprachen
- **WHEN** Gäste für einen Abschnitt unterschiedliche Sprachen anfordern
- **THEN** die Technik sieht die angefragten Fassungen nebeneinander mit demselben Originalabschnitt, ohne eine Sprache auszuwählen
