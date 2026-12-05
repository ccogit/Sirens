# SIR-13: Klang-Genom: Varianten erzeugen, mutieren, kreuzen

## Umgesetzt
- `web/js/evolution_logik.js` (ohne DOM, ohne Web Audio): Gene mit Grenzen (`tiefpass`, `hochpass`, `resonanz`, `echoZeit`,
  `echoAnteil`, `drive`, `tempo`, `stotterRate`, `breite`), `zufall(seed)` (mulberry32), `urgenom()`, `mutieren(genom, staerke, zufall)`,
  `kreuzen(a, b, zufall)`, `generation(eltern, anzahl, zufall, staerke)`, `abstand(a, b)`, Verlauf mit `speichern`/`laden` (JSON).
- Mutation arbeitet auf der 0…1-Skala des Gens (log. für Frequenzen, Echo-Zeit, Tempo) mit Normalabweichung staerke·0,5, danach Klemmen.
- Abstand: quadratisches Mittel der Skalenunterschiede, 0…1.

## Abweichung
- Gen `tonhoehe` fehlt: Tempo und Tonhöhe laufen in der Wiedergabe über dieselbe `playbackRate`, sind also nicht unabhängig kombinierbar.

## Acceptance
- Eigenschaften durch `tests/evolution_logik.test.mjs` belegt: Grenzen (10 000 Mutationen, dazu Kreuzungen/Generationen), gleicher Seed → gleiche
  Ergebnisse, Stärke 0 → unverändert, steigende Stärke → steigender mittlerer Abstand, JSON-Rundreise.
- Qualitätsbefehl: siehe Ergebnis in SIR-14.md (gemeinsamer Lauf am Ende).
