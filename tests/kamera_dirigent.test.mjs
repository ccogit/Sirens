import test from "node:test";
import assert from "node:assert/strict";
import { filterFrequenz, klangWerte, mausWerte, gestenText, punktPosition, werkzeug } from "../web/js/kamera_dirigent.js";

test("filterFrequenz: logarithmisch von 200 Hz bis 20 kHz, steigt mit dem Wert", () => {
  assert.equal(filterFrequenz(0), 200);
  assert.equal(filterFrequenz(1), 20000);
  assert.ok(filterFrequenz(0.25) < filterFrequenz(0.5) && filterFrequenz(0.5) < filterFrequenz(0.75));
  assert.equal(filterFrequenz(-5), 200);
  assert.equal(filterFrequenz(9), 20000);
});

test("klangWerte: Filter und Echo bleiben im Bereich des Tonwerks", () => {
  for (const w of [null, {}, { filter: 0, echo: 1, breite: 1 }, { filter: 9, echo: -4, breite: 7 }]) {
    const k = klangWerte(w);
    assert.ok(k.x >= 0 && k.x <= 0.45, `x=${k.x}`);
    assert.ok(k.y >= 0 && k.y <= 1, `y=${k.y}`);
  }
  assert.deepEqual(klangWerte(null), { x: 0.45, y: 0 });
  assert.ok(klangWerte({ filter: 1, echo: 0, breite: 1 }).y > klangWerte({ filter: 1, echo: 0, breite: 0.5 }).y);
  assert.ok(klangWerte({ filter: 1, echo: 1, breite: 0.5 }).y > klangWerte({ filter: 1, echo: 0.2, breite: 0.5 }).y);
});

test("mausWerte: oben = Filter auf, rechts = mehr Echo, Werte begrenzt", () => {
  assert.deepEqual(mausWerte(0, 0), { filter: 1, echo: 0, breite: 0.5 });
  assert.deepEqual(mausWerte(1, 1), { filter: 0, echo: 1, breite: 0.5 });
  const w = mausWerte(3, -2);
  assert.ok(w.filter === 1 && w.echo === 1);
});

test("gestenText nur bei Einfrieren und Zurückspulen", () => {
  assert.equal(gestenText("fuehren"), "");
  assert.match(gestenText("stillhalten"), /Eingefroren/);
  assert.match(gestenText("wischen"), /Zurückspulen/);
});

test("punktPosition rechnet in Pixel um, null bleibt null", () => {
  assert.equal(punktPosition(null, 320, 240), null);
  const p = punktPosition({ x: 0.5, y: 0.25, staerke: 1 }, 320, 240);
  assert.deepEqual([p.x, p.y], [160, 60]);
  assert.ok(p.r > punktPosition({ x: 0.5, y: 0.25, staerke: 0 }, 320, 240).r);
});

test("Deskriptor: id, Gruppe, eigene Vorschau und mount", () => {
  assert.equal(werkzeug.id, "dirigent");
  assert.equal(werkzeug.gruppe, "Live");
  assert.equal(typeof werkzeug.mount, "function");
  assert.equal(typeof werkzeug.preview.zeichnen, "function");
});
