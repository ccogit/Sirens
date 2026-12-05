"""Ereignisse von Claude Code (Hooks) als kleiner Ringpuffer, damit die Weboberfläche darauf reagieren kann.

Gespeichert werden nur Art und Werkzeugname, nie Pfade, Befehle oder Texte.
"""
import re
import threading
import time
from collections import deque

MAX_EINTRAEGE = 200
_NAME = re.compile(r"[A-Za-z0-9_.:\-]{1,64}")

_ARTEN = {"PostToolUse": "werkzeug", "PostToolUseFailure": "fehler", "Notification": "frage", "Stop": "fertig"}


class EreignisPuffer:
    def __init__(self, groesse=MAX_EINTRAEGE):
        self._sperre = threading.Lock()
        self._eintraege = deque(maxlen=min(groesse, MAX_EINTRAEGE))
        self._nr = 0

    def aufnehmen(self, roh):
        """Übersetzt ein Hook-JSON; unbekannte oder ungültige Ereignisse ergeben None."""
        if not isinstance(roh, dict):
            return None
        name_des_ereignisses = roh.get("hook_event_name")
        art = _ARTEN.get(name_des_ereignisses) if isinstance(name_des_ereignisses, str) else None
        if art is None:
            return None
        name = roh.get("tool_name")
        werkzeug = name if isinstance(name, str) and _NAME.fullmatch(name) else ""
        with self._sperre:
            self._nr += 1
            eintrag = {"nr": self._nr, "zeit": time.time(), "art": art, "werkzeug": werkzeug}
            self._eintraege.append(eintrag)
            return dict(eintrag)

    def seit(self, nr=0):
        """Alle Einträge mit Nummer > nr und die höchste vergebene Nummer."""
        with self._sperre:
            return [dict(e) for e in self._eintraege if e["nr"] > nr], self._nr
