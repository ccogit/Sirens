import assert from "node:assert/strict";
import { test } from "node:test";
import { stft, istft, maskeNeu, pinsel, anwenden, logFrequenzZeile, zeileBand, phaseMischen, MAX_FAKTOR } from "../web/js/spektral_kern.js";

function zufall(seed) { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) - 0.5; }
function signal(n, rate = 48000) {
  const r = zufall(7), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.4 * Math.sin(2 * Math.PI * 440 * i / rate) + 0.1 * r();
  return x;
}
const energie = (betrag, baender, band) => { let e = 0; for (let i = band; i < betrag.length; i += baender) e += betrag[i] ** 2; return e; };

test("istft(stft(x)) rekonstruiert das Signal außerhalb der Ränder", () => {
  const x = signal(48000);
  const s = stft(x, { groesse: 2048, sprung: 512 });
  const y = istft(s.betrag, s.phase, { groesse: 2048, sprung: 512, laenge: x.length });
  assert.equal(y.length, x.length);
  let fehler = 0, n = 0;
  for (let i = 2048; i < x.length - 2048; i++) { fehler += Math.abs(x[i] - y[i]); n++; }
  assert.ok(fehler / n < 1e-3, `Mittlerer Fehler ${fehler / n}`);
});

test("Radieren eines Bandes senkt dessen Energie um mehr als 30 dB", () => {
  const x = signal(48000);
  const s = stft(x);
  const m = maskeNeu(s.frames, s.baender);
  const band = Math.round(440 * 2048 / 48000);
  for (let f = 0; f < s.frames; f++) pinsel(m, { frame: f, band, radius: 4, radiusFrames: 2, staerke: 1, modus: "radieren" });
  const neu = anwenden(s.betrag, m);
  const vorher = energie(s.betrag, s.baender, band), nachher = energie(neu, s.baender, band);
  assert.ok(10 * Math.log10(vorher / Math.max(nachher, 1e-30)) > 30);
});

test("Verstärken wird auf Faktor 4 begrenzt", () => {
  const m = maskeNeu(10, 33);
  for (let k = 0; k < 20; k++) pinsel(m, { frame: 5, band: 10, radius: 3, staerke: 1, modus: "verstaerken" });
  assert.equal(m.faktor[5 * 33 + 10], MAX_FAKTOR);
  assert.ok(m.faktor.every((v) => v <= MAX_FAKTOR));
});

test("Ton-Klecks landet im eigenen Speicher und lässt Faktor und Original unberührt", () => {
  const m = maskeNeu(8, 129);
  pinsel(m, { frame: 4, band: 40, radius: 2, staerke: 1, modus: "ton" });
  assert.ok(m.ton[4 * 129 + 40] > 0);
  assert.ok(m.faktor.every((v) => v === 1));
  const neu = anwenden(new Float32Array(8 * 129), m);
  assert.equal(neu[4 * 129 + 40], m.ton[4 * 129 + 40]);
  const ph = phaseMischen(new Float32Array(8 * 129), new Float32Array(8 * 129), m.ton, { groesse: 256, sprung: 64 });
  assert.equal(ph.length, m.ton.length);
});

test("Abbildung Band und Bildzeile ist umkehrbar (±1)", () => {
  const baender = 1025, hoehe = 400;
  // Zeile → Band → Zeile: dort, wo die Zeilen dichter als die Bänder liegen, nur über Band → Zeile → Band prüfbar
  for (let z = 0; z < hoehe; z++) {
    const b = zeileBand(z, baender, hoehe);
    assert.ok(b >= 1 && b < baender);
  }
  for (let b = 1; b <= 20; b++) {
    const b2 = zeileBand(logFrequenzZeile(b, baender, 4000), baender, 4000);
    assert.ok(Math.abs(b2 - b) <= 1, `Band ${b} → ${b2}`);
  }
  for (let b = 1; b < baender; b++) {
    const z = logFrequenzZeile(b, baender, 400);
    const z2 = logFrequenzZeile(zeileBand(z, baender, 400), baender, 400);
    assert.ok(Math.abs(z2 - z) <= 1, `Band ${b}: Zeile ${z} → ${z2}`);
  }
  assert.equal(logFrequenzZeile(baender - 1, baender, hoehe), 0);
  assert.equal(logFrequenzZeile(1, baender, hoehe), hoehe - 1);
});

test("Laufzeit: stft + istft für 8 s Mono bei 48 kHz unter 1,5 s", () => {
  const x = signal(8 * 48000);
  const t0 = performance.now();
  const s = stft(x);
  istft(s.betrag, s.phase, { laenge: x.length });
  const ms = performance.now() - t0;
  console.log(`stft+istft 8 s @ 48 kHz: ${ms.toFixed(0)} ms`);
  assert.ok(ms < 1500, `${ms} ms`);
});
