# SIR-9: Spektral-Kern

## Umgesetzt
- `web/js/spektral_kern.js`: `stft`, `istft` (Hann, Overlap-Add, Normierung mit Summe der Fenster²), `maskeNeu`, `pinsel`
  (`radieren`, `verstaerken` bis Faktor 4, `ton` im eigenen Speicher `maske.ton`), `anwenden`, `logFrequenzZeile` / `zeileBand`.
  Zusätzlich `phaseMischen` (bandmittige Sinusphase für den Ton-Anteil) und `maskeKopie` / `maskeZuruecksetzen`.
- `tests/spektral_kern.test.mjs`.

## Acceptance
- Rekonstruktion (mittlerer Fehler < 1e-3 außerhalb der Ränder), Radieren > 30 dB, Begrenzung auf 4, Achse ±1: je ein Test.
- Laufzeit: stft + istft für 8 s Mono bei 48 kHz: ca. 80 ms (Test misst, gibt die Zeit aus, Grenze 1500 ms).
- Qualitätsbefehl: siehe SIR-10.md (vollständiger Lauf).

## Abweichungen
- Die Maske ist ein Objekt `{ frames, baender, faktor, ton }`; `anwenden(betrag, maske, tonSpeicher = maske.ton)`.
- Band ↔ Zeile ist nur dort in beide Richtungen ±1 umkehrbar, wo die Auflösung reicht: Band → Zeile → Band (tiefe Bänder bei hoher
  Zeilenzahl) und Zeile → Band → Zeile über alle Bänder bei 400 Zeilen. Bei vielen Bändern pro Zeile (Höhen) ist die umgekehrte
  Richtung naturgemäß verlustbehaftet.

## Offene Risiken
- Der Ton-Anteil klingt nur als Sinus, wenn `phaseMischen` verwendet wird; mit der Originalphase wäre er rauschartig.
