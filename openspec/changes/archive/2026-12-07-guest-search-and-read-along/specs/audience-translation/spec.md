## ADDED Requirements

### Requirement: LT-05 Vorlesen ab einem Untertitel
In der Publikumsansicht SHALL die Auswahl eines übersetzten Untertitels das Vorlesen bei diesem Abschnitt starten. Danach SHALL die App die folgenden verfügbaren Untertitel derselben Sprache in Reihenfolge vorlesen und auf neue Abschnitte warten.

#### Scenario: Gast steigt bei einem älteren Abschnitt ein
- **WHEN** der Gast auf einen übersetzten Abschnitt klickt
- **THEN** die Wiedergabe beginnt dort, überspringt davor liegende Abschnitte und fährt mit den darauffolgenden Übersetzungen fort

#### Scenario: Gast springt oder schaltet aus
- **WHEN** der Gast einen anderen Untertitel anklickt oder das Vorlesen ausschaltet
- **THEN** die bisherige Wiedergabe und ihr laufender Abruf werden abgebrochen

## MODIFIED Requirements

### Requirement: LT-02 Sprachwahl ab dem nächsten Abschnitt
Gäste SHALL in der Web-Publikumsansicht aus mindestens 100 Zielsprachen wählen können, wenn ein normaler Live-Webraum ausgewählt ist. Das Eingabefeld SHALL deutsche Namen, Eigenbezeichnungen und Sprachcodes finden. Eine exakte oder eindeutig passende Eingabe SHALL nach kurzer Tipp-Pause automatisch die Zielsprache aktivieren. Der Server MUST eine neu gewählte Zielsprache ab dem nächsten nach der Wahl angenommenen Live-Audioabschnitt berücksichtigen. Pro Abschnitt und Zielsprache MUST die Übersetzung für alle Gäste gemeinsam erzeugt werden.

#### Scenario: Neue Sprache während eines Abschnitts
- **WHEN** ein Gast eine Zielsprache anfordert, während ein Abschnitt bereits verarbeitet wird
- **THEN** die neue Zielsprache wird frühestens für den nächsten angenommenen Abschnitt übersetzt

#### Scenario: Mehrere Gäste wählen dieselbe Sprache
- **WHEN** mindestens zwei Gäste dieselbe Zielsprache aktiv halten
- **THEN** der Server fordert einmal die Übersetzung pro Abschnitt und Sprache an und stellt sie allen Interessierten bereit

#### Scenario: Gast findet eine Sprache im Katalog
- **WHEN** ein Gast nach dem deutschen Namen, dem Namen in der Zielsprache oder dem Sprachcode sucht
- **THEN** eine eindeutige Sprache wird direkt gewählt
- **AND** bei mehrdeutiger Eingabe ändert sich die aktive Sprache nicht
