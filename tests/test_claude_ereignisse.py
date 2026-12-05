"""Ereignisse von Claude Code: Übersetzung, Ringpuffer, Routen, Hook-Skript."""
import os
import socket
import subprocess
import sys
import time
import unittest
from pathlib import Path

from hilfe import ServerFall

from sirens.claude_ereignisse import EreignisPuffer

HOOK = Path(__file__).resolve().parent.parent / "tools" / "claude_hook.py"


def hook_laufen(eingabe, port):
    return subprocess.run([sys.executable, str(HOOK)], input=eingabe, capture_output=True,
                          env={**os.environ, "SIRENS_PORT": str(port)}, timeout=10)


class Puffer(unittest.TestCase):
    def test_arten(self):
        p = EreignisPuffer()
        faelle = [({"hook_event_name": "PostToolUse", "tool_name": "Edit", "cwd": "/geheim"}, "werkzeug", "Edit"),
                  ({"hook_event_name": "PostToolUseFailure", "tool_name": "Bash"}, "fehler", "Bash"),
                  ({"hook_event_name": "Notification", "message": "Darf ich?"}, "frage", ""),
                  ({"hook_event_name": "Stop"}, "fertig", "")]
        for roh, art, name in faelle:
            e = p.aufnehmen(roh)
            self.assertEqual((e["art"], e["werkzeug"]), (art, name))
            self.assertEqual(set(e), {"nr", "zeit", "art", "werkzeug"})
            self.assertLess(abs(e["zeit"] - time.time()), 5)
        self.assertEqual([e["nr"] for e in p.seit(0)[0]], [1, 2, 3, 4])

    def test_verwerfen(self):
        p = EreignisPuffer()
        for roh in ({"hook_event_name": "SessionStart"}, {}, [], "x", None, {"hook_event_name": 5}):
            self.assertIsNone(p.aufnehmen(roh))
        self.assertEqual(p.seit(0), ([], 0))

    def test_werkzeugname_ohne_pfade(self):
        e = EreignisPuffer().aufnehmen({"hook_event_name": "PostToolUse", "tool_name": "C:\\geheim\\x y"})
        self.assertEqual(e["werkzeug"], "")

    def test_ringpuffer_und_seit(self):
        p = EreignisPuffer()
        for _ in range(250):
            p.aufnehmen({"hook_event_name": "Stop"})
        alle, nr = p.seit(0)
        self.assertEqual((len(alle), nr, alle[0]["nr"], alle[-1]["nr"]), (200, 250, 51, 250))
        neu, nr = p.seit(248)
        self.assertEqual(([e["nr"] for e in neu], nr), ([249, 250], 250))
        self.assertEqual(p.seit(250), ([], 250))


class Routen(ServerFall):
    def test_roundtrip(self):
        status, antwort, _ = self.http("POST", "/api/claude/ereignis",
                                       {"hook_event_name": "PostToolUse", "tool_name": "Bash"})
        self.assertEqual((status, antwort), (202, {"nr": 1}))
        status, antwort, _ = self.http("POST", "/api/claude/ereignis", {"hook_event_name": "Unbekannt"})
        self.assertEqual((status, antwort), (200, {"verworfen": True}))
        status, antwort, _ = self.http("GET", "/api/claude/ereignisse?seit=0")
        self.assertEqual((status, antwort["nr"]), (200, 1))
        self.assertEqual([(e["art"], e["werkzeug"]) for e in antwort["ereignisse"]], [("werkzeug", "Bash")])
        self.assertEqual(self.http("GET", "/api/claude/ereignisse?seit=1")[1], {"ereignisse": [], "nr": 1})
        self.assertEqual(self.http("GET", "/api/claude/ereignisse?seit=x")[0], 400)

    def test_ohne_content_type_abgelehnt(self):
        status, antwort, _ = self.http("POST", "/api/claude/ereignis", {"hook_event_name": "Stop"},
                                       headers={"Content-Type": "text/plain"})
        self.assertEqual((status, antwort["error"]), (415, "unsupported_media_type"))

    def test_fremder_origin_abgelehnt(self):
        status, _, _ = self.http("POST", "/api/claude/ereignis", {"hook_event_name": "Stop"},
                                 headers={"Origin": "http://boese.example"})
        self.assertEqual(status, 403)

    def test_hook_skript_liefert_ereignis(self):
        lauf = hook_laufen(b'{"hook_event_name":"Stop"}', self.server.server_port)
        self.assertEqual((lauf.returncode, lauf.stdout, lauf.stderr), (0, b"", b""))
        self.assertEqual(self.http("GET", "/api/claude/ereignisse?seit=0")[1]["ereignisse"][0]["art"], "fertig")


class HookOhneDienst(unittest.TestCase):
    def test_exit_null_ohne_ausgabe(self):
        with socket.socket() as s:  # freien, ungenutzten Port ermitteln
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        for eingabe in (b'{"hook_event_name":"Stop"}', b"kein json", b""):
            beginn = time.monotonic()
            lauf = hook_laufen(eingabe, port)
            self.assertEqual((lauf.returncode, lauf.stdout, lauf.stderr), (0, b"", b""))
            self.assertLess(time.monotonic() - beginn, 2)


if __name__ == "__main__":
    unittest.main()
