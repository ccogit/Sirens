// Spektral-Malen: das Spektrogramm eines 8-Sekunden-Ausschnitts als Leinwand. Radieren entfernt Frequenzen,
// Verstärken hebt sie, ein Klecks setzt einen Ton. Nach dem Loslassen wird der Ausschnitt neu berechnet und ohne Lücke
// in die Schleife übernommen. Reine Hilfsfunktionen stehen oben (ohne DOM, testbar); die Oberfläche beginnt bei `mount`.
import {
  StftLauf, IstftLauf, STANDARD, maskeNeu, maskeKopie, maskeZuruecksetzen, pinsel, phaseMischen,
  logFrequenzZeile, zeileBand, bandFrequenz,
} from "./spektral_kern.js";

export const AUSSCHNITT_SEKUNDEN = 8;
export const UNDO_SCHRITTE = 25;       // mindestens 20
export const UEBERBLENDUNG = 0.04;     // Sekunden (≤ 50 ms)
export const RECHENSTUECK_MS = 30;     // längster zusammenhängender Rechenblock (Grenze: 100 ms)
export const DB_BEREICH = 80;

// ---- reine Hilfsfunktionen ---------------------------------------------------------------------------------------

// Rückgängig-Stapel: `merken(zustand)` vor einer Änderung, `zurueck()` liefert den letzten gemerkten Zustand.
export function undoStapel(max = UNDO_SCHRITTE) {
  const liste = [];
  return {
    merken(zustand) { liste.push(zustand); if (liste.length > max) liste.shift(); },
    zurueck() { return liste.pop(); },
    leeren() { liste.length = 0; },
    get tiefe() { return liste.length; },
    get kann() { return liste.length > 0; },
  };
}

// Mausposition in der Leinwand (Pixel) → Frame und Band (mit logarithmischer Frequenzachse).
export function mausZuFrameBand(x, y, breite, hoehe, frames, baender) {
  const fx = Math.min(1, Math.max(0, breite > 0 ? x / breite : 0));
  const zeile = Math.min(hoehe - 1, Math.max(0, y));
  return { frame: fx * (frames - 1), band: zeileBand(zeile, baender, hoehe) };
}

// Pinselradius in Pixeln → Radius in Frames und Bändern (auf der log. Achse hängt der Bandradius von der Höhe ab).
export function pinselRadien(radiusPx, y, breite, hoehe, frames, baender) {
  const radiusFrames = Math.max(1, (radiusPx / Math.max(1, breite)) * frames);
  const oben = zeileBand(y - radiusPx, baender, hoehe), unten = zeileBand(y + radiusPx, baender, hoehe);
  return { radiusFrames, radius: Math.max(1, (oben - unten) / 2) };
}

// Stützpunkte zwischen zwei Mauspositionen, damit schnelles Ziehen keine Lücken lässt.
export function stuetzpunkte(von, nach, abstand) {
  if (!von) return [nach];
  const d = Math.hypot(nach.x - von.x, nach.y - von.y);
  const n = Math.max(1, Math.ceil(d / Math.max(1, abstand)));
  const aus = [];
  for (let i = 1; i <= n; i++) aus.push({ x: von.x + ((nach.x - von.x) * i) / n, y: von.y + ((nach.y - von.y) * i) / n });
  return aus;
}

// Startpunkt (Regler 0…1) → Sample-Bereich des Ausschnitts.
export function ausschnittBereich(dauerSek, rate, regler, sekunden = AUSSCHNITT_SEKUNDEN) {
  const laenge = Math.min(Math.round(sekunden * rate), Math.round(dauerSek * rate));
  const frei = Math.max(0, Math.round(dauerSek * rate) - laenge);
  const start = Math.round(Math.min(1, Math.max(0, regler)) * frei);
  return { start, laenge };
}

// Farbskala hell = laut: Betrag → Farbe (RGB 0…255) über `DB_BEREICH` dB unter dem Referenzwert.
export function farbe(betrag, referenz) {
  const db = 20 * Math.log10(Math.max(betrag, 1e-12) / Math.max(referenz, 1e-12));
  const t = Math.min(1, Math.max(0, 1 + db / DB_BEREICH));
  const stufen = [[0, 6, 10, 24], [0.35, 52, 24, 110], [0.6, 190, 60, 90], [0.82, 250, 160, 60], [1, 255, 250, 225]];
  for (let i = 1; i < stufen.length; i++) {
    if (t <= stufen[i][0]) {
      const [t0, r0, g0, b0] = stufen[i - 1], [t1, r1, g1, b1] = stufen[i];
      const u = (t - t0) / (t1 - t0);
      return [r0 + (r1 - r0) * u, g0 + (g1 - g0) * u, b0 + (b1 - b0) * u].map(Math.round);
    }
  }
  return [255, 250, 225];
}

// Pixel des Spektrogramms (RGBA) mit angewendeter Maske; je Zeile das lauteste der Bänder, die sie deckt.
export function bildDaten(betrag, maske, frames, baender, breite, hoehe, referenz) {
  const aus = new Uint8ClampedArray(breite * hoehe * 4);
  const bandVon = new Int32Array(hoehe), bandBis = new Int32Array(hoehe);
  for (let z = 0; z < hoehe; z++) {
    const lo = zeileBand(z + 0.5, baender, hoehe), hi = zeileBand(z - 0.5, baender, hoehe);
    bandVon[z] = Math.min(lo, hi); bandBis[z] = Math.max(lo, hi, bandVon[z]);
  }
  for (let x = 0; x < breite; x++) {
    const f = Math.min(frames - 1, Math.round((x / Math.max(1, breite - 1)) * (frames - 1)));
    const o = f * baender;
    for (let z = 0; z < hoehe; z++) {
      let m = 0;
      for (let b = bandVon[z]; b <= bandBis[z]; b++) {
        const v = betrag[o + b] * (maske ? maske.faktor[o + b] : 1) + (maske ? maske.ton[o + b] : 0);
        if (v > m) m = v;
      }
      const [r, g, bl] = farbe(m, referenz);
      const p = (z * breite + x) * 4;
      aus[p] = r; aus[p + 1] = g; aus[p + 2] = bl; aus[p + 3] = 255;
    }
  }
  return aus;
}

export function referenzBetrag(betrag) {
  let m = 0;
  for (let i = 0; i < betrag.length; i++) if (betrag[i] > m) m = betrag[i];
  return m || 1;
}

// Weiche Begrenzung oberhalb von 0,9, damit Verstärken nicht übersteuert; kurze Blenden an den Schleifenrändern.
export function aufbereiten(samples, rate, blendeSek = 0.01) {
  const n = samples.length, blende = Math.min(Math.floor(blendeSek * rate), n >> 1);
  for (let i = 0; i < n; i++) {
    let v = samples[i];
    const a = Math.abs(v);
    if (a > 0.9) v = Math.sign(v) * (0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1));
    if (i < blende) v *= i / blende; else if (i >= n - blende) v *= (n - 1 - i) / blende;
    samples[i] = v;
  }
  return samples;
}

// Abspielmarke: Sekunde seit Start der Schleife → 0…1.
export const schleifenAnteil = (sekunden, dauer) => (dauer > 0 ? (((sekunden % dauer) + dauer) % dauer) / dauer : 0);

// Rechnet einen Lauf (`schritt(ms)`) in Stücken ab und gibt dazwischen die Hand zurück. Bricht ab, wenn `abgebrochen()`.
export async function inStuecken(lauf, { ms = RECHENSTUECK_MS, abgebrochen = () => false, warten = () => new Promise((r) => setTimeout(r, 0)), fortschritt } = {}) {
  while (!lauf.schritt(ms)) {
    if (abgebrochen()) return false;
    fortschritt?.(lauf.fortschritt);
    await warten();
  }
  return !abgebrochen();
}

// ---- Oberfläche --------------------------------------------------------------------------------------------------

const SVG = "http://www.w3.org/2000/svg";

// Vorschau für den Signal Room: ein Spektrogramm mit Radierspur; `v` (0…1) verschiebt die Spur.
export function spektralArt(c, v) {
  const el = (tag, attrs) => { const n = document.createElementNS(SVG, tag); for (const [k, w] of Object.entries(attrs)) n.setAttribute(k, String(w)); return n; };
  const svg = el("svg", { viewBox: "0 0 1000 400", preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true", focusable: "false" });
  svg.append(el("rect", { width: 1000, height: 400, fill: "#101511" }));
  for (let x = 0; x < 40; x++) {
    for (let y = 0; y < 16; y++) {
      const laut = 0.5 + 0.5 * Math.sin(x * 0.7 + y * 1.9) * Math.cos(x * 0.21 - y * 0.5);
      const hoch = (16 - y) / 16;
      svg.append(el("rect", { x: 540 + x * 11, y: 40 + y * 20, width: 10, height: 18, fill: c, "fill-opacity": (0.05 + 0.5 * laut * (0.4 + 0.6 * hoch)).toFixed(3) }));
    }
  }
  const mitte = 540 + v * 440;
  svg.append(el("ellipse", { cx: mitte, cy: 250, rx: 42, ry: 52, fill: "#101511", stroke: c, "stroke-opacity": 0.8, "stroke-width": 2 }));
  svg.append(el("path", { d: `M${mitte} 40V360`, stroke: c, "stroke-width": 2, "stroke-opacity": 0.7 }));
  return svg;
}

function bauen(h, api, lieblingsDateien) {
  let ctx = null, songs = null, aktuell = null, geladen = null; // geladen: { kanaele: [Float32Array], rate, dauer }
  let tot = false, generation = 0, rechnet = 0;
  let stfts = null;          // je Kanal { betrag, phase, ... } des Ausschnitts
  let maske = null, referenz = 1;
  let puffer = { original: null, bemalt: null };
  let ab = "bemalt";
  let quelle = null, verstaerker = null, schleifenStart = 0, laeuft = false;
  let anim = 0, schmutzig = true, zeiger = null, malt = false;
  const undo = undoStapel();
  let ausschnitt = { start: 0, laenge: 0 };

  const meldung = h("p", { class: "hinweis", role: "status" }, "Wähle einen Song und male auf dem Spektrogramm: links die Zeit, oben die hohen Töne.");
  const leinwand = h("canvas", { class: "sm-leinwand", role: "img", "aria-label": "Spektrogramm des Ausschnitts; Ziehen malt in den Klang" });
  const marke = h("div", { class: "sm-marke", "aria-hidden": "true" });
  const flaeche = h("div", { class: "sm-flaeche" }, leinwand, marke);
  const wahl = h("select", { "aria-label": "Song", disabled: true });
  const start = h("input", { type: "range", min: 0, max: 1000, step: 1, value: 0, "aria-label": "Startpunkt des Ausschnitts", disabled: true });
  const startWert = h("output", {}, "0:00");
  const spiel = h("button", { type: "button", class: "knopf", disabled: true }, "Abspielen");
  const abKnopf = h("button", { type: "button", class: "knopf zweit", "aria-pressed": "true", title: "Zwischen Original und Bemaltem wechseln", disabled: true }, "A/B: bemalt");
  const rueck = h("button", { type: "button", class: "knopf zweit", disabled: true }, "Rückgängig");
  const alles = h("button", { type: "button", class: "knopf zweit", disabled: true }, "Alles zurücksetzen");
  const groesse = h("input", { type: "range", min: 6, max: 60, step: 1, value: 24, "aria-label": "Pinselgröße" });
  const werkzeugeReihe = h("div", { class: "sm-reihe", role: "group", "aria-label": "Werkzeug" });
  let modus = "radieren";
  for (const [id, text, titel] of [["radieren", "Radierer", "Entfernt Frequenzen"], ["verstaerken", "Verstärker", "Hebt Frequenzen bis Faktor 4"], ["ton", "Ton-Klecks", "Setzt einen Ton"]]) {
    werkzeugeReihe.append(h("button", { type: "button", "data-modus": id, title: titel, "aria-pressed": String(id === modus),
      onclick: () => { modus = id; for (const k of werkzeugeReihe.children) k.setAttribute("aria-pressed", String(k.dataset.modus === id)); } }, text));
  }
  const el = h("section", { class: "spektral-malen", "aria-label": "Spektral-Malen" },
    h("div", { class: "sm-kopf" }, h("strong", {}, "Spektral-Malen"), wahl),
    flaeche,
    h("div", { class: "sm-leiste" }, spiel, abKnopf, werkzeugeReihe, h("label", { class: "sm-regler" }, "Pinsel", groesse), rueck, alles),
    h("label", { class: "sm-regler sm-start" }, "Ausschnitt ab", start, startWert),
    meldung);

  // Stylesheet einhängen
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = new URL("../spektral_malen.css", import.meta.url).href;
  document.head.append(css);

  const dauerText = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const aktiv = (token) => !tot && token === generation;

  // ---- Ton
  function audio() {
    if (!ctx) { ctx = new AudioContext(); }
    return ctx;
  }
  function bufferAus(kanaele, rate) {
    const b = audio().createBuffer(kanaele.length, kanaele[0].length, rate);
    kanaele.forEach((k, i) => b.copyToChannel(k, i));
    return b;
  }
  function dauerSchleife() { return puffer.original ? puffer.original.duration : 0; }
  function stelleInSchleife() { return ctx ? (ctx.currentTime - schleifenStart) % dauerSchleife() : 0; }

  // Neuen Puffer ohne Lücke übernehmen: gleiche Stelle der Schleife, kurze Überblendung.
  function uebernehmen() {
    const b = ab === "original" ? puffer.original : puffer.bemalt;
    if (!b || !laeuft || !ctx) return;
    const jetzt = ctx.currentTime, dauer = b.duration;
    const offset = ((jetzt - schleifenStart) % dauer + dauer) % dauer;
    const neu = ctx.createBufferSource(), pegel = ctx.createGain();
    neu.buffer = b; neu.loop = true;
    pegel.gain.setValueAtTime(0, jetzt);
    pegel.gain.linearRampToValueAtTime(1, jetzt + UEBERBLENDUNG);
    neu.connect(pegel); pegel.connect(ctx.destination);
    neu.start(jetzt, offset);
    const alt = quelle, altPegel = verstaerker;
    if (alt) {
      altPegel.gain.cancelScheduledValues(jetzt);
      altPegel.gain.setValueAtTime(altPegel.gain.value, jetzt);
      altPegel.gain.linearRampToValueAtTime(0, jetzt + UEBERBLENDUNG);
      alt.stop(jetzt + UEBERBLENDUNG + 0.01);
      alt.onended = () => { try { altPegel.disconnect(); } catch { /* schon getrennt */ } };
    }
    quelle = neu; verstaerker = pegel;
    schleifenStart = jetzt - offset;
  }
  function anhalten() {
    if (quelle) { try { quelle.stop(); } catch { /* schon gestoppt */ } quelle.disconnect(); verstaerker?.disconnect(); }
    quelle = null; verstaerker = null; laeuft = false; spiel.textContent = "Abspielen";
  }
  async function abspielen() {
    if (!puffer.original) return;
    audio(); await ctx.resume();
    document.getElementById("player-audio")?.pause();
    laeuft = true; schleifenStart = ctx.currentTime;
    const b = ab === "original" ? puffer.original : puffer.bemalt || puffer.original;
    quelle = ctx.createBufferSource(); verstaerker = ctx.createGain();
    quelle.buffer = b; quelle.loop = true;
    quelle.connect(verstaerker); verstaerker.connect(ctx.destination);
    quelle.start(); spiel.textContent = "Pause";
  }

  // ---- Rechnen
  async function ausschnittLaden() {
    const token = ++generation;
    anhalten();
    if (!geladen) return;
    ausschnitt = ausschnittBereich(geladen.dauer, geladen.rate, start.value / 1000);
    const roh = geladen.kanaele.map((k) => k.slice(ausschnitt.start, ausschnitt.start + ausschnitt.laenge));
    meldung.textContent = "Spektrogramm wird berechnet …";
    spiel.disabled = true;
    const neu = [];
    for (const k of roh) {
      const lauf = new StftLauf(k, STANDARD);
      if (!(await inStuecken(lauf, { abgebrochen: () => !aktiv(token) }))) return;
      neu.push(lauf.ergebnis());
    }
    stfts = neu;
    maske = maskeNeu(stfts[0].frames, stfts[0].baender);
    referenz = referenzBetrag(stfts[0].betrag);
    undo.leeren();
    puffer.original = bufferAus(roh.map((k) => aufbereiten(k.slice(), geladen.rate)), geladen.rate);
    puffer.bemalt = puffer.original;
    schmutzig = true; knoepfe();
    spiel.disabled = false; abKnopf.disabled = false; alles.disabled = false;
    meldung.textContent = "Ziehen auf dem Spektrogramm malt in den Klang; nach dem Loslassen hörst du das Ergebnis.";
  }

  async function neuRechnen() {
    if (!stfts || !maske) return;
    const token = ++rechnet, gen = generation;
    const aktivJetzt = () => !tot && token === rechnet && gen === generation;
    meldung.textContent = "Wird berechnet …";
    const kanaele = [];
    for (const s of stfts) {
      const betrag = new Float32Array(s.betrag.length);
      for (let i = 0; i < betrag.length; i++) betrag[i] = s.betrag[i] * maske.faktor[i] + maske.ton[i];
      const phase = phaseMischen(s.phase, s.betrag, maske.ton, { groesse: s.groesse, sprung: s.sprung });
      const lauf = new IstftLauf(betrag, phase, { groesse: s.groesse, sprung: s.sprung, laenge: ausschnitt.laenge });
      if (!(await inStuecken(lauf, { abgebrochen: () => !aktivJetzt() }))) return;
      kanaele.push(aufbereiten(lauf.ergebnis(), geladen.rate));
    }
    puffer.bemalt = bufferAus(kanaele, geladen.rate);
    if (ab === "original") { ab = "bemalt"; abKnopf.textContent = "A/B: bemalt"; abKnopf.setAttribute("aria-pressed", "true"); }
    uebernehmen();
    meldung.textContent = "Fertig. Weiter malen oder mit A/B vergleichen.";
  }

  function knoepfe() { rueck.disabled = !undo.kann; }

  // ---- Malen
  function pixel(e) {
    const r = leinwand.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * leinwand.width, y: ((e.clientY - r.top) / r.height) * leinwand.height };
  }
  function stempel(p) {
    const { frame, band } = mausZuFrameBand(p.x, p.y, leinwand.width, leinwand.height, maske.frames, maske.baender);
    const rad = pinselRadien(Number(groesse.value) * (leinwand.width / Math.max(1, leinwand.clientWidth)), p.y, leinwand.width, leinwand.height, maske.frames, maske.baender);
    pinsel(maske, { frame, band, ...rad, staerke: modus === "radieren" ? 1 : 0.35, modus });
    schmutzig = true;
  }
  leinwand.addEventListener("pointerdown", (e) => {
    if (!maske) return;
    try { leinwand.setPointerCapture(e.pointerId); } catch { /* ohne Zeigerbindung */ }
    undo.merken(maskeKopie(maske)); knoepfe();
    malt = true; zeiger = pixel(e); stempel(zeiger);
  });
  leinwand.addEventListener("pointermove", (e) => {
    if (!malt) return;
    const jetzt = pixel(e);
    for (const p of stuetzpunkte(zeiger, jetzt, Math.max(2, Number(groesse.value) / 3))) stempel(p);
    zeiger = jetzt;
  });
  const loslassen = () => { if (!malt) return; malt = false; zeiger = null; neuRechnen(); };
  for (const n of ["pointerup", "pointercancel"]) leinwand.addEventListener(n, loslassen);

  rueck.addEventListener("click", () => {
    const vorher = undo.zurueck();
    if (!vorher || !maske) return;
    maske.faktor.set(vorher.faktor); maske.ton.set(vorher.ton);
    schmutzig = true; knoepfe(); neuRechnen();
  });
  alles.addEventListener("click", () => {
    if (!maske) return;
    undo.merken(maskeKopie(maske)); maskeZuruecksetzen(maske);
    schmutzig = true; knoepfe(); neuRechnen();
  });
  abKnopf.addEventListener("click", () => {
    ab = ab === "bemalt" ? "original" : "bemalt";
    abKnopf.textContent = ab === "bemalt" ? "A/B: bemalt" : "A/B: Original";
    abKnopf.setAttribute("aria-pressed", String(ab === "bemalt"));
    uebernehmen(); schmutzig = true;
  });
  spiel.addEventListener("click", () => { if (laeuft) anhalten(); else abspielen(); });
  start.addEventListener("input", () => {
    if (geladen) startWert.textContent = dauerText(ausschnittBereich(geladen.dauer, geladen.rate, start.value / 1000).start / geladen.rate);
  });
  start.addEventListener("change", ausschnittLaden);

  // ---- Zeichnen und Abspielmarke
  function passend() {
    const w = Math.round(leinwand.clientWidth * (window.devicePixelRatio || 1)), hh = Math.round(leinwand.clientHeight * (window.devicePixelRatio || 1));
    if (w && hh && (leinwand.width !== w || leinwand.height !== hh)) { leinwand.width = w; leinwand.height = hh; schmutzig = true; }
  }
  function zeichnen() {
    if (tot) return;
    anim = requestAnimationFrame(zeichnen);
    passend();
    if (schmutzig && stfts && leinwand.width > 4 && leinwand.height > 4) {
      schmutzig = false;
      const g = leinwand.getContext("2d");
      const anzeige = ab === "original" ? null : maske;
      const daten = bildDaten(stfts[0].betrag, anzeige, stfts[0].frames, stfts[0].baender, leinwand.width, leinwand.height, referenz);
      g.putImageData(new ImageData(daten, leinwand.width, leinwand.height), 0, 0);
    }
    marke.style.left = `${laeuft && ctx ? schleifenAnteil(stelleInSchleife(), dauerSchleife()) * 100 : 0}%`;
    marke.hidden = !laeuft;
  }
  anim = requestAnimationFrame(zeichnen);

  // ---- Song
  async function songLaden(song) {
    const token = ++generation;
    anhalten();
    aktuell = song; geladen = null; stfts = null; maske = null;
    spiel.disabled = true; abKnopf.disabled = true; alles.disabled = true; rueck.disabled = true; start.disabled = true;
    meldung.textContent = `„${song.titel}“ wird geladen …`;
    try {
      const antwort = await fetch(api.audioUrl(song.pfad));
      if (!antwort.ok) throw new Error("laden");
      const buf = await audio().decodeAudioData(await antwort.arrayBuffer());
      if (!aktiv(token)) return;
      geladen = { kanaele: Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i).slice()), rate: buf.sampleRate, dauer: buf.duration };
      start.disabled = false; start.value = 250;
      start.dispatchEvent(new Event("input"));
      await ausschnittLaden();
    } catch {
      if (!aktiv(token)) return;
      meldung.textContent = `„${song.titel}“ lässt sich nicht laden. Wähle einen anderen Song.`;
    }
  }
  wahl.addEventListener("change", () => { const s = songs?.[Number(wahl.value)]; if (s) songLaden(s); });

  (async () => {
    try {
      songs = lieblingsDateien(await api.katalog("", 1));
    } catch {
      meldung.textContent = "Der Katalog lässt sich gerade nicht laden. Versuch es später noch einmal.";
      return;
    }
    if (tot) return;
    if (!songs.length) { meldung.textContent = "Noch kein gut bewerteter Song da. Bewerte einen Take mit +1 oder +2, dann kannst du hier auf ihm malen."; return; }
    songs.forEach((s, i) => wahl.append(h("option", { value: i }, `${s.titel} · ${s.artist}`)));
    wahl.disabled = false;
    songLaden(songs[0]);
  })();

  function destroy() {
    tot = true; generation++; rechnet++;
    cancelAnimationFrame(anim);
    anhalten();
    if (ctx) { ctx.close().catch(() => {}); ctx = null; }
    css.remove(); el.remove();
    stfts = null; maske = null; puffer = { original: null, bemalt: null }; geladen = null;
  }
  return { el, destroy };
}

export const werkzeug = {
  id: "spektral", titel: "Spektral-Malen", kurz: "Spektral-Malen", gruppe: "Live",
  slogan: "PAINT\nTHE SOUND.", sub: "Radiere Frequenzen, male Töne, hör das Ergebnis sofort.",
  kategorie: "SPECTROGRAM / PAINT", farbe: "#ff9f6e",
  text: "Ein Ausschnitt deines Lieblingssongs läuft als Schleife. Auf seinem Spektrogramm radierst du Frequenzen, verstärkst sie oder setzt einen Ton; A/B vergleicht mit dem Original.",
  tags: ["SPEKTROGRAMM", "RADIERER", "A/B"], voraussetzung: "SOFORT · Gut bewerteter Song im Katalog",
  preview: { label: "Pinsel", links: "Original", rechts: "Bemalt", start: 40, zeichnen: spektralArt },
  mount: () => {
    // DOM-Helfer und API erst beim Öffnen laden, damit das Modul auch ohne Browser importierbar bleibt (Tests).
    const wurzel = document.createElement("div");
    wurzel.className = "spektral-wurzel";
    let innen = null, vorzeitig = false;
    Promise.all([import("./dom.js"), import("./api.js"), import("./logic.js")]).then(([dom, a, logik]) => {
      if (vorzeitig) return;
      innen = bauen(dom.h, a.api, logik.lieblingsDateien);
      wurzel.append(innen.el);
    });
    return { el: wurzel, destroy() { vorzeitig = true; innen?.destroy(); wurzel.remove(); } };
  },
};

export { bandFrequenz, logFrequenzZeile };
