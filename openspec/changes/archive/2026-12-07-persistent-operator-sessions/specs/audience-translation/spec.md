## MODIFIED Requirements

### Requirement: LT-04 Web-Datei-Upload folgt der Sprachnachfrage
Ein Datei-Upload der Web-Technikansicht SHALL an die gewählte Sitzung angehängt werden. Die Übersetzung SHALL dieselben Sprachanfragen wie eine Mikrofonaufnahme verwenden. Bestehende API-Aufrufer können weiterhin feste Zielsprachen angeben.

#### Scenario: Web-Upload ohne Publikum
- **WHEN** die Technik eine Datei hochlädt und keine Zielsprache angefragt ist
- **THEN** die App speichert die Audioabschnitte und transkribiert sie im Original

#### Scenario: Web-Upload mit Publikum
- **WHEN** eine Zielsprache während des Uploads nachgefragt wird
- **THEN** neue Abschnitte werden auch in diese Sprache übersetzt

#### Scenario: Upload ohne Publikum
- **WHEN** ein bestehender API-Aufrufer einen Datei-Raum mit festen Zielsprachen anlegt und Abschnitte hochlädt
- **THEN** die API liefert die Übersetzungen in diesen Sprachen auch ohne Publikumsanfragen

## RENAMED Requirements

- FROM: `### Requirement: LT-04 Dateiübersetzung auf Wunsch der Technik`
- TO: `### Requirement: LT-04 Web-Datei-Upload folgt der Sprachnachfrage`
