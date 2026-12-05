// Claude spielt mit: ein gut bewerteter Song läuft, und was Claude Code gerade tut (Ereignisse über die Hooks im
// Dienst), verändert ihn hörbar und sichtbar. Die Logik steht in claude_mitspiel_logik.js.
import { api } from "./api.js";
import { h } from "./dom.js";
import { lieblingsDateien } from "./logic.js";
import { tonwerk } from "./spiel_ton.js";
import { dichte, echoAnteil, ereignisSymbol, filterOeffnung, istStill, klangAktion, wirkung } from "./claude_mitspiel_logik.js";

const TAKT_MS = 700;        // Abfrage der Ereignisse
const FRISCH = 5;           // Sekunden: nur so junge Ereignisse lösen noch Klang aus (kein Nachspielen alter Ereignisse)
const LEISTE = 10;          // Ereignisse in der Leiste
const NS = "http://www.w3.org/2000/svg";

const jetztSek = () => Date.now() / 1000;
const klemme = (x) => Math.min(1, Math.max(0, x));

function stilEinhaengen() {
  if (document.getElementById("claude-mitspiel-css")) return;
  document.head.append(h("link", { id: "claude-mitspiel-css", rel: "stylesheet", href: "claude_mitspiel.css" }));
}

// Kleines Vorschaubild für den Signal Room: Ereignisleiste über einer Dichtekurve; v (0…1) steuert die Dichte.
function vorschau(c, v) {
  const el = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, w] of Object.entries(attrs)) n.setAttribute(k, String(w));
    return n;
  };
  const svg = el("svg", { viewBox: "0 0 1000 400", preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true", focusable: "false" });
  svg.append(el("rect", { width: 1000, height: 400, fill: "#101511" }));
  for (let r = 40; r <= 200; r += 32) svg.append(el("circle", { cx: 735, cy: 200, r: r * (0.6 + v * 0.6), fill: "none", stroke: c, "stroke-opacity": 0.12 + v * 0.3 }));
  let d = "";
  for (let i = 0; i <= 120; i += 1) {
    const x = 375 + i * 5.2;
    const y = 200 + Math.sin(i * 0.31) * Math.sin(i * 0.07 + 1) * (20 + v * 90);
    d += `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)} `;
  }
  svg.append(el("path", { d, fill: "none", stroke: c, "stroke-width": 2, "stroke-opacity": 0.85 }));
  const symbole = ["✎", "›_", "👁", "✕", "?", "✓"];
  symbole.forEach((z, i) => {
    const x = 400 + i * 90;
    svg.append(el("rect", { x: x - 28, y: 330, width: 56, height: 36, rx: 8, fill: c, "fill-opacity": 0.07 + (i / 6) * 0.1 * (1 + v), stroke: c, "stroke-opacity": 0.5 }));
    const t = el("text", { x, y: 354, fill: c, "font-size": 18, "text-anchor": "middle", "font-family": "monospace" });
    t.textContent = z;
    svg.append(t);
  });
  return svg;
}

export function mount() {
  stilEinhaengen();
  const ton = tonwerk();
  const start = jetztSek();
  let songs = null, aktuell = null;
  let laedt = false, generation = 0;
  let zerstoert = false;
  let nr = 0;
  let verlauf = [];                // alle bekannten Ereignisse der letzten Minute plus Leiste
  let letzte = null;               // Zeit des jüngsten Ereignisses
  let effekt = null;               // { aktion, ab } (ab in Sekunden)
  let haelt = false;
  let rueck = false;
  let erreichbar = true;
  let timer = null, bild = 0, abbruch = null;
  let abfrage = false;
  let puls = 0;                    // Zeitpunkt (ms) des letzten Ereignisses für den Lichtkreis
  let pulsFarbe = "#7debd2";

  const titel = h("span", { class: "cm-titel" }, "Spiel mit einem deiner gut bewerteten Songs.");
  const buehne = h("canvas", { class: "cm-buehne", role: "img", "aria-label": "Wellenbild des Songs, das auf Claudes Arbeit reagiert" });
  const haupt = h("button", { type: "button", class: "knopf" }, "Lieblingssong spielen");
  const anderer = h("button", { type: "button", class: "knopf zweit", hidden: true }, "Anderer Song");
  const leiste = h("ol", { class: "cm-leiste", "aria-label": "Die letzten Ereignisse von Claude" });
  const anzeige = h("output", { class: "cm-dichte-wert" }, "0 %");
  const fuellung = h("span", { class: "cm-dichte-fuellung" });
  const stillHinweis = h("p", { class: "hinweis cm-still", role: "status", hidden: true }, "Claude ist gerade still.");
  const meldung = h("p", { class: "hinweis", role: "status" },
    "Wenn Claude arbeitet, verändert sich der Klang: Dateien ein Puls, Befehle ein Filter-Sweep, Lesen ein leises Echo, Fehler ein Scratch, eine Rückfrage bremst, am Ende klingt es aus.");

  const el = h("section", { class: "claude-mitspiel", "aria-label": "Claude spielt mit" },
    h("div", { class: "cm-kopf" }, h("strong", {}, "Claude spielt mit"), titel),
    buehne,
    leiste,
    h("div", { class: "cm-dichte" }, h("span", {}, "Dichte"), h("span", { class: "cm-dichte-balken" }, fuellung), anzeige),
    h("div", { class: "cm-tasten" }, haupt, anderer),
    stillHinweis, meldung);

  const beschriften = () => { haupt.textContent = laedt ? "Lädt …" : !ton.bereit ? "Lieblingssong spielen" : ton.laeuft ? "Pause" : "Weiter"; haupt.disabled = laedt; };

  async function naechster() {
    if (laedt) return;
    laedt = true; beschriften();
    const token = generation;
    try {
      songs ||= lieblingsDateien(await api.katalog("", 1));
      if (token !== generation || zerstoert) return;
      if (!songs.length) { meldung.textContent = "Noch kein gut bewerteter Song da. Bewerte einen Take mit +1 oder +2, dann spielt er hier."; return; }
      const wahl = songs.filter((s) => s.pfad !== aktuell?.pfad);
      aktuell = (wahl.length ? wahl : songs)[Math.floor(Math.random() * (wahl.length || songs.length))];
      titel.textContent = `${aktuell.titel} – wird geladen`;
      await ton.laden(api.audioUrl(aktuell.pfad));
      if (token !== generation || zerstoert) return;
      titel.textContent = `${aktuell.titel} · ${aktuell.artist}`;
      anderer.hidden = false;
      document.getElementById("player-audio")?.pause(); // es läuft immer nur eines
      ton.spielen();
    } catch {
      if (token !== generation || zerstoert) return;
      meldung.textContent = `„${aktuell?.titel || "Der Song"}“ lässt sich nicht laden. Versuch es mit einem anderen.`;
      if (aktuell) songs = songs.filter((s) => s !== aktuell);
      titel.textContent = "Spiel mit einem deiner gut bewerteten Songs.";
    } finally { laedt = false; if (!zerstoert) beschriften(); }
  }

  haupt.addEventListener("click", () => {
    if (!ton.bereit) { naechster(); return; }
    if (ton.laeuft) ton.pause(); else { document.getElementById("player-audio")?.pause(); ton.spielen(); }
    beschriften();
  });
  anderer.addEventListener("click", naechster);
  const fremderTon = () => { ton.pause(); beschriften(); };
  const spieler = document.getElementById("player-audio");
  spieler?.addEventListener("play", fremderTon);

  // --- Ereignisse
  function loesen() {
    if (haelt) { ton.bremsen(false); haelt = false; }
  }

  function anwenden(ereignis) {
    const aktion = klangAktion(ereignis, { dichte: dichte(verlauf, jetztSek()), haelt });
    if (!aktion) return;
    if (aktion.loesen) loesen();
    effekt = { aktion, ab: jetztSek() };
    if (aktion.typ === "bremse") { haelt = true; if (ton.laeuft) ton.bremsen(true); }
    puls = performance.now();
    pulsFarbe = { fehler: "#ff8a7a", frage: "#ffd479", fertig: "#c7a4ff" }[ereignis.art] || "#7debd2";
  }

  function leisteZeichnen() {
    const letzteZehn = verlauf.slice(-LEISTE);
    leiste.replaceChildren(...letzteZehn.map((e) => {
      const s = ereignisSymbol(e);
      return h("li", { class: `cm-ereignis ${e.art}`, title: s.text }, h("span", { "aria-hidden": "true" }, s.zeichen), h("span", { class: "cm-sr" }, s.text));
    }));
    if (!letzteZehn.length) leiste.append(h("li", { class: "cm-leer" }, "Noch keine Ereignisse"));
  }

  async function abfragen() {
    if (abfrage || zerstoert) return;
    abfrage = true;
    abbruch = new AbortController();
    try {
      const antwort = await fetch(`/api/claude/ereignisse?seit=${nr}`, { signal: abbruch.signal, cache: "no-store" });
      if (!antwort.ok) throw new Error("Dienst");
      const daten = await antwort.json();
      if (zerstoert) return;
      erreichbar = true;
      if (daten.nr < nr) { nr = 0; return; }   // der Dienst wurde neu gestartet: beim nächsten Mal von vorn
      nr = daten.nr;
      const jetzt = jetztSek();
      const neu = daten.ereignisse || [];
      verlauf = [...verlauf, ...neu].slice(-200);
      if (neu.length) {
        letzte = neu[neu.length - 1].zeit;
        const frisch = neu.filter((e) => jetzt - e.zeit <= FRISCH);
        // Eine Bremse hält, bis das nächste Ereignis kommt; sonst gewinnt das jüngste.
        if (frisch.length && haelt) loesen();
        if (frisch.length) anwenden(frisch[frisch.length - 1]);
        leisteZeichnen();
      } else if (letzte == null && verlauf.length === 0) leisteZeichnen();
    } catch {
      if (zerstoert) return;
      erreichbar = false;
    } finally { abfrage = false; }
    if (!zerstoert) hinweiseAktualisieren();
  }

  function hinweiseAktualisieren() {
    const jetzt = jetztSek();
    stillHinweis.hidden = !erreichbar || !istStill(letzte ?? start, jetzt);
    if (!erreichbar) meldung.textContent = "Der Sirens-Dienst ist gerade nicht erreichbar, deshalb kommen keine Ereignisse von Claude an. Die Musik läuft weiter; sobald der Dienst wieder da ist, geht es von selbst weiter.";
  }

  // --- Takt: Klang und Bild
  const ruhig = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  function passend() {
    const [w, hoehe] = [Math.round(buehne.clientWidth * devicePixelRatio), Math.round(buehne.clientHeight * devicePixelRatio)];
    if (w && hoehe && (buehne.width !== w || buehne.height !== hoehe)) { buehne.width = w; buehne.height = hoehe; }
  }

  function malen(d, frequenzen) {
    passend();
    const g = buehne.getContext("2d");
    const { width: w, height: hoehe } = buehne;
    g.fillStyle = "#0c1226"; g.fillRect(0, 0, w, hoehe);
    const anzahl = 64, breite = w / anzahl;
    g.fillStyle = "#7debd2";
    for (let i = 0; i < anzahl; i += 1) {
      const wert = frequenzen ? frequenzen[Math.floor((i / anzahl) ** 1.7 * frequenzen.length * 0.6)] / 255 : 0.04;
      const bh = Math.max(2, wert * hoehe * (0.55 + 0.45 * d));
      g.globalAlpha = 0.35 + 0.65 * wert;
      g.fillRect(i * breite + 1, hoehe - bh, breite - 2, bh);
    }
    g.globalAlpha = 1;
    const alter = (performance.now() - puls) / 1000;
    if (puls && alter < 1.2 && !ruhig) {
      g.strokeStyle = pulsFarbe; g.globalAlpha = 1 - alter / 1.2; g.lineWidth = 3 * devicePixelRatio;
      g.beginPath(); g.arc(w / 2, hoehe / 2, (0.1 + alter * 0.35) * Math.min(w, hoehe), 0, Math.PI * 2); g.stroke();
      g.globalAlpha = 1;
    }
    if (haelt) { g.fillStyle = "#ffd479"; g.font = `${14 * devicePixelRatio}px monospace`; g.fillText("Claude fragt …", 12 * devicePixelRatio, 22 * devicePixelRatio); }
  }

  let frequenzen = null;
  function rahmen() {
    bild = requestAnimationFrame(rahmen);
    const jetzt = jetztSek();
    const d = dichte(verlauf, jetzt);
    if (ton.takt()) { naechster(); }
    let dx = 0, dy = 0, rw = false;
    if (effekt) {
      const w = wirkung(effekt.aktion, jetzt - effekt.ab);
      ({ dx, dy } = w); rw = w.rueckwaerts;
      if (w.fertig) effekt = null;
    }
    if (ton.laeuft) {
      ton.flaeche(klemme(filterOeffnung(d) + dx), klemme(echoAnteil(d) + dy));
      if (rw !== rueck) { rueck = rw; ton.rueckwaerts(rw); }
    }
    fuellung.style.width = `${Math.round(d * 100)}%`;
    anzeige.textContent = `${Math.round(d * 100)} %`;
    const messer = ton.messer;
    if (messer) {
      frequenzen ||= new Uint8Array(messer.frequencyBinCount);
      messer.getByteFrequencyData(frequenzen);
    }
    malen(d, ton.laeuft ? frequenzen : null);
  }

  leisteZeichnen();
  abfragen();
  timer = setInterval(() => { abfragen(); hinweiseAktualisieren(); }, TAKT_MS);
  bild = requestAnimationFrame(rahmen);

  function destroy() {
    if (zerstoert) return;
    zerstoert = true;
    generation += 1;
    clearInterval(timer); timer = null;
    cancelAnimationFrame(bild);
    abbruch?.abort();
    spieler?.removeEventListener("play", fremderTon);
    try { ton.pause(); } catch { /* war nicht geladen */ }
    try { ton.messer?.context.close(); } catch { /* schon zu */ }
    effekt = null; haelt = false;
  }

  return { el, destroy };
}

export const werkzeug = {
  id: "claude-mitspiel", titel: "Claude spielt mit", kurz: "Claude spielt mit", gruppe: "Live",
  slogan: "HEAR\nCLAUDE.", sub: "Die Wartezeit klingt nach dem, was gerade passiert.",
  kategorie: "AMBIENT / HOOKS", farbe: "#7debd2",
  text: "Ein Lieblingssong läuft, und jede Aktion von Claude verändert ihn: Dateien pulsieren im Filter, Befehle ziehen einen Sweep, Fehler scratchen, eine Rückfrage bremst, am Ende klingt es aus.",
  tags: ["CLAUDE-HOOKS", "ECHTZEIT", "FILTER & ECHO"], voraussetzung: "SOFORT · Gut bewerteter Song · Hook in Claude Code",
  preview: { label: "Claudes Takt", links: "Still", rechts: "Dicht", start: 40, zeichnen: vorschau },
  mount,
};
