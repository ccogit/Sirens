# SIR-8: Werkzeug „Claude spielt mit“: Ereignisse werden Klang

## Umgesetzt

- `web/js/claude_mitspiel_logik.js` (rein, ohne DOM): `klangAktion(ereignis, zustand)` (Datei-Werkzeuge → `puls`,
  `Bash`/`PowerShell` → `sweep`, `Read`/`Grep`/`Glob` → `tupfer` (leise), unbekannte Werkzeuge → noch leiserer `tupfer`,
  `fehler` → `scratch`, `frage` → `bremse` (hält, `loesen` am nächsten Ereignis), `fertig` → `ausklang`; unbekannte
  Art → `null`), `dichte(ereignisse, jetzt)` (Ereignisse der letzten 60 s, 60 und mehr = 1), `echoAnteil`,
  `filterOeffnung`, `wirkung(aktion, t)` (Verlauf der Aktion), `ereignisSymbol`, `istStill`.
- `web/js/claude_mitspiel.js`: Export `werkzeug` (`id: "claude-mitspiel"`, Gruppe „Live“, eigenes `preview.zeichnen`)
  und `mount()` → `{ el, destroy }`. Song wählen/weiter, Start/Pause, Abfrage alle 700 ms, Aktionen über `tonwerk()`
  (`flaeche` für Filter und Echo, `rueckwaerts` für Scratch, `bremsen` für die Rückfrage), Ereignisleiste (zehn
  Symbole), Dichteanzeige, Hinweis „Claude ist gerade still.“ nach 2 Minuten ohne Ereignis, verständliche Meldung bei
  nicht erreichbarem Dienst (Musik läuft weiter). Beim Öffnen lösen nur Ereignisse der letzten 5 Sekunden Klang aus.
- `web/claude_mitspiel.css`, vom Modul einmalig per `<link>` eingehängt.
- `destroy()`: Abfrage-Intervall, laufende Anfrage (AbortController), Animation, Ton (Pause und AudioContext
  schließen) und Listener am Hauptspieler werden beendet.
- `tests/claude_mitspiel.test.mjs`: 16 Tests.

## Acceptance

| Punkt | Beleg |
|---|---|
| Qualitätsbefehl grün | siehe Prüfung |
| `klangAktion` eindeutig je Art; unbekanntes Werkzeug leiser Tupfer | Tests „jede Art liefert eine eindeutige Aktion“, „unbekannte Werkzeuge“ |
| `dichte` 0 ohne Ereignisse, 1 ab 60 pro Minute | Tests „dichte: …“ (leer, gleichmäßig, Spitze) |
| Hörbare Aktionen per POST, Schließen stoppt alles | nicht im Browser geprüft (Coordinator); Logik per Test, Abbau per Code-Durchsicht |

## Prüfung

- Befehl: `py -3.11 -m unittest discover -s tests` und `node --test "tests/*.test.mjs" "tests/realtime/*.test.mjs"`
- Python: 350 Tests, OK (4 übersprungen). Ein früherer Lauf zeigte 2 Fehler durch eine gesperrte Temp-Datei
  (WinError 32 in `production`-Tests, nicht aus diesem Epic); der Wiederholungslauf war grün.
- Node: 139 Tests, 139 bestanden.
- Nicht geprüft: Browser, Hörprobe, Bildschirmfoto.

## Beobachtungen

- Der Klang nutzt `tonwerk()` unverändert; die Registrierung in `signal_tools.js` und das Einbinden der
  Vorschau übernimmt der Coordinator. Das Stylesheet liegt unter `web/claude_mitspiel.css` und wird vom Modul
  mit dem Pfad `claude_mitspiel.css` (relativ zur Seite) geladen.
- Offenes Risiko: Das Symbol für Lesen nutzt ein Emoji; falls die Schrift es nicht hat, erscheint ein Ersatzzeichen.
