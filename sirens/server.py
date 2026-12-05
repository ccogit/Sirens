"""HTTP-API und Auslieferung der Seite. Bindet ausschließlich an 127.0.0.1."""
import json
import os
import re
import sys
import threading
import time
from types import SimpleNamespace
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from .claude_ereignisse import EreignisPuffer
from .catalog import Katalog, bekannte_bewertungen, richtungswoerter
from .beat import BeatCache
from .config import LOOPBACK, umgebung
from . import ablauf, nachlauf
from .contracts import BILD_EXT, Ablehnung, safe_audio_path
from .service import NutzerAktionen
from .kicktausch import KickTausch
from .starter import SATZ, ClaudeStarter
from .stems import StemDienst
from .stem_notes import StemNoten
from .store import Store
from .workflow import lage

WEB = Path(__file__).resolve().parent.parent / "web"
TYPEN = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
         ".svg": "image/svg+xml", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".flac": "audio/flac"}
BILDER = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
MAX_BODY = 1_000_000
UEBERGABEN = ("abschicken", "antwort", "plan", "abschliessen", "nachlauf", "master", "ableton", "cover",
              "soundcloud", "textedit")
AUFTRAG = re.compile(r"^/api/auftraege/(SA-\d{8}-\d{3})(?:/([a-z]+))?$")


class App:
    def __init__(self, cfg):
        self.cfg, self.store, self.katalog = cfg, Store(cfg), Katalog(cfg)
        self.nutzer = NutzerAktionen(cfg, self.store)
        self.aktionen = {"abschicken": self.nutzer.submit, "antwort": self.nutzer.answer,
                         "plan": self.nutzer.plan_decision, "bewertung": self.nutzer.rate,
                         "abschliessen": self.nutzer.close, "abbrechen": self.nutzer.cancel}
        nach = self.nach = nachlauf.NachlaufAktionen(cfg, self.store)
        self.aktionen.update(nachlauf=nach.start, anhoeren=nach.anhoeren, analyse=nach.analyse, studio=nach.studio, master=nach.master, ableton=nach.ableton,
                             cover=nach.cover, soundcloud=nach.soundcloud, textedit=nach.text_aendern,
                             version=nach.version)
        self.claude_ereignisse = EreignisPuffer()
        self.starter = ClaudeStarter(cfg)
        self.beats = BeatCache(cfg)
        self.kick = KickTausch(cfg, umgebung())
        self.stems = StemDienst(cfg)
        self.stem_noten = StemNoten(self.stems)
        from .production.integration import ProductionService, RealBackend
        from .production.gpu import GPUAdapter
        self.production = ProductionService(cfg, backend_factory=lambda cfg, options:
            RealBackend(cfg, options, gpu_adapter_factory=lambda: GPUAdapter.from_app(self)))

    def aktion(self, name, oid, data):
        """Führt eine Nutzeraktion aus und startet Claude, wenn der Auftrag danach bei Claude liegt."""
        order = self.aktionen[name](oid, data)
        stand = lage(order)
        if name in UEBERGABEN and (stand["dran"] == "claude" or stand["claude_auch_dran"]):
            self.starter.starten(f"{oid}: {name}")
        return order

    def voll(self, order):
        return {**order, "lage": lage(order), "claude": self.starter.zustand(),
                "nachlauf_info": nachlauf.info(self.cfg, order) if order["status"] == "nachlauf" else None}

    def _songs(self, order):
        """Kompakte, direkt bearbeitbare Songzeilen statt vollständiger Auftragshistorie."""
        ausgaben = []
        alle = [n for n in (order.get("nachlauf"), *order.get("nachlauf_weitere", [])) if n]
        bewertet = {b["pfad"]: b for b in order.get("bewertungen", [])}
        for t in order.get("tracks_stand", []):
            dateien = t.get("dateien", [])
            if not dateien:
                continue
            pfad = next((p for p in dateien if bewertet.get(p, {}).get("favorit")), dateien[0])
            n = next((n for n in alle if n["favorit"] in dateien), None)
            if n:
                pfad = n["favorit"]
            ausgaben.append({"pfad": pfad, "titel": t.get("titel") or "Song " + str(t["nr"]),
                             "cover": (n or {}).get("cover", {}).get("datei", ""),
                             "soundcloud": (n or {}).get("soundcloud", {}).get("link", ""),
                             "sync_offen": any((n or {}).get("soundcloud", {}).get(k) for k in
                                               ("audio_offen", "cover_offen", "text_offen")),
                             # ohne begonnenes Fertigmachen und ohne Favorit wählt erst der Nutzer den Take
                             "waehlbar": bool(n) or bool(bewertet.get(pfad, {}).get("favorit")),
                             "bearbeitbar": order["status"] in ("fertig", "nachlauf", "abgeschlossen")})
        return ausgaben

    def kurz(self, order):
        frage = next((e["text"] for e in reversed(order["verlauf"]) if e["art"] == "rueckfrage"), "")
        return {"id": order["id"], "status": order["status"], "revision": order["revision"],
                "created_at": order["created_at"], "updated_at": order["updated_at"],
                "vorgaenger_id": order["vorgaenger_id"], "wunsch": order["wunsch"],
                "titel": (order["plan"] or {}).get("titel") or order["wunsch"]["optionen"]["titelwunsch"],
                "frage": frage if order["status"] == "rueckfrage" else "", "lage": lage(order),
                "songs": self._songs(order), "archiviert": len(order.get("archivierte_versionen", []))}

    def health(self, port):
        return {"status": "ok", "pid": os.getpid(), "port": port, "music_root": str(self.cfg.music_root),
                "music_root_vorhanden": self.cfg.music_root.is_dir(), "data_dir": str(self.cfg.data_dir),
                "katalog": self.katalog.zahlen(), "auftraege": len(self.store.list())}


class Handler(BaseHTTPRequestHandler):
    server_version = "SongAuftrag/1"
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    @property
    def app(self):
        return self.server.app

    def _json(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", TYPEN[".json"])
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _erlaubte_hosts(self):
        port = self.server.server_port
        return {f"127.0.0.1:{port}", f"localhost:{port}"}

    def _bearbeiten(self, schreibend):
        try:
            if self.headers.get("Host", "") not in self._erlaubte_hosts():
                raise Ablehnung("forbidden_host", "Diese Adresse ist nicht erlaubt.", status=403)
            teile = urlsplit(self.path)
            pfad, query = unquote(teile.path), {k: v[-1] for k, v in parse_qs(teile.query).items()}
            if pfad.startswith("/api/production/v1/"):
                from .production.integration import dispatch
                return dispatch(self, pfad, query, self._body() if schreibend else None)
            if pfad == "/api/rt/v1/profile":
                return self._rt_profile()
            if pfad.startswith("/api/rt/v1/"):
                from .realtime.routes import dispatch
                return dispatch(self, pfad, self._body() if schreibend and self.command != "PUT" else None)
            if schreibend:
                self._schreiben(pfad, self._body())
            else:
                self._lesen(pfad, query)
        except Ablehnung as exc:
            self._json(exc.status, exc.as_dict())
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except Exception:  # noqa: BLE001 – der Dienst soll weiterlaufen
            traceback.print_exc(file=sys.stderr)
            self._json(500, {"error": "internal", "meldung": "Unerwarteter Fehler im Dienst.", "feld": None})

    def _rt_profile(self):
        # Eigene Integrationsadresse: bestehende v1-Antworten und parallele
        # Dateijob-Routen bleiben unverändert.
        from .realtime.contracts import error, invalid
        from .realtime.model_registry import PROFILES
        from .realtime.routes import service
        if self.command == "PUT":
            self.close_connection = True
        origin = self.headers.get("Origin")
        if origin is not None and origin not in {f"http://{h}" for h in self._erlaubte_hosts()}:
            raise Ablehnung("forbidden_origin", "Anfragen von fremden Seiten werden abgelehnt.", status=403)
        if self.command == "POST":
            body = self._body()
        elif self.command != "GET":
            raise invalid("method")
        if not self.app.cfg.rt_enabled:
            raise error("unavailable")
        if self.command == "GET":
            sessions = getattr(self.app, "rt_sessions", None)
            return self._json(200, {"profile": sessions.gpu.profile if sessions else "Performance"})
        if (not isinstance(body, dict) or set(body) != {"profile"}
                or type(body["profile"]) is not str or body["profile"] not in PROFILES):
            raise invalid("profile")
        return self._json(200, {"profile": service(self).gpu.set_profile(body["profile"])})

    def do_GET(self):
        self._bearbeiten(False)

    def do_POST(self):
        self._bearbeiten(True)

    do_PUT = do_POST

    def _body(self):
        laenge = int(self.headers.get("Content-Length") or 0)
        roh = self.rfile.read(laenge) if 0 < laenge <= MAX_BODY else b""
        origin = self.headers.get("Origin")
        if origin is not None and origin not in {f"http://{h}" for h in self._erlaubte_hosts()}:
            raise Ablehnung("forbidden_origin", "Anfragen von fremden Seiten werden abgelehnt.", status=403)
        if self.headers.get("Content-Type", "").split(";")[0].strip().lower() != "application/json":
            raise Ablehnung("unsupported_media_type", "Schreibende Anfragen brauchen Content-Type application/json.",
                            status=415)
        if laenge > MAX_BODY:
            self.close_connection = True
            raise Ablehnung("too_large", "Die Anfrage ist zu groß.", status=413)
        try:
            return json.loads(roh.decode("utf-8")) if roh else {}
        except ValueError:
            raise Ablehnung("invalid", "Die Anfrage enthält kein gültiges JSON.") from None

    def _lesen(self, pfad, query):
        if pfad == "/api/claude/ereignisse":
            try:
                seit = int(query.get("seit", 0))
            except ValueError:
                raise Ablehnung("invalid", "„seit“ muss eine ganze Zahl sein.", "seit") from None
            eintraege, nr = self.app.claude_ereignisse.seit(seit)
            return self._json(200, {"ereignisse": eintraege, "nr": nr})
        app = self.app
        if pfad == "/api/health":
            return self._json(200, app.health(self.server.server_port))
        if pfad == "/api/einstellungen":
            return self._json(200, {"satz": SATZ, "richtungswoerter": richtungswoerter(app.cfg), "kicktausch": app.kick.bereit()})
        if pfad == "/api/kicktausch":
            return self._json(200, app.kick.zustand(query.get("id")))
        if pfad == "/api/kicktausch/audio":
            return self._senden(app.kick.datei(query.get("id")))
        if pfad == "/api/claude":
            return self._json(200, app.starter.zustand())
        if pfad == "/api/catalog":
            min_score = query.get("min_score")
            if min_score not in (None, ""):
                try:
                    min_score = int(min_score)
                except ValueError:
                    raise Ablehnung("invalid", "„min_score“ muss eine ganze Zahl sein.", "min_score") from None
            else:
                min_score = None
            return self._json(200, app.katalog.baum(bekannte_bewertungen(app.cfg, app.store),
                                                    query.get("q", ""), min_score))
        if pfad == "/api/beat":
            return self._json(200, app.beats.holen(query.get("pfad")))
        if pfad == "/api/stems":
            return self._json(200, app.stems.zustand(query.get("pfad"), query.get("modell", "htdemucs")))
        if pfad == "/api/stems/notes":
            return self._json(200, app.stem_noten.zustand(query.get("pfad"), query.get("modell", "htdemucs"), query.get("stem")))
        if pfad == "/api/stems/audio":
            datei = app.stems.audiodatei(query.get("pfad"), query.get("modell", "htdemucs"), query.get("stem"))
            return self._senden(datei)
        if pfad == "/api/audio":
            return self._audio(query.get("pfad"))
        if pfad == "/api/bild":
            return self._bild(query.get("pfad"))
        if pfad == "/api/auftraege":
            orders = [app.kurz(o) for o in app.store.list()]
            if query.get("status"):
                orders = [o for o in orders if o["status"] == query["status"]]
            if query.get("dran"):
                orders = [o for o in orders if o["lage"]["dran"] == query["dran"]]
            return self._json(200, {"auftraege": orders, "satz": SATZ, "claude": app.starter.zustand()})
        treffer = AUFTRAG.match(pfad)
        if treffer and not treffer.group(2):
            return self._json(200, app.voll(app.store.load(treffer.group(1))))
        if pfad.startswith("/api/"):
            raise Ablehnung("not_found", "Diese Adresse gibt es nicht.", status=404)
        self._statisch(pfad)

    def _schreiben(self, pfad, data):
        app = self.app
        if self.command == "POST" and pfad == "/api/claude/ereignis":
            eintrag = app.claude_ereignisse.aufnehmen(data)
            return self._json(200, {"verworfen": True}) if eintrag is None else self._json(202, {"nr": eintrag["nr"]})
        if self.command == "POST" and pfad == "/api/stems/notes":
            if not isinstance(data, dict):
                raise Ablehnung("invalid", "Die Notenanfrage muss ein Objekt sein.")
            stand = app.stem_noten.starten(data.get("pfad"), data.get("modell", "htdemucs"), data.get("stem"))
            return self._json(202 if stand["zustand"] == "laeuft" else 200, stand)
        if self.command == "POST" and pfad == "/api/stems":
            if not isinstance(data, dict):
                raise Ablehnung("invalid", "Die Stem-Anfrage muss ein Objekt sein.")
            if data.get("device", "cpu") == "cuda" and app.starter.zustand()["laeuft"]:
                raise Ablehnung("busy_gpu", "Claude produziert gerade. Bitte CPU wählen oder später CUDA starten.", "device", 409)
            if data.get("device", "cpu") == "cuda" and app.cfg.rt_enabled:
                with app.cuda_admission:
                    if app.starter.zustand()["laeuft"]:
                        raise Ablehnung("busy_gpu", "Claude produziert gerade. Bitte CPU wählen.", "device", 409)
                    manager = app.rt_gpu_provider()
                    lease = manager.acquire_external("legacy_cuda")
                    try:
                        stand = app.stems.starten(data.get("pfad"), data.get("modell", "htdemucs"), "cuda")
                    except BaseException:
                        manager.release(lease)
                        raise
                    if stand["zustand"] == "laeuft":
                        def release_after_stems():
                            while True:
                                with app.stems._sperre:
                                    if app.stems._laeuft is None:
                                        break
                                time.sleep(0.1)
                            manager.release(lease)
                        threading.Thread(target=release_after_stems, daemon=True).start()
                    else:
                        manager.release(lease)
            else:
                stand = app.stems.starten(data.get("pfad"), data.get("modell", "htdemucs"), data.get("device", "cpu"))
            return self._json(202 if stand["zustand"] == "laeuft" else 200, stand)
        if self.command == "POST" and pfad == "/api/catalog/refresh":
            app.katalog.scan_im_hintergrund()
            return self._json(202, {"zustand": "laeuft"})
        if self.command == "POST" and pfad == "/api/claude/start":
            if app.cfg.rt_enabled and hasattr(app, "rt_gpu_provider"):
                return self._json(202, app.starter.starten("Knopf auf der Seite", raise_busy=True))
            return self._json(202, app.starter.starten("Knopf auf der Seite"))
        if self.command == "POST" and pfad == "/api/ablauf":
            return self._json(200, {"schritte": ablauf.plan(data if isinstance(data, dict) else {})})
        if self.command == "POST" and pfad == "/api/mastern":
            order = app.nach.vorhanden(data)
            if lage(order)["claude_auch_dran"]:
                app.starter.starten(f"{order['id']}: vorhandener Song")
            return self._json(201, app.voll(order))
        if self.command == "POST" and pfad == "/api/kicktausch":
            return self._json(202, app.kick.start(data))
        if self.command == "POST" and pfad == "/api/explorer":
            return self._json(200, nachlauf.im_explorer(app.cfg, (data if isinstance(data, dict) else {}).get("pfad")))
        if self.command == "POST" and pfad == "/api/auftraege":
            return self._json(201, app.voll(app.nutzer.create_draft(data)))
        treffer = AUFTRAG.match(pfad)
        if treffer and self.command == "PUT" and not treffer.group(2):
            return self._json(200, app.voll(app.nutzer.update_draft(treffer.group(1), data)))
        if treffer and self.command == "POST" and treffer.group(2) in app.aktionen:
            return self._json(200, app.voll(app.aktion(treffer.group(2), treffer.group(1), data)))
        raise Ablehnung("not_found", "Diese Adresse gibt es nicht.", status=404)

    def _statisch(self, pfad):
        rel = "index.html" if pfad in ("", "/") else pfad.lstrip("/")
        ziel = (WEB / rel).resolve()
        if WEB not in ziel.parents or ziel.suffix not in TYPEN or not ziel.is_file():
            raise Ablehnung("not_found", "Diese Seite gibt es nicht.", status=404)
        body = ziel.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", TYPEN[ziel.suffix])
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        # connect-src: der PCM-Sidecar läuft auf einem eigenen Loopback-Port (ws://127.0.0.1:<port>/pcm).
        self.send_header("Content-Security-Policy", "default-src 'self' https: data:; media-src 'self' https: data: blob:; "
                         "connect-src 'self' https: ws://127.0.0.1:*; object-src 'none'")
        self.end_headers()
        self.wfile.write(body)

    def _bild(self, pfad):
        datei = safe_audio_path(self.app.cfg.music_root, pfad, "pfad", BILD_EXT)
        if not datei.is_file():
            raise Ablehnung("not_found", "Das Bild gibt es nicht.", "pfad", 404)
        body = datei.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", BILDER[datei.suffix.lower()])
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _audio(self, pfad):
        datei = safe_audio_path(self.app.cfg.music_root, pfad)
        if not datei.is_file():
            raise Ablehnung("not_found", "Die Datei gibt es nicht.", "pfad", 404)
        self._senden(datei)

    def _senden(self, datei):
        """Audiodatei ausliefern, auch in Teilen (Range), damit der Browser springen kann."""
        groesse = datei.stat().st_size
        start, ende, status = 0, groesse - 1, 200
        bereich = self.headers.get("Range")
        if bereich:
            m = re.fullmatch(r"bytes=(\d*)-(\d*)", bereich.strip())
            if m and m.group(1):
                start = int(m.group(1))
                ende = min(int(m.group(2)), groesse - 1) if m.group(2) else groesse - 1
            elif m and m.group(2):
                start = max(groesse - int(m.group(2)), 0)
            if not m or not (m.group(1) or m.group(2)) or start > ende or start >= groesse:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{groesse}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            status = 206
        laenge = ende - start + 1
        self.send_response(status)
        self.send_header("Content-Type", TYPEN[datei.suffix.lower()])
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(laenge))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{ende}/{groesse}")
        self.end_headers()
        with open(datei, "rb") as fh:  # nur lesend
            fh.seek(start)
            while laenge > 0:
                block = fh.read(min(65536, laenge))
                if not block:
                    break
                self.wfile.write(block)
                laenge -= len(block)


class SirensHTTPServer(ThreadingHTTPServer):
    def server_close(self):
        try:
            sessions = getattr(getattr(self, "app", None), "rt_sessions", None)
            if sessions is not None:
                sessions.close()
        finally:
            super().server_close()


def make_server(cfg, port=None):
    """Server anlegen (noch nicht gestartet). Jede Bind-Adresse außer 127.0.0.1 wird abgelehnt."""
    if cfg.host != LOOPBACK:
        raise Ablehnung("invalid_bind", f"Der Dienst bindet nur an {LOOPBACK}, nicht an „{cfg.host}“.", "host")
    server = SirensHTTPServer((LOOPBACK, cfg.port if port is None else port), Handler)
    server.daemon_threads = True
    server.app = App(cfg)
    if cfg.rt_enabled:
        # Dieselbe GPU-Instanz wie die regulären RT-Routen, auch bei Claude zuerst.
        from .realtime.gpu_manager import ManagedClaudeStarter
        from .realtime.routes import service
        app = server.app
        app.cuda_admission = threading.RLock()
        context = SimpleNamespace(app=app, _erlaubte_hosts=lambda: {
            f"127.0.0.1:{server.server_port}", f"localhost:{server.server_port}"})
        app.rt_gpu_provider = lambda: service(context).gpu
        app.starter = ManagedClaudeStarter(cfg, app.rt_gpu_provider, app.cuda_admission)
    server.app.katalog.scan_im_hintergrund()
    return server


def serve(cfg):
    server = make_server(cfg)
    print(f"Sirens läuft: http://{LOOPBACK}:{server.server_port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
