# Zentrale Synchronisierung

## Betrieb

1. In der Ausbilderansicht mit einem freigegebenen Ausbilderkonto anmelden.
   Unter **Ausbilderkonto beantragen** können neue Ausbilder ihre E-Mail-Adresse
   einreichen. Philipp öffnet nach der Anmeldung **Kontofreigaben**, gibt die
   Anfrage frei und sendet die vorbereitete Einladung aus seinem Gmail-Konto.
   Der Einladungslink ist einmalig verwendbar und 72 Stunden gültig. Der Empfänger
   setzt darüber sein Passwort und wird anschließend angemeldet. Die Anmeldung
   bleibt im selben Browserprofil bis zu 24 Stunden gültig. **Abmelden**
   beendet sie auch in weiteren Ausbilder-Tabs desselben Profils.
   Der **Ausbilder-QR** in der Kopfzeile öffnet die Anmeldeseite auf einem
   anderen Gerät. Dort meldet sich der Kollege mit seinem Ausbilderkonto an.
2. Unter **Übersicht → Neue Übung** einen Namen vergeben und eine leere
   Übung oder die Beispielübung anlegen. Eigene Szenarien lassen sich dort
   aus dem Szenarioeditor oder einer JSON-Datei starten. Über **Gespeicherte
   Vorlagen** lässt sich ein neuer Durchlauf aus einer Vorlage anlegen.
   Nach dem Anlegen öffnet sich die **Konfiguration** der ausgewählten
   Übung. Dort lassen sich Fahrzeuge, Patienten und Einsatzstellen ergänzen.
   Die Navigation wechselt zwischen **Übersicht**, **Konfiguration** und
   **Live-Übung**. Die **Übersicht** zeigt aktive und inaktive Übungen sowie Vorlagen
   mit Besetzung und Sichtungskategorien. Von dort lassen sich Übungen
   öffnen und vorkonfigurierte Vorlagen auswählen.
   Über **Teilen** kannst du einen Link für ein bestätigtes Ausbilderkonto
   erstellen. Der Empfänger öffnet ihn mit diesem Konto und sieht den
   Übungsstand im Lesemodus. Der Link lässt sich kopieren, über WhatsApp
   oder über das Teilen-Menü des Geräts weitergeben. Freigaben lassen sich
   im selben Dialog widerrufen. Ein neuer Link für dieselbe Adresse ersetzt
   den bisherigen.
   Über **Umbenennen** lässt sich der Name der aktiven Übung ändern.
   In **Live-Übung** öffnet **Übungs-QR** den Code fürs Briefing. Über **Übungs-QR drucken (A4)**
   lässt er sich als eigener Aushang mit Übungsname und QR-Code ausgeben.
   Teilnehmende scannen ihn einmal und
   können die Seite danach schließen. Während der Übung suchen sie die
   Patienten und öffnen die Stations-QRs im selben Browser. Der Beitritt
   speichert nur den Übungszugang.
   Ein separat kopierter Patientenlink gilt weiterhin nur für den jeweiligen
   Patienten dieser Übung und funktioniert auch ohne vorherigen Beitritt.
   Neu erzeugte Stations-QRs enthalten diesen eindeutigen Patientenzugang.
   Für ältere allgemeine Stations-QRs gilt der Übungsbeitritt im selben
   Browser. Wenn eine Station zu einer anderen Übung gehört, bleibt ein
   gültiger Übungszugang gespeichert. Bei einem abgelaufenen Stations-QR
   verweist die Patientenansicht auf den aktuellen QR vor Ort oder die Übungsleitung.
3. Beim ersten gültigen Aufruf setzt PostgreSQL die gemeinsame Startzeit. Geöffnete
   Patientenansichten fragen den Server im Vordergrund alle zwei Sekunden ab.
   Bei einer kurzen Unterbrechung bleibt der zuletzt empfangene Stand mit
   Uhrzeit sichtbar. Unter **Patient im Detail** können Ausbilder die
   **Schüler-Vorschau** öffnen und den angezeigten Stand lesen, ohne einen
   Patienten zu starten.
4. Beim Zurücksetzen bleibt der Zugangscode gültig. Bereits geöffnete Geräte
   zeigen „Wartet auf Start“. Ein erneuter Aufruf oder „Patient starten“ startet
   die neue Runde. Einzelreset und Übungsreset ändern den zentralen Zustand.
   **Neuen Durchlauf starten** sichert den bisherigen Bericht mit Sichtungsentscheidungen,
   Patientenzeitpunkten, Beobachtungsbogen und Zeitverlauf. Um **00:00 Uhr Hamburger Zeit**
   erfolgt der gleiche Wechsel für aktive Übungen automatisch. Die neue Gruppe beginnt
   mit leerem Bogen, leeren Patientenverläufen und neuer Zeitmessung. Besetzung,
   Einstellungen und QR-Codes bleiben mit ihrer bisherigen Gültigkeitsfrist erhalten.
   Beim Einzelreset wird nur der ausgewählte Patientenverlauf gelöscht. Der Zeitverlauf
   vermerkt den Einzelreset. Wenn die Zeiten erhalten bleiben sollen, vorher einen
   Bericht exportieren oder einen neuen Durchlauf starten.
5. Unter **Übung** stehen die Besetzungszahlen direkt in der Patientenübersicht.
   Die Tabelle zählt jede Person einmal nach ihrer aktuellen Soll-SK und dem
   jüngsten dokumentierten Schritt. Erstversorgung, Betreuung und die
   Feststellung von SK Schwarz sind getrennt erkennbar. Die Patientenliste ist immer
   nach Station gruppiert. Bei einem Pkw
   zeigt der Name den Sitzplatz, zum Beispiel **Pkw 1 – Fahrer**.
   Unter den Gruppen stehen die Fahrzeugbezeichnung oder der Gegenstand
   sowie, falls eingetragen, Lage oder Auffindeort.
   Die Übersicht zeigt den Status, die Zeit seit Patientenstart
   und bei gestarteten Patienten die aktuelle Sichtungskategorie im
   Übungsmodell. Über der Liste steht die Uhrzeit des letzten
   erfolgreichen Abrufs. Bei einer Unterbrechung bleiben die zuletzt
   geladenen Daten sichtbar und sind als veraltet gekennzeichnet.
   Im Patientendetail stehen die aktuelle Soll-SK, die letzte SK-Wahl des Trupps
   und der Stand der Versorgung. Bei eigener Sichtung bleibt eine ausstehende
   Wahl erkennbar. **Soll-SK ändern** öffnet die Auswahl für den Ausbilder.
   **Übernehmen** setzt die gewählte Kategorie für diese Person bis zum nächsten
   Wechsel oder Reset. **Automatischen Fallverlauf verwenden** stellt den für die
   aktuelle Patientenzeit vorgesehenen Zustand wieder her. Eine Änderung der
   Soll-SK behält die dokumentierte Wahl des Trupps bei. Die Patientenansicht
   gibt Monitor und xABCDE weiterhin erst nach bestätigter Erstversorgung frei.
   Im Detail lassen sich Befunde und Vitalwerte, das Zeitprotokoll sowie
   Stationsmaterial und Vorschau getrennt öffnen. In allen drei Ausbilderansichten
   ist **Aktive Übung** beim Öffnen eingeklappt. Der Übungsname und **Eintreffen erfassen**
   sind sofort sichtbar. Nach dem Erfassen erscheint anstelle der Schaltfläche die
   laufende Stoppuhr. Ein Klick auf den Namen öffnet Übungsauswahl,
   Übungs-QR und Ausbilderfreigabe.
   Unter **Übungszustand** schaltet **Übung deaktivieren** nach Bestätigung die Übung
   inaktiv und sperrt ihre QR-Zugänge. In der Übungsübersicht kann sie
   mit denselben QR-Codes wieder aktiviert werden. Laufende Patientenverläufe
   sind dabei pausiert und lassen sich gezielt fortsetzen.
   Ungespeicherte Stationsentwürfe bleiben im selben Browser erhalten und
   lassen sich nach der Reaktivierung in derselben Übung wiederherstellen.
   Bei inaktiven Übungen öffnet **Bericht ansehen** die Patientenstände und
   Sichtungszeiten im Lesemodus. Auf schmalen Geräten erscheinen die
   Patienten als Karten. Der CSV-Download steht oben im Bericht.
   **Übung löschen** steht bei den inaktiven Übungen zur Verfügung.
   **Eintreffen erfassen** startet die gemeinsame Stoppuhr. Die Übersicht
   zeigt je Patient die Zeit vom Eintreffen bis zur ersten erfassten
   Sichtung. In der Schüleransicht zählt die Auswahl der eigenen SK,
   unabhängig von der Wartezeit auf die Soll-SK. Ausbilder können eine
   Sichtung auch im Patientendetail erfassen. **Zeitmessung zurücksetzen**
   entfernt die Eintreffzeit als Referenz. Bereits erfasste Zeitpunkte
   bleiben erhalten und die Patientenverläufe laufen weiter.
   Nach Anzeige der Soll-SK dokumentieren Teilnehmende die zur Übungsrolle passende
   Maßnahme. Bei SK I, II und III öffnet die bestätigte medizinische Erstversorgung
   durch zwei Einsatzkräfte den xABCDE-Befund und den Monitor. Die Messungen beginnen
   für alle Geräte zum bestätigten Zeitpunkt und ruhen während einer Patientenpause. Bei SK B erfassen sie die Übernahme der Betreuung,
   bei SK Schwarz die Feststellung im Übungsmodell. Wechselt eine bereits
   versorgte Person von Rot auf Schwarz, sind beide Zeitpunkte im Bericht sichtbar.
   Die **QR-Druckliste (A4)** kann alle Karten, ein Fahrzeug oder eine
   einzelne Station ausgeben. Auf jeder Karte stehen Übungsname und Station.
   Der Button **Kompletten Übungssatz drucken (A4)** steht in der Konfiguration
   direkt bei der Besetzungsübersicht. Der Gesamtsatz beginnt mit der
   Ausbilderübersicht. Ihre Tabelle zeigt die
   Befreiungslage sowie den SK-Verlauf. Bei einem geplanten Wechsel stehen
   Ausgangs- und Zielkategorie mit Pfeil und Wechselzeit in derselben Spalte.
6. Die Übung ist auf 45 Minuten ausgelegt. Die Zeit zählt ab dem jeweiligen
   Patientenstart. Bei älteren 25-Minuten-Profilen gelten danach die letzten
   Basiswerte weiter. Die letzten Werte und die Fallinformationen bleiben
   nach Ablauf der Patientenzeit abrufbar, solange die Übung offen ist.
   Die Ausbildervorschau hat eine eigene Uhr bis Minute 45. Sie verändert
   den Live-Verlauf nicht.

### Beobachtungsbogen Zugführung

In der **Live-Übung** können Ausbilder zwischen den Patienten und dem Beobachtungsbogen wechseln. Der Bogen dokumentiert die Führungsentscheidungen einer Übung für die Nachbesprechung.

- **Erkundung:** In der Tabelle stehen Melder, HLF 1, Drehleiter und HLF 2. Über **GWR-2 dabei** kommt dessen Zeile hinzu. Rechts Pkw, Lkw, Bus, Einklemmung und Umfeld einzeln antippen. Die Auswahl ergibt sich aus der Übung. Jede Einheit kann mehrere Ziele übernehmen, auch gemeinsam mit anderen Einheiten. Durch Ziehen lässt sich ein ausgewähltes Ziel wechseln. **Frei** hebt die Zielauswahl der betreffenden Einheit auf. Unter **Auftragsliste und Freitext** lassen sich zusätzliche Aufträge erfassen und bestehende bearbeiten.
- **Abschnittsbildung:** Einen bis drei Einsatzabschnitte eintragen und nach der beobachteten Gliederung benennen. HLF 1, Drehleiter und HLF 2 lassen sich jeweils einem Abschnitt zuordnen oder wieder freigeben. Bei Bedarf kommt der GWR-2 hinzu. Der ELW dient als Führungsstelle.
- **Maßnahmen:** Jeder aktive Einsatzabschnitt hat eine eigene Spalte. Binden und Betreuen einzeln markieren. Medizinische Erstversorgungen und technische Rettungen mit **+** und **−** je Abschnitt zählen. Wegrollen und Wegrutschen sind getrennt erfasst. Zur technischen Rettung können Pneumatik und Hydraulik vermerkt werden.

Unter **Führung** kannst du Einsatzorte, Abschnittsleitungen und Patientenzahlen
ergänzen. Für Meldungen und Führungsaufgaben gibt es vier Beobachtungsstufen.
Eine leere Auswahl bedeutet, dass noch keine Beobachtung erfasst ist. Erneutes
Antippen hebt die Auswahl auf. Nachforderungen lassen sich einzeln zählen.
Für die Nachbesprechung stehen drei Leitfragen und drei Lernziele zur Verfügung.
Freitexte einzeln speichern und auf Funktionen oder Rufnamen beschränken.
**Rückgängig** nimmt die letzte gespeicherte Bogenänderung des gesamten Teams
zurück. Die Korrektur bleibt im Zeitverlauf erkennbar.

Auf breiten Geräten zeigt **Nebeneinander** Bogen und Patienten gleichzeitig.
Über **Soll-SK ändern** kann die Übungsleitung eine Reaktion auf die Versorgung
oder Rettung simulieren und den Anlass zum Wechsel dokumentieren.
Die Einträge im Beobachtungsbogen haben keine automatische medizinische Wirkung.

### Team und Auswertung

Unter **Live-Übung → Team einteilen** trägt die Übungsleitung bestätigte
Ausbilderkonten ein. Die Beteiligten öffnen **Übersicht → Teamübungen**.

| Rolle | Zugriff im Durchlauf |
| --- | --- |
| Beobachtung | Beobachtungsbogen einsehen und bearbeiten |
| Patientensteuerung | Patientenstand einsehen und Soll-SK ändern |
| Gast | Patientenstand lesen |

Der Zugang endet beim Entziehen, beim Durchlaufwechsel, beim Deaktivieren
oder mit Ablauf der Übung. Bei einer Reaktivierung das Team erneut einteilen.
Vorhandene Leselinks für den Patientenbericht werden separat verwaltet und
bleiben beim Durchlaufwechsel bestehen. Sie enthalten keinen Beobachtungsbogen.

**Live-Übung → Auswertung** zeigt der Übungsleitung den aktuellen Durchlauf
sowie die gesicherten Berichte. Bei inaktiven Übungen führt **Bericht ansehen →
Auswertung aller Durchläufe** zur Auswahl. **Drucken / PDF** öffnet den
Druckdialog. Dort kann der Bericht als PDF gespeichert werden. **CSV herunterladen**
exportiert den gewählten Durchlauf. Beide Schaltflächen laden den gewählten
Durchlauf vor der Ausgabe neu. Scheitert der Abruf, erneut aktualisieren.
Offene Eingaben für diesen Durchlauf führen zum Hinweis **Vorläufig** im
Bericht und in der CSV-Datei. Der Export enthält nur die gespeicherten Angaben.
Die Prüfung berücksichtigt den aktuellen Tab und bei Unterstützung der Web Locks
API weitere aktive Tabs derselben Anmeldung im selben Browserprofil. Fremde
Geräte und andere Teammitglieder können eigene, noch offene Entwürfe haben.
Vor der gemeinsamen Auswertung deshalb den Speicherstand im Team klären.

Die Zeitleiste ordnet Patientenereignisse und Beobachtungen nach Zeitpunkt.
Ohne Eintreffzeit erscheinen Ortszeiten.
Die Soll-SK bezieht sich bei jeder Entscheidung auf den Zeitpunkt der Auswahl.
Für frühere Bogeneinträge ohne Zeitstempel wird keine Uhrzeit nachträglich erfunden.
**Übung löschen** entfernt auch alle zugehörigen Durchläufe und Berichte.

### Verbindungsabbruch

Im geöffneten Bogen der Übungsleitung lassen sich bei erkannter Netzunterbrechung
Maßnahmen, Abschnitts- und Fahrzeugzuordnungen und Führungsbeobachtungen vormerken.
Die Einträge liegen nur im geöffneten Tab. Bis zum Abgleich angemeldet bleiben,
die Seite weder neu laden noch schließen. Nach Wiederverbindung den Speicherstatus
prüfen und gegebenenfalls **Jetzt abgleichen** wählen. Bei Konflikten bleibt
der Abgleich stehen. Erkundung, Rückgängig, Teamzugriff und Patientensteuerung
benötigen eine Verbindung.

**Offene Eingaben im Live-Training** zeigt Entwürfe und vorgemerkte Änderungen
aller Übungen dieses Tabs. **Zum Bogen** öffnet die zugehörige Übung.
Mit **Als Text sichern** lässt sich eine unbestätigte lokale Kopie der eigenen
Angaben herunterladen. Diese Datei dient zum Nachlesen. Sie wird nicht
automatisch importiert. Bei einem Durchlaufwechsel bleiben alte offene Angaben
separat. Vor Abmelden, Neustart oder Deaktivieren die Übersicht prüfen.
Ein abgelaufener Zugang, das Schließen des Tabs oder Neuladen kann ungesicherte
Änderungen löschen. Eine Warnung vor dem Schließen ist browserabhängig.

Neue Beobachtungen verwenden die Gerätezeit beim Auslösen der Änderung.
Bei Textfeldern ist dies die Bestätigung über **Speichern**. Die Serverzeit
bleibt zusätzlich erhalten. Beim späteren Abgleich steht im Bericht
**nachträglich synchronisiert**. Vor dem Beginn des Durchlaufs oder mehr als
fünf Sekunden in der Zukunft liegende Zeitangaben werden markiert und durch
die Speicherzeit ersetzt. Geringe Abweichungen in die Zukunft sind auf den
Speicherzeitpunkt begrenzt. Ältere Einträge behalten ihre bisherige Zeit.
Die Erfassungszeit belegt keine mündliche Auftragserteilung.

Für die technische Prüfung mit simulierten Daten dient `node tests/live_stability.cjs`
mit Playwright und Chromium, bei Bedarf mit der Umgebungsvariable `CHROME_PATH`.
Der Datenbanktest `supabase/tests/observation_times.sql` endet mit Rollback.

### Trainingsmodus für die Sichtung

Die Übungsleitung wählt den Modus in der **Konfiguration** vor dem ersten
Patientenkontakt. Die Live-Übung zeigt den Modus und den aktuellen Durchlauf.
Bestehende Übungen und gespeicherte Vorlagen behalten ihre Einstellung.

- **Demonstration** zeigt die automatische Soll-Sichtung nach der vorgesehenen Wartezeit.
- **Lernmodus** lässt die Teilnehmenden zuerst selbst sichten. Nach vier Sekunden erscheint die aktuelle Soll-Sichtung. Die Folgeaktion richtet sich nach dem aufgelösten Modell. Eine neue Auswahl startet die Wartezeit erneut.
- **Überprüfungsmodus** hält die Soll-Sichtung bis zur Nachbesprechung zurück. Rot, Gelb oder Grün führen zur medizinischen Erstversorgung, Betroffen zu Binden und Betreuen, Nicht betroffen oder Schwarz zum Gesprächsende. „Nicht betroffen“ ist in allen Modi eine eigene Soll-Rolle. Sie eignet sich etwa für anwesende Ersthelfende ohne eigenen Unterstützungsbedarf. Im Szenarioeditor, in der manuellen Steuerung und auf frei zugänglichen Plätzen in Pkw und Lkw steht sie zur Auswahl. Für diese Rolle erscheinen weder Monitor noch XABCDE. In der Demonstration und im Lernmodus wird das Gesprächsende separat von einer Feststellung der SK Schwarz erfasst.

Im Überprüfungsmodus wird jede Auswahl mit der zu diesem Zeitpunkt geltenden
Soll-Sichtung festgehalten. Bei einer Korrektur ist die Folgeaktion erneut
zu bestätigen. Das Gerät erhält die Befunde dieser Entscheidung erst nach der
Bestätigung. Eine Auswahl verändert den gemeinsamen Patientenzustand nicht.

**Live-Übung → Auflösung freigeben** beendet die Eingabe für den ganzen
Durchlauf. Die Übung bleibt geöffnet. Vorher die Zahl der gesichteten
Personen prüfen. Die Freigabe lässt sich erst durch einen neuen Durchlauf
zurücksetzen. Das Deaktivieren der Übung würde den Zugriff sperren.

Unter **Meine Sichtungen → Gesamtvergleich öffnen** zeigt jede geöffnete
Station die Entscheidungen aus diesem Browserprofil zum aktuellen Durchlauf.
Die Liste enthält frühere Auswahlen und die Soll-Sichtung zum jeweiligen Zeitpunkt.
Im Lernmodus gilt die kurze Wartezeit. Im Überprüfungsmodus ist die Freigabe
erforderlich. Hier steht auch die bestätigte Folgeaktion je Entscheidung.
Der Browser merkt sich pro Entscheidung eine zufällige Kennung und die
Station. Wer den Browser teilt, sieht die gemeinsame Historie. Ohne lokalen
Speicher ist der Rückblick auf diese Seite begrenzt. Nach einem Neustart
oder Tageswechsel lassen sich die bisherigen Entscheidungen nicht mehr abrufen.

Unter **Auswertung & Nachbesprechung → Zeitverlauf besprechen** führen
Leitfragen durch Erkundung, Führung, Maßnahmen und Sichtung. Der Filter
„Abweichungen“ vergleicht die jeweilige Auswahl mit dem damaligen Soll.
Die Filter betreffen nur die Ansicht. PDF und CSV umfassen alle Ereignisse.
Vor Freigabe, Neustart oder Deaktivierung weisen Hinweise auf offene
Einträge hin. Die Übungsleitung entscheidet über den Abschluss.

Die Reflexionsnotizen sind freiwillig und
bleiben nur bis zum Neuladen oder zur nächsten Sichtung auf der Seite.
Im Lernmodus erscheint die Reflexion nach der bestätigten Maßnahme.
Die Übungsleitung sieht die Entscheidungen und Folgeaktionen im Patientendetail
und in der Auswertung. Frühere Berichte enthalten nur die damals erfassten Daten.
Die Tests `supabase/tests/exam_mode.sql` und `tests/training_modes.cjs` prüfen
Serververhalten und Oberfläche getrennt.


## Medizinische Einordnung für Ausbilder

Die Übungszeit läuft pro Person ab dem Erstkontakt. Ein eingestellter SK-Wechsel
ist ein Ereignis im Drehbuch. Für die Nachbesprechung lohnt sich der Vergleich:
Welche sichtbaren Veränderungen hat der Trupp bemerkt und wann hat er erneut
gesichtet? Die Bestätigung einer Maßnahme dokumentiert den Zeitpunkt. Sie bildet
keine physiologische Wirkung der Versorgung ab.

- **Bewusstsein:** Den GCS-Gesamtwert zusammen mit Augenöffnung, Sprache und
  Motorik einordnen. Mehrere Kombinationen der drei Teilwerte können dieselbe
  Summe ergeben. Aus dem Blutdruck allein lässt sich kein GCS ableiten.
  [Glasgow Coma Scale – strukturierte Beurteilung](https://www.glasgowcomascale.org/what-is-gcs/)
- **Blutung:** Verletzungsmechanismus, Kreislauf, Bewusstsein und zeitliche
  Entwicklung gemeinsam beurteilen. Ein einzelner Puls- oder Blutdruckwert
  bestimmt weder Blutverlust noch Diagnose.
  [Europäische Leitlinie zur traumatischen Blutung, Empfehlung 5](https://doi.org/10.1186/s13054-023-04327-7)
- **Stumpfes Bauchtrauma:** Äußere Zeichen können anfangs fehlen. Der in der
  Übung gewählte Zeitpunkt der Verschlechterung ist ein didaktisches Beispiel.
  [WSES-Leitlinie zu stumpfen und penetrierenden Darmverletzungen](https://pmc.ncbi.nlm.nih.gov/articles/PMC8896237/)
- **Sichtung:** Die Soll-SK gehört zum Übungsfall. Bei blockiertem Zugang
  die tatsächlich beobachtete Gehfähigkeit gesondert besprechen.
  Für die Anwendung des Hamburger Verfahrens ist die örtlich freigegebene
  Fassung maßgeblich. Eine historische Checkliste ist in Anhang 10 einer
  Veröffentlichung der HAW Hamburg dokumentiert.
  [Hamburger Vorsichtungscheckliste von 2016, Anhang 10](https://reposit.haw-hamburg.de/bitstream/20.500.12738/9048/1/Bamberger_geschwaerzt.pdf#page=76)

## Eigene Szenarien

Unter **Übersicht → Gespeicherte Vorlagen → Aus aktiver Übung als Vorlage speichern** kann
die aktive Zusammenstellung als benannte Vorlage gespeichert werden. Eine
Vorlage enthält die Besetzung, Patientenprofile und Sichtungseinstellung und bleibt für den
Ausbilder verfügbar. Ein Start aus der Vorlage legt einen eigenen
Durchlauf mit 24 Stunden Gültigkeit und frischen QR-Zugängen an.
Unter **Übersicht → Gespeicherte Vorlagen** bekommt der Durchlauf einen
eigenen Namen. Dort lässt sich auch eine bestehende Vorlage mit der
Besetzung der ausgewählten Übung aktualisieren.

Im Szenarioeditor Patienten, Texte, Gehfähigkeit und Vitalverläufe pflegen.
Für **SK B · Betroffene** und **SK Schwarz** kann die Kategorie fest
vorgegeben werden.
Danach den gespeicherten Entwurf oder eine exportierte JSON-Datei in der
Ausbilderansicht als Live-Übung starten. Unterstützt werden bis zu 30
Patienten. Unvollständige Entwürfe bleiben speicherbar. Die Prüfung vor dem
Start benennt fehlende oder ungültige Angaben. Ein Live-Durchlauf
verwendet eine eigene Kopie der Falldaten.

Teilnehmende scannen den Übungs-QR beim Briefing und nutzen später die
Stations-QRs vor Ort im selben Browser. Der Stations-QR
eines eigenen Falls gehört zu diesem Live-Durchlauf. Bei der Beispielübung
gelten weiterhin die vorhandenen Fahrer- und Beifahrer-QRs. Ausbildertexte
aus eigenen Szenarien sind nur in der Ausbilderansicht verfügbar.

## Busunfall buchen

In der Ausbilderansicht unter **Konfiguration → Busunfall** die Variante
mit 5 oder 10 Personen einschließlich Fahrer auswählen und zur ausgewählten
Übung hinzufügen. Für eine reine Busübung zuerst eine leere Übung anlegen.
Alle Businsassen einschließlich Fahrer sind frei zugänglich.
Jede Busvariante enthält eine unverletzte, betreuungsbedürftige Person.
Die Rolle erscheint als **SK B · Betroffene** und hat keine simulierte
Monitoranzeige. Die bestehenden Stationslinks einer laufenden Übung bleiben gültig.
Die Fallmodelle sind private Supabase-Vorlagen und werden bei der Buchung
in die Übung kopiert. Bei einer Neuinstallation werden die Vorlagen aus
dem Szenarioexport eingespielt. Die Ausbildervorschau zeigt die Lage und
die internen Hinweise des ausgewählten Patienten.

## Pkw mit Insassen

Unter **Übungselement Pkw mit Insassen** bis zu fünf Sitzplätze besetzen.
Verletzungsprofil und Befreiungslage werden je Person gewählt. Zur Auswahl
stehen **Frei zugänglich**, **Eingeschlossen** und **Eingeklemmt**.
Für eingeklemmte Personen wird zusätzlich die Klemmstelle gewählt.
Unter **Fahrzeug** kann z. B. „roter Volvo“ und unter **Lage** „Seitenlage“
eingetragen werden. **SK B · Betroffene**
und **SK Schwarz** sind auch als feste Profile wählbar. Die Profile
**SK III → SK II**, **SK II → SK I** und **SK I → SK Schwarz** wechseln
zur per Schieberegler gewählten Minute ab Patientenstart (Minute 1 bis 44). Voreingestellt
sind 12, 6 beziehungsweise 8 Minuten. Bei **SK III → SK II**
und **SK II → SK I** entwickelt sich der Verlauf bis Minute 45 weiter.
Die Standardstory berücksichtigt den Sitzplatz, die Befreiungslage und
den aktuellen Verletzungsverlauf. Bei einer Einklemmung oder einem
versperrten Ausstieg beschreibt sie die Behinderung vor Ort. Ein eigener
Text erscheint als Zusatz zur Patientenstory.
Die Simulationszeit hält bei einer Pause an. Beim Wechsel zu SK Schwarz endet
der Verlauf und der simulierte Monitor wird ausgeblendet. Puls und Atemfrequenz schwanken
leicht und für alle Geräte gleich über der Vitalwertkurve. Der Pkw kann als
eigene Übung starten oder zu einer laufenden Übung hinzugefügt werden.

Pkw werden innerhalb der Übung nummeriert. Personen erhalten je Pkw
fortlaufende Nummern. Beispiel **Pkw 02 · Patient 03 · hinten rechts**.
Den einzelnen QR-Code in der Ausbilderansicht am jeweiligen Platz auslegen.
Die Pkw-Personen erscheinen nicht in der Teilnehmerliste und lassen sich
nur mit ihrem eigenen Patienten-QR öffnen.

Unter **Konfiguration → Pkw mit Insassen → Pkw auswählen** lässt sich
ein gebuchter Pkw öffnen. Fahrzeuglage, Verletzungsprofile, Befreiungslage,
Wechselzeiten und eigene Verletzungstexte können dort geändert werden.
Personen können hinzugefügt, entfernt oder auf einen anderen Sitzplatz
gesetzt werden. Verbleibende Personen behalten Nummer und Stations-QR.
Bereits
gestartete Patienten dieses Pkw müssen vor dem Speichern zurückgesetzt werden.
Beim Wechsel des Pkw oder der Übung fragt MoinSim nach, wenn Änderungen
noch gespeichert, verworfen oder weiter bearbeitet werden können.

## Lkw mit Insassen und Einklemmungsstellen

Unter **Fahrzeuge zusammenstellen → Lkw mit Insassen** lassen sich Fahrer-
und Beifahrerplatz einzeln besetzen. Verletzungsprofile und Befreiungslage
werden je Sitzplatz wie beim Pkw gewählt.

Unter **Einklemmung unter oder zwischen Gegenständen** wird je Stelle eine
Person angelegt. Zur Auswahl stehen Betonträger, Mulde, Pkw, Pkw und Fahrrad,
Lkw, Bus und Maschine. Dazu werden die Position **unter** oder **zwischen**
und die Klemmstelle gewählt. Möglich sind linker oder rechter Arm, linkes
oder rechtes Bein sowie beide Arme oder beide Beine. Ein Auffindeort kann
eingetragen werden.
Die Standardstory verwendet die gewählte Körperregion und Klemmlage.
In der Verlaufsvorschau lässt sich die Geschichte vor und nach einem
Kategorienwechsel prüfen.

Lkw und Einklemmungsstellen lassen sich in der Konfiguration zur ausgewählten
Übung hinzufügen. Für eine eigene Übung zuerst unter **Übersicht** eine
leere Übung anlegen. Jede Person hat einen eigenen
Stations-QR. Die Übersicht zählt beide Typen getrennt und die A4-Druckliste
kann auf einen Lkw oder eine Einklemmungsstelle eingegrenzt werden.

## Einrichtung und Rechte

- `supabase/schema.sql` als Datenbankadministrator anwenden. Es aktualisiert
  auch das vorbereitete Schema.
- Bestehende Zugänge stehen in `traumasim_private.trainers(email)`. Neue
  Freigaben erteilt das bestätigte Inhaberkonto über die Ausbilderansicht.
  Die RPC prüft die serverseitig bestätigte Adresse aus Supabase Auth und
  bei jeder Übungsaktion die Eigentümerschaft oder die zugewiesene Teamrolle.
- Für Einladungen die Edge Function `trainer-enrollment` bereitstellen.
  Die Aktivierung prüft serverseitig das befristete Einladungstoken und setzt
  über Supabase Auth das gewählte Passwort. Die Einladung wird über das
  Gmail-Konto des Inhabers versendet. Der Service-Role-Schlüssel bleibt in der
  Laufzeitumgebung der Edge Function.
- `supabase-config.js` enthält nur Projekt-URL und Publishable Key.
  Die Rollen `anon` und `authenticated` erhalten keine direkten
  Tabellenrechte. Öffentliche RPCs delegieren an Funktionen im privaten Schema.
  Das Übungstoken gibt Schülerzugang zu den Patienten dieser Übung, ein
  direkt geteilter Patientenlink nur zu dem jeweiligen Patienten. Beide Token
  sind serverseitig signiert und laufen mit der Übung ab. Die Links verwenden
  URL-Fragmente. Der Übungsbeitritt speichert den Zugang im Browserspeicher.
  Der Übungs-QR wird lokal in der Ausbilderansicht erzeugt. Die gedruckten
  QR-Ziele bleiben gleich und die QR-Bilder kommen direkt von GitHub Pages.
- Im öffentlichen Repository stehen die mitgelieferten Beispielmodelle.
  Im laufenden Schülerbetrieb liefert die API nur die aktuell freigegebenen
  Werte. Ausbilderdaten, Zugangscodes und Übungszustand gehören nicht in Git.

## Übergabe und Betrieb

Bei personellem Wechsel das bisherige Konto sperren, Sitzungen beenden und
laufende Übungen deaktivieren. Die Datenbank verhindert das Löschen eines
Kontos mit eigenen Übungen oder Vorlagen. Die Datenbankadministration kann
mit `traumasim_private.handover(p_from uuid, p_to uuid)` Übungen einschließlich
Berichten und Vorlagen auf ein bestätigtes Ausbilderkonto übertragen.
Beide Konto-IDs vorher abgleichen. Gleichnamige Vorlagen im Zielkonto vorab
umbenennen. Bei einem Konflikt bricht die gesamte Übertragung ab. Freigaben
für übertragene Übungen und Zugänge des bisherigen Kontos werden entzogen.
Nach der Übergabe Besitz und Zugriff prüfen, Freigaben bei Bedarf neu erteilen.
Die Funktion überträgt keine Projektadministration bei GitHub, Supabase oder
im E-Mail-Konto. Die Zuständigkeiten für diese Dienste sind gesondert zu klären.

## Live-Übung und Nachbesprechung

„Offene Maßnahmen“ zeigt pro Person den nächsten offenen Schritt. Ein Klick
öffnet die Person auch aus dem Beobachtungsbogen. Erstkontakt, Sichtung und
Folgeaktion sind getrennt gezählt. Maßnahmen der Einsatzabschnitte werden
weiterhin im Bogen dokumentiert. Im Überprüfungsmodus zählt die letzte
Auswahl je Person, frühere Entscheidungen bleiben im Bericht. Nach Freigabe
ist der Stand abgeschlossen. In den anderen Modi zählt die Bestätigung
für die aktuelle Rolle. Bei Verbindungsproblemen kann die Liste veraltet sein.

Unter „Auswertung & Nachbesprechung“ bildet der Zeitstrahl den geladenen
Durchlauf ab. Punkt anklicken oder mit „Zurück“ und „Weiter“ blättern.
So lassen sich auch zeitgleiche Ereignisse einzeln besprechen. Bei
nachträglicher Synchronisierung ist die Zeitquelle angegeben. PDF und CSV
enthalten auch die im Zeitstrahl ausgefilterten Ereignisse.

Im Überprüfungsmodus ist die „Beameransicht“ erst nach Freigabe der Auflösung
verfügbar. Bei einem bereits geöffneten Bericht diesen erneut laden.
Die Projektion erst in der Beameransicht starten. Sie zeigt unter anderem
Rollennamen, Erkundungsaufträge und Nachforderungszahlen. Freitexte aus
der Führungsreflexion bleiben im Ausbilderbericht. Mit den Pfeiltasten
links und rechts durch die Ereignisse blättern. Nach „Beenden“ zuerst die
Projektion trennen und erst danach zum Ausbilderbericht zurückkehren.

## Zugführung im Rückblick

Im Beobachtungsbogen unter „Gefahren & Führung“ pro aktivem Einsatzabschnitt
markieren, welche Gefahren die Zugführung erkannt oder benannt hat. Diese
Angaben sind unabhängig von der allgemeinen Gefahrenbeurteilung und den
Maßnahmen. Die fünf Auswahlfelder werden mit den zugehörigen Einträgen für
Wegrollen, Wegrutschen, Brandschutz, Stabilisieren und Verkehrsabsicherung im
selben Abschnitt verglichen. Weitere Gefahren sind Freitext. Die Zuordnung
erfolgt im Gespräch. Ein leerer Eintrag belegt kein Versäumnis.

„Auswertung & Nachbesprechung“ vergleicht Eintreffen, ersten datierten
Erkundungsauftrag und erste datierte Maßnahme im Abschnitt. Es zählen neue
Aufträge, zusätzliche Erkundungsziele, gesetzte Haken und erhöhte Zähler.
Änderungen an Auftragstexten, Abwahlen und die Wahl des Rettungsgeräts
zählen hierfür nicht. Ein „Rückgängig“ nimmt den zugehörigen Eintrag aus dem
Vergleich, der Zeitverlauf bleibt vollständig. Bestätigungen an der einzelnen
Person sind separat dokumentiert. Die Zeiten geben die Dokumentation wieder.
Fehlt das Eintreffen, bleiben die beiden Ortszeiten und ihr Abstand sichtbar.

Die Leitfragen berücksichtigen Reihenfolge, Datenlücken und die Zuordnung
der Maßnahmen. Die Beameransicht verwendet dafür nur festgelegte Begriffe
und Zeitabstände. Freie Gefahrentexte und Lernziele bleiben im Ausbilderbericht.
Im laufenden Durchlauf öffnet „Lernziel vorschlagen“ den Bogen mit einem
Entwurf im ersten freien Feld. Gemeinsam konkretisieren, dann speichern.
Bis zu drei Ziele pro Durchlauf sind im Bogen für berechtigte Beobachter
sichtbar, auch im vollständigen Ausbilderexport. Keine Personennamen eintragen.
„Lernziel mitnehmen“ lädt nur das ausgewählte Ziel als Textdatei herunter.
Nach Neustart bleiben gespeicherte Ziele beim archivierten Durchlauf.

Für bestehende Installationen vor dem Frontend die Migration
`supabase/migrations/20261214110829_section_hazards_for_debrief.sql`
anwenden. Die zusätzlichen Felder verwenden dieselben Berechtigungen und
Konfliktprüfungen wie der bisherige Beobachtungsbogen.

## Abnahme

In zwei getrennten Browserprofilen einmal den Übungs-QR und anschließend
denselben gedruckten Patienten-QR öffnen. Der zweite
Aufruf muss die bereits laufende Zeit übernehmen. Im Ausbilderfenster erst
einen Patienten zurücksetzen, dann die ganze Übung. In den Schülerprofilen
prüfen, welche Uhren stehen bleiben. Den Fahrer-Code am Beifahrer-Link
und einen Ausbilderaufruf ohne Sitzung testen. Beides muss abgelehnt werden.
