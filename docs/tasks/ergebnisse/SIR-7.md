# SIR-7: Ereignisse von Claude Code im Dienst annehmen

## Umgesetzt

- `sirens/claude_ereignisse.py`: `EreignisPuffer` (threadsicher, Ringpuffer mit höchstens 200 Einträgen, fortlaufende
  Nummer `nr`). `aufnehmen(roh)` bildet `PostToolUse` auf `werkzeug`, `PostToolUseFailure` auf `fehler`,
  `Notification` auf `frage`, `Stop` auf `fertig` ab; alles andere ergibt `None`. Gespeichert werden nur `nr`, `zeit`,
  `art` und der Werkzeugname (nur wenn er aus einfachen Namenszeichen besteht, sonst leer); keine Pfade, Befehle, Texte.
  `seit(nr)` liefert neuere Einträge und die höchste Nummer.
- `sirens/server.py`: genau zwei Routen, `POST /api/claude/ereignis` (202 `{"nr"}` bzw. 200 `{"verworfen": true}`) und
  `GET /api/claude/ereignisse?seit=<nr>`; der Puffer hängt als `claude_ereignisse` am App-Objekt. Origin- und
  Content-Type-Prüfung kommen über `_body`.
- `tools/claude_hook.py`: nur Standardbibliothek, Zeitlimit 1 s, Port aus `SIRENS_PORT` (Vorgabe 8093), Exit 0 ohne Ausgabe immer.
- `tests/test_claude_ereignisse.py`: 9 Tests.

## Acceptance

| Punkt | Beleg |
|---|---|
| Qualitätsbefehl grün | siehe Prüfung unten |
| PostToolUse/Bash erscheint, Unbekanntes nicht | `Routen.test_roundtrip` |
| 250 Ereignisse: 200 im Puffer, Nummern laufen weiter | `Puffer.test_ringpuffer_und_seit` (Nummern 51…250) |
| POST ohne `application/json` abgelehnt | `Routen.test_ohne_content_type_abgelehnt` (415), fremder Origin 403 |
| Hook ohne Dienst: Exit 0, keine Ausgabe, unter 2 s | `HookOhneDienst.test_exit_null_ohne_ausgabe` |

## Prüfung

Siehe PR-Text; Qualitätsbefehl lokal ausgeführt (Ergebnis im PR).

## Abweichungen und Beobachtungen

Keine. Ungültiges `seit` ergibt 400 (`invalid`).
