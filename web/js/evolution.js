// Werkzeug „Evolution“: Zwei Klangvarianten desselben Songs laufen abwechselnd; die bessere wird gewählt,
// aus ihr entsteht die nächste Generation. Reine Hilfsfunktionen stehen oben (ohne DOM, testbar), die Oberfläche unten.
import {
  GEN_NAMEN, aufSkala, urgenom, generation as naechsteGeneration, zufall,
  verlaufNeu, verlaufAnfuegen, speichern, laden, abstand,
} from "./evolution_logik.js";

const SVG = "http://www.w3.org/2000/svg";

export const INTERVALL_MIN = 4;
export const INTERVALL_MAX = 16;
export const INTERVALL_STANDARD = 8;
export const RAMPE = 0.06;        // Sekunden (Zeitkonstante); ≥ 50 ms, damit nichts knackt
export const TAKTE_SEKUNDEN = 2;  // ein Takt bei 120 BPM; Bezug für „Stottern pro Takt“

export const intervallBegrenzen = (s) => Math.min(INTERVALL_MAX, Math.max(INTERVALL_MIN, Math.round(Number(s) || INTERVALL_STANDARD)));

// Umschaltplan: Wann ist welche Variante hörbar? `t` = Sekunden seit dem Start der Runde, A beginnt.
export function umschaltPlan(t, intervall = INTERVALL_STANDARD) {
  const iv = intervallBegrenzen(intervall);
  const z = Math.max(0, Number(t) || 0);
  const nr = Math.floor(z / iv);
  return { variante: nr % 2 === 0 ? "A" : "B", nr, rest: iv - (z - nr * iv) };
}

// Abbildung Gen → Parameter der Web-Audio-Kette.
export function genZuParameter(g) {
  const rate = Math.max(0, g.stotterRate);
  const tiefe = rate < 0.25 ? 0 : Math.min(0.85, (rate / 8) * 0.85);
  const b = Math.min(1.5, Math.max(0, g.breite));
  return {
    tiefHz: g.tiefpass,
    hochHz: g.hochpass,
    q: g.resonanz,
    echoSek: g.echoZeit,
    echoNass: g.echoAnteil,
    echoRueck: g.echoAnteil * 0.8,           // höchstens 0,56: der Nachhall klingt aus
    driveNass: g.drive * 0.8,
    driveTrocken: 1 - g.drive * 0.8,
    tempo: g.tempo,
    stotterHz: rate / TAKTE_SEKUNDEN,
    stotterTiefe: tiefe,
    stotterBasis: 1 - tiefe / 2,
    // Breite 0 = Mono, 1 = Original, 1,5 = breiter: Anteile für L→L (gleich) und R→L (kreuz), gespiegelt für R
    gleich: (1 + b) / 2,
    kreuz: (1 - b) / 2,
  };
}

// Eckpunkte eines Radars (ein Strahl je Gen) in einem Kreis vom Radius r um (cx, cy).
export function radarPunkte(genom, r, cx = r, cy = r) {
  const n = GEN_NAMEN.length;
  return GEN_NAMEN.map((name, i) => {
    const w = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const len = r * (0.12 + 0.88 * aufSkala(name, genom[name]));
    return { x: cx + Math.cos(w) * len, y: cy + Math.sin(w) * len };
  });
}
export const punkteText = (punkte) => punkte.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

// Stammbaum: die letzten `max` Wahlen als Kette mit Abstand zur vorigen Wahl (zum Original bei der ersten).
export function stammKette(verlauf, max = 8) {
  const liste = verlauf.eintraege;
  const ab = Math.max(0, liste.length - max);
  return liste.slice(ab).map((e, i) => ({
    generation: e.generation,
    abstand: abstand(e.genom, ab + i === 0 ? urgenom() : liste[ab + i - 1].genom),
    farbton: Math.round(aufSkala("tiefpass", e.genom.tiefpass) * 120 + aufSkala("echoAnteil", e.genom.echoAnteil) * 200 + aufSkala("drive", e.genom.drive) * 40) % 360,
  }));
}

export const speicherSchluessel = (pfad) => `sirens.evolution.${pfad}`;

// Verlauf aus dem Speicher lesen; jeder Fehler ergibt einen leeren Verlauf.
export function verlaufLesen(speicher, pfad) {
  try {
    const text = speicher.getItem(speicherSchluessel(pfad));
    return text ? laden(text) : verlaufNeu();
  } catch { return verlaufNeu(); }
}
export function verlaufSchreiben(speicher, pfad, verlauf) {
  try { speicher.setItem(speicherSchluessel(pfad), speichern(verlauf)); return true; } catch { return false; }
}

// Zustand der Evolution ohne Ton: aktuelle Eltern, zwei Kinder, Generation, Verlauf.
export function evolutionsZustand(zuf, start = { genom: urgenom(), verlauf: verlaufNeu() }) {
  const z = {
    eltern: start.genom, verlauf: start.verlauf, nummer: start.verlauf.eintraege.length + 1, staerke: 0.3, kinder: null,
    neueKinder() { z.kinder = naechsteGeneration([z.eltern], 2, zuf, z.staerke); return z.kinder; },
    waehlen(i) {
      z.eltern = z.kinder[i];
      z.verlauf = verlaufAnfuegen(z.verlauf, z.eltern, z.nummer);
      z.nummer += 1;
      return z.neueKinder();
    },
    original() { z.eltern = urgenom(); z.verlauf = verlaufNeu(); z.nummer = 1; return z.neueKinder(); },
  };
  z.neueKinder();
  return z;
}

// ---- Vorschau für den Signal Room ----------------------------------------------------------------------------

export function evolutionArt(c, v) {
  const el = (tag, attrs) => { const n = document.createElementNS(SVG, tag); for (const [k, w] of Object.entries(attrs)) n.setAttribute(k, String(w)); return n; };
  const svg = el("svg", { viewBox: "0 0 1000 400", preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true", focusable: "false" });
  svg.append(el("rect", { width: 1000, height: 400, fill: "#12101a" }));
  const z = zufall(5);
  const g = urgenom();
  const radar = (cx, cy, r, genom, aktiv) => {
    for (const f of [0.4, 0.7, 1]) svg.append(el("circle", { cx, cy, r: r * f, fill: "none", stroke: c, "stroke-opacity": 0.12, "stroke-width": 1.5 }));
    svg.append(el("polygon", { points: punkteText(radarPunkte(genom, r, cx, cy)), fill: c, "fill-opacity": aktiv ? 0.35 : 0.12, stroke: c, "stroke-opacity": aktiv ? 0.95 : 0.5, "stroke-width": 3 }));
  };
  const [a, b] = naechsteGeneration([g], 2, z, 0.7);
  radar(660, 200, 130, a, v < 0.5);
  radar(860, 200, 130, b, v >= 0.5);
  for (let i = 0; i < 6; i++) svg.append(el("circle", { cx: 70 + i * 60, cy: 340, r: 8 + i * 2, fill: c, "fill-opacity": 0.15 + i * 0.12 }));
  return svg;
}

// ---- Oberfläche ----------------------------------------------------------------------------------------------

const speicher = () => { try { return window.localStorage; } catch { return null; } };

function bauen(h, api, lieblingsDateien) {
  let tot = false, laedt = false, ctx = null, kette = null, quelle = null, puffer = null;
  let songs = null, aktuell = null, generationToken = 0;
  let intervall = INTERVALL_STANDARD;
  let rundeStart = 0;            // ctx-Zeit, zu der A zuletzt begann
  let hoerbar = "A";
  let zaehlerId = 0, bildId = 0;
  const zuf = zufall(Date.now() % 100000);
  let zustand = evolutionsZustand(zuf);
  let letzteWahl = null;

  const titel = h("span", { class: "evo-titel" }, "Zwei Klangvarianten deines Lieblingssongs: wähle die bessere.");
  const haupt = h("button", { type: "button", class: "knopf" }, "Lieblingssong spielen");
  const meldung = h("p", { class: "hinweis", role: "status" }, "A und B wechseln sich ab. Wähle mit den Tasten A und B oder den Knöpfen die bessere Variante.");
  const genAnzeige = h("strong", { class: "evo-gen" }, "Generation 1");
  const stamm = h("div", { class: "evo-stamm", "aria-label": "Stammbaum der letzten Wahlen" });
  const fortschritt = h("div", { class: "evo-fortschritt" }, h("i", {}));
  const intervallWert = h("output", {}, `${INTERVALL_STANDARD} s`);
  const intervallRegler = h("input", { type: "range", min: INTERVALL_MIN, max: INTERVALL_MAX, step: 1, value: INTERVALL_STANDARD, "aria-label": "Wechselzeit in Sekunden" });
  const staerkeRegler = h("input", { type: "range", min: 0, max: 100, step: 1, value: 30, "aria-label": "Mutationsstärke: vorsichtig bis wild" });

  const karten = {};
  for (const name of ["A", "B"]) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 100 100"); svg.setAttribute("class", "evo-radar"); svg.setAttribute("aria-hidden", "true");
    for (const f of [0.4, 0.7, 1]) {
      const k = document.createElementNS(SVG, "circle");
      for (const [a, w] of [["cx", 50], ["cy", 50], ["r", 46 * f], ["class", "evo-ring"]]) k.setAttribute(a, String(w));
      svg.append(k);
    }
    const flaeche = document.createElementNS(SVG, "polygon");
    flaeche.setAttribute("class", "evo-flaeche");
    svg.append(flaeche);
    const knopf = h("button", { type: "button", class: "knopf evo-waehlen", title: `Variante ${name} wählen (Taste ${name})`, onclick: () => waehlen(name === "A" ? 0 : 1) }, `${name} wählen`);
    const marke = h("span", { class: "evo-marke" }, "hörbar");
    const el = h("div", { class: "evo-karte", "data-variante": name }, h("div", { class: "evo-kopf" }, h("strong", {}, name), marke), svg, knopf);
    karten[name] = { el, flaeche, marke };
  }

  const verwerfen = h("button", { type: "button", class: "knopf zweit", onclick: () => { zustand.neueKinder(); neueRunde("Neue Kinder der letzten Wahl."); } }, "Beide verwerfen");
  const original = h("button", { type: "button", class: "knopf zweit", onclick: () => { zustand.original(); letzteWahl = null; neueRunde("Zurück zum Original: der Stammbaum beginnt neu."); } }, "Zurück zum Original");
  const behalten = h("button", { type: "button", class: "knopf zweit", onclick: stand }, "Diesen Stand behalten");

  const el = h("section", { class: "evolution", "aria-label": "Evolution" },
    h("div", { class: "evo-kopf-zeile" }, h("strong", {}, "Evolution"), titel, genAnzeige),
    h("div", { class: "evo-karten" }, karten.A.el, karten.B.el),
    fortschritt,
    h("div", { class: "evo-leiste" }, haupt, verwerfen, original, behalten),
    h("div", { class: "evo-leiste" },
      h("label", { class: "evo-regler" }, "Wechselzeit", intervallRegler, intervallWert),
      h("label", { class: "evo-regler" }, "vorsichtig", staerkeRegler, "wild")),
    h("div", { class: "evo-stammzeile" }, "Stammbaum", stamm),
    meldung);

  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = new URL("../evolution.css", import.meta.url).href;
  document.head.append(css);

  // ---- Ton: eine Kette, ihre Parameter kommen aus dem Genom der hörbaren Variante
  function ketteBauen() {
    ctx = new AudioContext();
    const ein = ctx.createGain();
    ein.channelCount = 2; ein.channelCountMode = "explicit"; ein.channelInterpretation = "speakers";
    const tief = ctx.createBiquadFilter(); tief.type = "lowpass"; tief.frequency.value = 20000;
    const hoch = ctx.createBiquadFilter(); hoch.type = "highpass"; hoch.frequency.value = 20;
    const trocken = ctx.createGain();
    const nassDrive = ctx.createGain(); nassDrive.gain.value = 0;
    const form = ctx.createWaveShaper();
    const kurve = new Float32Array(1025);
    for (let i = 0; i < kurve.length; i++) { const x = (i / 512) - 1; kurve[i] = Math.tanh(4 * x) / Math.tanh(4); }
    form.curve = kurve; form.oversample = "2x";
    const summe = ctx.createGain();
    const gate = ctx.createGain();
    const lfo = ctx.createOscillator(); lfo.type = "sine"; lfo.frequency.value = 0.1;
    const lfoTiefe = ctx.createGain(); lfoTiefe.gain.value = 0;
    lfo.connect(lfoTiefe); lfoTiefe.connect(gate.gain);
    const echo = ctx.createDelay(1); echo.delayTime.value = 0.3;
    const rueck = ctx.createGain(); rueck.gain.value = 0;
    const nass = ctx.createGain(); nass.gain.value = 0;
    const teiler = ctx.createChannelSplitter(2);
    const mix = ctx.createChannelMerger(2);
    const ll = ctx.createGain(), rl = ctx.createGain(), rr = ctx.createGain(), lr = ctx.createGain();
    const aus = ctx.createGain(); aus.gain.value = 0.9;
    ein.connect(tief); tief.connect(hoch);
    hoch.connect(trocken); hoch.connect(form); form.connect(nassDrive);
    trocken.connect(summe); nassDrive.connect(summe);
    summe.connect(gate);
    gate.connect(echo); echo.connect(rueck); rueck.connect(echo); echo.connect(nass);
    const bus = ctx.createGain(); bus.channelCount = 2; bus.channelCountMode = "explicit"; bus.channelInterpretation = "speakers";
    gate.connect(bus); nass.connect(bus);
    bus.connect(teiler);
    teiler.connect(ll, 0); teiler.connect(rl, 1); teiler.connect(rr, 1); teiler.connect(lr, 0);
    ll.connect(mix, 0, 0); rl.connect(mix, 0, 0); rr.connect(mix, 0, 1); lr.connect(mix, 0, 1);
    mix.connect(aus); aus.connect(ctx.destination);
    lfo.start();
    kette = { ein, tief, hoch, trocken, nassDrive, gate, lfo, lfoTiefe, echo, rueck, nass, ll, rl, rr, lr, aus };
  }

  const ziel = (param, wert) => param.setTargetAtTime(wert, ctx.currentTime, RAMPE);
  function anwenden(genom) {
    if (!kette) return;
    const p = genZuParameter(genom);
    ziel(kette.tief.frequency, p.tiefHz); ziel(kette.hoch.frequency, p.hochHz);
    ziel(kette.tief.Q, p.q); ziel(kette.hoch.Q, Math.min(p.q, 6));
    ziel(kette.echo.delayTime, p.echoSek); ziel(kette.nass.gain, p.echoNass); ziel(kette.rueck.gain, p.echoRueck);
    ziel(kette.nassDrive.gain, p.driveNass); ziel(kette.trocken.gain, p.driveTrocken);
    ziel(kette.gate.gain, p.stotterBasis); ziel(kette.lfoTiefe.gain, p.stotterTiefe / 2); ziel(kette.lfo.frequency, Math.max(0.1, p.stotterHz));
    ziel(kette.ll.gain, p.gleich); ziel(kette.rr.gain, p.gleich); ziel(kette.rl.gain, p.kreuz); ziel(kette.lr.gain, p.kreuz);
    if (quelle) ziel(quelle.playbackRate, p.tempo);
  }
  const genomVon = (v) => zustand.kinder[v === "A" ? 0 : 1];

  function stumm() {
    if (!quelle) return;
    try { quelle.stop(); } catch { /* lief noch nicht */ }
    quelle.disconnect(); quelle = null;
  }
  function spielen() {
    if (!puffer || quelle) return;
    quelle = ctx.createBufferSource();
    quelle.buffer = puffer; quelle.loop = true;
    quelle.connect(kette.ein);
    quelle.start();
    anwenden(genomVon(hoerbar));
    haupt.textContent = "Pause";
  }
  function pause() { stumm(); haupt.textContent = "Weiter"; }

  // ---- Anzeige
  function zeigen() {
    for (const n of ["A", "B"]) {
      karten[n].flaeche.setAttribute("points", punkteText(radarPunkte(genomVon(n), 46, 50, 50)));
      karten[n].el.classList.toggle("hoerbar", n === hoerbar);
      karten[n].marke.hidden = n !== hoerbar;
    }
    genAnzeige.textContent = `Generation ${zustand.nummer}`;
    stamm.replaceChildren();
    const glieder = stammKette(zustand.verlauf);
    if (!glieder.length) stamm.append(h("span", { class: "evo-leer" }, "Original"));
    else {
      stamm.append(h("span", { class: "evo-glied", title: "Original" }, "O"));
      for (const k of glieder) {
        stamm.append(h("span", { class: "evo-strich" }),
          h("span", { class: "evo-glied", title: `Generation ${k.generation}, Abstand ${(k.abstand * 100).toFixed(0)} %`, style: `--ton:${k.farbton}` }, k.generation));
      }
    }
  }
  function umschalten(neu) {
    if (neu === hoerbar) return;
    hoerbar = neu;
    anwenden(genomVon(hoerbar)); zeigen();
  }
  function neueRunde(text) {
    hoerbar = "A";
    if (ctx) rundeStart = ctx.currentTime;
    anwenden(genomVon("A")); zeigen();
    if (text) meldung.textContent = text;
  }
  function waehlen(i) {
    letzteWahl = i;
    zustand.waehlen(i);
    neueRunde(`Gewählt. Generation ${zustand.nummer}: zwei neue Kinder der Wahl.`);
  }
  function stand() {
    if (!aktuell || !zustand.verlauf.eintraege.length) { meldung.textContent = "Wähle erst mindestens eine Variante, dann gibt es etwas zu behalten."; return; }
    const ok = verlaufSchreiben(speicher(), aktuell.pfad, zustand.verlauf);
    meldung.textContent = ok ? "Stand gespeichert (nur in diesem Browser)." : "Speichern ist in diesem Browser nicht möglich.";
  }

  function takt() {
    if (tot || !ctx || !quelle) return;
    umschalten(umschaltPlan(ctx.currentTime - rundeStart, intervall).variante);
  }
  function bild() {
    if (tot) return;
    if (ctx && quelle) {
      const plan = umschaltPlan(ctx.currentTime - rundeStart, intervall);
      fortschritt.firstChild.style.width = `${((1 - plan.rest / intervall) * 100).toFixed(1)}%`;
    }
    bildId = requestAnimationFrame(bild);
  }

  // ---- Song
  async function laden() {
    if (laedt) return;
    laedt = true; haupt.disabled = true; haupt.textContent = "Lädt …";
    const token = ++generationToken;
    try {
      songs ||= lieblingsDateien(await api.katalog("", 1));
      if (tot || token !== generationToken) return;
      if (!songs.length) { meldung.textContent = "Noch kein gut bewerteter Song da. Bewerte einen Take mit +1 oder +2, dann spielt er hier."; haupt.textContent = "Lieblingssong spielen"; return; }
      aktuell = songs[Math.floor(Math.random() * songs.length)];
      titel.textContent = `${aktuell.titel} – wird geladen`;
      if (!ctx) ketteBauen();
      await ctx.resume();
      const antwort = await fetch(api.audioUrl(aktuell.pfad));
      if (!antwort.ok) throw new Error("laden");
      const neu = await ctx.decodeAudioData(await antwort.arrayBuffer());
      if (tot || token !== generationToken) return;
      puffer = neu;
      // gemerkten Stand dieses Songs fortsetzen
      const alt = verlaufLesen(speicher(), aktuell.pfad);
      zustand = evolutionsZustand(zuf, alt.eintraege.length ? { genom: alt.eintraege[alt.eintraege.length - 1].genom, verlauf: alt } : undefined);
      zustand.staerke = staerkeRegler.value / 100;
      zustand.neueKinder();
      titel.textContent = `${aktuell.titel} · ${aktuell.artist}`;
      document.getElementById("player-audio")?.pause();
      rundeStart = ctx.currentTime; hoerbar = "A";
      spielen(); zeigen();
      meldung.textContent = alt.eintraege.length ? "Gemerkter Stand dieses Songs geladen." : "A und B wechseln sich ab. Wähle mit den Tasten A und B oder den Knöpfen die bessere Variante.";
    } catch {
      if (tot || token !== generationToken) return;
      meldung.textContent = `„${aktuell?.titel || "Der Song"}“ lässt sich nicht laden. Versuch es noch einmal.`;
      if (aktuell && songs) songs = songs.filter((s) => s !== aktuell);
      titel.textContent = "Zwei Klangvarianten deines Lieblingssongs: wähle die bessere.";
      haupt.textContent = "Lieblingssong spielen";
    } finally { laedt = false; haupt.disabled = false; if (puffer && !quelle) haupt.textContent = "Weiter"; else if (quelle) haupt.textContent = "Pause"; }
  }

  haupt.addEventListener("click", () => {
    if (!puffer) { laden(); return; }
    if (quelle) pause(); else { document.getElementById("player-audio")?.pause(); ctx.resume(); rundeStart = ctx.currentTime; spielen(); }
  });
  intervallRegler.addEventListener("input", () => {
    // Die laufende Runde behält ihren Takt; Fortschritt wird ab jetzt neu gerechnet.
    intervall = intervallBegrenzen(intervallRegler.value);
    intervallWert.textContent = `${intervall} s`;
    if (ctx) rundeStart = ctx.currentTime;
    hoerbar = "A"; anwenden(genomVon("A")); zeigen();
  });
  staerkeRegler.addEventListener("input", () => { zustand.staerke = staerkeRegler.value / 100; });
  const taste = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const ziel = e.target;
    if (ziel && (ziel.tagName === "INPUT" || ziel.tagName === "TEXTAREA" || ziel.isContentEditable)) return;
    const k = e.key.toLowerCase();
    if (k === "a" || k === "b") { e.preventDefault(); waehlen(k === "a" ? 0 : 1); }
  };
  document.addEventListener("keydown", taste);

  zeigen();
  zaehlerId = setInterval(takt, 200);
  bildId = requestAnimationFrame(bild);

  return {
    el,
    destroy() {
      tot = true; generationToken += 1;
      clearInterval(zaehlerId); cancelAnimationFrame(bildId);
      document.removeEventListener("keydown", taste);
      stumm();
      try { kette?.lfo.stop(); } catch { /* schon gestoppt */ }
      try { ctx?.close(); } catch { /* schon geschlossen */ }
      ctx = null; kette = null; puffer = null;
      css.remove(); el.remove();
    },
    get letzteWahl() { return letzteWahl; },
  };
}

export const werkzeug = {
  id: "evolution", titel: "Evolution", kurz: "Evolution", gruppe: "Live",
  slogan: "BREED\nYOUR SOUND.", sub: "Hör zwei Varianten, wähle die bessere, züchte weiter.",
  kategorie: "GENOME / EVOLVE", farbe: "#b48cff",
  text: "Dein Lieblingssong läuft in zwei Klangvarianten, die sich alle paar Sekunden abwechseln. Du wählst die bessere, aus ihr entstehen zwei neue Kinder. Nach einigen Runden klingt der Song nach deinem Geschmack.",
  tags: ["GENOM", "MUTATION", "A/B"], voraussetzung: "SOFORT · Gut bewerteter Song im Katalog",
  preview: { label: "Genom", links: "Variante A", rechts: "Variante B", start: 30, zeichnen: evolutionArt },
  mount: () => {
    // DOM-Helfer und API erst beim Öffnen laden, damit das Modul auch ohne Browser importierbar bleibt (Tests).
    const wurzel = document.createElement("div");
    wurzel.className = "evolution-wurzel";
    let innen = null, vorzeitig = false;
    Promise.all([import("./dom.js"), import("./api.js"), import("./logic.js")]).then(([dom, a, logik]) => {
      if (vorzeitig) return;
      innen = bauen(dom.h, a.api, logik.lieblingsDateien);
      wurzel.append(innen.el);
    });
    return { el: wurzel, destroy() { vorzeitig = true; innen?.destroy(); wurzel.remove(); } };
  },
};
