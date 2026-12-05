# Sirens: Arbeit in Epics und Regeln für Contractors

Die Arbeit an diesem Projekt wird in **Jira** geführt (Projekt `SIR`): ein **Epic** ist ein Arbeitspaket für
genau einen Bearbeiter, mit einem Branch und einem PR; seine **Work items** sind die Schritte in fester
Reihenfolge; ein Link „blocks“ zwischen zwei Epics heißt, dass das eine auf das andere wartet. Den Status pflegt
nur der Coordinator. Contractors brauchen keinen Jira-Zugang: Der Brief eines Epics enthält die Texte seiner
Work items. Diese Datei beschreibt, was für **alle** Epics gilt.

## 1. Ausgangslage

Sirens ist ein lokaler Dienst (Python 3.11, nur Standardbibliothek im Hauptprozess; Start `py -3.11 -m sirens serve`,
Routen in `sirens/server.py`) mit einer Weboberfläche aus ES-Modulen ohne Build unter `web/js/`. Der **Signal Room**
listet Live-Werkzeuge; jedes ist ein Eintrag (Deskriptor) im Array `werkzeuge` in `web/js/signal_tools.js` mit
`mount()`, das `{ el, destroy }` liefert. Vorbilder: `web/js/spielwiese.js` mit `web/js/spiel_ton.js` (Song im
Speicher, Web-Audio-Kette, Echtzeit-Verbiegen), `web/js/stems.js` (Stems über `/api/stems…`), `web/js/realtime/effects/fft.js`
(Klasse `FFT`). Songs kommen über `api.katalog()` und `api.audioUrl(pfad)` aus `web/js/api.js`; gut bewertete Songs
filtert `lieblingsDateien()` aus `web/js/logic.js`. DOM-Helfer `h()` in `web/js/dom.js`. JS-Tests: `tests/*.test.mjs`
und `tests/realtime/*.test.mjs` mit `node:test`, nur für reine Logik ohne Browser.

## 2. Ziel

Neue, verspielte Live-Werkzeuge, mit denen man laufende Musik in Echtzeit verändert, während Claude arbeitet. Jedes
Werkzeug ist ein eigenes Modul mit reiner, getesteter Logik und einer schlanken Oberfläche; es funktioniert ohne
Netz, ohne GPU-Modelle und ohne neue Abhängigkeiten.

## 3. Feste Bedingungen (nicht ändern)

- keine Audiodateien, Modellgewichte oder Downloads im Repo; kein Modell-Import im Paket sirens/; keine neuen
  Abhängigkeiten (kein npm, keine CDN-Skripte, keine pip-Pakete).
- Keine Secrets, keine echten Kundendaten in Code, Tests oder Dokumentation.
- **Gemeinsame Dateien ändert kein Epic:** `web/js/signal_tools.js`, `web/js/signal_art.js`, `web/js/api.js`,
  `web/index.html`, `web/style.css`, `README.md`. Jedes Werkzeug exportiert stattdessen aus seinem eigenen Modul
  einen fertigen Deskriptor `werkzeug` (Felder wie die Einträge in `web/js/signal_tools.js`, `preview.zeichnen` aus
  dem eigenen Modul) und bringt eigene Styles als eigene CSS-Datei mit, die das Modul selbst per `<link>` einhängt.
  Die Registrierung im Signal Room übernimmt der Coordinator nach dem Merge.
- Eigene API-Aufrufe direkt mit `fetch` im eigenen Modul, nicht in `web/js/api.js`.
- Mikrofon- und Kamerabilder bleiben im Browser; nichts davon wird gespeichert oder gesendet.

## 4. Regeln für Contractors

1. **Ein Branch, ein PR.** Branch und PR-Titel nennt der Brief: `extern/<Epic-Schlüssel>-<kurzer-name>` vom
   aktuellen `origin/main`, PR-Titel `<Epic-Schlüssel>: <Epic-Titel>`. Sofort nach dem ersten Commit pushen
   und genau einen Draft-PR → `main` öffnen. Keine weiteren Branches oder PRs.
2. **Reihenfolge.** Die Work items in der Reihenfolge des Briefs. Commits beginnen mit dem Schlüssel des Work
   items (`AIRA-12: …`). Umfang und Acceptance stehen verbindlich im Brief.
3. **Ergebnis je Work item.** Eine Datei `docs/tasks/ergebnisse/<Schlüssel>.md`: was umgesetzt wurde, je
   Acceptance-Punkt der Beleg (Test, Befehl, Ausgabe), was nicht geprüft werden konnte, Abweichungen mit Grund,
   offene Risiken.
4. **Früh pushen, keine CI.** Es gibt keine CI (GitHub Actions werden nicht verwendet): nicht auf Checks
   warten, keinen Workflow unter `.github/workflows` anlegen oder ändern. Den Qualitätsbefehl `py -3.11 -m unittest discover -s tests && node --test "tests/*.test.mjs" "tests/realtime/*.test.mjs"` lokal
   ausführen, soweit die eigene Umgebung es erlaubt; geht das nicht, trotzdem pushen und im PR und in der
   Ergebnisdatei „lokal nicht geprüft“ vermerken. Maßgeblich ist der Qualitätsbefehl, den der Coordinator lokal
   ausführt; Fehler meldet er im Chat. Tests zu jeder Änderung.
5. **Aktuell bleiben.** Regelmäßig `origin/main` in den Branch mergen (kein Force-Push, kein Rebase nach dem
   ersten Push), Konflikte selbst lösen.
6. **Grenzen.** keine Audiodateien, Modellgewichte oder Downloads im Repo; kein Modell-Import im Paket sirens/; neue Live-Werkzeuge als eigene Module unter web/js mit exportiertem Deskriptor werkzeug; gemeinsame Dateien (web/js/signal_tools.js, web/js/api.js, web/js/signal_art.js, web/index.html, web/style.css) pflegt der Coordinator. Keine Secrets, keine echten Kundendaten. Nichts außerhalb des Umfangs ändern;
   gemeinsame Dateien (diese Datei, Changelog, zentrale Konfiguration) pflegt der Coordinator. Auffälliges
   außerhalb des Umfangs steht in der Ergebnisdatei unter „Beobachtungen“.
7. **Durcharbeiten.** Ohne Rückfrage ein Work item nach dem anderen. Bei einer echten Blockade die Annahme in
   der Ergebnisdatei festhalten und mit der sinnvollsten Auslegung weiterarbeiten.
8. **Nie ohne PR enden (Handoff).** Geht es nicht weiter: Stand pushen, in der Ergebnisdatei einen Abschnitt
   „Handoff“ schreiben (fertig, offen, nächster Schritt, Fehlerausgabe), den PR-Titel mit „HANDOFF“ beginnen
   und den PR **trotzdem auf „Ready for review“** setzen. Der Coordinator übernimmt dann den Branch.
9. **Abschluss.** Sind alle Work items fertig: PR auf „Ready for review“, im PR-Text je Work item Ergebnis und
   Prüfbelege. Der Coordinator prüft (Acceptance), merged den PR als Ganzes und setzt den Status in Jira.

## 5. Begriffe

| Begriff | Bedeutung |
|---|---|
| Epic | Arbeitspaket in Jira mit sprechendem Titel: Work items in fester Reihenfolge, ein Bearbeiter, ein Branch, ein PR |
| Work item | Schritt eines Epics in Jira: Ziel, Umfang, Acceptance |
| blocked by | das Epic wartet auf ein anderes (Link „blocks“ in Jira) |
| Contractor | externe KI, die ein Epic umsetzt |
| Coordinator | schneidet, vergibt, prüft, merged und pflegt Jira |
| Signal Room | Übersicht der Live-Werkzeuge in der Weboberfläche (`web/js/live_lab.js`, Liste aus `web/js/signal_tools.js`) |
| Deskriptor | Objekt, das ein Werkzeug im Signal Room beschreibt (`id`, `titel`, `kurz`, `gruppe`, `slogan`, `sub`, `kategorie`, `farbe`, `text`, `tags`, `voraussetzung`, `preview`, `mount`) |

## 6. Acceptance über alle Epics

1. Qualitätsbefehl grün; jedes neue Modul hat Node-Tests für seine reine Logik.
2. Jedes Werkzeug lässt sich nach der Registrierung im Signal Room öffnen und schließen; `destroy()` stoppt Ton,
   Kamera, Mikrofon, Timer und Animation vollständig (Coordinator prüft im Browser).
3. Ohne Song, ohne Stems oder ohne Kamera zeigt das Werkzeug eine verständliche Meldung statt eines Fehlers.
