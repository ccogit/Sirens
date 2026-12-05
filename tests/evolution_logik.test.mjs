import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GENE, GEN_NAMEN, zufall, urgenom, mutieren, kreuzen, generation, abstand, bereinigen,
  verlaufNeu, verlaufAnfuegen, speichern, laden,
} from "../web/js/evolution_logik.js";

const innen = (g) => GEN_NAMEN.every((n) => Number.isFinite(g[n]) && g[n] >= GENE[n].min && g[n] <= GENE[n].max);

test("Urgenom ist neutral und liegt in den Grenzen", () => {
  const u = urgenom();
  assert.ok(innen(u));
  assert.equal(u.tempo, 1);
  assert.equal(u.echoAnteil, 0);
  assert.equal(u.tiefpass, 20000);
  assert.equal(u.tonhoehe, undefined);
});

test("Grenzen werden in 10 000 Mutationen, Kreuzungen und Generationen nie verletzt", () => {
  const z = zufall(7);
  let g = urgenom();
  let h = mutieren(urgenom(), 1, z);
  for (let i = 0; i < 10000; i++) {
    g = mutieren(g, z(), z);
    assert.ok(innen(g), JSON.stringify(g));
    if (i % 10 === 0) { h = kreuzen(g, h, z); assert.ok(innen(h)); }
    if (i % 100 === 0) for (const k of generation([g, h], 2, z, 1)) assert.ok(innen(k));
  }
});

test("gleicher Seed gleiche Ergebnisse, anderer Seed andere", () => {
  const lauf = (seed) => { const z = zufall(seed); return generation([mutieren(urgenom(), 0.5, z), urgenom()], 2, z, 0.6); };
  assert.deepEqual(lauf(42), lauf(42));
  assert.notDeepEqual(lauf(42), lauf(43));
  const a = zufall(5), b = zufall(5);
  for (let i = 0; i < 20; i++) assert.equal(a(), b());
});

test("Mutationsstärke 0 lässt das Genom unverändert", () => {
  const z = zufall(3);
  const g = mutieren(urgenom(), 0.8, z);
  assert.deepEqual(mutieren(g, 0, z), g);
  for (const k of generation([g], 3, z, 0)) assert.deepEqual(k, g);
});

test("höhere Stärke gibt größeren mittleren Abstand", () => {
  const mittel = (s) => {
    const z = zufall(11), basis = urgenom();
    let summe = 0;
    for (let i = 0; i < 2000; i++) summe += abstand(basis, mutieren(basis, s, z));
    return summe / 2000;
  };
  const m = [0, 0.1, 0.3, 0.6, 1].map(mittel);
  assert.equal(m[0], 0);
  for (let i = 1; i < m.length; i++) assert.ok(m[i] > m[i - 1], m.join(" < "));
});

test("Abstand: Null zu sich selbst, symmetrisch, höchstens 1", () => {
  const z = zufall(9);
  const a = mutieren(urgenom(), 1, z), b = mutieren(urgenom(), 1, z);
  assert.equal(abstand(a, a), 0);
  assert.equal(abstand(a, b), abstand(b, a));
  assert.ok(abstand(a, b) <= 1);
});

test("Kreuzung übernimmt Gene der Eltern oder mischt dazwischen", () => {
  const z = zufall(2);
  const a = bereinigen({ tiefpass: 300, hochpass: 1500, drive: 1, tempo: 0.8 });
  const b = bereinigen({ tiefpass: 15000, hochpass: 30, drive: 0, tempo: 1.25 });
  for (let i = 0; i < 200; i++) {
    const k = kreuzen(a, b, z);
    for (const n of GEN_NAMEN) {
      assert.ok(k[n] >= Math.min(a[n], b[n]) - 1e-9 && k[n] <= Math.max(a[n], b[n]) + 1e-9, n);
    }
  }
});

test("generation liefert zwei verschiedene Kinder", () => {
  const [x, y] = generation([urgenom()], 2, zufall(1), 0.5);
  assert.ok(innen(x) && innen(y));
  assert.ok(abstand(x, y) > 0);
});

test("Verlauf: JSON-Rundreise und Schutz vor kaputten Daten", () => {
  const z = zufall(4);
  let v = verlaufNeu();
  let g = urgenom();
  for (let i = 1; i <= 5; i++) { g = mutieren(g, 0.5, z); v = verlaufAnfuegen(v, g); }
  const text = speichern(v);
  assert.deepEqual(laden(text), v);
  assert.equal(v.eintraege[4].generation, 5);
  assert.deepEqual(laden("{kaputt"), verlaufNeu());
  assert.deepEqual(laden(null), verlaufNeu());
  assert.deepEqual(laden('{"eintraege":[{"genom":{"tempo":99}}]}').eintraege[0].genom.tempo, GENE.tempo.max);
});
