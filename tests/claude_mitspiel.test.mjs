// Prüft die reine Logik von „Claude spielt mit“. Aufruf: node --test tests/claude_mitspiel.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { dichte, klangAktion, wirkung, echoAnteil, filterOeffnung, ereignisSymbol, istStill } from "../web/js/claude_mitspiel_logik.js";

const werk = (werkzeug) => ({ art: "werkzeug", werkzeug });

test("klangAktion: Datei-Werkzeuge geben einen Filter-Puls", () => {
  for (const n of ["Edit", "Write", "NotebookEdit"]) assert.equal(klangAktion(werk(n)).typ, "puls");
});

test("klangAktion: Befehle geben einen Filter-Sweep", () => {
  for (const n of ["Bash", "PowerShell"]) assert.equal(klangAktion(werk(n)).typ, "sweep");
});

test("klangAktion: Lesen gibt einen leisen Echo-Tupfer", () => {
  for (const n of ["Read", "Grep", "Glob"]) {
    const a = klangAktion(werk(n));
    assert.equal(a.typ, "tupfer");
    assert.ok(a.staerke <= 0.5);
  }
});

test("klangAktion: unbekannte Werkzeuge geben einen noch leiseren Tupfer, keinen Fehler", () => {
  for (const e of [werk("Seltsam"), werk(""), { art: "werkzeug" }]) {
    const a = klangAktion(e, {});
    assert.equal(a.typ, "tupfer");
    assert.ok(a.staerke < klangAktion(werk("Read")).staerke);
  }
});

test("klangAktion: Fehler, Frage und Fertig haben je eine eigene Aktion", () => {
  assert.equal(klangAktion({ art: "fehler", werkzeug: "Bash" }).typ, "scratch");
  const frage = klangAktion({ art: "frage" });
  assert.equal(frage.typ, "bremse");
  assert.equal(frage.dauer, 0);
  assert.equal(klangAktion({ art: "fertig" }).typ, "ausklang");
});

test("klangAktion: jede Art liefert eine eindeutige Aktion", () => {
  const typen = [werk("Edit"), werk("Bash"), werk("Read"), { art: "fehler" }, { art: "frage" }, { art: "fertig" }]
    .map((e) => klangAktion(e).typ);
  assert.equal(new Set(typen).size, typen.length);
});

test("klangAktion: unbekannte Art und fehlende Eingaben ergeben null, kein Fehler", () => {
  assert.equal(klangAktion({ art: "?" }), null);
  assert.equal(klangAktion(null), null);
  assert.equal(klangAktion(undefined, undefined), null);
});

test("klangAktion: nach einer Frage löst das nächste Ereignis die Bremse", () => {
  assert.equal(klangAktion(werk("Edit"), { haelt: true }).loesen, true);
  assert.equal(klangAktion(werk("Edit"), { haelt: false }).loesen, false);
  assert.equal(klangAktion(werk("Edit")).loesen, false);
});

test("klangAktion: dichte Arbeit klingt kräftiger, deterministisch", () => {
  const leise = klangAktion(werk("Edit"), { dichte: 0 });
  const laut = klangAktion(werk("Edit"), { dichte: 1 });
  assert.ok(laut.staerke > leise.staerke);
  assert.deepEqual(klangAktion(werk("Edit"), { dichte: 0.5 }), klangAktion(werk("Edit"), { dichte: 0.5 }));
});

test("dichte: ohne Ereignisse 0", () => {
  assert.equal(dichte([], 1000), 0);
  assert.equal(dichte(null, 1000), 0);
});

test("dichte: gleichmäßig, 30 Ereignisse in der Minute ergeben 0,5; 60 und mehr ergeben 1", () => {
  const jede2 = Array.from({ length: 30 }, (_, i) => ({ zeit: 1000 - 1 - i * 2 }));
  assert.equal(dichte(jede2, 1000), 0.5);
  const jede = Array.from({ length: 60 }, (_, i) => ({ zeit: 1000 - 1 - i }));
  assert.equal(dichte(jede, 1000), 1);
  assert.equal(dichte([...jede, ...jede], 1000), 1);
});

test("dichte: eine Spitze zählt, bis sie älter als 60 Sekunden ist", () => {
  const spitze = Array.from({ length: 90 }, (_, i) => ({ zeit: 990 + i * 0.01 }));
  assert.equal(dichte(spitze, 1000), 1);
  assert.equal(dichte(spitze, 1049), 1);
  assert.equal(dichte(spitze, 1051), 0);
});

test("dichte: Ereignisse aus der Zukunft zählen nicht", () => {
  assert.equal(dichte([{ zeit: 2000 }], 1000), 0);
});

test("echoAnteil und filterOeffnung wachsen mit der Dichte und bleiben im Bereich", () => {
  assert.ok(echoAnteil(1) > echoAnteil(0));
  assert.ok(filterOeffnung(1) > filterOeffnung(0));
  assert.equal(filterOeffnung(5), filterOeffnung(1));
  assert.ok(echoAnteil(0) >= 0 && echoAnteil(1) <= 1);
});

test("wirkung: Aktionen enden, die Bremse hält, Scratch spielt kurz rückwärts", () => {
  for (const e of [werk("Edit"), werk("Bash"), werk("Read"), { art: "fertig" }]) {
    const a = klangAktion(e);
    assert.equal(wirkung(a, 0).fertig, false);
    assert.equal(wirkung(a, a.dauer + 0.01).fertig, true);
  }
  const bremse = klangAktion({ art: "frage" });
  assert.equal(wirkung(bremse, 9999).fertig, false);
  const scratch = klangAktion({ art: "fehler" });
  assert.equal(wirkung(scratch, 0.1).rueckwaerts, true);
  assert.equal(wirkung(scratch, 0.3).rueckwaerts, false);
  assert.equal(wirkung(null, 0).fertig, true);
});

test("ereignisSymbol und istStill", () => {
  assert.equal(ereignisSymbol({ art: "frage" }).zeichen, "?");
  assert.equal(ereignisSymbol(werk("Bash")).text, "Bash");
  assert.equal(ereignisSymbol(null).zeichen, "·");
  assert.equal(istStill(1000, 1100), false);
  assert.equal(istStill(1000, 1120), true);
  assert.equal(istStill(NaN, 1000), true);
});
