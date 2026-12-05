"""Composition root for existing production adapters; no audio/model imports."""
from pathlib import Path
from uuid import uuid4
import shutil
import sys
import tempfile
import threading

from ..config import umgebung
from ..store import write_json_atomic
from .contracts import (ContractError, read_manifest, safe_path, sha256_file,
                        validate_brief, validate_plan, validate_wav)
from .jobs import Cancelled, RunStore


def settings():
    path = umgebung().get("SIRENS_PRODUCTION_CONFIG")
    if not path:
        return {}
    value = read_manifest(path)
    if not isinstance(value, dict) or value.get("schema_version") != 1:
        raise ContractError("Configure a schema_version=1 SIRENS_PRODUCTION_CONFIG file")
    return value


def plan_for(brief, mode):
    from .arrangement import clear_head_plan
    validate_brief(brief)
    if brief["title"].casefold() not in ("clear head", "clear head, broken heart"):
        raise ContractError("Supply --plan with an agent-authored validated song plan")
    if mode == "preview" and not 30 <= (brief["target_seconds"] or 0) <= 60:
        raise ContractError("Supply a 30–60 second preview brief or --plan")
    return clear_head_plan(brief)


class RealBackend:
    """Use verified local selections; generation requires an injected shared-lease stage.

    Deliberately no Runner whole-stage cache identity: K04/K03 cache after checking
    source rights, patch metadata and worker revisions.
    """
    require_technical_pass = True

    def __init__(self, cfg, options=None, *, asset_stage=None, gpu_adapter_factory=None):
        self.options = settings() if options is None else options
        self.store = RunStore(cfg)
        self.asset_stage = asset_stage
        self.gpu_adapter_factory = gpu_adapter_factory

    @staticmethod
    def next_action(stage):
        return {"assets": "Prüfe die freigegebenen Quellen und asset_provenance.json.",
                "stems": "Prüfe die lokale Instrument-/Patch-Konfiguration.",
                "mix": "Prüfe die lokale Mix-Worker-/ffmpeg-Konfiguration.",
                "report": "Prüfe report.json und die technische Messkonfiguration."}.get(
                    stage, "Prüfe Brief und Plan.")

    def assets(self, brief, plan, root, cancelled):
        from .assets import AssetStage, Worker, local_candidate
        if self.asset_stage is not None:
            return self.asset_stage.assets(brief, plan, root, cancelled)
        options = self.options
        selections = options.get("assets", {})

        def resolve(request):
            selected = selections.get(request["id"])
            if selected is None:
                return None
            return local_candidate(options["asset_root"], selected["file"],
                                   selected["source"], selected.get("measured"))

        gaps = options.get("confirmed_gap_ids", [])
        generated = options.get("generated_sources", {})
        def factory(check):
            if gaps and self.gpu_adapter_factory is not None:
                return Worker.coordinated(options["asset_python"], self.gpu_adapter_factory(),
                                          peak_bytes=options["gpu_peak_bytes"], user_action=True,
                                          model_dir=options.get("tts_snapshot"),
                                          stable_cache=options.get("stable_cache"),
                                          stable_python=options.get("stable_python"), cancelled=check)
            return Worker(options["asset_python"], cancelled=check)

        # Standalone CLI must never invent a second GPU admission manager.
        if gaps and self.gpu_adapter_factory is None:
            gaps = []
        stage = AssetStage(resolve=resolve,
                           worker_factory=factory if options.get("asset_python") else None,
                           generated_sources=generated, gap_ids=gaps,
                           cache_dir=self.store.root)
        return stage.assets(brief, plan, root, cancelled)

    def stems(self, plan, assets, root, cancelled):
        from .instruments import WBWorker, render_stems
        from .reference_song import ReferenceSynth
        options = self.options
        backend = None
        instrument_patches = {t.get("patch") for t in plan["tracks"] if t["backend"] == "instrument"}
        if instrument_patches and instrument_patches <= ReferenceSynth.voices:
            backend = ReferenceSynth(cancelled)
        elif instrument_patches:
            if not all(options.get(key) for key in
                       ("instrument_python", "amm_backend", "instrument_revision", "patches")):
                raise ContractError("Configure the verified local instrument worker and patches")
            backend = WBWorker(options["instrument_python"], options["amm_backend"],
                               options["instrument_revision"])
        return render_stems(plan, assets, root, patches=options.get("patches", {}),
                            backend=backend, cache_dir=self.store.root, cancelled=cancelled)

    def mix(self, plan, stems, root, cancelled):
        from .mixing import mix
        from .reference_song import ReferenceSynth
        options = self.options
        worker = options.get("mix_python")
        if not worker and any(stem["source"]["backend"] == ReferenceSynth.name for stem in stems["stems"]):
            worker = umgebung().get("SIRENS_PRODUCTION_MIX_PYTHON") or sys.executable
        return mix(plan, stems, root, cancelled, ffmpeg=options.get("ffmpeg"),
                   worker_python=worker, amm_python=options.get("amm_python"),
                   amm_root=options.get("amm_root"))

    def report(self, brief, plan, assets, stems, mix, root, cancelled):
        from .quality import inspect_run, mastering_analyzer
        cancelled()
        options = self.options
        analyzer = None
        if options.get("analysis_python") and options.get("analysis_root"):
            analyzer = mastering_analyzer(options["analysis_python"], options["analysis_root"])
        if analyzer is None:
            def analyzer(path):
                measured = mix.get("premaster" if path.name == "mix.wav" else "measured", {})
                return {**measured, "measurement_method": "K05 ffmpeg worker"}
        result = inspect_run(root, analyzer)
        for name, key in (("mix", "premaster"), ("master", "measured")):
            metrics = mix.get(key, {})
            if result["technical"].get(name) is not None:
                for field in ("bands_dbfs", "sub_side_mid_db"):
                    result["technical"][name][field] = metrics.get(field)
        if (result["technical"].get("master") or {}).get("sample_peak_dbfs") is None:
            result["technical"]["errors"].append("master is silent or unreadable")
            for gate in ("G1", "G2"):
                result["gates"][gate] = {"status": "failed", "reasons": ["master is silent or unreadable"]}
        cancelled()
        return result


def references(cfg, brief, options=None):
    from .references import collect, build_references, validate_references
    options = settings() if options is None else options
    validate_brief(brief)
    projection = read_manifest(options["amm_export"]) if options.get("amm_export") else None
    tracks, coverage = collect(cfg, amm_export=projection)
    result = build_references(tracks, coverage, brief)
    validate_references(result)
    return result


def successful_run(store, run_id):
    root = store.get(run_id)
    if store.inspect(run_id)["status"] != "succeeded":
        raise ContractError("Select a successful run")
    return root


def export_master(store, run_id, destination, options=None):
    """Explicit archive export, never overwrite a previous version."""
    options = settings() if options is None else options
    root = successful_run(store, run_id)
    source = safe_path(root, "master.wav")
    validate_wav(source)
    if not options.get("export_root"):
        raise ContractError("Configure export_root")
    approved = Path(options["export_root"]).resolve(strict=True)
    folder = safe_path(approved, destination)
    folder.mkdir(parents=True, exist_ok=True)
    export_id = uuid4().hex
    target = safe_path(folder, export_id)
    digest = sha256_file(source)
    with tempfile.TemporaryDirectory(prefix=".export-", dir=folder) as pending:
        stage = Path(pending)
        shutil.copyfile(source, stage / "master.wav")
        if sha256_file(stage / "master.wav") != digest:
            raise ContractError("Source changed; inspect run before exporting again")
        receipt = dict(schema_version=1, run_id=run_id, export_id=export_id,
                       file="master.wav", sha256=digest, commercial_clearance=False)
        write_json_atomic(stage / "export.json", receipt)
        # UUID namespace and exclusive directory creation; never replace an existing version.
        target.mkdir()
        try:
            for name in ("master.wav", "export.json"):
                (stage / name).rename(target / name)
        except BaseException:
            shutil.rmtree(target)
            raise
    return receipt


def ableton_root(store):
    root = safe_path(store.root, "ableton")
    root.mkdir(exist_ok=True)
    return root


def export_ableton(store, run_id, options=None, *, midi_writer=None):
    from .ableton import export_bundle, wb_writer
    options = settings() if options is None else options
    root = successful_run(store, run_id)
    if midi_writer is None and options.get("amm_checkout"):
        midi_writer = wb_writer(options["amm_checkout"])
    return export_bundle(root, ableton_root(store), run_id, midi_writer=midi_writer)


def import_ableton(store, export_id, confirm, options=None):
    from .ableton import import_return
    from .quality import measure_wav
    options = settings() if options is None else options
    receipt = import_return(ableton_root(store), export_id, store.runs, confirm=confirm)
    run_id = receipt["run_id"]
    root = store.get(run_id)
    store.status(run_id, "running", "ableton_return", 0)
    try:
        technical = measure_wav(safe_path(root, "master.wav"))
        errors = ["clipping"] if technical["clipped_samples"] else []
        missing = ["listening"]
        if options.get("ffmpeg"):
            from .mixing import analyze_return
            measurement = analyze_return(safe_path(root, "master.wav"), ffmpeg=options["ffmpeg"],
                                         worker_python=options.get("mix_python"))
            technical.update(measurement["measured"])
            if technical.get("true_peak_dbtp") is not None and technical["true_peak_dbtp"] > -1:
                errors.append("true peak exceeds -1 dBTP")
        if technical.get("lufs") is None or technical.get("true_peak_dbtp") is None:
            missing.append("LUFS / true peak")
        report = dict(schema_version=1, technical={"master": technical, "errors": errors},
                      music={}, production={}, gates={}, missing=missing,
                      provenance={"source": "ableton_return"},
                      listening={"blind_pairs": [], "results": []})
        write_json_atomic(root / "report.json", report)
        store.status(run_id, "failed" if errors else "succeeded", "ableton_return", 1,
                     error="Inspect technical report" if errors else None)
    except Exception:
        store.status(run_id, "failed", "ableton_return", error="Inspect returned WAV")
    return store.inspect(run_id)


class ProductionService:
    """Local Signal Room job facade; uses Runner rather than a second pipeline."""

    def __init__(self, cfg, *, backend_factory=None, options_factory=settings):
        self.cfg = cfg
        self.backend_factory = backend_factory or (lambda cfg, options: RealBackend(cfg, options))
        self.options_factory = options_factory
        self.lock = threading.Lock()
        self.active = None

    @property
    def store(self):
        return RunStore(self.cfg)

    def status(self, run_id):
        store = self.store
        result = dict(store.inspect(run_id))
        if result["status"] == "succeeded":
            root = successful_run(store, run_id)
            validate_wav(safe_path(root, "master.wav"))
            report = read_manifest(safe_path(root, "report.json"))
            from .contracts import validate_report
            validate_report(report)
            if report["technical"].get("errors"):
                raise ContractError("Technical report contains errors")
            result.update(validated=True, audio_url="/api/production/v1/audio?run=" + run_id,
                          report=report)
            reference = safe_path(root, "reference.json")
            if reference.is_file():
                result["references"] = read_manifest(reference)
        return result

    @staticmethod
    def _validate(brief, plan, preview=False):
        from .arrangement import validate_arrangement
        from .contracts import expected_frames
        validate_arrangement(brief, plan)
        if preview and not 30 <= expected_frames(plan) / 48000 <= 60:
            raise ContractError("Provide a validated 30–60 second preview plan")

    def capabilities(self):
        options = self.options_factory()
        pilot = options.get("pilot")
        if pilot is None:
            return {"pilot_title": None}
        brief, _, _ = self._prepare(pilot, "full")
        return {"pilot_title": brief["title"]}

    def _prepare(self, request, mode):
        if not isinstance(request, dict):
            raise ContractError("Die Produktionsdatei muss ein JSON-Objekt enthalten.")
        if mode == "preview":
            brief, plan = request.get("preview_brief"), request.get("preview_plan")
            if brief is None:
                brief, plan = request.get("brief"), request.get("plan")
            self._validate(brief, plan, preview=True)
            return brief, plan, None
        brief, plan = request.get("brief"), request.get("plan")
        preview_brief, preview_plan = request.get("preview_brief"), request.get("preview_plan")
        self._validate(brief, plan)
        self._validate(preview_brief, preview_plan, preview=True)
        if any(preview_brief[k] != brief[k] for k in ("title", "seed", "bpm", "key")):
            raise ContractError("Preview must belong to the same song and seed")
        return brief, plan, (preview_brief, preview_plan)

    def start(self, request):
        if not isinstance(request, dict):
            raise ContractError("Provide a production request")
        options = self.options_factory()
        mode = request.get("mode", "full")
        if mode not in ("full", "preview"):
            raise ContractError("Invalid production mode")
        # A trusted operator can configure a prepared pilot for the simple UI.
        # Arbitrary prompts cannot be converted to a plan by the K02 lighthouse recipe.
        if not any(key in request for key in ("brief", "plan", "preview_brief", "preview_plan")):
            from .reference_song import VARIANTS, prepare, reference_title
            prompt = request.get("prompt", "")
            if not isinstance(prompt, str):
                raise ContractError("Provide a text prompt")
            title = reference_title(prompt)
            if title:
                if len(title) > 300:
                    raise ContractError("Der Referenztitel ist zu lang.")
                variant = request.get("variant")
                selected = request.get("reference_path")
                if variant is not None and (not isinstance(variant, str) or variant not in VARIANTS):
                    raise ContractError("Dieser Song-Typ ist nicht verfügbar.")
                if selected is not None and not isinstance(selected, str):
                    raise ContractError("Wähle eine Fassung aus dem Katalog.")
                return self._submit(None, None, mode, options,
                                    prepare=lambda check: prepare(self.cfg, title, options, mode, check,
                                                                  selected=selected, variant=variant))
            pilot = options.get("pilot")
            if not isinstance(pilot, dict):
                if prompt.strip():
                    raise ContractError("Gib eine Katalogreferenz im Format „wie Songtitel“ ein.")
                raise ContractError("Kein Pilot konfiguriert. Wähle eine vorbereitete Produktionsdatei.")
            brief = pilot.get("brief", {})
            if prompt.strip() and prompt.strip() not in (brief.get("title"), brief.get("style")):
                raise ContractError("Provide an agent-authored plan for this new prompt")
            request = {**pilot, "mode": mode}
        brief, plan, preview = self._prepare(request, mode)
        return self._submit(brief, plan, mode, options, preview=preview)

    def revise(self, request):
        if not isinstance(request, dict):
            raise ContractError("Provide a revision request")
        parent = request.get("run")
        root = successful_run(self.store, parent)
        brief = read_manifest(safe_path(root, "brief.json"))
        options = self.options_factory()
        plan = request.get("plan")
        text = request.get("text", "")
        if plan is None:
            if not isinstance(text, str):
                raise ContractError("Provide revision text")
            # A configured agent result maps an exact requested revision to a new plan.
            plan = options.get("revisions", {}).get(text.strip())
            if plan is None:
                raise ContractError("Provide an agent-authored revision plan for this request")
        if not isinstance(plan, dict) or "seed" not in plan:
            raise ContractError("Provide a valid revision plan")
        brief = dict(brief, seed=plan["seed"])
        self._validate(brief, plan)
        return self._submit(brief, plan, "full", options, parent=parent)

    def _submit(self, brief, plan, mode, options, *, parent=None, preview=None, prepare=None):
        from .runner import Runner
        with self.lock:
            if self.active is not None and self.store.inspect(self.active)["status"] in ("queued", "running"):
                raise ContractError("Wait for or cancel the active production job")
            store = self.store
            runner = Runner(self.cfg, self.backend_factory(self.cfg, options))
            run_id, root = store.create(parent)
            if prepare is None:
                write_json_atomic(root / "brief.json", brief)
                write_json_atomic(root / "plan.json", plan)
            self.active = run_id

            def work():
                nonlocal brief, plan, preview
                def check():
                    store.check_cancel(run_id)
                try:
                    if prepare is not None:
                        check()
                        store.status(run_id, "running", "reference", 0)
                        (brief, plan, preview), profile = prepare(check)
                        self._validate(brief, plan, preview=mode == "preview")
                        if preview is not None:
                            self._validate(*preview, preview=True)
                        write_json_atomic(root / "reference.json", profile)
                    if preview is not None:
                        check()
                        store.status(run_id, "running", "preview", 0)
                        result = runner.render(*preview, "preview", additional_cancel=check)
                        check()
                        if result["status"] != "succeeded":
                            store.status(run_id, "failed", "preview",
                                         error={"preview_run_id": result["run_id"],
                                                "next_action": "Prüfe den Preview-Status."})
                            return
                        write_json_atomic(root / "preview.json", {"schema_version": 1,
                                          "run_id": result["run_id"]})
                    runner.render(brief, plan, mode, parent=parent, run_id=run_id)
                except Cancelled:
                    store.status(run_id, "cancelled", "prepare")
                except Exception as exc:
                    state = store.inspect(run_id)
                    if state["status"] in ("queued", "running"):
                        message = str(exc) if isinstance(exc, ContractError) else type(exc).__name__
                        store.status(run_id, "failed", state["stage"] or "prepare", error=message)
                finally:
                    with self.lock:
                        if self.active == run_id:
                            self.active = None

            try:
                threading.Thread(target=work, name="sirens-production", daemon=True).start()
            except Exception:
                self.active = None
                store.status(run_id, "failed", "prepare", error="Worker start failed")
                raise
        return {"schema_version": 1, "run_id": run_id, "status": "queued"}

    def cancel(self, run_id):
        self.store.cancel(run_id)
        return {"schema_version": 1, "run_id": run_id, "cancel_requested": True}

    def audio(self, run_id):
        root = successful_run(self.store, run_id)
        path = safe_path(root, "master.wav")
        validate_wav(path)
        return path

    def export(self, run_id):
        result = export_ableton(self.store, run_id, self.options_factory())
        return {**result, "validated": True,
                "instructions": "DATA_DIR/production/ableton/" + result["export_id"] +
                                "/IMPORT.md lesen; WAV/MIDI ab 1.1.1, Warp aus."}

    def check_return(self, export_id):
        from .contracts import validate_ableton, validate_return
        root = ableton_root(self.store)
        exported = safe_path(root, export_id)
        manifest = validate_ableton(read_manifest(safe_path(exported, "ableton.json")), root=exported)
        if manifest["export_id"] != export_id:
            raise ContractError("Export ID mismatch")
        inbox = safe_path(root, "return/" + export_id)
        receipt = safe_path(inbox, "return.json")
        if receipt.is_file():
            data = validate_return(read_manifest(receipt), root=inbox)
            if data["export_id"] != export_id or data["parent_run_id"] != manifest["run_id"]:
                raise ContractError("Return ID mismatch")
            path = safe_path(inbox, data["master_file"])
        elif inbox.is_dir() and {p.name for p in inbox.iterdir()} == {"master.wav"}:
            path = safe_path(inbox, "master.wav")
        else:
            return {"export_id": export_id, "validated": False}
        validate_wav(path, channels=2)
        # The final import repeats hash and stability checks before publication.
        return {"export_id": export_id, "validated": True}

    def take_return(self, export_id, confirm):
        result = import_ableton(self.store, export_id, confirm, self.options_factory())
        return self.status(result["run_id"])


def dispatch(handler, path, query, data=None):
    """Only called after the existing loopback Host/Origin/JSON guards."""
    service = handler.app.production
    action = path.removeprefix("/api/production/v1/")
    try:
        if handler.command == "GET":
            if action == "capabilities":
                return handler._json(200, service.capabilities())
            if action == "discover":
                from ..catalog import bekannte_bewertungen
                from .reference_song import discovery
                app = handler.app
                favorites = {vote["pfad"] for order in app.store.list()
                             for vote in order.get("bewertungen", []) if vote.get("favorit")}
                tree = app.katalog.baum(bekannte_bewertungen(app.cfg, app.store))
                return handler._json(200, discovery(tree, favorites))
            if action == "status":
                return handler._json(200, service.status(query.get("run")))
            if action == "audio":
                return handler._senden(service.audio(query.get("run")))
            if action == "return":
                return handler._json(200, service.check_return(query.get("export")))
        if handler.command == "POST" and isinstance(data, dict):
            if action == "start":
                return handler._json(202, service.start(data))
            if action == "revise":
                return handler._json(202, service.revise(data))
            if action == "cancel":
                return handler._json(200, service.cancel(data.get("run")))
            if action == "ableton-export":
                return handler._json(200, service.export(data.get("run")))
            if action == "export":
                return handler._json(200, export_master(service.store, data.get("run"),
                                     data.get("destination"), service.options_factory()))
            if action == "ableton-import":
                return handler._json(200, service.take_return(data.get("export"), data.get("confirm")))
    except (ValueError, OSError, TypeError, KeyError) as exc:
        # Report fixed action, not arbitrary paths/lyrics from underlying errors.
        message = str(exc) if isinstance(exc, ContractError) else "Lokale Produktionskonfiguration prüfen."
        return handler._json(400, {"error": "production", "meldung": message})
    return handler._json(404, {"error": "not_found", "meldung": "Produktionsaktion nicht verfügbar."})
