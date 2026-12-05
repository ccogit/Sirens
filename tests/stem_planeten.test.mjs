import test from "node:test";
import assert from "node:assert/strict";
import { taktDauer, tauschEintrag, lautstaerkeQuelle, imTausch, tauschAufraeumen, tauschZeitplan,
  schnippImpuls, pulsGroesse, tempoVon, werkzeug } from "../web/js/stem_planeten.js";

test("Taktdauer aus Tempo, ersatzweise 2 s", () => {
  assert.equal(taktDauer(120), 2);
  assert.equal(taktDauer(60), 4);
  assert.equal(taktDauer(undefined), 2);
  assert.equal(taktDauer(0), 2);
  assert.equal(taktDauer(1000), 2);
  assert.equal(taktDauer(null, 3), 3);
});

test("Tausch vertauscht die Lautstärkequellen nur im Zeitfenster", () => {
  const t = [tauschEintrag("vocals", "bass", 10, 2)];
  assert.equal(lautstaerkeQuelle(t, "vocals", 11), "bass");
  assert.equal(lautstaerkeQuelle(t, "bass", 11), "vocals");
  assert.equal(lautstaerkeQuelle(t, "drums", 11), "drums");
  assert.equal(lautstaerkeQuelle(t, "vocals", 9.9), "vocals");
  assert.equal(lautstaerkeQuelle(t, "vocals", 12), "vocals");
  assert.ok(imTausch(t, "bass", 10.5));
  assert.deepEqual(tauschAufraeumen(t, 12.5), []);
  assert.equal(tauschAufraeumen(t, 11).length, 1);
});

test("Tausch-Zeitplan rampt hin und zurück mit mindestens 30 ms", () => {
  const z = tauschZeitplan(0.2, 0.9, 5, 7);
  assert.deepEqual(z.map((e) => e.wert), [0.2, 0.9, 0.9, 0.2]);
  assert.ok(z[1].zeit - z[0].zeit >= 0.03);
  assert.equal(z[2].zeit, 7);
  assert.ok(z[3].zeit > 7);
});

test("Schnipp-Impuls und Pulsgröße", () => {
  const i = schnippImpuls(0.5, 0, 0, 1);
  assert.ok(i.tangential > 0);
  assert.equal(i.radial, 0);
  assert.ok(schnippImpuls(0.5, 0, 1, 0).radial > 0);
  assert.equal(pulsGroesse(0), 1);
  assert.ok(pulsGroesse(5) <= 2.6);
});

test("Tempo aus Katalogeintrag und Deskriptor", () => {
  assert.equal(tempoVon({ bpm: 128 }), 128);
  assert.equal(tempoVon({}), null);
  assert.equal(tempoVon(undefined), null);
  assert.equal(werkzeug.id, "planeten");
  assert.equal(werkzeug.gruppe, "Live");
  assert.equal(typeof werkzeug.mount, "function");
  assert.equal(typeof werkzeug.preview.zeichnen, "function");
});
