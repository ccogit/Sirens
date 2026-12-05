// Bewegungserkennung aus dem Kamerabild, ohne Modell und ohne DOM: zwei Hände als Bewegungsschwerpunkte der linken
// und rechten Bildhälfte (wie in einem Selfie-Bild gespiegelt), daraus Gesten und Steuerwerte.

export const SCHWELLE = 28;        // Graustufen-Unterschied (0…255), ab dem ein Pixel als bewegt gilt
export const MIN_STAERKE = 0.02;   // darunter gilt eine Bildhälfte als ruhig (Anteil bewegter Pixel, auf 0…1 skaliert)
export const HALTEN_S = 0.5;       // so lange bleibt die letzte Handposition stehen, wenn die Messung ausfällt
export const STILL_S = 1;          // beide Hände so lange ohne Bewegung → Einfrieren
export const WISCHEN_S = 0.35;     // Zeitfenster der Wischgeste
export const WISCHEN_WEG = 0.3;    // so viel Bildbreite (0…1) muss die Hand darin zurücklegen
const VOLL = 0.06;                 // Anteil bewegter Pixel einer Hälfte, der Stärke 1 ergibt

const klemme = (x) => Math.min(1, Math.max(0, x));
const grau = (d, i) => (77 * d[i] + 150 * d[i + 1] + 29 * d[i + 2]) >> 8;

// Bewegungsmaske: 1 = bewegt. Einzelne Rauschpixel fallen weg (mindestens 3 bewegte Nachbarn von 8 nötig).
export function differenz(vorher, jetzt, schwelle = SCHWELLE) {
  const { width: b, height: hoehe } = jetzt;
  const roh = new Uint8Array(b * hoehe);
  const a = vorher.data, c = jetzt.data;
  for (let p = 0, i = 0; p < roh.length; p += 1, i += 4) {
    const d = grau(c, i) - grau(a, i);
    if (d > schwelle || d < -schwelle) roh[p] = 1;
  }
  const maske = new Uint8Array(roh.length);
  for (let y = 1; y < hoehe - 1; y += 1) {
    for (let x = 1; x < b - 1; x += 1) {
      const p = y * b + x;
      if (!roh[p]) continue;
      const n = roh[p - 1] + roh[p + 1] + roh[p - b] + roh[p + b] + roh[p - b - 1] + roh[p - b + 1] + roh[p + b - 1] + roh[p + b + 1];
      if (n >= 3) maske[p] = 1;
    }
  }
  return { width: b, height: hoehe, maske };
}

// Schwerpunkt je Bildhälfte. Die Anzeige ist gespiegelt: die linke Bildhälfte der Kamera ist die rechte Hand.
// x, y in 0…1 (x gespiegelt, y von oben), staerke 0…1; null bei zu wenig Bewegung.
export function schwerpunkte(m) {
  const { width: b, height: hoehe, maske } = m;
  const mitte = b >> 1;
  const hand = (von, bis) => {
    let n = 0, sx = 0, sy = 0;
    for (let y = 0; y < hoehe; y += 1) {
      for (let x = von, p = y * b + von; x < bis; x += 1, p += 1) {
        if (maske[p]) { n += 1; sx += x; sy += y; }
      }
    }
    const staerke = klemme(n / ((bis - von) * hoehe * VOLL));
    if (!n || staerke < MIN_STAERKE) return null;
    return { x: 1 - (sx / n + 0.5) / b, y: (sy / n + 0.5) / hoehe, staerke };
  };
  return { links: hand(mitte, b), rechts: hand(0, mitte) };
}

// Glättung mit Halten: zustand ist null oder das Ergebnis des letzten Aufrufs, messung das Ergebnis von
// schwerpunkte(), t die Zeit in Sekunden. Ohne Messung bleibt die letzte Position bis HALTEN_S stehen.
export function glaetten(zustand, messung, alpha = 0.4, t = (zustand?.t ?? 0) + 0.05) {
  const seite = (alt, neu) => {
    if (neu) {
      if (!alt) return { x: neu.x, y: neu.y, staerke: neu.staerke, zuletzt: t };
      return {
        x: alt.x + alpha * (neu.x - alt.x), y: alt.y + alpha * (neu.y - alt.y),
        staerke: alt.staerke + alpha * (neu.staerke - alt.staerke), zuletzt: t,
      };
    }
    return alt && t - alt.zuletzt <= HALTEN_S ? alt : null;
  };
  return { t, links: seite(zustand?.links, messung?.links), rechts: seite(zustand?.rechts, messung?.rechts) };
}

// verlauf: Einträge { t, links, rechts } (rohe Messungen, null = ruhig), älteste zuerst.
// Liefert "wischen", "stillhalten" oder "fuehren".
export function gesten(verlauf) {
  if (!verlauf || verlauf.length < 2) return "fuehren";
  const ende = verlauf[verlauf.length - 1].t;
  const kurz = verlauf.filter((e) => ende - e.t <= WISCHEN_S);
  for (const seite of ["links", "rechts"]) {
    const punkte = kurz.filter((e) => e[seite]).map((e) => e[seite].x);
    if (punkte.length < 3) continue;
    const weg = punkte[punkte.length - 1] - punkte[0];
    let gleich = true;
    for (let i = 1; i < punkte.length; i += 1) if ((punkte[i] - punkte[i - 1]) * weg < -0.02) gleich = false;
    if (gleich && Math.abs(weg) >= WISCHEN_WEG) return "wischen";
  }
  const still = ende - verlauf[0].t >= STILL_S - 1e-9 && verlauf.every((e) => !e.links && !e.rechts);
  return still ? "stillhalten" : "fuehren";
}

// Steuerwerte aus den geglätteten Händen. Fehlt eine Hand: Filter offen, Echo aus, Breite mittig.
export function steuerwerte(zustand) {
  const hoehe = (h) => klemme((0.85 - h.y) / 0.7);   // Handhöhe: oberes Sechstel = 1, unteres = 0
  const l = zustand?.links, r = zustand?.rechts;
  return {
    filter: r ? hoehe(r) : 1,
    echo: l ? hoehe(l) : 0,
    breite: l && r ? klemme(Math.abs(r.x - l.x) / 0.8) : 0.5,
  };
}
