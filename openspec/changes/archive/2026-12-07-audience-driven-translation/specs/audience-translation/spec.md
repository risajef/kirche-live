## ADDED Requirements

### Requirement: LT-01 Transkription unabhängig von der Nachfrage
Kirche Live SHALL jeden angenommenen Live-Audioabschnitt auch dann transkribieren und als Original veröffentlichen, wenn keine Zielsprache aktiv ist. Ohne aktive Zielsprache MUST der Server den Übersetzungsanbieter überspringen.

#### Scenario: Keine Nachfrage nach einer Zielsprache
- **WHEN** niemand eine Zielsprache angefordert hat und der Server einen Sprachabschnitt annimmt
- **THEN** der Server transkribiert und veröffentlicht das Original ohne Übersetzungsanfrage

### Requirement: LT-02 Sprachwahl ab dem nächsten Abschnitt
Gäste SHALL in der Web-Publikumsansicht jede von der App unterstützte Sprache wählen können. Der Server MUST eine neu gewählte Zielsprache ab dem nächsten nach der Wahl angenommenen Live-Audioabschnitt berücksichtigen. Pro Abschnitt und Zielsprache MUST die Übersetzung für alle Gäste gemeinsam erzeugt werden.

#### Scenario: Neue Sprache während eines Abschnitts
- **WHEN** ein Gast eine Zielsprache anfordert, während ein Abschnitt bereits verarbeitet wird
- **THEN** die neue Zielsprache wird frühestens für den nächsten angenommenen Abschnitt übersetzt

#### Scenario: Mehrere Gäste wählen dieselbe Sprache
- **WHEN** mindestens zwei Gäste dieselbe Zielsprache aktiv halten
- **THEN** der Server fordert einmal die Übersetzung pro Abschnitt und Sprache an und stellt sie allen Interessierten bereit

### Requirement: LT-03 Anwesenheit auf Zeit
Die Publikumsansicht SHALL eine gewählte Zielsprache regelmässig per Ping aktiv halten. Der Server MUST die Nachfrage des einzelnen Gasts nach spätestens 30 Sekunden ohne Ping beenden. Ein bestätigter Wechsel oder ein bestätigtes Verlassen MUST dessen bisherige Nachfrage sofort beenden. Bereits eingereichte Übersetzungsanfragen dürfen fertig werden.

#### Scenario: Ein Gast geht und ein weiterer liest mit
- **WHEN** ein Gast die Sprache verlässt und ein weiterer Gast diese Sprache aktiv hält
- **THEN** der Server übersetzt weitere Abschnitte für diese Sprache

#### Scenario: Letzter Gast sendet keinen weiteren Ping
- **WHEN** die letzte Nachfrage für eine Sprache abläuft
- **THEN** der Server fordert keine weitere Übersetzung für diese Sprache an und transkribiert weiter

### Requirement: LT-04 Dateiübersetzung auf Wunsch der Technik
Die Technikansicht SHALL hochgeladene Dateien weiterhin in die vor dem Upload gewählten Zielsprachen übersetzen können, wenn keine Gäste zuhören.

#### Scenario: Upload ohne Publikum
- **WHEN** die Technik eine Datei mit gewählten Zielsprachen hochlädt
- **THEN** die Technikansicht zeigt die Übersetzungen in diesen Sprachen
