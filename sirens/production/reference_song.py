"""Turn measured catalog characteristics into an original instrumental arrangement."""
import math
import random
import re
from uuid import uuid4

from ..beat import analysieren
from ..catalog import Katalog, bekannte_bewertungen
from ..contracts import Ablehnung, safe_audio_path
from ..store import Store
from .arrangement import BAR, PPQ
from .contracts import ContractError, SAMPLE_RATE, sha256_file, tick_to_sample
from .instruments import write_pcm
from .references import _norm


VARIANTS = {
    "club": ("Club-Edit", "Mehr Druck, schnelleres Tempo und durchgehende Kick.",
             ("energy", "danceability")),
    "funk": ("Bass-Funk", "Versetzte Kick und synkopierter Bass.",
             ("groove", "warmth")),
    "afterhours": ("Afterhours", "Langsamerer Puls und tiefe, sparsame Synths.",
                   ("darkness", "psychedelia")),
    "glitch": ("Glitch-Groove", "Gebrochene Beats und kurze Synth-Stabs.",
               ("experimentalism", "electronicness")),
}

WORKBENCH_PATCHES = {
    "kick": "tight_kick", "hat": "closed_hat", "bass": "mono_sub",
    "lead": "bell_buoy_b", "chords": "stereo_beam", "counter": "gear_bass_b",
}


def discovery(tree, explicit_favorites):
    ranked = []
    for release in tree["releases"]:
        for song in release["songs"]:
            def priority(entry):
                rating = entry["bewertung"] or {}
                return (entry["pfad"] in explicit_favorites, rating.get("score", -3))

            entry = max(song["dateien"], key=priority)
            favorite, score = priority(entry)
            if not favorite and score < 1:
                continue
            axes = (entry["bewertung"] or {}).get("achsen", {})
            styles = sorted(VARIANTS, key=lambda key: sum(
                value for axis in VARIANTS[key][2]
                if type(value := axes.get(axis)) in (int, float) and 0 <= value <= 10
            ), reverse=True)
            ranked.append((favorite, score, dict(
                title=song["titel"], release=release["titel"], path=entry["pfad"],
                cover=song["cover"] or release["cover"], styles=styles)))
    ranked.sort(key=lambda item: (-item[0], -item[1], item[2]["title"].casefold()))
    return {
        "favorites": [row for favorite, score, row in ranked if favorite or score >= 2][:60],
        "rated": [row for favorite, score, row in ranked if not favorite and score == 1][:24],
        "styles": {key: {"label": label, "description": description}
                   for key, (label, description, _) in VARIANTS.items()},
    }


def reference_title(prompt):
    match = re.fullmatch(r'wie\s+(.+)', prompt.strip(), re.I)
    return match[1].strip().strip('"„“”').strip() if match else None


def find_reference(cfg, title, selected=None):
    catalog = Katalog(cfg)
    catalog.scan()
    matches = [song for release in catalog.baum(bekannte_bewertungen(cfg, Store(cfg)))["releases"]
               for song in release["songs"] if _norm(song["titel"]) == _norm(title)]
    if selected is not None:
        if any(entry["pfad"] == selected for song in matches for entry in song["dateien"]):
            return title, safe_audio_path(cfg.music_root, selected)
        raise ContractError("Die gewählte Katalogfassung ist für diesen Titel nicht verfügbar.")
    if not matches:
        raise ContractError(f"„{title}“ wurde im Musikkatalog nicht gefunden.")
    if len(matches) > 1:
        raise ContractError(f"„{title}“ ist im Katalog mehrdeutig.")
    song = matches[0]

    def priority(entry):
        rating = entry["bewertung"] or {}
        return (not rating.get("favorit"), -rating.get("score", -3),
                bool(entry["unterordner"]), entry["version"] or 0, entry["pfad"])

    entry = min(song["dateien"], key=priority)
    return song["titel"], safe_audio_path(cfg.music_root, entry["pfad"])


def prepare(cfg, title, options, mode, cancelled, *, selected=None, variant=None):
    try:
        title, source = find_reference(cfg, title, selected)
        cancelled()
        analysis = analysieren(source, options.get("ffmpeg") or "ffmpeg")
    except Ablehnung as exc:
        raise ContractError("Die Katalogfassung konnte nicht rhythmisch analysiert werden.") from exc
    cancelled()
    reference_id = sha256_file(source)
    seed = uuid4().int % (2**31)
    use_workbench = (all(options.get(key) for key in
                         ("instrument_python", "amm_backend", "instrument_revision"))
                     and set(WORKBENCH_PATCHES.values()) <= options.get("patches", {}).keys())
    return build(title, reference_id, analysis, seed, mode, variant, use_workbench), {
        "title": title, "file": source.name, "id": reference_id, "bpm": analysis["bpm"],
        "confidence": analysis["confidence"], "method": analysis["method"],
        "timeline": analysis["timeline"],
        "variant": VARIANTS[variant][0] if variant else None,
        "instruments": "AMM Workbench / Surge XT" if use_workbench else "Sirens",
    }


def build(title, reference_id, analysis, seed, mode, variant=None, use_workbench=False):
    tempo_factor = {"club": 1.08, "funk": .96, "afterhours": .82, "glitch": 1.03}.get(variant, 1)
    bpm = round(analysis["bpm"] * tempo_factor, 2)
    timeline = analysis["timeline"] or [{"energie": .5, "impuls": .5, "helligkeit": .5}]
    preview_bars = max(1, round(40 * bpm / 240))
    full_bars = max(preview_bars + 8, min(72, round(analysis["duration"] * bpm / 240 / 4) * 4))
    rng = random.Random(seed)
    tonic = rng.choice((2, 4, 5, 7, 9))
    key = {2: "D", 4: "E", 5: "F", 7: "G", 9: "A"}[tonic] + " minor"
    progression = rng.choice(((0, -4, 3, -2), (0, 3, -2, 5)))
    tracks = {name: dict(id=name, role=role, backend="instrument", patch=patch,
                         events=[], automation=[])
              for name, role, patch in (("kick", "drums", "reference_kick"),
                                        ("clap", "drums", "reference_clap"),
                                        ("hat", "percussion", "reference_hat"),
                                        ("bass", "sub", "reference_bass"),
                                        ("lead", "synth", "reference_lead"))}
    if use_workbench:
        del tracks["clap"]
        for name, role in (("chords", "synth"), ("counter", "bass")):
            tracks[name] = dict(id=name, role=role, backend="instrument", events=[], automation=[])
        for name, track in tracks.items():
            track["patch"] = WORKBENCH_PATCHES[name]

    def add(track, bar, step, duration, note, velocity):
        offset = step * PPQ // 4
        tracks[track]["events"].append(dict(tick=bar * BAR + offset,
                                            duration_ticks=min(duration, BAR - offset),
                                            note=note, velocity=velocity))

    sections = []
    for bar in range(full_bars):
        phrase = bar // 4
        profile = timeline[min(len(timeline) - 1, phrase * len(timeline) * 4 // full_bars)]
        energy, impulse, brightness = (profile[key] for key in ("energie", "impuls", "helligkeit"))
        phrase_bar = bar % 4
        opening = phrase == 0
        closing = bar >= full_bars - 4
        breakdown = not opening and (energy < .35 or phrase == full_bars // 8)
        if phrase_bar == 0:
            sections.append(dict(id=f"phrase-{phrase + 1}", start_bar=bar,
                                 bars=min(4, full_bars - bar),
                                 intent="Intro" if opening else "Outro" if closing else
                                 "Break" if breakdown else "Groove"))
        kick_steps = {
            "club": (0, 4, 8, 12), "funk": (0, 6, 10),
            "afterhours": (0, 8), "glitch": (0, 3, 8, 14) if bar % 2 else (0, 7, 12),
        }.get(variant, (0, 8) if energy < .35 else (0, 4, 8, 12))
        if (opening and phrase_bar < 2) or (breakdown and phrase_bar < 3) or closing:
            kick_steps = (0, 8) if not breakdown else (0,)
        for step in kick_steps:
            duration = PPQ // 2 - 20 if variant in ("funk", "glitch") else PPQ - 20
            add("kick", bar, step, duration, 36, 107 if step == 0 else 98)
        if not use_workbench and not breakdown:
            for step in (4, 12):
                add("clap", bar, step, PPQ // 2, 39, 72 + round(impulse * 22))
        hats = {"club": (2, 6, 10, 14, 15), "afterhours": (6, 14),
                "glitch": (1, 3, 6, 9, 10, 13, 15)}.get(
                    variant, (2, 6, 9, 10, 14, 15) if impulse > .6 else (2, 6, 10, 14))
        for step in ((6, 14) if breakdown or closing else hats):
            accent = 11 if step in (6, 14) else 0
            add("hat", bar, step, PPQ // 5, 42, 42 + accent + round(brightness * 25))
        degree = progression[(bar // 2) % 4]
        root = 36 + tonic + degree
        third = 4 if degree in (-4, -2, 3) else 3
        bass = {"funk": ((0, 0), (3, 12), (6, 7), (9, third), (12, 0), (14, 7)),
                "afterhours": ((0, 0), (8, 0), (14, 7))}.get(
                    variant, ((0, 0), (3, 0), (7, 7), (10, 0), (14, 12)))
        if breakdown or closing or (opening and phrase_bar < 2):
            bass = ((0, 0), (8, 0))
        for step, interval in bass:
            add("bass", bar, step, PPQ * 3 // 4 - 30 if len(bass) < 5 else PPQ // 2 - 30,
                root + interval, 72 + round(energy * 20) - (8 if step % 4 else 0))
        if use_workbench:
            for interval in (7, 12, 12 + third):
                add("chords", bar, 0, BAR - 180, root + 12 + interval,
                    38 + round(energy * 12))
            if not opening and not breakdown and not closing and phrase_bar in (1, 3):
                for step, note in ((3, 0), (7, 7), (11, 12)):
                    add("counter", bar, step, 310, root + 12 + note, 65 if step == 3 else 56)
        if not breakdown and not closing and (not opening or phrase_bar == 3):
            # Two-bar call and response with rests. The changed harmony supplies the answer.
            if phrase_bar == 1 and variant != "afterhours":
                hook = ((6, 7, 470), (10, 12, 670))
            elif phrase_bar == 3:
                hook = ((2, 12 + third, 460), (6, 12, 460), (10, 7, 1060))
            else:
                hook = ()
            for step, interval, duration in hook:
                add("lead", bar, step, 140 if variant == "glitch" else duration,
                    root + (12 if variant == "afterhours" else 24) + interval,
                    48 + round(brightness * 18))

    def pair(bars):
        label = VARIANTS[variant][0] if variant else "Variation"
        brief = dict(schema_version=1, title=f"{label} zu {title}",
                     style="Instrumentaler Electro-Groove nach gemessenem Referenzprofil",
                     negative_tags=[], lyrics=None, bpm=bpm, key=key, seed=seed,
                     target_seconds=bars * 240 / bpm + 1, reference_ids=[reference_id],
                     vocal_mode="instrumental")
        plan = dict(schema_version=1, bpm=bpm, key=key, seed=seed, ppq=PPQ, meter=[4, 4],
                    total_bars=bars, tail_seconds=1, asset_requests=[],
                    sections=[dict(s, bars=min(s["bars"], bars - s["start_bar"]))
                              for s in sections if s["start_bar"] < bars],
                    tracks=[dict(t, events=[e for e in t["events"] if e["tick"] < bars * BAR])
                            for t in tracks.values()], mix=dict(target_lufs=None, ceiling_dbtp=-1,
                                tracks={"lead": {"gain_db": -14, "pan": .12, "reverb_send": .14},
                                        "hat": {"gain_db": -12, "pan": -.18},
                                        **({"chords": {"gain_db": -15, "pan": -.12, "reverb_send": .16},
                                            "counter": {"gain_db": -12, "pan": .16}}
                                           if use_workbench else {})}))
        return brief, plan

    preview = pair(preview_bars)
    return (*preview, None) if mode == "preview" else (*pair(full_bars), preview)


class ReferenceSynth:
    """Local percussion and subtractive-style voices with no external presets."""
    name = "sirens_reference_synth"
    revision = "1"
    voices = {"reference_kick", "reference_clap", "reference_hat",
              "reference_bass", "reference_lead"}

    def __init__(self, cancelled):
        self.cancelled = cancelled

    def patch(self, track):
        return {"instrument": {"type": "builtin"}, "revision": self.revision,
                "license": "Sirens built-in synthesis", "use": "production"}

    def render(self, request, path):
        track, bpm = request["track"], request["bpm"]
        output = bytearray(request["frames"] * 3)
        cache = {}
        previous_end = 0
        for event in track["events"]:
            self.cancelled()
            start = tick_to_sample(event["tick"], bpm)
            end = tick_to_sample(event["tick"] + event["duration_ticks"], bpm)
            if start < previous_end:
                raise ContractError("Überlappende Noten in einer monophonen Synthesizerspur.")
            previous_end = end
            key = (end - start, event["note"], event["velocity"])
            if key not in cache:
                cache[key] = self._voice(track["patch"], *key, request["seed"])
            output[start * 3:start * 3 + len(cache[key])] = cache[key]
        write_pcm(path, 1, output)

    @staticmethod
    def _voice(patch, frames, note, velocity, seed):
        rng = random.Random(seed + note)
        omega = math.tau * 440 * 2**((note - 69) / 12)
        gain = velocity / 127
        result = bytearray()
        previous_noise = 0
        for frame in range(frames):
            t = frame / SAMPLE_RATE
            phase = omega * t
            edge = min(1, frame / 96, (frames - frame - 1) / 240)
            if patch == "reference_kick":
                wave = .66 * math.sin(math.tau * (49*t + 3*(1-math.exp(-t*48)))) * math.exp(-t*12)
            elif patch in ("reference_clap", "reference_hat"):
                noise = rng.uniform(-1, 1)
                decay = 31 if patch == "reference_clap" else 58
                wave = .2 * (noise - .65 * previous_noise) * math.exp(-t * decay)
                previous_noise = noise
            elif patch == "reference_bass":
                wave = (.48 * math.sin(phase) + .14 * math.sin(2*phase) * math.exp(-t*12)) * math.exp(-t*3)
            else:
                wave = (.12 * math.sin(phase) + .09 * math.sin(2*phase) +
                        .05 * math.sin(3*phase)) * math.exp(-t*7)
            result.extend(round(wave * edge * gain * 8388607).to_bytes(3, "little", signed=True))
        return result
