import test from "node:test";
import assert from "node:assert/strict";
import { differenz, schwerpunkte, glaetten, gesten, steuerwerte } from "../web/js/dirigent_logik.js";

const B = 160, H = 120;

function bild(rechtecke = [], grund = 40) {
  const data = new Uint8ClampedArray(B * H * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = data[i + 1] = data[i + 2] = grund; data[i + 3] = 255; }
  for (const { x, y, b = 20, h = 20, wert = 230 } of rechtecke) {
    for (let j = y; j < y + h; j += 1) for (let i = x; i < x + b; i += 1) {
      const p = (j * B + i) * 4; data[p] = data[p + 1] = data[p + 2] = wert;
    }
  }
  return { width: B, height: H, data };
}
const messen = (a, b) => schwerpunkte(differenz(a, b));

test("Schwerpunkt folgt dem Rechteck (±5 %), gespiegelt wie ein Selfie", () => {
  // Ein Rechteck erscheint neu in der linken Kamerahälfte = rechte Hand, in der Anzeige rechts.
  const s = messen(bild(), bild([{ x: 30, y: 40 }]));
  assert.equal(s.links, null);
  assert.ok(s.rechts);
  assert.ok(Math.abs(s.rechts.x - (1 - 40 / B)) < 0.05, `x=${s.rechts.x}`);
  assert.ok(Math.abs(s.rechts.y - 50 / H) < 0.05, `y=${s.rechts.y}`);
  assert.ok(s.rechts.staerke > 0 && s.rechts.staerke <= 1);
  // Es wandert: der Schwerpunkt wandert mit.
  const t = messen(bild(), bild([{ x: 50, y: 70 }]));
  assert.ok(Math.abs(t.rechts.x - (1 - 60 / B)) < 0.05);
  assert.ok(Math.abs(t.rechts.y - 80 / H) < 0.05);
});

test("Rechteck in der rechten Kamerahälfte ist die linke Hand, links in der Anzeige", () => {
  const s = messen(bild(), bild([{ x: 110, y: 20 }]));
  assert.equal(s.rechts, null);
  assert.ok(s.links);
  assert.ok(Math.abs(s.links.x - (1 - 120 / B)) < 0.05);
  assert.ok(s.links.x < 0.5);
});

test("keine Bewegung ergibt null; Bildrauschen wird unterdrückt", () => {
  const a = bild([{ x: 20, y: 30 }]);
  assert.deepEqual(messen(a, bild([{ x: 20, y: 30 }])), { links: null, rechts: null });
  const rausch = bild([{ x: 20, y: 30 }]);
  for (let k = 0; k < 40; k += 1) {
    const p = ((k * 7 % H) * B + (k * 53 % B)) * 4;
    rausch.data[p] = rausch.data[p + 1] = rausch.data[p + 2] = 255;
  }
  assert.deepEqual(messen(a, rausch), { links: null, rechts: null });
});

test("glaetten: nähert sich der Messung und hält bis 0,5 s", () => {
  let z = glaetten(null, { links: null, rechts: { x: 0.8, y: 0.4, staerke: 1 } }, 0.5, 0);
  assert.equal(z.rechts.x, 0.8);
  z = glaetten(z, { links: null, rechts: { x: 0.6, y: 0.4, staerke: 1 } }, 0.5, 0.05);
  assert.ok(Math.abs(z.rechts.x - 0.7) < 1e-9);
  const gehalten = glaetten(z, { links: null, rechts: null }, 0.5, 0.45);
  assert.equal(gehalten.rechts.x, z.rechts.x);
  const weg = glaetten(gehalten, { links: null, rechts: null }, 0.5, 0.6);
  assert.equal(weg.rechts, null);
});

const hand = (x) => ({ x, y: 0.5, staerke: 0.5 });

test("gesten: Wischen einer Hand", () => {
  const v = [];
  for (let i = 0; i < 6; i += 1) v.push({ t: i * 0.05, links: null, rechts: hand(0.2 + i * 0.1) });
  assert.equal(gesten(v), "wischen");
});

test("gesten: Stillhalten nach einer Sekunde ohne Bewegung", () => {
  const v = [];
  for (let i = 0; i <= 20; i += 1) v.push({ t: i * 0.05, links: null, rechts: null });
  assert.equal(gesten(v), "stillhalten");
  assert.equal(gesten(v.slice(-10)), "fuehren"); // erst 0,45 s Verlauf
});

test("gesten: langsame Bewegung führt", () => {
  const v = [];
  for (let i = 0; i <= 20; i += 1) v.push({ t: i * 0.05, links: hand(0.3 + i * 0.002), rechts: hand(0.6) });
  assert.equal(gesten(v), "fuehren");
  assert.equal(gesten([]), "fuehren");
});

test("steuerwerte liegen in 0…1 und folgen Höhe und Abstand", () => {
  const hoch = steuerwerte({ links: { x: 0.2, y: 0.1 }, rechts: { x: 0.8, y: 0.1 } });
  const tief = steuerwerte({ links: { x: 0.45, y: 0.95 }, rechts: { x: 0.55, y: 0.95 } });
  const wild = steuerwerte({ links: { x: -3, y: 9 }, rechts: { x: 5, y: -9 } });
  for (const w of [hoch, tief, wild, steuerwerte(null)]) {
    for (const k of ["filter", "echo", "breite"]) assert.ok(w[k] >= 0 && w[k] <= 1, `${k}=${w[k]}`);
  }
  assert.ok(hoch.filter > tief.filter && hoch.echo > tief.echo && hoch.breite > tief.breite);
});

test("Laufzeit je Bild 160 × 120 unter 2 ms", () => {
  const a = bild([{ x: 20, y: 30 }]), b = bild([{ x: 30, y: 40 }, { x: 110, y: 50 }]);
  for (let i = 0; i < 50; i += 1) messen(a, b);
  const zeiten = [];
  for (let i = 0; i < 100; i += 1) { const t0 = performance.now(); messen(a, b); zeiten.push(performance.now() - t0); }
  zeiten.sort((x, y) => x - y);
  const median = zeiten[50];
  console.log(`Laufzeit je Bild: Median ${median.toFixed(3)} ms, größter Wert ${zeiten[99].toFixed(3)} ms`);
  assert.ok(median < 2, `Median ${median} ms`);
});
