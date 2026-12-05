import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INTERVALL_MIN, INTERVALL_MAX, RAMPE, intervallBegrenzen, umschaltPlan, genZuParameter, radarPunkte, stammKette,
  speicherSchluessel, verlaufLesen, verlaufSchreiben, evolutionsZustand, werkzeug,
} from "../web/js/evolution.js";
import { GENE, GEN_NAMEN, urgenom, mutieren, zufall, verlaufNeu, verlaufAnfuegen } from "../web/js/evolution_logik.js";

test("Umschaltplan wechselt A und B im gewählten Takt", () => {
  assert.equal(umschaltPlan(0, 8).variante, "A");
  assert.equal(umschaltPlan(7.9, 8).variante, "A");
  assert.equal(umschaltPlan(8, 8).variante, "B");
  assert.equal(umschaltPlan(16, 8).variante, "A");
  assert.equal(umschaltPlan(5, 4).variante, "B");
  assert.ok(Math.abs(umschaltPlan(3, 8).rest - 5) < 1e-9);
  assert.equal(umschaltPlan(-3, 8).variante, "A");
});

test("Wechselzeit bleibt zwischen 4 und 16 s", () => {
  assert.equal(INTERVALL_MIN, 4); assert.equal(INTERVALL_MAX, 16);
  assert.equal(intervallBegrenzen(1), 4); assert.equal(intervallBegrenzen(99), 16);
  assert.equal(intervallBegrenzen("10"), 10); assert.equal(intervallBegrenzen("x"), 8);
});

test("Rampen sind mindestens 50 ms lang", () => { assert.ok(RAMPE >= 0.05); });

test("Original-Genom ergibt neutrale Parameter", () => {
  const p = genZuParameter(urgenom());
  assert.equal(p.tempo, 1);
  assert.equal(p.echoNass, 0);
  assert.equal(p.stotterTiefe, 0);
  assert.equal(p.stotterBasis, 1);
  assert.equal(p.driveTrocken, 1);
  assert.equal(p.gleich, 1);
  assert.equal(p.kreuz, 0);
});

test("Gen → Parameter bleibt für beliebige Genome in sicheren Bereichen", () => {
  const z = zufall(1);
  for (let i = 0; i < 500; i++) {
    const p = genZuParameter(mutieren(urgenom(), 1, z));
    assert.ok(p.echoRueck < 0.6, "Rückkopplung klingt aus");
    assert.ok(p.stotterBasis - p.stotterTiefe / 2 >= 0.1, "Stottern wird nie ganz stumm");
    assert.ok(p.tempo >= 0.8 && p.tempo <= 1.25);
    assert.ok(p.driveTrocken >= 0.199 && p.driveTrocken <= 1);
    assert.ok(Math.abs(p.gleich + p.kreuz - 1) < 1e-9);
  }
  const mono = genZuParameter({ ...urgenom(), breite: 0 });
  assert.equal(mono.gleich, 0.5); assert.equal(mono.kreuz, 0.5);
  const breit = genZuParameter({ ...urgenom(), breite: 1.5 });
  assert.equal(breit.gleich, 1.25); assert.equal(breit.kreuz, -0.25);
});

test("Radar hat einen Punkt je Gen und bleibt im Kreis", () => {
  const z = zufall(2);
  for (let i = 0; i < 100; i++) {
    const punkte = radarPunkte(mutieren(urgenom(), 1, z), 46, 50, 50);
    assert.equal(punkte.length, GEN_NAMEN.length);
    for (const p of punkte) assert.ok(Math.hypot(p.x - 50, p.y - 50) <= 46 + 1e-9);
  }
  assert.notDeepEqual(radarPunkte(urgenom(), 10), radarPunkte({ ...urgenom(), drive: 1 }, 10));
});

test("Stammbaum zeigt die letzten Wahlen mit Abstand", () => {
  const z = zufall(3);
  let v = verlaufNeu(), g = urgenom();
  for (let i = 0; i < 12; i++) { g = mutieren(g, 0.5, z); v = verlaufAnfuegen(v, g); }
  const kette = stammKette(v, 8);
  assert.equal(kette.length, 8);
  assert.equal(kette[0].generation, 5); assert.equal(kette[7].generation, 12);
  assert.ok(kette.every((k) => k.abstand > 0 && k.abstand <= 1));
  assert.deepEqual(stammKette(verlaufNeu()), []);
});

test("Speichern je Song, Lesefehler werden abgefangen", () => {
  const daten = new Map();
  const speicher = { getItem: (k) => daten.get(k) ?? null, setItem: (k, w) => daten.set(k, w) };
  const v = verlaufAnfuegen(verlaufNeu(), mutieren(urgenom(), 0.5, zufall(1)));
  assert.equal(verlaufSchreiben(speicher, "a/b.mp3", v), true);
  assert.notEqual(speicherSchluessel("a"), speicherSchluessel("b"));
  assert.deepEqual(verlaufLesen(speicher, "a/b.mp3"), v);
  assert.deepEqual(verlaufLesen(speicher, "anderer.mp3"), verlaufNeu());
  daten.set(speicherSchluessel("kaputt"), "{nicht json");
  assert.deepEqual(verlaufLesen(speicher, "kaputt"), verlaufNeu());
  const wirft = { getItem() { throw new Error("gesperrt"); }, setItem() { throw new Error("voll"); } };
  assert.deepEqual(verlaufLesen(wirft, "x"), verlaufNeu());
  assert.equal(verlaufSchreiben(wirft, "x", v), false);
  assert.deepEqual(verlaufLesen(null, "x"), verlaufNeu());
  assert.equal(verlaufSchreiben(null, "x", v), false);
});

test("Wahl erzeugt eine neue Generation aus der gewählten Variante", () => {
  const z = evolutionsZustand(zufall(8));
  assert.equal(z.nummer, 1);
  const [a, b] = z.kinder;
  assert.notDeepEqual(a, b);
  z.waehlen(1);
  assert.equal(z.nummer, 2);
  assert.deepEqual(z.eltern, b);
  assert.equal(z.verlauf.eintraege.length, 1);
  assert.deepEqual(z.verlauf.eintraege[0].genom, b);
  assert.notDeepEqual(z.kinder, [a, b]);
  const vor = z.nummer;
  z.neueKinder();
  assert.equal(z.nummer, vor);
  z.original();
  assert.equal(z.nummer, 1); assert.deepEqual(z.eltern, urgenom()); assert.equal(z.verlauf.eintraege.length, 0);
});

test("Stärke 0 lässt die Kinder dem Elternteil gleichen", () => {
  const z = evolutionsZustand(zufall(8));
  z.staerke = 0;
  z.neueKinder();
  assert.deepEqual(z.kinder[0], z.eltern); assert.deepEqual(z.kinder[1], z.eltern);
});

test("Deskriptor des Werkzeugs", () => {
  assert.equal(werkzeug.id, "evolution");
  assert.equal(werkzeug.gruppe, "Live");
  assert.equal(typeof werkzeug.preview.zeichnen, "function");
  assert.equal(typeof werkzeug.mount, "function");
  for (const g of GEN_NAMEN) assert.ok(GENE[g]);
});
