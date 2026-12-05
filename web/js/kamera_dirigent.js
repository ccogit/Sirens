// Kamera-Dirigent: die Webcam sieht die Bewegung beider Hände und führt damit die Musik. Das Bild bleibt im Browser,
// wird nur ausgewertet und nie gespeichert oder gesendet. Die Erkennung steht in dirigent_logik.js.
import { api } from "./api.js";
import { h } from "./dom.js";
import { lieblingsDateien, spielFilter } from "./logic.js";
import { tonwerk } from "./spiel_ton.js";
import { differenz, schwerpunkte, glaetten, gesten, steuerwerte } from "./dirigent_logik.js";

const BREITE = 160, HOEHE = 120;     // Auswertungsgröße
const TAKT_MS = 50;                  // etwa 20 Auswertungen pro Sekunde
const VERLAUF_S = 1.3;               // so lange wird der Verlauf für Gesten aufgehoben
const SCHLEIFE_S = 0.3;              // Länge der gehaltenen Schleife beim Einfrieren
const SPULEN_MS = 900;               // so lange läuft das Zurückspulen
const SPULEN_PAUSE_S = 1.2;          // danach gilt ein neues Wischen erst wieder nach dieser Zeit
const NS = "http://www.w3.org/2000/svg";

const klemme = (x) => Math.min(1, Math.max(0, x));

// --- reine Hilfsfunktionen (getestet in tests/kamera_dirigent.test.mjs)

// Filter 0…1 → Tiefpass-Frequenz in Hz: 0 = dumpf (200 Hz), 1 = offen (20 kHz), logarithmisch.
export function filterFrequenz(v) {
  return spielFilter(0.45 * klemme(v)).tief;
}

// Steuerwerte → Argumente für tonwerk().flaeche(x, y). Filter wirkt als Tiefpass (x unter 0,45). Das Tonwerk bietet
// keine Stereobreite; die Breite macht den Klang räumlicher, indem sie dem Echo einen Raumanteil dazugibt.
export function klangWerte(w) {
  const filter = klemme(w?.filter ?? 1), echo = klemme(w?.echo ?? 0), breite = klemme(w?.breite ?? 0.5);
  return { x: 0.45 * filter, y: klemme(echo * 0.85 + Math.max(0, breite - 0.5) * 0.3) };
}

// Maussteuerung als Ersatz: Höhe der Maus = Filter, waagerechte Lage = Echo; Breite bleibt mittig.
export function mausWerte(px, py) {
  return { filter: klemme(1 - py), echo: klemme(px), breite: 0.5 };
}

// Hinweistext zur Geste (leer bei „führen“).
export function gestenText(geste) {
  return { stillhalten: "Eingefroren: Bewege dich, dann läuft die Musik weiter.", wischen: "Zurückspulen …" }[geste] || "";
}

// Handpunkt für die Anzeige: Position (0…1) → Pixel und Radius (wächst mit der Bewegungsstärke).
export function punktPosition(hand, breite, hoehe) {
  return hand ? { x: hand.x * breite, y: hand.y * hoehe, r: 10 + hand.staerke * 22 } : null;
}

// --- Oberfläche

function stilEinhaengen() {
  if (document.getElementById("kamera-dirigent-css")) return;
  document.head.append(h("link", { id: "kamera-dirigent-css", rel: "stylesheet", href: "kamera_dirigent.css" }));
}

function vorschau(c, v) {
  const el = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, w] of Object.entries(attrs)) n.setAttribute(k, String(w));
    return n;
  };
  const svg = el("svg", { viewBox: "0 0 1000 400", preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true", focusable: "false" });
  svg.append(el("rect", { width: 1000, height: 400, fill: "#101511" }));
  const lx = 330 - v * 60, rx = 670 + v * 60;
  for (const [x, y] of [[lx, 250 - v * 90], [rx, 280 - v * 160]]) {
    for (let r = 1; r <= 3; r += 1) svg.append(el("circle", { cx: x, cy: y, r: 22 * r, fill: c, "fill-opacity": 0.14 / r, stroke: c, "stroke-opacity": 0.5 / r }));
  }
  svg.append(el("path", { d: `M${lx} 330 H${rx}`, stroke: c, "stroke-width": 2, "stroke-opacity": 0.5, "stroke-dasharray": "6 8" }));
  return svg;
}

export function mount() {
  stilEinhaengen();
  const ton = tonwerk();
  let zerstoert = false;
  let strom = null, timer = null, bild = 0;
  let songs = null, aktuell = null, laedt = false, generation = 0;
  let vorher = null, glatt = null, verlauf = [];
  let werte = { filter: 1, echo: 0, breite: 0.5 };
  let geste = "fuehren", eingefroren = false, spult = false, spulenEnde = 0, spulTimer = null;
  let kameraAn = false, maus = null;
  const t0 = performance.now();
  const jetzt = () => (performance.now() - t0) / 1000;

  const video = h("video", { class: "kd-video", playsinline: true, muted: true, "aria-hidden": "true" });
  video.muted = true;
  const buehne = h("canvas", { class: "kd-buehne", width: 320, height: 240, role: "img", "aria-label": "Bewegung deiner Hände vor der Kamera" });
  const rahmen = h("div", { class: "kd-rahmen" }, video, buehne);
  const klein = h("canvas", { width: BREITE, height: HOEHE });
  const kctx = klein.getContext("2d", { willReadFrequently: true });
  const bctx = buehne.getContext("2d");

  const balken = {};
  const balkenEl = (name, text) => {
    const fuellung = h("span", { class: "kd-fuellung" });
    balken[name] = fuellung;
    return h("div", { class: "kd-balken" }, h("span", {}, text), h("span", { class: "kd-spur" }, fuellung));
  };
  const hinweis = h("p", { class: "kd-geste", role: "status", hidden: true });
  const meldung = h("p", { class: "hinweis", role: "status" },
    "Rechte Hand hoch öffnet den Filter, linke Hand hoch bringt Echo, Hände auseinander machen den Klang breiter. Stillhalten friert ein, schnelles Wischen spult zurück.");
  const datenschutz = h("p", { class: "hinweis kd-privat" }, "Das Kamerabild verlässt deinen Rechner nicht. Es wird nur hier im Browser ausgewertet, nie gespeichert und nie gesendet.");
  const titel = h("span", { class: "kd-titel" }, "Spiel mit einem deiner gut bewerteten Songs.");
  const songKnopf = h("button", { type: "button", class: "knopf" }, "Lieblingssong spielen");
  const kameraKnopf = h("button", { type: "button", class: "knopf zweit" }, "Kamera einschalten");
  const einfrieren = h("button", { type: "button", class: "knopf zweit", title: "Gedrückt halten: Klang einfrieren" }, "Einfrieren (halten)");
  const zurueck = h("button", { type: "button", class: "knopf zweit" }, "Zurückspulen");

  const el = h("section", { class: "kamera-dirigent", "aria-label": "Kamera-Dirigent" },
    h("div", { class: "kd-kopf" }, h("strong", {}, "Kamera-Dirigent"), titel),
    rahmen, hinweis,
    h("div", { class: "kd-balken-feld" }, balkenEl("filter", "Filter"), balkenEl("echo", "Echo"), balkenEl("breite", "Breite")),
    h("div", { class: "kd-tasten" }, songKnopf, kameraKnopf, einfrieren, zurueck),
    datenschutz, meldung);

  const beschriften = () => {
    songKnopf.textContent = laedt ? "Lädt …" : !ton.bereit ? "Lieblingssong spielen" : ton.laeuft ? "Pause" : "Weiter";
    songKnopf.disabled = laedt;
  };

  async function songLaden() {
    if (laedt) return;
    laedt = true; beschriften();
    const token = generation;
    try {
      songs ||= lieblingsDateien(await api.katalog("", 1));
      if (token !== generation || zerstoert) return;
      if (!songs.length) { meldung.textContent = "Noch kein gut bewerteter Song da. Bewerte einen Take mit +1 oder +2, dann spielt er hier."; return; }
      aktuell = songs[Math.floor(Math.random() * songs.length)];
      titel.textContent = `${aktuell.titel} – wird geladen`;
      await ton.laden(api.audioUrl(aktuell.pfad));
      if (token !== generation || zerstoert) return;
      titel.textContent = `${aktuell.titel} · ${aktuell.artist}`;
      document.getElementById("player-audio")?.pause();
      ton.spielen();
    } catch {
      if (token !== generation || zerstoert) return;
      meldung.textContent = `„${aktuell?.titel || "Der Song"}“ lässt sich nicht laden. Versuch es noch einmal.`;
      titel.textContent = "Spiel mit einem deiner gut bewerteten Songs.";
    } finally { laedt = false; if (!zerstoert) beschriften(); }
  }

  songKnopf.addEventListener("click", () => {
    if (!ton.bereit) { songLaden(); return; }
    if (ton.laeuft) ton.pause(); else { document.getElementById("player-audio")?.pause(); ton.spielen(); }
    beschriften();
  });

  // --- Einfrieren und Zurückspulen (Kamera-Gesten und Knöpfe)
  function setzeEinfrieren(an) {
    if (an === eingefroren) return;
    eingefroren = an;
    if (ton.laeuft && !spult) ton.stottern(an, SCHLEIFE_S);
  }
  function spulen() {
    if (spult || !ton.laeuft) return;
    setzeEinfrieren(false);
    spult = true;
    ton.rueckwaerts(true);
    spulTimer = setTimeout(() => { spult = false; spulenEnde = jetzt(); try { ton.rueckwaerts(false); } catch { /* Ton schon zu */ } }, SPULEN_MS);
  }
  const haltenAn = () => setzeEinfrieren(true), haltenAus = () => setzeEinfrieren(false);
  einfrieren.addEventListener("pointerdown", haltenAn);
  einfrieren.addEventListener("pointerup", haltenAus);
  einfrieren.addEventListener("pointerleave", haltenAus);
  einfrieren.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") haltenAn(); });
  einfrieren.addEventListener("keyup", haltenAus);
  zurueck.addEventListener("click", spulen);

  // --- Maus als Ersatz: über der Bühne bewegen
  buehne.addEventListener("pointermove", (e) => {
    const r = buehne.getBoundingClientRect();
    maus = mausWerte((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  });
  buehne.addEventListener("pointerleave", () => { maus = null; });

  // --- Kamera
  async function kameraStarten() {
    if (kameraAn || strom) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      meldung.textContent = "Dieser Browser hat keinen Kamerazugang. Du kannst die Musik mit der Maus über dem Bild steuern: Höhe = Filter, links/rechts = Echo.";
      return;
    }
    kameraKnopf.disabled = true;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: false });
      if (zerstoert) { s.getTracks().forEach((t) => t.stop()); return; }
      strom = s; video.srcObject = s;
      await video.play().catch(() => {});
      kameraAn = true; vorher = null; glatt = null; verlauf = [];
      kameraKnopf.textContent = "Kamera ausschalten";
      meldung.textContent = "Kamera läuft. Bewege die Hände links und rechts im Bild.";
      timer = setInterval(auswerten, TAKT_MS);
    } catch (fehler) {
      const verweigert = fehler?.name === "NotAllowedError" || fehler?.name === "SecurityError";
      meldung.textContent = verweigert
        ? "Die Kamera ist nicht freigegeben. Erlaube sie in der Adresszeile oder steuere mit der Maus über dem Bild: Höhe = Filter, links/rechts = Echo."
        : "Es wurde keine Kamera gefunden. Steuere stattdessen mit der Maus über dem Bild: Höhe = Filter, links/rechts = Echo.";
    } finally { kameraKnopf.disabled = false; }
  }

  function kameraStoppen() {
    clearInterval(timer); timer = null;
    if (strom) strom.getTracks().forEach((t) => t.stop());
    strom = null; video.srcObject = null; kameraAn = false;
    vorher = null; glatt = null; verlauf = [];
    setzeEinfrieren(false);
    geste = "fuehren"; hinweis.hidden = true;
  }

  kameraKnopf.addEventListener("click", () => {
    if (kameraAn) { kameraStoppen(); kameraKnopf.textContent = "Kamera einschalten"; meldung.textContent = "Kamera aus."; }
    else kameraStarten();
  });

  function auswerten() {
    if (!kameraAn || video.readyState < 2) return;
    kctx.drawImage(video, 0, 0, BREITE, HOEHE);
    const jetztBild = kctx.getImageData(0, 0, BREITE, HOEHE);
    const alt = vorher; vorher = jetztBild;
    if (!alt) return;
    const t = jetzt();
    const messung = schwerpunkte(differenz(alt, jetztBild));
    glatt = glaetten(glatt, messung, 0.4, t);
    verlauf.push({ t, links: messung.links, rechts: messung.rechts });
    while (verlauf.length && t - verlauf[0].t > VERLAUF_S) verlauf.shift();
    if (spult || t - spulenEnde < SPULEN_PAUSE_S) { geste = "fuehren"; }
    else geste = gesten(verlauf);
    if (geste === "wischen") { verlauf = []; spulen(); }
    setzeEinfrieren(geste === "stillhalten" && ton.laeuft);
    werte = steuerwerte(glatt);
  }

  // Sanfte Rampe der angezeigten und gesendeten Werte, einmal je Bild.
  let angewandt = { filter: 1, echo: 0, breite: 0.5 };
  function zeichnen() {
    if (zerstoert) return;
    bild = requestAnimationFrame(zeichnen);
    const ziel = kameraAn ? werte : (maus || { filter: 1, echo: 0, breite: 0.5 });
    for (const k of Object.keys(angewandt)) angewandt[k] += (ziel[k] - angewandt[k]) * 0.18;
    if (ton.bereit) { const k = klangWerte(angewandt); ton.flaeche(k.x, k.y); }
    const b = buehne.width, hh = buehne.height;
    bctx.clearRect(0, 0, b, hh);
    bctx.fillStyle = kameraAn ? "rgba(8,12,22,0.55)" : "#0c1226";
    bctx.fillRect(0, 0, b, hh);
    if (kameraAn && glatt) {
      for (const [hand, farbe] of [[glatt.links, "#7debd2"], [glatt.rechts, "#ffd479"]]) {
        const p = punktPosition(hand, b, hh);
        if (!p) continue;
        bctx.beginPath(); bctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        bctx.fillStyle = farbe + "88"; bctx.fill();
        bctx.lineWidth = 3; bctx.strokeStyle = farbe; bctx.stroke();
      }
    } else if (maus) {
      bctx.beginPath(); bctx.arc(maus.echo * b, (1 - maus.filter) * hh, 14, 0, Math.PI * 2);
      bctx.fillStyle = "#ffd47988"; bctx.fill();
    } else if (!kameraAn) {
      // Zwei Zeilen, Schrift nach Bühnenbreite: der Hinweis passt auch auf schmale Bühnen.
      const groesse = Math.max(10, Math.min(16, Math.floor(b / 18)));
      bctx.fillStyle = "#8fa0c8"; bctx.font = `${groesse}px sans-serif`; bctx.textAlign = "center";
      bctx.fillText("Kamera einschalten", b / 2, hh / 2 - groesse * 0.7);
      bctx.fillText("oder die Maus hier bewegen", b / 2, hh / 2 + groesse * 0.7);
    }
    for (const k of Object.keys(balken)) balken[k].style.width = `${Math.round(angewandt[k] * 100)}%`;
    const text = gestenText(spult ? "wischen" : eingefroren ? "stillhalten" : "fuehren");
    hinweis.textContent = text; hinweis.hidden = !text;
  }
  bild = requestAnimationFrame(zeichnen);
  beschriften();

  function destroy() {
    if (zerstoert) return;
    zerstoert = true;
    generation += 1;
    clearTimeout(spulTimer);
    kameraStoppen();
    cancelAnimationFrame(bild);
    try { ton.pause(); } catch { /* war nicht geladen */ }
    try { ton.messer?.context.close(); } catch { /* schon zu */ }
  }

  return { el, destroy };
}

export const werkzeug = {
  id: "dirigent", titel: "Kamera-Dirigent", kurz: "Kamera-Dirigent", gruppe: "Live",
  slogan: "CONDUCT\nWITH HANDS.", sub: "Die Musik folgt deinen Händen.",
  kategorie: "KAMERA / ECHTZEIT", farbe: "#ffd479",
  text: "Die Webcam sieht, wie du die Hände bewegst: rechte Hand hoch öffnet den Filter, linke Hand hoch bringt Echo, auseinander wird der Klang breiter. Stillhalten friert ein, Wischen spult zurück. Das Bild bleibt im Browser.",
  tags: ["KAMERA", "ECHTZEIT", "FILTER & ECHO"], voraussetzung: "Gut bewerteter Song · Webcam (sonst Maus)",
  preview: { label: "Hände", links: "Eng", rechts: "Weit", start: 40, zeichnen: vorschau },
  mount,
};
