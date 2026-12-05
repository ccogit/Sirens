"""Claude-Code-Hook: schickt das Ereignis-JSON von stdin an den Sirens-Dienst.

Beendet sich immer mit Code 0 und ohne Ausgabe, auch wenn der Dienst nicht läuft.
Port aus SIRENS_PORT (Vorgabe 8093).
"""
import os
import sys
import urllib.request


def main():
    try:
        daten = sys.stdin.buffer.read(65536)
        port = int(os.environ.get("SIRENS_PORT") or 8093)
        anfrage = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/claude/ereignis", data=daten, method="POST",
            headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(anfrage, timeout=1) as antwort:
            antwort.read()
    except BaseException:  # noqa: BLE001 – ein Hook darf Claude Code nie stören
        pass


if __name__ == "__main__":
    main()
    sys.exit(0)
