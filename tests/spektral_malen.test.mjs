import assert from "node:assert/strict";
import { test } from "node:test";
import {
  undoStapel, mausZuFrameBand, pinselRadien, stuetzpunkte, ausschnittBereich, farbe, bildDaten, aufbereiten,
  schleifenAnteil, inStuecken, werkzeug, UNDO_SCHRITTE, UEBERBLENDUNG,
} from "../web/js/spektral_malen.js";
import { maskeNeu, pinsel, logFrequenzZeile, stft, istft, StftLauf, IstftLauf } from "../web/js/spektral_kern.js";

test("Rückgängig-Stapel hält mindestens 20 Schritte und gibt sie in umgekehrter Reihenfolge zurück", () => {
  assert.ok(UNDO_SCHRITTE >= 20);
  const u = undoStapel();
  for (let i = 0; i < 30; i++) u.merken(i);
  assert.equal(u.tiefe, UNDO_SCHRITTE);
  assert.equal(u.zurueck(), 29);
  assert.equal(u.zurueck(), 28);
  for (let i = 0; i < UNDO_SCHRITTE; i++) u.zurueck();
  assert.equal(u.kann, false);
  assert.equal(u.zurueck(), undefined);
});

test("Mausposition → Frame und Band folgt der logarithmischen Achse", () => {
  const frames = 100, baender = 1025, hoehe = 400, breite = 800;
  assert.deepEqual(mausZuFrameBand(0, 0, breite, hoehe, frames, baender), { frame: 0, band: baender - 1 });
  const unten = mausZuFrameBand(breite, hoehe - 1, breite, hoehe, frames, baender);
  assert.equal(unten.frame, frames - 1);
  assert.equal(unten.band, 1);
  const mitte = mausZuFrameBand(400, 200, breite, hoehe, frames, baender);
  assert.ok(Math.abs(mitte.frame - 49.6) < 0.5);
  assert.ok(Math.abs(logFrequenzZeile(mitte.band, baender, hoehe) - 200) <= 1);
  // außerhalb wird begrenzt
  assert.equal(mausZuFrameBand(-50, 9999, breite, hoehe, frames, baender).band, 1);
});

test("Pinselradius wächst mit der Höhe auf der log. Achse und bleibt mindestens 1", () => {
  const tief = pinselRadien(10, 380, 800, 400, 100, 1025), hoch = pinselRadien(10, 40, 800, 400, 100, 1025);
  assert.ok(hoch.radius > tief.radius);
  assert.ok(tief.radius >= 1 && tief.radiusFrames >= 1);
});

test("Stützpunkte schließen Lücken beim schnellen Ziehen", () => {
  assert.deepEqual(stuetzpunkte(null, { x: 5, y: 5 }, 4), [{ x: 5, y: 5 }]);
  const p = stuetzpunkte({ x: 0, y: 0 }, { x: 20, y: 0 }, 5);
  assert.equal(p.length, 4);
  assert.deepEqual(p.at(-1), { x: 20, y: 0 });
});

test("Ausschnitt: 8 s, Startpunkt per Regler, kurze Songs werden nicht überschritten", () => {
  assert.deepEqual(ausschnittBereich(100, 48000, 0), { start: 0, laenge: 384000 });
  assert.deepEqual(ausschnittBereich(100, 48000, 1), { start: 92 * 48000, laenge: 384000 });
  assert.deepEqual(ausschnittBereich(5, 48000, 0.5), { start: 0, laenge: 240000 });
});

test("Farbskala: hell = laut; Bild hat die gewünschte Größe und folgt der Maske", () => {
  const leise = farbe(1e-6, 1), laut = farbe(1, 1);
  assert.ok(laut[0] + laut[1] + laut[2] > leise[0] + leise[1] + leise[2]);
  const frames = 4, baender = 33, betrag = new Float32Array(frames * baender).fill(1);
  const m = maskeNeu(frames, baender);
  for (let f = 0; f < frames; f++) pinsel(m, { frame: f, band: 10, radius: 2, radiusFrames: 1, modus: "radieren" });
  const mit = bildDaten(betrag, m, frames, baender, 8, 16, 1), ohne = bildDaten(betrag, null, frames, baender, 8, 16, 1);
  assert.equal(mit.length, 8 * 16 * 4);
  assert.notDeepEqual(Array.from(mit), Array.from(ohne));
});

test("Aufbereiten begrenzt weich und blendet die Schleifenränder aus", () => {
  const x = new Float32Array(4800).fill(1);
  aufbereiten(x, 48000);
  assert.ok(x.every((v) => v <= 1));
  assert.equal(x[0], 0);
  assert.ok(Math.abs(x[2400] - 0.9 - 0.1 * Math.tanh(1)) < 1e-4);
  assert.ok(UEBERBLENDUNG <= 0.05);
});

test("Abspielmarke läuft als Schleife", () => {
  assert.equal(schleifenAnteil(2, 8), 0.25);
  assert.equal(schleifenAnteil(9, 8), 0.125);
  assert.equal(schleifenAnteil(1, 0), 0);
});

test("stückweises STFT/ISTFT liefert dasselbe wie der Durchlauf in einem Zug und teilt die Arbeit", async () => {
  const x = new Float32Array(48000); for (let i = 0; i < x.length; i++) x[i] = Math.sin(i * 0.05);
  const ganz = stft(x), lauf = new StftLauf(x);
  let stuecke = 0;
  assert.equal(await inStuecken(lauf, { ms: 0.0001, warten: async () => { stuecke++; } }), true);
  assert.ok(stuecke > 5);
  assert.deepEqual(lauf.ergebnis().betrag, ganz.betrag);
  const il = new IstftLauf(ganz.betrag, ganz.phase, { laenge: x.length });
  await inStuecken(il, { ms: 0.0001, warten: async () => {} });
  assert.deepEqual(il.ergebnis(), istft(ganz.betrag, ganz.phase, { laenge: x.length }));
});

test("inStuecken bricht ab, wenn eine neuere Berechnung läuft", async () => {
  const lauf = new StftLauf(new Float32Array(48000));
  assert.equal(await inStuecken(lauf, { ms: 0.0001, abgebrochen: () => true, warten: async () => {} }), false);
});

test("Deskriptor: id, Gruppe, Vorschau und mount", () => {
  assert.equal(werkzeug.id, "spektral");
  assert.equal(werkzeug.gruppe, "Live");
  assert.equal(typeof werkzeug.preview.zeichnen, "function");
  assert.equal(typeof werkzeug.mount, "function");
});
