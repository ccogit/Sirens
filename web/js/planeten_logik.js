// Stem-Planeten: reine Logik (ohne DOM, ohne Web Audio).
// Koordinaten: Sonne im Ursprung, Bahnradius 0…1 (1 = Rand der Szene), Winkel in Radiant.
export const R_MIN = 0.06;
export const R_MAX = 1;
export const ENTPRELL_S = 1;
const FARBEN = { vocals: "#ff8fb1", drums: "#ffd166", bass: "#7debd2", other: "#8eb8ff", guitar: "#c7a4ff", piano: "#b0d9a0" };
const FALLBACK = ["#ff8fb1", "#ffd166", "#7debd2", "#8eb8ff", "#c7a4ff", "#b0d9a0", "#f4a261", "#e9c46a"];
const MASSEN = { vocals: 1, drums: 1.4, bass: 1.8, other: 1.2, guitar: 1, piano: 0.9 };
const FEDER = 6;       // Rückstellung des Radius zur Kreisbahn
const DAEMPF_R = 2.4;  // Dämpfung der Radialbewegung
const DAEMPF_W = 1.2;  // Rückkehr der Winkelgeschwindigkeit zur Kreisbahn
const MAX_TEIL = 0.02; // größter interner Teilschritt in Sekunden
const ZWEI_PI = Math.PI * 2;

const klemme = (x, a, b) => Math.min(b, Math.max(a, x));
const kreisOmega = (radius) => 0.45 / Math.sqrt(radius / 0.28);

export function planetGroesse(planet) { return 0.035 + 0.012 * planet.masse; }

export function systemNeu(spuren) {
  const namen = (spuren || []).map((s) => (typeof s === "string" ? s : s.name)).filter(Boolean);
  const n = namen.length;
  const planeten = namen.map((name, i) => {
    const radius = n > 1 ? 0.28 + 0.55 * (i / (n - 1)) : 0.5;
    const winkel = (i / Math.max(1, n)) * ZWEI_PI;
    const omega = kreisOmega(radius);
    return {
      id: name, name, radius0: radius, winkel0: winkel, omega0: omega,
      masse: MASSEN[name] || 1, farbe: FARBEN[name] || FALLBACK[i % FALLBACK.length],
      r: radius, winkel, dr: 0, omega,
    };
  });
  return { planeten, zeit: 0, treffer: {} };
}

function finden(system, id) {
  const p = system.planeten.find((q) => q.id === id);
  if (!p) throw new Error("Unbekannter Planet: " + id);
  return p;
}

export function position(planet) {
  return { x: Math.cos(planet.winkel) * planet.r, y: Math.sin(planet.winkel) * planet.r };
}

function teilschritt(system, dt) {
  for (const p of system.planeten) {
    p.dr += (-FEDER * (p.r - p.radius0) - DAEMPF_R * p.dr) * dt;
    p.omega += (-DAEMPF_W * (p.omega - p.omega0)) * dt;
    p.r += p.dr * dt;
    if (p.r < R_MIN) { p.r = R_MIN; if (p.dr < 0) p.dr = 0; }
    if (p.r > R_MAX) { p.r = R_MAX; if (p.dr > 0) p.dr = 0; }
    p.winkel = (p.winkel + p.omega * dt) % ZWEI_PI;
    if (p.winkel < 0) p.winkel += ZWEI_PI;
  }
}

// Bewegt alle Planeten um dt Sekunden (stabil bis 0,1 s dank interner Teilschritte).
export function schritt(system, dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const gesamt = Math.min(dt, 0.25);
  const n = Math.ceil(gesamt / MAX_TEIL);
  for (let i = 0; i < n; i++) teilschritt(system, gesamt / n);
  system.zeit += gesamt;
}

// impuls: Zahl (tangential, Radiant/s) oder { radial, tangential }; die Masse dämpft den Anstoß.
export function anstossen(system, id, impuls) {
  const p = finden(system, id);
  const radial = typeof impuls === "number" ? 0 : (impuls?.radial || 0);
  const tang = typeof impuls === "number" ? impuls : (impuls?.tangential || 0);
  p.dr = klemme(p.dr + radial / p.masse, -2, 2);
  p.omega = klemme(p.omega + tang / p.masse, -6, 6);
}

// Ziehen: setzt den Planeten an eine Stelle; sie wird seine neue Kreisbahn.
export function platzieren(system, id, x, y) {
  const p = finden(system, id);
  const r = klemme(Math.hypot(x, y), R_MIN, R_MAX);
  p.r = r; p.radius0 = r; p.dr = 0;
  p.winkel = (Math.atan2(y, x) + ZWEI_PI) % ZWEI_PI;
  p.omega0 = (p.omega0 < 0 ? -1 : 1) * kreisOmega(r);
  p.omega = p.omega0;
}

// Alle zurück auf die Startbahnen.
export function ordnung(system) {
  const neu = systemNeu(system.planeten.map((p) => p.name));
  system.planeten = neu.planeten;
  system.treffer = {};
}

// Paare, die sich berühren; je Paar höchstens einmal pro Sekunde (Systemzeit).
export function zusammenstoesse(system) {
  const paare = [];
  const ps = system.planeten;
  for (let i = 0; i < ps.length; i++) {
    for (let j = i + 1; j < ps.length; j++) {
      const a = position(ps[i]), b = position(ps[j]);
      if (Math.hypot(a.x - b.x, a.y - b.y) >= planetGroesse(ps[i]) + planetGroesse(ps[j])) continue;
      const schluessel = ps[i].id + "|" + ps[j].id;
      const letzte = system.treffer[schluessel];
      if (letzte !== undefined && system.zeit - letzte < ENTPRELL_S) continue;
      system.treffer[schluessel] = system.zeit;
      paare.push([ps[i].id, ps[j].id]);
    }
  }
  return paare;
}

// Nah an der Sonne = laut (kubischer Abfall); Pan aus dem Winkel (rechts = +1, links = -1).
export function mixWerte(planet) {
  const nah = 1 - klemme((planet.r - R_MIN) / (R_MAX - R_MIN), 0, 1);
  return { lautstaerke: nah ** 3, pan: klemme(Math.cos(planet.winkel), -1, 1) };
}

// Kinetische plus Federenergie aller Planeten (zum Prüfen der Stabilität).
export function energie(system) {
  let e = 0;
  for (const p of system.planeten) {
    e += 0.5 * p.masse * (p.dr * p.dr + (p.r * p.omega) ** 2) + 0.5 * FEDER * p.masse * (p.r - p.radius0) ** 2;
  }
  return e;
}
