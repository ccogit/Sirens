# SIR-14: Werkzeug „Evolution“: hören, wählen, weiterzüchten

## Umgesetzt
- `web/js/evolution.js`: Export `werkzeug` (id `evolution`, Gruppe „Live“, `preview.zeichnen` = `evolutionArt`) und `mount()` → `{ el, destroy }`.
- Eine Web-Audio-Kette (Tiefpass, Hochpass, Drive per Trocken/Nass-Mischung mit WaveShaper, Echo mit Rückweg, Stottern als sanfter
  Sinus-LFO auf einer Gain-Stufe, Stereobreite über Kanal-Mischmatrix). Alle Parameter per `setTargetAtTime` mit 60 ms Zeitkonstante
  (≥ 50 ms), die Kurve des WaveShapers bleibt fest, damit nichts knackt. Der Song läuft als Schleife durchgehend.
- A und B wechseln alle 8 s (Regler 4–16 s), hörbare Variante markiert, Fortschrittsbalken. Tasten `A`/`B` und Knöpfe wählen;
  „Beide verwerfen“ erzeugt neue Kinder der letzten Wahl; Regler vorsichtig ↔ wild; Anzeige Generation, Stammbaum (letzte 8 Wahlen),
  je Variante ein Radar der Gene.
- „Zurück zum Original“ (setzt Stammbaum zurück) und „Diesen Stand behalten“ (`localStorage`, Schlüssel je Song, Lese- und
  Schreibfehler abgefangen; beim Öffnen des Songs wird der gemerkte Stand fortgesetzt).
- `web/evolution.css`, vom Modul per `<link>` eingehängt. `destroy()` stoppt Quelle, LFO, Intervall-Timer, Animation, Tastenhörer,
  schließt den AudioContext und entfernt Styles und Element.
- Ohne bewerteten Song: Meldung statt Fehler.
- Tests `tests/evolution.test.mjs`: Umschaltplan, Wechselzeit-Grenzen, Gen → Parameter (neutral, sichere Bereiche), Radar, Stammbaum,
  Speichern/Lesefehler, Zustandsautomat (Wahl, Verwerfen, Original), Deskriptor.

## Acceptance
- Qualitätsbefehl grün: `py -3.11 -m unittest discover -s tests` → 350 Tests OK (4 übersprungen);
  `node --test "tests/*.test.mjs" "tests/realtime/*.test.mjs"` → 187 bestanden, 0 fehlgeschlagen (enthält SIR-13: 9 Tests, SIR-14: 11 Tests).
- Browserpunkte (A/B hörbar verschieden, Umschalten ohne Knacken, Schließen stoppt alles): nicht geprüft, kein Browser/Ton in dieser
  Umgebung; Prüfung durch den Coordinator.

## Abweichungen und Risiken
- Wahl und „Beide verwerfen“ setzen die Runde zurück: A ist wieder zuerst hörbar, die Wechselzeit beginnt neu.
- Stottern: Takt = 2 s (120 BPM angenommen), „pro Takt“ wird daraus in Hz umgerechnet; das echte Tempo des Songs fließt nicht ein.
- Nicht im Browser ausgeführt: Oberfläche, Kette und Stereomatrix nur durch Lesen und Import-Test abgesichert.
- Registrierung in `signal_tools.js` durch den Coordinator.
