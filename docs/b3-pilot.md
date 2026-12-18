# B3 · Ausbildertest zur Lageentwicklung

Der Test ist über [b3-pilot.html](../b3-pilot.html) erreichbar. Zuerst im selben Browser in der [Ausbilderansicht](../trainer.html?bereich=selbsttraining) anmelden. Dann die Pilotseite öffnen und eine Lage wählen. Über „Lagenauswahl“ oder Neuladen beginnt ein neuer Probelauf. Notizen bei Bedarf vorab mit der Nachbesprechung exportieren.

## Lage 10 · Zugang für den Rettungsdienst

1. Im ersten Durchlauf weder den Rettungsweg freihalten noch nachrückende Kräfte einweisen lassen. Bei der Patientenübergabe wartet die Besatzung. Den Zugang mündlich beschreiben und mit „Zugang persönlich beschrieben“ bestätigen. Es gibt keine Spracherkennung.
2. Im zweiten Durchlauf frühzeitig „Nachrückende Kräfte einweisen“ oder „Rettungsweg freihalten“ beauftragen. Sobald die Durchführung gemeldet ist, kann die Übergabe ohne persönliche Einweisung starten. Das gilt auch, wenn die Meldung erst nach dem Eintreffen kommt.
3. In der Nachbesprechung den Weg zum Patienten mit dem Rücktransport vergleichen. Eine Einweisung allein hält den Weg noch nicht frei.

## Lage 12 · Flüssigkeit auf der Fahrbahn

Die Übungsuhr zählt ab Abschluss der ersten Befehlsgebung. Die Zeitpunkte sind Annahmen für diese Übung und keine Einsatzfristen.

| Versuch | Erwartete Rückmeldung |
| --- | --- |
| Keine Gegenmaßnahme | Nach 30 simulierten Sekunden breitet sich die Spur aus. Nach 60 Sekunden wird ein Eintrag gemeldet. |
| Einlauf rechtzeitig geschützt | Die Flüssigkeit sammelt sich weiter auf der Fahrbahn. |
| Betriebsstoffe rechtzeitig gesichert | Die Ausbreitung ist gestoppt. |
| Maßnahme erst nach gemeldetem Eintrag abgeschlossen | Der weitere Eintrag stoppt. Der frühere Eintrag bleibt in der Chronik und in der Übergabefrage erhalten. |

Entscheidend ist die Rückmeldung über die Durchführung. Ein bloßer Auftrag, ein abgebrochener Auftrag oder Freitext genügt nicht. Bei zeitgleicher Rückmeldung wird zuerst die Maßnahme berücksichtigt. Die Wirkungskontrolle bleibt eine eigene Führungsaufgabe. Beim Zeitsprung hält die Übung an der nächsten Meldung.

## Abgrenzung und Prüfung

- Der reguläre Einstieg und die Lehrgangslinks laden keine Pilotskripte. Die Pilotseite akzeptiert ausschließlich die Vorschau von Lage 10 (Version 4) und Lage 12 (Version 2). Bei einem Versionswechsel müssen Zustände, Auftragskennungen und Meldungen erneut geprüft werden.
- Die Seite verwendet die bestehende Ausbilderberechtigung und beschränkt die Anfragen auf `read`, `asset` und `person`. Sie aktiviert keinen Lehrgangsplatz und schreibt keinen Lernstand. Fristen und Zugänge werden über die reguläre Lehrgangsverwaltung verwaltet.
- Patientensimulation, Zeit bis zur medizinischen Erstversorgung und Freigabe der Trupps nach Übergabe bleiben unverändert.
- Im Projektverzeichnis mit Node.js und Playwright Chromium `node tests/run.cjs b3_pilot` ausführen. Für einen lokal installierten Browser kann `CHROME_PATH` gesetzt werden. Der Test simuliert alle Anfragen. Er prüft unter anderem die Trennung von Vorschau und Lehrgang, bestehende Zugänge, den Versionswechsel, die Lageentwicklung und den Neustart. Die vollständige Testreihe läuft mit `node tests/run.cjs`.

