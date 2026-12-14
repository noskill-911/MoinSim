# MoinSim

Modulare Onlineplattform für interaktive Notfallübungen. Mit der Patientensimulation trainieren Feuerwehr und Rettungsdienst die Erkundung, Sichtung und Erstversorgung.

## Nutzung

- [MoinSim-Startseite](https://noskill-911.github.io/MoinSim/)
- [Live-Training für Ausbilder](https://noskill-911.github.io/MoinSim/trainer.html?bereich=live)
- [Selbsttraining für Ausbilder](https://noskill-911.github.io/MoinSim/trainer.html?bereich=selbsttraining)
- [Selbsttraining für Teilnehmende](https://noskill-911.github.io/MoinSim/b3.html)

## Orientierung für Ausbilder

Nach der Anmeldung kannst du oben zwischen **Live-Training** und **Selbsttraining** wechseln. Die Auswahl bleibt beim Wechsel im selben Tab erhalten. Eine laufende Übung läuft weiter.

- **Live-Training** öffnet die Übungsliste. Wähle **Neue Übung**, **Konfigurieren** oder **Live öffnen**. Den Beobachtungsbogen findest du in der Live-Übung.
- Unter **Selbsttraining → Lagen & Vorschau** findest du die B3-Lagen nach Nummer, Titel oder Bereich. Unter **Lehrgänge & QR** richtest du Zugänge ein. [Anleitung für B3](docs/b3.md)

## Live-Training

Ausbilder legen eine Übung an und zeigen beim Briefing den Übungs-QR. Die
Teilnehmenden speichern damit den Zugang im Browser und können die Seite
schließen. Während der Übung suchen sie die Patienten und öffnen jeweils
den Stations-QR vor Ort im selben Browser. Stations-QRs sind in der Live-Übersicht der
Ausbilder unter **Patient im Detail** zu finden.

Unter **Patientenübersicht → QR-Druckliste (A4)** lassen sich die
Stations-QRs der gewählten Übung fahrzeugweise mit einem oder zwei Codes
pro Seite drucken. Die Karten zeigen den Ausgangszustand und die Patientenaussage, die Buskarten auch den Auffindeort. Im Patienten-Detail lässt sich eine einzelne Karte drucken. Über den Übungs-QR-Dialog kann die gesamte Übung mit allen Patientenkarten gedruckt werden. Im Druckdialog
kann die Liste auch als PDF gespeichert werden.
Der erste gültige Patientenaufruf startet den Patienten geräteübergreifend. Beim erneuten Öffnen läuft derselbe Verlauf weiter.
Die simulierte Vorsichtung erscheint ab 10 Sekunden (SK III, grün),
20 Sekunden (SK II, gelb) oder 35 Sekunden (SK I, rot) gemeinsamer Patientenzeit.
Für die Vorsichtung sehen Teilnehmende die Patientenaussage und die Sichtung. Sobald der Trupp die medizinische Erstversorgung bestätigt, öffnen sich Monitor und xABCDE-Befund für diesen Patienten auf allen Geräten. Die Messzeit läuft ab dieser Bestätigung. Puls und SpO₂ erscheinen nach 25 Sekunden, Atemfrequenz nach 40 Sekunden, GCS nach 45 Sekunden, Blutdruck nach 70 Sekunden und die EKG-Kurve nach 90 Sekunden. Die zugehörigen Zahlen erscheinen auch im xABCDE-Befund erst mit der jeweiligen Messung. Der Blutdruck bleibt bis zur nächsten abgeschlossenen Messung
stehen. Der Fahrer hat ein 3-Minuten-Intervall, der Beifahrer ein 5-Minuten-Intervall.
Der Monitor zeigt die Uhrzeit der letzten und der vorherigen Messung sowie
die geplante Uhrzeit des nächsten Messwerts in der Zeitzone Europe/Berlin.
Bei einer Pause ruht die Messplanung. Die Uhr am EKG zeigt die laufende
Berliner Ortszeit. Die zweite Uhr am Monitor zählt die gemeinsame
Patientenzeit ab dem ersten gültigen Patientenaufruf. Die Freigabezeiten
bilden einen Übungsablauf ab.

Die Ausbilderansicht erlaubt Pausieren, Fortsetzen und das Zurücksetzen eines
Patienten oder der ganzen Übung. Die Übersicht zeigt alle Patienten der
gewählten Übung. **Übung beenden** deaktiviert die QR-Zugänge. In der
Übungsübersicht lassen sich aktive und inaktive Übungen sowie Vorlagen
auswählen. Im **Beobachtungsbogen Zugführung** halten Ausbilder Erkundungsaufträge, Fahrzeugzuordnungen und Maßnahmen je Einsatzabschnitt fest. Über **Team einteilen** können weitere Ausbilder die Beobachtung oder die Patientensteuerung übernehmen und Gäste den Patientenstand mitlesen.
**Auswertung** verbindet Beobachtungsbogen, Sichtung und Patientenzeiten in einem Durchlaufbericht mit Druckansicht und CSV-Export.
**Neuen Durchlauf starten** und der automatische Tageswechsel sichern den bisherigen Bericht. Besetzung und QR-Codes bleiben erhalten.
Inaktive Übungen können erneut aktiviert oder gelöscht werden.
Ein aktiver Zugang gilt 24 Stunden.

Eigene Szenarien im Szenarioeditor bearbeiten und als Entwurf speichern.
In der Ausbilderansicht **Eigenes Szenario als Übung starten** öffnen und
den gespeicherten Entwurf verwenden oder eine exportierte JSON-Datei
hochladen. Die Live-Übung erhält eine eigene Kopie des Entwurfs.

Die Verläufe dienen der Ausbildung. Sie sind didaktische Beispiele und kein
validiertes medizinisches Verfahren. Keine personenbezogenen Daten verwenden.

Die [Dokumentation zur Synchronisierung](docs/synchronisierung.md) beschreibt
Einrichtung und Berechtigungen.

## Wartung und Tests

Der [Projektcheck mit Prioritäten und Abnahme](docs/projektcheck.md) beschreibt die fünf Verbesserungen und die nächsten Praxistests. Mit Node.js, Playwright und Chromium im Projektverzeichnis startet `node tests/run.cjs` die lokale Prüfung. Diese verwendet simulierte Serverantworten und benötigt kein Konto.

## Lizenz

Apache-2.0. Der lokal eingebundene [QR-Generator](vendor/qrcode-generator-LICENSE.txt) steht unter MIT.
