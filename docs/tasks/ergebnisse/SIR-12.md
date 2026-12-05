# SIR-12: Werkzeug "Stem-Planeten": Mix als Sonnensystem

## Umgesetzt

- `web/js/stem_planeten.js`: Export `werkzeug` (id `planeten`, Gruppe "Live", `preview.zeichnen` = `planetenArt`) und `mount()` -> `{ el, destroy }`.
- Song-Auswahl aus gut bewerteten Songs (`lieblingsDateien`, eigener `fetch` auf `/api/catalog`). Ohne Stems: Knopf "Spuren trennen" (`POST /api/stems`, `device: "cpu"`), Fortschrittsanzeige, Abfrage alle 1,8 s, danach automatisch Laden und Bereit.
- Je Spur `GainNode` + `StereoPannerNode` + `AnalyserNode`; Werte aus `mixWerte`, Rampe 50 ms. Alle Quellen starten mit gemeinsamer Startzeit (`ctx.currentTime + 0,1`) und laufen als Schleife.
- Canvas: Sonne, Bahnen, Planeten (Größe pulsiert mit dem Pegel), Ziehen setzt neue Bahn, Schnippen gibt Impuls, Zusammenstoß vertauscht für einen Takt (Tempo des Katalogeintrags, sonst 2 s) die Lautstärken beider Spuren, mit weißem Blitz und Verbindungslinie. Knopf "Ordnung" setzt Startbahnen.
- `web/stem_planeten.css` (vom Modul per `<link>` eingehängt). `destroy()` bricht Abfragen und Ladevorgänge ab, stoppt Animation und schließt den AudioContext.
- `tests/stem_planeten.test.mjs`: Taktdauer, Tausch-Zeitplan/-Quelle, Schnipp-Impuls, Deskriptor.

## Acceptance

- Qualitätsbefehl grün: `py -3.11 -m unittest discover -s tests` 341 Tests OK (4 übersprungen); `node --test "tests/*.test.mjs" "tests/realtime/*.test.mjs"` 134 bestanden, 0 fehlgeschlagen.
- Browserprüfung (Coordinator): in dieser Umgebung nicht ausgeführt (kein Browser/Ton); Oberfläche und Klang nur per Code geprüft.

## Abweichungen / Risiken

- Der Katalog liefert über `lieblingsDateien` kein Tempo; `tempoVon` liest `bpm`/`tempo` falls vorhanden, sonst gilt 2 s.
- Spuren laufen in Schleife; Pause über `AudioContext.suspend()`.
- Nicht im Browser getestet: Zeigerinteraktion, Hörbarkeit von Pan/Tausch.

## Beobachtungen

Registrierung in `web/js/signal_tools.js` steht aus (Coordinator).
