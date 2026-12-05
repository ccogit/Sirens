// Stem-Planeten: die Spuren eines Songs kreisen als Planeten um eine Sonne.
// Abstand = Lautstärke, Position = Stereobild; ein Zusammenstoß tauscht für einen Takt den Klang zweier Spuren.
import { h, leeren } from "./dom.js";
import { lieblingsDateien } from "./logic.js";
import {
  systemNeu, schritt, anstossen, platzieren, ordnung, zusammenstoesse, mixWerte, position, planetGroesse,
} from "./planeten_logik.js";

const NAMEN = { vocals: "Gesang", drums: "Schlagzeug", bass: "Bass",
                other: "Übrige Instrumente", piano: "Klavier", guitar: "Gitarre" };
const MODELL = "htdemucs";
const RAMPE_S = 0.05;          // Rampe für Gain und Pan (mindestens 30 ms)
const STARTVERZUG_S = 0.1;     // gemeinsame Startzeit im AudioContext
const FALLBACK_TAKT_S = 2;

// ---- Reine Hilfsfunktionen (getestet in tests/stem_planeten.test.mjs) ----

// Dauer eines Taktes (4/4) aus dem Tempo; ohne brauchbares Tempo 2 s.
export function taktDauer(bpm, ersatz = FALLBACK_TAKT_S) {
  const t = Number(bpm);
  if (!Number.isFinite(t) || t < 30 || t > 300) return ersatz;
  return 4 * 60 / t;
}

// Eintrag für einen Tausch zweier Spuren ab `jetzt` (Audiozeit) für `dauer` Sekunden.
export function tauschEintrag(a, b, jetzt, dauer) {
  return { a, b, von: jetzt, bis: jetzt + dauer };
}

// Von welcher Spur kommt die Lautstärke für `id` zur Zeit `jetzt`? (Tausch aktiv: vom Partner.)
export function lautstaerkeQuelle(tausche, id, jetzt) {
  for (const t of tausche) {
    if (jetzt < t.von || jetzt >= t.bis) continue;
    if (t.a === id) return t.b;
    if (t.b === id) return t.a;
  }
  return id;
}

// Ist die Spur gerade an einem Tausch beteiligt?
export function imTausch(tausche, id, jetzt) {
  return lautstaerkeQuelle(tausche, id, jetzt) !== id;
}

// Abgelaufene Einträge entfernen.
export function tauschAufraeumen(tausche, jetzt) {
  return tausche.filter((t) => t.bis > jetzt);
}

// Zeitplan für einen Parameter: Wert `a` bis `von`, Rampe zu `b`, halten bis `bis`, Rampe zurück zu `a`.
export function tauschZeitplan(a, b, von, bis, rampe = RAMPE_S) {
  return [
    { zeit: von, wert: a },
    { zeit: von + rampe, wert: b },
    { zeit: bis, wert: b },
    { zeit: bis + rampe, wert: a },
  ];
}

// Schnipp-Impuls aus Position (x, y) und Zeigergeschwindigkeit (vx, vy) in Szeneneinheiten pro Sekunde.
export function schnippImpuls(x, y, vx, vy) {
  const r = Math.hypot(x, y) || 1e-6;
  return { radial: (x * vx + y * vy) / r * 0.5, tangential: (x * vy - y * vx) / (r * r) * 0.4 };
}

// Pegel (0…1) → Größenfaktor des Planeten.
export function pulsGroesse(pegel) {
  return 1 + 1.6 * Math.min(1, Math.max(0, pegel));
}

// Tempo aus einer Katalogdatei, falls der Dienst eines liefert.
export function tempoVon(eintrag) {
  const t = eintrag?.bpm ?? eintrag?.tempo ?? eintrag?.beat?.bpm;
  return Number.isFinite(Number(t)) ? Number(t) : null;
}

// ---- Vorschau für den Signal Room ----

export function planetenArt(farbe, v = 0.5) {
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, w] of Object.entries(attrs)) n.setAttribute(k, String(w));
    return n;
  };
  const svg = el("svg", { viewBox: "0 0 1000 400", preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true", focusable: "false" });
  svg.append(el("rect", { width: 1000, height: 400, fill: "#101511" }));
  const cx = 735, cy = 200, farben = [farbe, "#ffd166", "#7debd2", "#ff8fb1"];
  for (let i = 0; i < 4; i++) {
    const r = 55 + i * 42;
    svg.append(el("ellipse", { cx, cy, rx: r * 1.5, ry: r * 0.85, fill: "none", stroke: farben[i], "stroke-opacity": 0.3 }));
    const a = i * 1.7 + v * 4;
    svg.append(el("circle", { cx: cx + Math.cos(a) * r * 1.5, cy: cy + Math.sin(a) * r * 0.85, r: 8 + 5 * v + i * 2, fill: farben[i], "fill-opacity": 0.9 }));
  }
  svg.append(el("circle", { cx, cy, r: 26, fill: "#ffd166", "fill-opacity": 0.95 }));
  return svg;
}

export const werkzeug = {
  id: "planeten", titel: "Stem-Planeten", kurz: "Stem-Planeten", gruppe: "Live",
  slogan: "ORBIT\nYOUR MIX.", sub: "Dein Song als Sonnensystem.",
  kategorie: "LIVE MIX / STEMS", farbe: "#ffd166",
  text: "Jede Spur eines Songs kreist als Planet um eine Sonne: nah ist laut, links und rechts bestimmt das Stereobild. Zieh und schnipp die Planeten; bei einem Zusammenstoß tauschen zwei Spuren für einen Takt ihre Lautstärke.",
  tags: ["STEMS", "ORBIT", "STEREO"], voraussetzung: "SOFORT · Gut bewerteter Song, Spuren werden bei Bedarf getrennt",
  preview: { label: "Abstand", links: "Leise", rechts: "Laut", start: 50, zeichnen: planetenArt },
  mount: () => mount(),
};

// ---- Oberfläche ----

function cssEinhaengen() {
  if (typeof document === "undefined") return;
  const href = new URL("../stem_planeten.css", import.meta.url).href;
  if (![...document.querySelectorAll('link[rel="stylesheet"]')].some((l) => l.href === href)) {
    document.head.append(h("link", { rel: "stylesheet", href }));
  }
}

export function mount() {
  cssEinhaengen();
  let beendet = false, token = 0, pollTimer = null, raf = 0;
  let ctx = null, spuren = null, system = null, laeuft = false;
  let gewaehlt = null, tausche = [], blitze = [], ziehen = null, letzteZeit = 0, laden = null;
  const lieder = new Map();

  const song = h("select", { "aria-label": "Song für Stem-Planeten" }, h("option", { value: "" }, "Songs werden geladen …"));
  const status = h("p", { class: "sp-status", role: "status", "aria-live": "polite" }, "Song aus dem Katalog wählen.");
  const fortschritt = h("progress", { class: "sp-progress", max: "100", hidden: true });
  const trennen = h("button", { type: "button", class: "sp-btn", hidden: true }, "Spuren trennen");
  const play = h("button", { type: "button", class: "sp-btn", disabled: true }, "▶ Start");
  const ordnungKnopf = h("button", { type: "button", class: "sp-btn", disabled: true }, "Ordnung");
  const canvas = h("canvas", { class: "sp-canvas", role: "img",
    "aria-label": "Sonnensystem: jede Spur ist ein Planet; Abstand zur Sonne ist die Lautstärke, die Seite das Stereobild" });
  const g2d = canvas.getContext ? canvas.getContext("2d") : null;

  const el = h("div", { class: "sp-wurzel" },
    h("section", { class: "sp-setup" }, h("label", {}, "Song", song), trennen, play, ordnungKnopf, fortschritt, status),
    h("div", { class: "sp-buehne" }, canvas),
    h("p", { class: "sp-hinweis" }, "Planet ziehen: Bahn ändern. Schnippen: Impuls. Zusammenstoß: zwei Spuren tauschen einen Takt lang die Lautstärke."));

  function meldung(text) { status.textContent = text; }

  // --- Audio ---
  function audioAbbauen() {
    laeuft = false;
    if (spuren) {
      for (const s of spuren) {
        try { s.quelle?.stop(); } catch { /* noch nicht gestartet */ }
        try { s.quelle?.disconnect(); s.gain.disconnect(); s.pan.disconnect(); s.analyser.disconnect(); } catch { /* egal */ }
      }
    }
    spuren = null;
    if (ctx) { ctx.close().catch(() => {}); ctx = null; }
    play.disabled = true; ordnungKnopf.disabled = true;
    play.textContent = "▶ Start";
  }

  async function spurenLaden(namen, nummer, pfad) {
    audioAbbauen();
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) { meldung("Dein Browser unterstützt Web Audio nicht."); return; }
    const c = new AudioCtx();
    ctx = c;
    const abbruch = new AbortController();
    laden = abbruch;
    fortschritt.hidden = false; fortschritt.max = namen.length; fortschritt.value = 0;
    const liste = [];
    try {
      for (let i = 0; i < namen.length; i++) {
        meldung("Lade Spur " + (i + 1) + " von " + namen.length + " …");
        const url = "/api/stems/audio?pfad=" + encodeURIComponent(pfad) + "&modell=" + MODELL + "&stem=" + encodeURIComponent(namen[i]);
        const antwort = await fetch(url, { signal: abbruch.signal });
        if (!antwort.ok) throw new Error("Spur " + namen[i] + " nicht ladbar (HTTP " + antwort.status + ")");
        const buffer = await c.decodeAudioData(await antwort.arrayBuffer());
        if (beendet || nummer !== token) { c.close().catch(() => {}); return; }
        const gain = c.createGain(), pan = c.createStereoPanner(), analyser = c.createAnalyser();
        analyser.fftSize = 512;
        gain.connect(pan); pan.connect(analyser); analyser.connect(c.destination);
        liste.push({ name: namen[i], buffer, gain, pan, analyser, quelle: null, pegel: 0, daten: new Uint8Array(analyser.fftSize) });
        fortschritt.value = i + 1;
      }
    } catch (err) {
      if (beendet || nummer !== token) return;
      fortschritt.hidden = true;
      meldung("Die Spuren konnten nicht geladen werden: " + (err.message || err));
      trennen.hidden = false; trennen.disabled = false; trennen.textContent = "Erneut versuchen";
      c.close().catch(() => {}); if (ctx === c) ctx = null;
      return;
    }
    fortschritt.hidden = true;
    spuren = liste;
    system = systemNeu(namen);
    tausche = []; blitze = [];
    anwenden(true);
    play.disabled = false; ordnungKnopf.disabled = false;
    meldung("Bereit. Start drücken, dann Planeten ziehen und anstoßen.");
  }

  function starten() {
    if (!ctx || !spuren) return;
    const beginn = ctx.currentTime + STARTVERZUG_S;
    for (const s of spuren) {
      const q = ctx.createBufferSource();
      q.buffer = s.buffer; q.loop = true;
      q.connect(s.gain);
      q.start(beginn); // gemeinsame Startzeit: alle Spuren sample-genau gleichzeitig
      s.quelle = q;
    }
  }

  async function umschalten() {
    if (!ctx || !spuren) return;
    try {
      if (!spuren[0].quelle) { await ctx.resume(); starten(); laeuft = true; }
      else if (ctx.state === "running") { await ctx.suspend(); laeuft = false; }
      else { await ctx.resume(); laeuft = true; }
      play.textContent = laeuft ? "❚❚ Pause" : "▶ Start";
      letzteZeit = 0;
    } catch (err) { meldung("Audio konnte nicht gestartet werden: " + (err.message || err)); }
  }

  function rampe(param, wert, jetzt) {
    param.cancelScheduledValues(jetzt);
    param.setValueAtTime(param.value, jetzt);
    param.linearRampToValueAtTime(wert, jetzt + RAMPE_S);
  }

  function anwenden(sofort = false) {
    if (!ctx || !spuren || !system) return;
    const jetzt = ctx.currentTime;
    for (const s of spuren) {
      const p = system.planeten.find((q) => q.id === s.name);
      const quelle = lautstaerkeQuelle(tausche, s.name, jetzt);
      const qp = system.planeten.find((q) => q.id === quelle) || p;
      const laut = mixWerte(qp).lautstaerke, pan = mixWerte(p).pan;
      if (sofort) { s.gain.gain.value = laut; s.pan.pan.value = pan; }
      else { rampe(s.gain.gain, laut, jetzt); rampe(s.pan.pan, pan, jetzt); }
    }
  }

  // --- Zeichnen ---
  function pegelMessen(s) {
    s.analyser.getByteTimeDomainData(s.daten);
    let summe = 0;
    for (const w of s.daten) { const d = (w - 128) / 128; summe += d * d; }
    const rms = Math.sqrt(summe / s.daten.length);
    s.pegel = Math.max(rms * 3, s.pegel * 0.9);
  }

  function geometrie() {
    const b = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(200, Math.round(b.width)), hh = Math.max(200, Math.round(b.height));
    if (canvas.width !== w * dpr || canvas.height !== hh * dpr) { canvas.width = w * dpr; canvas.height = hh * dpr; }
    const massstab = Math.min(w, hh) / 2 - 18;
    return { w, h: hh, dpr, cx: w / 2, cy: hh / 2, m: massstab };
  }

  function zeichnen(gm) {
    const c = g2d;
    c.setTransform(gm.dpr, 0, 0, gm.dpr, 0, 0);
    c.clearRect(0, 0, gm.w, gm.h);
    c.fillStyle = "#0b100c"; c.fillRect(0, 0, gm.w, gm.h);
    c.strokeStyle = "rgba(170,181,161,.18)";
    for (let i = 1; i <= 4; i++) { c.beginPath(); c.arc(gm.cx, gm.cy, gm.m * i / 4, 0, Math.PI * 2); c.stroke(); }
    c.beginPath(); c.moveTo(gm.cx, gm.cy - gm.m); c.lineTo(gm.cx, gm.cy + gm.m); c.stroke();
    c.fillStyle = "rgba(170,181,161,.6)"; c.font = "12px monospace";
    c.fillText("L", gm.cx - gm.m - 12, gm.cy + 4); c.fillText("R", gm.cx + gm.m + 3, gm.cy + 4);
    const sonne = c.createRadialGradient(gm.cx, gm.cy, 2, gm.cx, gm.cy, 30);
    sonne.addColorStop(0, "#fff3c4"); sonne.addColorStop(1, "#ffb703");
    c.fillStyle = sonne; c.beginPath(); c.arc(gm.cx, gm.cy, 22, 0, Math.PI * 2); c.fill();
    if (!system) return;
    const jetzt = ctx ? ctx.currentTime : 0;
    for (const p of system.planeten) {
      c.strokeStyle = p.farbe + "44"; c.beginPath(); c.arc(gm.cx, gm.cy, p.radius0 * gm.m, 0, Math.PI * 2); c.stroke();
    }
    for (const t of tausche) {
      const a = system.planeten.find((q) => q.id === t.a), b = system.planeten.find((q) => q.id === t.b);
      if (!a || !b || jetzt >= t.bis) continue;
      const pa = position(a), pb = position(b);
      c.strokeStyle = "#fff"; c.lineWidth = 2; c.setLineDash([6, 6]);
      c.beginPath(); c.moveTo(gm.cx + pa.x * gm.m, gm.cy + pa.y * gm.m); c.lineTo(gm.cx + pb.x * gm.m, gm.cy + pb.y * gm.m); c.stroke();
      c.setLineDash([]); c.lineWidth = 1;
    }
    for (const p of system.planeten) {
      const pos = position(p), s = spuren?.find((q) => q.name === p.id);
      const radius = planetGroesse(p) * gm.m * pulsGroesse(s ? s.pegel : 0) * 0.9;
      const x = gm.cx + pos.x * gm.m, y = gm.cy + pos.y * gm.m;
      c.fillStyle = p.farbe; c.beginPath(); c.arc(x, y, radius, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#e8efe0"; c.font = "12px sans-serif"; c.textAlign = "center";
      c.fillText(NAMEN[p.name] || p.name, x, y - radius - 6); c.textAlign = "start";
    }
    const nun = performance.now();
    blitze = blitze.filter((b) => nun - b.t < 450);
    for (const b of blitze) {
      const f = 1 - (nun - b.t) / 450;
      c.fillStyle = "rgba(255,255,255," + (0.8 * f).toFixed(3) + ")";
      c.beginPath(); c.arc(gm.cx + b.x * gm.m, gm.cy + b.y * gm.m, (0.05 + 0.18 * (1 - f)) * gm.m, 0, Math.PI * 2); c.fill();
    }
  }

  function bild(zeitMs) {
    if (beendet) return;
    raf = requestAnimationFrame(bild);
    const gm = geometrie();
    if (system && g2d) {
      const dt = letzteZeit ? Math.min(0.1, (zeitMs - letzteZeit) / 1000) : 0;
      letzteZeit = zeitMs;
      if (laeuft) {
        schritt(system, dt);
        if (ziehen) platzieren(system, ziehen.id, ziehen.x, ziehen.y);
        for (const s of spuren || []) pegelMessen(s);
        for (const [a, b] of zusammenstoesse(system)) kollision(a, b);
        tausche = tauschAufraeumen(tausche, ctx.currentTime);
        anwenden();
      }
    }
    if (g2d) zeichnen(gm);
  }

  function kollision(a, b) {
    const jetzt = ctx.currentTime;
    if (imTausch(tausche, a, jetzt) || imTausch(tausche, b, jetzt)) return;
    tausche.push(tauschEintrag(a, b, jetzt, taktDauer(tempoVon(lieder.get(song.value)))));
    const pa = position(system.planeten.find((p) => p.id === a)), pb = position(system.planeten.find((p) => p.id === b));
    blitze.push({ x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2, t: performance.now() });
  }

  // --- Zeiger ---
  function szene(ev) {
    const gm = geometrie(), r = canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left - gm.cx) / gm.m, y: (ev.clientY - r.top - gm.cy) / gm.m };
  }
  canvas.addEventListener("pointerdown", (ev) => {
    if (!system) return;
    const p = szene(ev);
    let best = null, abstand = 0.12;
    for (const pl of system.planeten) {
      const q = position(pl), d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < Math.max(abstand, planetGroesse(pl)) && (!best || d < abstand)) { best = pl; abstand = d; }
    }
    if (!best) return;
    canvas.setPointerCapture?.(ev.pointerId);
    ziehen = { id: best.id, x: p.x, y: p.y, vx: 0, vy: 0, t: performance.now() };
  });
  canvas.addEventListener("pointermove", (ev) => {
    if (!ziehen) return;
    const p = szene(ev), nun = performance.now(), dt = Math.max(0.008, (nun - ziehen.t) / 1000);
    ziehen.vx = 0.6 * ziehen.vx + 0.4 * (p.x - ziehen.x) / dt;
    ziehen.vy = 0.6 * ziehen.vy + 0.4 * (p.y - ziehen.y) / dt;
    ziehen.x = p.x; ziehen.y = p.y; ziehen.t = nun;
    if (system && !laeuft) platzieren(system, ziehen.id, p.x, p.y);
  });
  const loslassen = () => {
    if (!ziehen) return;
    const z = ziehen; ziehen = null;
    if (!system) return;
    const alt = performance.now() - z.t;
    if (alt < 120 && Math.hypot(z.vx, z.vy) > 0.6) anstossen(system, z.id, schnippImpuls(z.x, z.y, z.vx, z.vy));
  };
  canvas.addEventListener("pointerup", loslassen);
  canvas.addEventListener("pointercancel", () => { ziehen = null; });

  // --- Stems-Fluss ---
  async function holen(pfad) {
    const antwort = await fetch("/api/stems?pfad=" + encodeURIComponent(pfad) + "&modell=" + MODELL);
    if (!antwort.ok) throw new Error("HTTP " + antwort.status);
    return antwort.json();
  }

  function zustandZeigen(daten, nummer, pfad) {
    if (beendet || nummer !== token) return;
    if (daten.zustand === "bereit") {
      trennen.hidden = true; fortschritt.hidden = true;
      spurenLaden(daten.stems, nummer, pfad);
    } else if (daten.zustand === "laeuft") {
      trennen.hidden = false; trennen.disabled = true; trennen.textContent = "KI arbeitet …";
      fortschritt.hidden = false; fortschritt.removeAttribute("value");
      meldung(daten.meldung || "Die KI trennt den Song lokal. Das kann einige Minuten dauern.");
      pollTimer = setTimeout(() => abfragen(nummer, pfad), 1800);
    } else {
      fortschritt.hidden = true;
      trennen.hidden = false; trennen.disabled = false;
      trennen.textContent = daten.zustand === "fehler" ? "Erneut versuchen" : "Spuren trennen";
      meldung(daten.zustand === "fehler" ? (daten.meldung || "Die Trennung ist fehlgeschlagen.")
        : "Für diesen Song gibt es noch keine Einzelspuren. „Spuren trennen“ startet die lokale KI.");
    }
  }

  async function abfragen(nummer, pfad) {
    try { zustandZeigen(await holen(pfad), nummer, pfad); }
    catch (err) { if (!beendet && nummer === token) meldung("Stem-Status nicht abrufbar: " + (err.message || err)); }
  }

  function neueAuswahl() {
    token += 1; clearTimeout(pollTimer); pollTimer = null;
    laden?.abort(); laden = null;
    audioAbbauen(); system = null; tausche = []; blitze = [];
    trennen.hidden = true; fortschritt.hidden = true;
    if (!song.value) { meldung("Bitte einen Song auswählen."); return; }
    meldung("Prüfe, ob die Spuren schon vorliegen …");
    abfragen(token, song.value);
  }
  song.addEventListener("change", neueAuswahl);
  trennen.addEventListener("click", async () => {
    if (!song.value || trennen.disabled) return;
    const nummer = token, pfad = song.value;
    trennen.disabled = true; meldung("Starte lokale KI-Trennung …");
    try {
      const antwort = await fetch("/api/stems", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pfad, modell: MODELL, device: "cpu" }) });
      if (!antwort.ok) throw new Error("HTTP " + antwort.status);
      zustandZeigen(await antwort.json(), nummer, pfad);
    } catch (err) {
      if (!beendet && nummer === token) { meldung("Trennung konnte nicht gestartet werden: " + (err.message || err)); trennen.disabled = false; }
    }
  });
  play.addEventListener("click", umschalten);
  ordnungKnopf.addEventListener("click", () => { if (system) { ordnung(system); tausche = []; ziehen = null; anwenden(); } });

  async function katalogLaden() {
    try {
      const antwort = await fetch("/api/catalog?q=&min_score=1");
      if (!antwort.ok) throw new Error("HTTP " + antwort.status);
      const liste = lieblingsDateien(await antwort.json());
      if (beendet) return;
      leeren(song);
      song.append(h("option", { value: "" }, "Song auswählen …"));
      for (const e of liste.slice(0, 400)) {
        lieder.set(e.pfad, e);
        song.append(h("option", { value: e.pfad }, e.artist + " · " + e.titel));
      }
      meldung(liste.length ? "Wähle einen gut bewerteten Song." : "Keine gut bewerteten Songs gefunden. Bewerte zuerst einen Titel im Katalog.");
    } catch {
      if (!beendet) meldung("Musikkatalog nicht verfügbar.");
    }
  }
  katalogLaden();
  raf = requestAnimationFrame(bild);

  return {
    el,
    destroy() {
      beendet = true;
      token += 1;
      clearTimeout(pollTimer);
      cancelAnimationFrame(raf);
      laden?.abort();
      ziehen = null;
      audioAbbauen();
    },
  };
}
