# SIR-15: Bewegungserkennung aus dem Kamerabild ohne Modell

## Umgesetzt

- `web/js/dirigent_logik.js` (rein, ohne DOM, ohne Modell):
  - `differenz(vorher, jetzt, schwelle)`: Graustufen-Differenz (Schwelle 28), Rauschunterdrückung (ein bewegtes
    Pixel zählt nur mit mindestens 3 bewegten Nachbarn von 8); liefert `{ width, height, maske }`.
  - `schwerpunkte(maske)`: je Bildhälfte `{ x, y, staerke }` (0…1), `{ links, rechts }`. Gespiegelt wie ein
    Selfie-Bild: die linke Kamerahälfte ist die rechte Hand. `null` bei zu wenig Bewegung (Stärke unter 0,02).
  - `glaetten(zustand, messung, alpha, t)`: exponentielle Glättung, letzte Position wird bis 0,5 s gehalten.
  - `gesten(verlauf)`: `"wischen"` (eine Hand legt in 0,35 s mindestens 0,3 Bildbreite gleichgerichtet zurück),
    `"stillhalten"` (Verlauf von mindestens 1 s, in dem beide Hände ohne Bewegung sind), sonst `"fuehren"`.
  - `steuerwerte(zustand)`: `{ filter, echo, breite }` je 0…1 (Höhe rechte Hand, Höhe linke Hand, Abstand).
    Fehlt eine Hand: Filter 1 (offen), Echo 0, Breite 0,5.
- `tests/dirigent_logik.test.mjs`: 9 Tests mit synthetischen Bildern (helle Rechtecke).

## Acceptance

| Punkt | Beleg |
|---|---|
| Schwerpunkt folgt dem Rechteck (±5 %) | Tests „Schwerpunkt folgt dem Rechteck“ und „… linke Hand“ |
| Keine Bewegung → `null` | Test „keine Bewegung ergibt null; Bildrauschen wird unterdrückt“ |
| Wischen und Stillhalten erkannt | Tests „gesten: …“ |
| Steuerwerte in 0…1 | Test „steuerwerte liegen in 0…1 …“ (auch mit Werten außerhalb) |
| Laufzeit je Bild unter 2 ms | Test „Laufzeit …“ misst den Median über 100 Läufe: 0,065 ms (größter Wert 0,6 ms) |
| Qualitätsbefehl grün | siehe Prüfung in SIR-16.md |

## Abweichungen

- „beide Hände < 1 s ohne Bewegung“ ist als „beide Hände mindestens 1 s ohne Bewegung“ ausgelegt.
- `glaetten` hat einen vierten Parameter `t` (Sekunden), weil das Halten über 0,5 s eine Zeit braucht.

## Offene Risiken

- Schwelle und Schwellwerte sind an synthetischen Bildern geprüft, nicht an echtem Kamerarauschen (Coordinator im Browser).
