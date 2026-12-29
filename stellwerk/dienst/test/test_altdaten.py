"""Ein Datenordner, den die alte, eigenständige Fassung (Commit ALT) geschrieben hat, lässt sich einfach weiterbenutzen."""
import http.client
import io
import json
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

from .hilfe import freier_port, warte_bis
from .test_modul import PLAN, ServerTest
from .test_web import omrp

ALT = "6559b5963fa8"                       # letzter Stand mit eigenem Server
REPO = Path(__file__).resolve().parents[2]


def alte_fassung_da() -> bool:
    return shutil.which("git") is not None and subprocess.run(
        ["git", "-C", str(REPO), "cat-file", "-e", f"{ALT}:dienst/stellwerk/server.py"], capture_output=True).returncode == 0


def altdaten_schreiben(tmp: Path) -> Path:
    """Holt die alte Fassung aus Git nach `tmp`, lässt sie laufen und über ihre Schnittstelle Daten anlegen."""
    paket = subprocess.run(["git", "-C", str(REPO), "archive", ALT, "dienst"], capture_output=True, check=True).stdout
    with tarfile.open(fileobj=io.BytesIO(paket)) as t:
        t.extractall(tmp / "alt", filter="data")
    web, daten, port = tmp / "alt-web", tmp / "alt-daten", freier_port()
    web.mkdir()
    p = subprocess.Popen(
        [sys.executable, "-B", "-m", "stellwerk.server", "--anbindung", "direkt:sim", "--daten", str(daten), "--web", str(web),
         "--host", "127.0.0.1", "--port", str(port), "--stellwerk", "browser"],
        cwd=tmp / "alt" / "dienst", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def anfrage(methode, pfad, koerper=None, kopf=None):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        roh = koerper if isinstance(koerper, bytes) else None if koerper is None else json.dumps(koerper).encode()
        c.request(methode, pfad, roh, {"Content-Type": "application/json", **(kopf or {})})
        r = c.getresponse()
        antwort = r.read()
        c.close()
        assert r.status == 200, (methode, pfad, r.status, antwort)
        return json.loads(antwort)

    def bereit():
        try:
            return anfrage("GET", "/api/info")["bus"]["ok"]
        except (OSError, KeyError, TypeError):
            return False

    try:
        assert warte_bis(bereit, 10), "die alte Fassung startet nicht"
        anfrage("PUT", "/api/spurplan", {**PLAN, "name": "Altbestand"})
        anfrage("PUT", "/api/gleisplan", omrp({"alt": 1}), {"Content-Type": "application/zip", "X-Name": "Altgleis"})
        anfrage("POST", "/api/anlagen/a1/versionen", {"kommentar": "von früher"})
        anfrage("POST", "/api/anlagen", {"name": "Zweite"})
        anfrage("PUT", "/api/einstellungen", {"ton": False})
        anfrage("POST", "/api/befehl", {"typ": "zubehoer", "protokoll": "mm", "adresse": 9, "stellung": 1, "schaltzeit_ms": 10})
        assert warte_bis(lambda: (daten / "zustand.json").exists() and "mm:9" in (daten / "zustand.json").read_text())
    finally:
        p.terminate()
        p.wait(10)
    return daten


@unittest.skipUnless(alte_fassung_da(), "die alte Fassung ist nicht im Git-Verlauf")
class AlterDatenordner(ServerTest):
    def vorbereiten(self, web):
        alt = altdaten_schreiben(Path(self.tmp.name))
        shutil.copytree(alt, Path(self.tmp.name, "daten"))     # wie von Hand hineinkopiert

    def test_alles_ist_da(self):
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "Altbestand")
        self.assertEqual(self.json("GET", "/api/info")[1]["gleisplan"]["name"], "Altgleis")
        self.assertTrue(self.anfrage("GET", "/api/gleisplan")[1].startswith(b"PK"))
        self.assertEqual(self.json("GET", "/api/einstellungen")[1]["ton"], False)
        self.assertEqual([a["name"] for a in self.json("GET", "/api/anlagen")[1]["anlagen"]], ["Meine Anlage", "Zweite"])
        self.assertEqual([v["kommentar"] for v in self.json("GET", "/api/anlagen/a1/versionen")[1]], ["von früher"])
        self.assertEqual(self.json("GET", "/api/stand")[1]["zubehoer"], [{"protokoll": "mm", "adresse": 9, "stellung": 1}])
