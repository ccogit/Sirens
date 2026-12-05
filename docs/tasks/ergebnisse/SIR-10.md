# SIR-10: Werkzeug „Spektral-Malen“

## Umgesetzt
- `web/js/spektral_malen.js`: Export `werkzeug` (id `spektral`, Gruppe „Live“, `preview.zeichnen` = `spektralArt`) und `mount()` →
  `{ el, destroy }`. Song-Auswahl aus `lieblingsDateien(await api.katalog("", 1))`, Laden per `fetch(api.audioUrl)` und
  `decodeAudioData`. 8-s-Ausschnitt (Regler „Ausschnitt ab“) läuft als Schleife; Canvas mit log. Frequenzachse, hell = laut, Abspielmarke.
- Radierer, Verstärker, Ton-Klecks, Pinselgröße, „Alles zurücksetzen“, „Rückgängig“ (25 Schritte), A/B-Knopf.
- Nach dem Loslassen: Neuberechnung beider Kanäle mit derselben Maske, stückweise (`StftLauf`/`IstftLauf` aus `spektral_kern.js`,
  je Stück höchstens 30 ms, danach `setTimeout`), Übernahme per neuer Quelle an gleicher Schleifenstelle mit 40 ms Überblendung.
  A/B nutzt dieselbe Überblendung. Schleifenränder: 10 ms Blende, weiche Begrenzung über 0,9.
- `web/spektral_malen.css`, vom Modul per `<link>` eingehängt und in `destroy()` entfernt. `destroy()` stoppt Ton, Berechnung
  (Generationszähler), Animation und schließt den AudioContext.
- Ohne bewerteten Song: Meldung „Noch kein gut bewerteter Song da. …“.
- Kern (SIR-9) erweitert um die Klassen `StftLauf` / `IstftLauf` (stückweise Rechnung); `stft`/`istft` nutzen sie, Verhalten unverändert.

## Acceptance
- Qualitätsbefehl grün: `py -3.11 -m unittest discover -s tests` → 341 Tests OK (4 übersprungen);
  `node --test "tests/*.test.mjs" "tests/realtime/*.test.mjs"` → 140 bestanden, 0 fehlgeschlagen.
- Rückgängig-Stapel und Positionsabbildung: `tests/spektral_malen.test.mjs` (Stapel, `mausZuFrameBand`, `pinselRadien`, Stützpunkte,
  Ausschnitt, Farbe/Bild, Aufbereiten, stückweise Rechnung, Deskriptor).
- Browser-Punkte (Bass hörbar weg, A/B ohne Knacken, Meldung ohne Song): nicht geprüft, kein Browser/Ton in dieser Umgebung;
  Prüfung durch den Coordinator.

## Nicht geprüft / Risiken
- Oberfläche, Ton und Überblendung wurden nicht im Browser ausgeführt. Die 100-ms-Grenze ist über das Zeitbudget je Stück (30 ms)
  und je einen Frame (<1 ms) abgesichert, das Einfärben des Bildes (`bildDaten`, ca. 400 × 250 Pixel) läuft in einem Zug im Animationsbild.
- Speicher: Rückgängig hält bis 25 Masken (je ca. 6 MB bei 8 s).
- Beim Ton-Klecks wird die Phase bandmittig gesetzt (`phaseMischen`), so klingt der Anteil als Sinus.
- Registrierung in `signal_tools.js` durch den Coordinator; `mount()` lädt `dom.js`, `api.js`, `logic.js` erst beim Öffnen.
