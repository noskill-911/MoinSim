# MoinSim · Projektcheck vom 15. Dezember 2026

**Ergebnis.** Die größten Risiken für den Unterricht lagen an zwei Stellen. Beim Wechsel zwischen Mobilfunk und WLAN konnte eine unbestätigte Sichtung verloren gehen. Beim Bearbeiten einer Lage konnten Zusatzbilder und die daran gebundene Freigabe von Personen entfallen. Beide Fehler lassen sich mit gezielten Tests nachstellen.

Der Check umfasste den Einstieg, die Live- und Teamansicht, Patientenrollen, Beobachtung und Auswertung, den Szenarioeditor, das B3-Selbsttraining einschließlich Vorschau, die Lehrgangsverwaltung und den zentralen Lagenbestand. Die Prüfung deckt Softwareverhalten ab. Die fachliche Eindeutigkeit der Lagen ist Teil der Unterrichtsabnahme.

## Priorisierung und Umsetzung

| Reihenfolge | Priorität | Auswirkung und Änderung | Abnahme |
| --- | --- | --- | --- |
| 1 · Live-Training | Hoch | Nach einer abgebrochenen Antwort bleibt die Sichtung mit derselben Ereigniskennung wiederholbar. Ein bestätigter Zeitstempel löst den widersprüchlichen Warnhinweis auf. Die Teamansicht ruft nach vorübergehenden Fehlern den Stand mit wachsenden Abständen erneut ab. | Eine abgebrochene und eine unvollständige Antwort erzeugen beim Wiederholen dieselbe Kennung. Nach einer Zugriffsverweigerung oder dem Schließen des Dialogs endet der Abruf. Änderungen werden nie automatisch erneut gesendet. |
| 2 · B3-Redaktion | Hoch | Bei Freigabe und Wiederherstellung bleiben die Bilder der jeweiligen Version zugeordnet. Geänderte Bezugsbilder und Fragen müssen geprüft werden. | In der Testkopie bleiben Anfahrt und verzögerte Personenfreigabe nach einer Titeländerung erhalten. Abbruch, Entwurf, Freigabe, Entfernen und Wiederherstellen sind getrennt geprüft. |
| 3 · Lehrgang und QR | Mittel | Ein ungültiger Zugang konnte nach dem QR-Scan in einer Schleife enden. Bei bestätigter Anlage und fehlgeschlagener Listenabfrage konnte derselbe Lehrgang ein zweites Mal angelegt werden. | Nur den betreffenden ungültigen Link entfernen. Kein Platz ohne Aktivierung. Ein erneuter Versuch im selben Formular verwendet dieselbe Kennung. Nach bestätigter Anlage lässt sich der QR-Code durch erneutes Lesen laden. |
| 4 · Szenarioeditor | Mittel | Der Editor warnt vor Verlust beim Verlassen, Entfernen, Importieren und Überschreiben einer neueren Kopie aus einem zweiten Tab. **Entwurf prüfen** führt zur betroffenen Person und Eingabe. | Zwei Tabs bearbeiten einen Entwurf. Die zweite Fassung lässt sich separat exportieren. Ungültige Vitalwerte führen zum passenden Feld und Zeitpunkt. |
| 5 · Wiederholbare Prüfung | Mittel | Gemeinsamer Teststart und eine lesende Bestandsprüfung erleichtern die Freigabe nach Änderungen. | Syntax, lokale Verweise, Browserabläufe und Modulprüfungen laufen gemeinsam. Der Bestandscheck gibt nur Lagennummern, Fassungen und Fehlerarten aus. |

## Freigabe prüfen

1. Im Projektverzeichnis mit Node.js und Playwright `node tests/run.cjs` ausführen. Für einen installierten Chrome-Browser bei Bedarf `CHROME_PATH` auf die ausführbare Datei setzen. Einzelne Prüfungen lassen sich mit `node tests/run.cjs training_modes team_recovery` auswählen.
2. Auf einer bestehenden Installation mit Stand 011 vor dem neuen Frontend [Migration 012](../db/012_b3_phase_revisions.sql) und anschließend [013](../db/013_b3_course_request.sql) anwenden. Die bestehende zentrale Instanz ist aktualisiert. Die Migrationen ergänzen die Bildübernahme und eine eindeutige Anfragekennung für neue Lehrgänge. Vorhandene Lagen und eingeschriebene Personen bleiben erhalten.
3. [Bestandsprüfung](../tests/b3_catalog.sql) lesend ausführen. Keine Ergebniszeilen bedeutet, dass die geprüften Zuordnungen und Dateigrößen konsistent sind. Bei einem Treffer die genannte Fassung in der Vorschau prüfen. Neue Lagen mit regulärer Anfahrt benötigen eine Zuordnung für den Mannschaftsraum.
4. Die SQL-Tests in `tests/` mit explizitem `begin` und `rollback` jeweils vollständig ausführen. Die Versionsprüfungen benötigen eine freie Lagennummer zwischen 11 und 19. Die Prüfung der Phasenbilder setzt den aktuellen Aufbau der Lage 06 voraus.
5. Die Live-Seite nach Veröffentlichung neu öffnen. Einen bereits laufenden Durchlauf vorher beenden, falls eigene Reflexionsnotizen noch gesichert werden müssen.

## Was noch praktisch zu prüfen ist

- **Vor dem nächsten Unterricht** mit zwei echten Smartphones dieselbe Station öffnen, zwischen WLAN und Mobilfunk wechseln, anschließend die mündliche Entscheidung, den bestätigten Zeitstempel und den Bericht vergleichen. Auch Pause, Fortsetzung, neuer Durchlauf und zurückgezogener Teamzugriff gehören dazu.
- **Im Lehrsaal** die Detailbilder 1.3, 2.3 und 3.3 aus der letzten Reihe beurteilen. In Lage 06 ohne Hilfestellung prüfen, wann der Radfahrer erkennbar wird. In Lage 10 das zeitgerechte Eintreffen von Rettungsdienst und C-Dienst besprechen. Stationskarten aus dem Ausdruck scannen.
- **Vor einer größeren Erweiterung** die fachliche Abdeckung von Fahrzeug- und Zugführung mit zwei Lehrkräften abgleichen. Für neue Lagen fehlende Lernziele priorisieren. Die bestehenden Taktiklagen behalten ihre kurze Form.
- **Betrieb** nach verloren gegangener Bestätigung die Anlage im selben Formular wiederholen. Nach dem Schließen oder Neuladen zuerst in der Lehrgangsliste nachsehen. Wiederherstellung von Datenbank und geschützten Medien in einer separaten Testumgebung erproben. Das öffentliche Repository enthält die Anwendung, die geschützten Inhalte liegen separat.
