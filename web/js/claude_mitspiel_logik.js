// Claude spielt mit: reine Logik. Ein Ereignis von Claude Code wird zu einer Klangaktion; die Ereignisrate der
// letzten Minute bestimmt Echo und Filteröffnung. Deterministisch, ohne DOM und ohne Audio.

export const FENSTER = 60;        // Sekunden, über die die Dichte gemessen wird
export const VOLL = 60;           // Ereignisse pro Minute, ab denen die Dichte 1 ist
export const STILL_NACH = 120;    // Sekunden ohne Ereignis, ab denen Claude „still“ ist

const DATEI = new Set(["Edit", "Write", "NotebookEdit", "MultiEdit"]);
const BEFEHL = new Set(["Bash", "PowerShell"]);
const LESEN = new Set(["Read", "Grep", "Glob"]);

const klemme = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

// Dichte 0…1: Ereignisse der letzten 60 Sekunden, 60 oder mehr ergeben 1. `zeit` und `jetzt` in Unix-Sekunden.
export function dichte(ereignisse, jetzt) {
  let n = 0;
  for (const e of ereignisse || []) {
    const alter = jetzt - Number(e?.zeit);
    if (alter >= 0 && alter <= FENSTER) n += 1;
  }
  return klemme(n / VOLL);
}

// Ruhige Zeiten klingen dumpfer und trocken, dichte Arbeit offen und mit Echo (Werte für `ton.flaeche(x, y)`).
export const filterOeffnung = (d) => 0.3 + 0.2 * klemme(d);   // x: 0,3 = gedämpft … 0,5 = offen
export const echoAnteil = (d) => 0.05 + 0.45 * klemme(d);     // y: 0 = trocken

// Ereignis → Aktion. `zustand`: { dichte, haelt } (haelt: eine Bremse wartet auf das nächste Ereignis).
// Jede Aktion hat `typ`, `dauer` (Sekunden; 0 = hält) und `staerke` 0…1; `loesen` hebt eine gehaltene Bremse auf.
export function klangAktion(ereignis, zustand = {}) {
  const art = ereignis?.art;
  const d = klemme(Number(zustand?.dichte) || 0);
  const loesen = Boolean(zustand?.haelt);
  const stark = 0.6 + 0.4 * d;
  let aktion;
  if (art === "werkzeug") {
    const name = String(ereignis.werkzeug || "");
    if (DATEI.has(name)) aktion = { typ: "puls", dauer: 0.35, staerke: stark };
    else if (BEFEHL.has(name)) aktion = { typ: "sweep", dauer: 1.2, staerke: stark };
    else if (LESEN.has(name)) aktion = { typ: "tupfer", dauer: 0.5, staerke: 0.5 };
    else aktion = { typ: "tupfer", dauer: 0.4, staerke: 0.3 };       // unbekanntes Werkzeug: leiser Tupfer
  } else if (art === "fehler") aktion = { typ: "scratch", dauer: 0.25, staerke: 1 };
  else if (art === "frage") aktion = { typ: "bremse", dauer: 0, staerke: 1 };
  else if (art === "fertig") aktion = { typ: "ausklang", dauer: 4, staerke: 1 };
  else return null;
  return { ...aktion, loesen };
}

// Verlauf einer Aktion nach `t` Sekunden: Verschiebung von Filter (dx) und Echo (dy) gegenüber dem Grundzustand,
// ob rückwärts gespielt wird und ob die Aktion vorbei ist. Die Bremse hält (nie fertig, bis sie gelöst wird).
export function wirkung(aktion, t) {
  if (!aktion) return { dx: 0, dy: 0, rueckwaerts: false, fertig: true };
  const s = aktion.staerke ?? 1;
  const p = aktion.dauer > 0 ? clampT(t / aktion.dauer) : 0;
  const huegel = Math.sin(Math.PI * p);
  switch (aktion.typ) {
    case "puls": return { dx: 0.2 * s * huegel, dy: 0, rueckwaerts: false, fertig: p >= 1 };
    case "sweep": return { dx: (-0.28 + 0.56 * p) * s * (p < 1 ? 1 : 0), dy: 0.15 * s * huegel, rueckwaerts: false, fertig: p >= 1 };
    case "tupfer": return { dx: 0, dy: 0.4 * s * huegel, rueckwaerts: false, fertig: p >= 1 };
    case "scratch": return { dx: 0, dy: 0, rueckwaerts: p < 1, fertig: p >= 1 };
    case "bremse": return { dx: -0.1, dy: 0.2, rueckwaerts: false, fertig: false };
    case "ausklang": return { dx: -0.25 * huegel, dy: 0.45 * huegel * (1 - p * 0.3), rueckwaerts: false, fertig: p >= 1 };
    default: return { dx: 0, dy: 0, rueckwaerts: false, fertig: true };
  }
}

function clampT(p) { return Number.isFinite(p) ? klemme(p) : 0; }

// Symbol und Beschriftung eines Ereignisses für die Leiste.
export function ereignisSymbol(ereignis) {
  switch (ereignis?.art) {
    case "werkzeug": {
      const n = String(ereignis.werkzeug || "");
      if (DATEI.has(n)) return { zeichen: "✎", text: n };
      if (BEFEHL.has(n)) return { zeichen: "›_", text: n };
      if (LESEN.has(n)) return { zeichen: "👁", text: n };
      return { zeichen: "•", text: n || "Werkzeug" };
    }
    case "fehler": return { zeichen: "✕", text: ereignis.werkzeug ? `Fehler: ${ereignis.werkzeug}` : "Fehler" };
    case "frage": return { zeichen: "?", text: "Rückfrage" };
    case "fertig": return { zeichen: "✓", text: "Fertig" };
    default: return { zeichen: "·", text: "" };
  }
}

// Claude ist still, wenn das letzte Ereignis (oder der Start) mehr als zwei Minuten zurückliegt.
export function istStill(letzteZeit, jetzt) {
  return !Number.isFinite(letzteZeit) || jetzt - letzteZeit >= STILL_NACH;
}
