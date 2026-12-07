## MODIFIED Requirements

### Requirement: LT-02 Sprachwahl ab dem nächsten Abschnitt
Gäste SHALL in der Web-Publikumsansicht aus mindestens 100 Zielsprachen wählen können, wenn ein normaler Live-Webraum ausgewählt ist. Die Suche SHALL deutsche Namen, Eigenbezeichnungen und Sprachcodes finden. Der Server MUST eine neu gewählte Zielsprache ab dem nächsten nach der Wahl angenommenen Live-Audioabschnitt berücksichtigen. Pro Abschnitt und Zielsprache MUST die Übersetzung für alle Gäste gemeinsam erzeugt werden.

#### Scenario: Neue Sprache während eines Abschnitts
- **WHEN** ein Gast eine Zielsprache anfordert, während ein Abschnitt bereits verarbeitet wird
- **THEN** die neue Zielsprache wird frühestens für den nächsten angenommenen Abschnitt übersetzt

#### Scenario: Mehrere Gäste wählen dieselbe Sprache
- **WHEN** mindestens zwei Gäste dieselbe Zielsprache aktiv halten
- **THEN** der Server fordert einmal die Übersetzung pro Abschnitt und Sprache an und stellt sie allen Interessierten bereit

#### Scenario: Gast findet eine Sprache im Katalog
- **WHEN** ein Gast nach dem deutschen Namen, dem Namen in der Zielsprache oder dem Sprachcode sucht
- **THEN** das Sprachauswahlfeld zeigt die passenden Einträge
- **AND** das Filtern löst keine Übersetzung aus
