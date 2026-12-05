// Spektral-Kern: Spektrogramm (STFT) berechnen, mit einer gemalten Maske verändern und zurückrechnen.
// Reine Rechnung auf Float32Array, ohne DOM und ohne Web Audio.
import { FFT } from "./realtime/effects/fft.js";

export const STANDARD = { groesse: 2048, sprung: 512 };
export const MAX_FAKTOR = 4;       // Verstärken begrenzt auf diesen Faktor
export const TON_AMPLITUDE = 0.25; // Sinus-Amplitude (Vollaussteuerung = 1) bei Stärke 1 im Pinselzentrum

const fftCache = new Map();
const fftFuer = (n) => { if (!fftCache.has(n)) fftCache.set(n, new FFT(n)); return fftCache.get(n); };

export function hannFenster(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); // periodisch: passt zum Overlap-Add
  return w;
}

export const baenderZahl = (groesse) => groesse / 2 + 1;
export function frameZahl(laenge, { groesse, sprung }) {
  return Math.max(1, Math.ceil(Math.max(0, laenge - groesse) / sprung) + 1);
}

// Stückweise Rechnung: `schritt(msBudget)` rechnet höchstens so lange und liefert true, wenn fertig. So bleibt die
// Oberfläche frei; `stft` und `istft` unten rechnen in einem Zug.
const jetzt = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export class StftLauf {
  constructor(samples, optionen = {}) {
    const { groesse, sprung } = { ...STANDARD, ...optionen };
    this.samples = samples; this.groesse = groesse; this.sprung = sprung;
    this.baender = baenderZahl(groesse);
    this.frames = frameZahl(samples.length, { groesse, sprung });
    this.fft = fftFuer(groesse);
    this.fenster = hannFenster(groesse);
    this.betrag = new Float32Array(this.frames * this.baender);
    this.phase = new Float32Array(this.frames * this.baender);
    this.re = new Float64Array(groesse); this.im = new Float64Array(groesse);
    this.naechster = 0;
  }
  get fertig() { return this.naechster >= this.frames; }
  get fortschritt() { return this.naechster / this.frames; }
  schritt(msBudget = Infinity) {
    const { samples, groesse, sprung, baender, fenster, re, im, betrag, phase } = this;
    const ende = jetzt() + msBudget;
    while (this.naechster < this.frames) {
      const f = this.naechster++;
      const start = f * sprung;
      for (let i = 0; i < groesse; i++) {
        const s = start + i;
        re[i] = s < samples.length ? samples[s] * fenster[i] : 0;
        im[i] = 0;
      }
      this.fft.run(re, im);
      const o = f * baender;
      for (let b = 0; b < baender; b++) {
        betrag[o + b] = Math.hypot(re[b], im[b]);
        phase[o + b] = Math.atan2(im[b], re[b]);
      }
      if (jetzt() >= ende) break;
    }
    return this.fertig;
  }
  ergebnis() {
    return { betrag: this.betrag, phase: this.phase, frames: this.frames, baender: this.baender, groesse: this.groesse, sprung: this.sprung };
  }
}

// → { betrag, phase, frames, baender, groesse, sprung }; Feld-Layout: frame * baender + band
export function stft(samples, optionen = {}) {
  const lauf = new StftLauf(samples, optionen);
  lauf.schritt();
  return lauf.ergebnis();
}

// Overlap-Add mit Hann-Synthesefenster; normiert wird mit der Summe der quadrierten Fenster je Sample.
export class IstftLauf {
  constructor(betrag, phase, { groesse = STANDARD.groesse, sprung = STANDARD.sprung, laenge } = {}) {
    this.betrag = betrag; this.phase = phase; this.groesse = groesse; this.sprung = sprung;
    this.baender = baenderZahl(groesse);
    this.frames = betrag.length / this.baender;
    this.gesamt = (this.frames - 1) * sprung + groesse;
    this.laenge = laenge ?? this.gesamt;
    this.fft = fftFuer(groesse);
    this.fenster = hannFenster(groesse);
    this.summe = new Float64Array(this.gesamt); this.norm = new Float64Array(this.gesamt);
    this.re = new Float64Array(groesse); this.im = new Float64Array(groesse);
    this.naechster = 0;
  }
  get fertig() { return this.naechster >= this.frames; }
  get fortschritt() { return this.naechster / this.frames; }
  schritt(msBudget = Infinity) {
    const { betrag, phase, groesse, sprung, baender, fenster, re, im, summe, norm } = this;
    const ende = jetzt() + msBudget;
    while (this.naechster < this.frames) {
      const f = this.naechster++;
      const o = f * baender;
      for (let b = 0; b < baender; b++) {
        const m = betrag[o + b], p = phase[o + b];
        re[b] = m * Math.cos(p); im[b] = m * Math.sin(p);
      }
      im[0] = 0; im[baender - 1] = 0; // DC und Nyquist sind reell
      for (let b = 1; b < baender - 1; b++) { re[groesse - b] = re[b]; im[groesse - b] = -im[b]; }
      this.fft.run(re, im, true);
      const start = f * sprung;
      for (let i = 0; i < groesse; i++) {
        summe[start + i] += re[i] * fenster[i];
        norm[start + i] += fenster[i] * fenster[i];
      }
      if (jetzt() >= ende) break;
    }
    return this.fertig;
  }
  ergebnis() {
    const aus = new Float32Array(this.laenge);
    for (let i = 0; i < this.laenge && i < this.gesamt; i++) aus[i] = this.norm[i] > 1e-6 ? this.summe[i] / this.norm[i] : 0;
    return aus;
  }
}

export function istft(betrag, phase, optionen = {}) {
  const lauf = new IstftLauf(betrag, phase, optionen);
  lauf.schritt();
  return lauf.ergebnis();
}

// ---- Maske --------------------------------------------------------------------------------------------------

// Faktor 1 überall; `ton` ist der eigene additive Speicher (Betrag, der hinzukommt).
export function maskeNeu(frames, baender) {
  return { frames, baender, faktor: new Float32Array(frames * baender).fill(1), ton: new Float32Array(frames * baender) };
}

export function maskeZuruecksetzen(maske) { maske.faktor.fill(1); maske.ton.fill(0); }
export function maskeKopie(maske) {
  return { frames: maske.frames, baender: maske.baender, faktor: maske.faktor.slice(), ton: maske.ton.slice() };
}

export const MODI = ["radieren", "verstaerken", "ton"];

// Weicher Rand: 1 im Zentrum, 0 am Radius. `radius` zählt in Bändern, `radiusFrames` (Standard: gleich) in Frames.
export function pinsel(maske, { frame, band, radius = 8, radiusFrames = radius, staerke = 1, modus = "radieren" }) {
  if (!MODI.includes(modus)) throw new RangeError("Pinselmodus");
  const s = Math.max(0, Math.min(1, staerke));
  const { frames, baender, faktor, ton } = maske;
  const groesse = 2 * (baender - 1);
  const tonMax = (TON_AMPLITUDE * groesse) / 4; // Betrag eines Sinus dieser Amplitude im Hann-Fenster
  const f0 = Math.max(0, Math.ceil(frame - radiusFrames)), f1 = Math.min(frames - 1, Math.floor(frame + radiusFrames));
  const b0 = Math.max(0, Math.ceil(band - radius)), b1 = Math.min(baender - 1, Math.floor(band + radius));
  for (let f = f0; f <= f1; f++) {
    for (let b = b0; b <= b1; b++) {
      const d = Math.hypot((f - frame) / Math.max(radiusFrames, 1e-9), (b - band) / Math.max(radius, 1e-9));
      if (d >= 1) continue;
      const w = 0.5 + 0.5 * Math.cos(Math.PI * d);
      const i = f * baender + b;
      if (modus === "radieren") faktor[i] *= 1 - w * s;
      else if (modus === "verstaerken") faktor[i] = Math.min(MAX_FAKTOR, faktor[i] * (1 + (MAX_FAKTOR - 1) * w * s));
      else ton[i] = Math.min(tonMax, ton[i] + w * s * tonMax * 0.5);
    }
  }
}

// Neuer Betrag: Original mal Faktor plus Ton-Anteil.
export function anwenden(betrag, maske, tonSpeicher = maske.ton) {
  const aus = new Float32Array(betrag.length);
  for (let i = 0; i < betrag.length; i++) aus[i] = betrag[i] * maske.faktor[i] + (tonSpeicher ? tonSpeicher[i] : 0);
  return aus;
}

// Phase für den Ton-Anteil: wo er den Originalbetrag übertrifft, läuft ein bandmittiger Sinus (Phase wächst je Sprung).
export function phaseMischen(phase, betrag, tonSpeicher, { groesse = STANDARD.groesse, sprung = STANDARD.sprung } = {}) {
  const baender = baenderZahl(groesse);
  const aus = new Float32Array(phase);
  for (let i = 0; i < phase.length; i++) {
    if (tonSpeicher[i] > betrag[i]) {
      const f = Math.floor(i / baender), b = i - f * baender;
      const p = (2 * Math.PI * b * sprung * f) / groesse;
      aus[i] = Math.atan2(Math.sin(p), Math.cos(p));
    }
  }
  return aus;
}

// ---- Achse --------------------------------------------------------------------------------------------------
// Logarithmische Frequenzachse von Band 1 bis zum letzten Band; Zeile 0 ist oben (höchste Frequenz).

export function logFrequenzZeile(band, baender, hoehe) {
  const max = baender - 1;
  const b = Math.min(max, Math.max(1, band));
  const t = Math.log(b) / Math.log(max);
  return Math.round((1 - t) * (hoehe - 1));
}

export function zeileBand(zeile, baender, hoehe) {
  const max = baender - 1;
  const z = Math.min(hoehe - 1, Math.max(0, zeile));
  const t = hoehe > 1 ? 1 - z / (hoehe - 1) : 1;
  return Math.round(Math.exp(t * Math.log(max)));
}

export const bandFrequenz = (band, baender, rate) => (band * rate) / (2 * (baender - 1));
