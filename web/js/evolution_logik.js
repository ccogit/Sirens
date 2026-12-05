// Evolution von Klangvarianten: reine Logik ohne DOM und ohne Web Audio.
// Ein Genom ist ein Objekt aus Effekt-Parametern (Gene); die gewählte Variante bringt die nächste Generation hervor.
//
// Das Gen `tonhoehe` (±3 Halbtöne) fehlt mit Absicht: Die Wiedergabe verbiegt Tempo und Tonhöhe über dieselbe
// `playbackRate` der Quelle, beides ist also nicht unabhängig kombinierbar (eine eigene Tonhöhenverschiebung wäre
// ein Granular-/Phasenvocoder-Effekt und läge außerhalb dieses Umfangs). `tempo` deckt die Kopplung ab.

// Gene mit Grenzen; `log` = logarithmische Skala (Frequenzen, Zeiten, Tempo).
export const GENE = Object.freeze({
  tiefpass: { min: 200, max: 20000, log: true, neutral: 20000 },
  hochpass: { min: 20, max: 2000, log: true, neutral: 20 },
  resonanz: { min: 0.5, max: 12, log: false, neutral: 0.7 },
  echoZeit: { min: 0.05, max: 0.8, log: true, neutral: 0.3 },
  echoAnteil: { min: 0, max: 0.7, log: false, neutral: 0 },
  drive: { min: 0, max: 1, log: false, neutral: 0 },
  tempo: { min: 0.8, max: 1.25, log: true, neutral: 1 },
  stotterRate: { min: 0, max: 8, log: false, neutral: 0 },
  breite: { min: 0, max: 1.5, log: false, neutral: 1 },
});
export const GEN_NAMEN = Object.freeze(Object.keys(GENE));

// Zufall mit festem Startwert (mulberry32): gleicher Seed, gleiche Folge.
export function zufall(seed = 1) {
  let s = (Number(seed) >>> 0) || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const begrenzen = (x, a, b) => Math.min(b, Math.max(a, x));
const normal = (zuf) => Math.sqrt(-2 * Math.log(1 - zuf())) * Math.cos(2 * Math.PI * zuf()); // Standardnormal

// Wert → 0…1 auf der Skala des Gens und zurück.
export function aufSkala(name, wert) {
  const g = GENE[name];
  const w = begrenzen(Number.isFinite(wert) ? wert : g.neutral, g.min, g.max);
  return g.log ? Math.log(w / g.min) / Math.log(g.max / g.min) : (w - g.min) / (g.max - g.min);
}
export function vonSkala(name, t) {
  const g = GENE[name];
  const u = begrenzen(t, 0, 1);
  const w = g.log ? g.min * Math.pow(g.max / g.min, u) : g.min + u * (g.max - g.min);
  return begrenzen(w, g.min, g.max);
}

export function urgenom() {
  const genom = {};
  for (const name of GEN_NAMEN) genom[name] = GENE[name].neutral;
  return genom;
}

// Fehlende oder ungültige Gene werden neutral, alles andere wird auf die Grenzen geklemmt.
export function bereinigen(genom) {
  const aus = {};
  for (const name of GEN_NAMEN) {
    const g = GENE[name];
    const w = genom && typeof genom[name] === "number" && Number.isFinite(genom[name]) ? genom[name] : g.neutral;
    aus[name] = begrenzen(w, g.min, g.max);
  }
  return aus;
}

// Mutation: jedes Gen wird auf seiner Skala (0…1) um eine Normalabweichung der Größe staerke·0,5 verschoben.
// staerke 0 → unverändert; 1 → wild.
export function mutieren(genom, staerke, zuf) {
  const aus = bereinigen(genom);
  const s = begrenzen(Number(staerke) || 0, 0, 1);
  if (s === 0) return aus;
  for (const name of GEN_NAMEN) aus[name] = vonSkala(name, aufSkala(name, aus[name]) + normal(zuf) * s * 0.5);
  return aus;
}

// Kreuzung: je Gen entweder von a, von b oder eine Mischung dazwischen (auf der Skala des Gens).
export function kreuzen(a, b, zuf) {
  const ga = bereinigen(a), gb = bereinigen(b);
  const aus = {};
  for (const name of GEN_NAMEN) {
    const r = zuf();
    if (r < 0.35) aus[name] = ga[name];
    else if (r < 0.7) aus[name] = gb[name];
    else {
      const m = zuf();
      aus[name] = vonSkala(name, aufSkala(name, ga[name]) * m + aufSkala(name, gb[name]) * (1 - m));
    }
  }
  return aus;
}

// Nächste Generation aus den Eltern (ein oder zwei Genome): `anzahl` (Standard 2) Kinder, jeweils gekreuzt (bei zwei
// Eltern) und mutiert. Mit Stärke 0 gleichen die Kinder den Eltern.
export function generation(eltern, anzahl = 2, zuf = zufall(1), staerke = 0.3) {
  const liste = (Array.isArray(eltern) ? eltern : [eltern]).filter(Boolean);
  if (!liste.length) liste.push(urgenom());
  const kinder = [];
  for (let i = 0; i < anzahl; i++) {
    const basis = liste.length > 1 ? kreuzen(liste[0], liste[1], zuf) : bereinigen(liste[0]);
    kinder.push(mutieren(basis, staerke, zuf));
  }
  return kinder;
}

// Abstand 0…1: quadratisches Mittel der Unterschiede auf den Gen-Skalen.
export function abstand(a, b) {
  const ga = bereinigen(a), gb = bereinigen(b);
  let summe = 0;
  for (const name of GEN_NAMEN) summe += (aufSkala(name, ga[name]) - aufSkala(name, gb[name])) ** 2;
  return Math.sqrt(summe / GEN_NAMEN.length);
}

// ---- Verlauf der Wahlen -------------------------------------------------------------------------------------

export function verlaufNeu() { return { version: 1, eintraege: [] }; }

export function verlaufAnfuegen(verlauf, genom, nummer = verlauf.eintraege.length + 1) {
  return { version: 1, eintraege: [...verlauf.eintraege, { generation: nummer, genom: bereinigen(genom) }] };
}

export function speichern(verlauf) { return JSON.stringify({ version: 1, eintraege: verlauf.eintraege }); }

// Gegenstück zu `speichern`; liefert bei ungültigem Text einen leeren Verlauf.
export function laden(text) {
  try {
    const roh = typeof text === "string" ? JSON.parse(text) : text;
    if (!roh || !Array.isArray(roh.eintraege)) return verlaufNeu();
    const eintraege = roh.eintraege
      .filter((e) => e && typeof e === "object" && e.genom && typeof e.genom === "object")
      .map((e, i) => ({ generation: Number.isInteger(e.generation) && e.generation > 0 ? e.generation : i + 1, genom: bereinigen(e.genom) }));
    return { version: 1, eintraege };
  } catch { return verlaufNeu(); }
}
