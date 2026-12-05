# SIR-16: Werkzeug „Kamera-Dirigent“: Musik mit den Händen führen

## Umgesetzt

- `web/js/kamera_dirigent.js`: Export `werkzeug` (`id: "dirigent"`, Gruppe „Live“, eigenes `preview.zeichnen`) und
  `mount()` → `{ el, destroy }`.
  - Kamera erst nach Klick auf „Kamera einschalten“ (`getUserMedia`, nur Video, 320 × 240), verkleinert auf
    160 × 120 in einem Canvas, Auswertung alle 50 ms (20 pro Sekunde). Hinweis, dass das Bild den Rechner nicht
    verlässt. Verweigert oder keine Kamera: verständliche Meldung; Maussteuerung über der Bühne (Höhe = Filter,
    links/rechts = Echo) funktioniert unabhängig von der Kamera. Knöpfe „Einfrieren (halten)“ und „Zurückspulen“.
  - Anzeige: gespiegeltes, abgedunkeltes Kamerabild, zwei Handpunkte, drei Balken (Filter, Echo, Breite),
    Gestenhinweis bei Einfrieren und Zurückspulen.
  - Klang über `tonwerk()` (unverändert): Werte werden je Bild sanft nachgeführt, `flaeche(x, y)`. Einfrieren =
    `stottern(true, 0,3 s)` bis wieder Bewegung kommt; Wischen = `rueckwaerts(true)` für 0,9 s, danach 1,2 s Pause
    für neue Gesten.
  - `destroy()`: Kamera-Spuren (`track.stop()`), Auswertungs-Timer, Spul-Timer, Animation, Ton (Pause, AudioContext
    schließen).
- `web/kamera_dirigent.css`, vom Modul einmalig per `<link>` eingehängt.
- `tests/kamera_dirigent.test.mjs`: 6 Tests (`filterFrequenz`, `klangWerte`, `mausWerte`, `gestenText`,
  `punktPosition`, Deskriptor).

## Acceptance

| Punkt | Beleg |
|---|---|
| Qualitätsbefehl grün | siehe Prüfung |
| Kamera erst nach Klick an, Licht aus beim Schließen | Code: `getUserMedia` nur im Klick-Handler; `destroy()` und „Kamera ausschalten“ rufen `track.stop()`. Nicht im Browser geprüft (Coordinator) |
| Handhöhe ändert Filter und Echo hörbar | Abbildung per Tests (`filterFrequenz`, `klangWerte`); Hörprobe nicht geprüft |
| Maussteuerung ohne Kamera | Test `mausWerte`; Oberfläche nicht im Browser geprüft |

## Prüfung

- Befehl: `py -3.11 -m unittest discover -s tests` und `node --test "tests/*.test.mjs" "tests/realtime/*.test.mjs"`
- Python: 350 Tests, OK (4 übersprungen).
- Node: 182 Tests, 182 bestanden (darunter 9 aus SIR-15, 6 aus SIR-16).
- Nicht geprüft: Browser, Kamera, Hörprobe, Bildschirmfoto.

## Abweichungen

- Das Tonwerk hat keine Stereobreite und darf nicht geändert werden: „Breite“ gibt dem Echo einen zusätzlichen
  Raumanteil (`klangWerte`), statt den Stereobild zu weiten.
- Der Song wird wie bei „Claude spielt mit“ zufällig aus den gut bewerteten gewählt.

## Offene Risiken

- Bewegungsschwellen sind nur mit synthetischen Bildern geprüft; bei schlechtem Licht oder Kamerarauschen
  eventuell nachzustellen (`SCHWELLE`, `MIN_STAERKE` in `dirigent_logik.js`).
- Stillhalten greift auch, wenn niemand im Bild ist (Klang friert nach 1 s ohne Bewegung ein).
