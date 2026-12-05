import test from "node:test";
import assert from "node:assert/strict";
import { systemNeu, schritt, anstossen, zusammenstoesse, mixWerte, platzieren, ordnung, energie, ENTPRELL_S }
  from "../web/js/planeten_logik.js";

const SPUREN = ["vocals", "drums", "bass", "other"];

test("systemNeu legt je Spur einen Planeten an", () => {
  const s = systemNeu(SPUREN);
  assert.equal(s.planeten.length, 4);
  for (const p of s.planeten) for (const k of ["r", "winkel", "omega", "masse", "farbe"]) assert.ok(p[k] !== undefined);
});

test("Lautstärke fällt mit dem Abstand zur Sonne (kubisch)", () => {
  const p = systemNeu(["bass"]).planeten[0];
  const werte = [0.06, 0.3, 0.6, 1].map((r) => { p.r = r; return mixWerte(p).lautstaerke; });
  for (let i = 1; i < werte.length; i++) assert.ok(werte[i] < werte[i - 1]);
  assert.equal(werte[0], 1);
  assert.equal(werte[3], 0);
  p.r = 0.53; // halbe Strecke: 0,5^3
  assert.ok(Math.abs(mixWerte(p).lautstaerke - 0.125) < 1e-9);
});

test("Pan folgt dem Winkel", () => {
  const p = systemNeu(["drums"]).planeten[0];
  p.winkel = 0; assert.ok(Math.abs(mixWerte(p).pan - 1) < 1e-9);
  p.winkel = Math.PI; assert.ok(Math.abs(mixWerte(p).pan + 1) < 1e-9);
  p.winkel = Math.PI / 2; assert.ok(Math.abs(mixWerte(p).pan) < 1e-9);
});

test("Energie bleibt nach 1000 Schritten begrenzt", () => {
  const s = systemNeu(SPUREN);
  anstossen(s, "bass", { radial: 3, tangential: 4 });
  anstossen(s, "vocals", 5);
  const start = energie(s);
  let max = start;
  for (let i = 0; i < 1000; i++) {
    schritt(s, i % 2 ? 0.1 : 0.016);
    max = Math.max(max, energie(s));
    for (const p of s.planeten) assert.ok(Number.isFinite(p.r) && p.r >= 0.06 && p.r <= 1);
  }
  assert.ok(max <= start * 1.5 + 1e-6, "Energie wuchs: " + max + " vs " + start);
  assert.ok(energie(s) < start);
});

test("Zusammenstoß wird erkannt und entprellt", () => {
  const s = systemNeu(SPUREN);
  platzieren(s, "vocals", 0.5, 0);
  platzieren(s, "drums", 0.51, 0.01);
  assert.deepEqual(zusammenstoesse(s), [["vocals", "drums"]]);
  assert.deepEqual(zusammenstoesse(s), []);
  s.zeit += ENTPRELL_S * 0.5;
  assert.deepEqual(zusammenstoesse(s), []);
  s.zeit += ENTPRELL_S * 0.6;
  assert.equal(zusammenstoesse(s).length, 1);
});

test("Ohne Berührung kein Zusammenstoß; Ordnung stellt Startbahnen her", () => {
  const s = systemNeu(SPUREN);
  assert.deepEqual(zusammenstoesse(s), []);
  const r0 = s.planeten[2].r;
  platzieren(s, "bass", 0.1, 0.1);
  assert.notEqual(s.planeten[2].r, r0);
  ordnung(s);
  assert.equal(s.planeten[2].r, r0);
});
