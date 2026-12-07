## Context

Sitzungen verwenden den bestehenden Nachfrage-Mechanismus pro Raum und Sprache. Der bisherige Katalog wurde sowohl zur Spracherkennung als auch zur Übersetzung verwendet.

## Decisions

- Der mitgelieferte Zielsprachenkatalog basiert auf dem Azure-Translator-v3-Katalog vom 7. Dezember 2026. Die Spracherkennung behält ihre bisher konfigurierbaren Ausgangssprachen.
- Die Suche filtert das Sprachmenü, ohne die aktuelle Auswahl zu ändern oder eine Anfrage auszulösen. Erst die Wahl aktiviert eine Sprache.
- Die Technikansicht führt je Abschnitt die angefragten Zielsprachen und deren Ergebnis auf. Bestehende Aufnahmen behalten ihre gespeicherten Sprachfassungen.
- Bei vielen gleichzeitig angefragten Sprachen können Azure und das LLM Anfragen auf mehrere Gruppen verteilen. Die Gruppen enthalten ausschliesslich nachgefragte Ziele.
- Die App übernimmt DM Sans, die rote Akzentfarbe und die hellen Flächen der Referenz. Die gebündelten Schriftdateien werden lokal geladen.
