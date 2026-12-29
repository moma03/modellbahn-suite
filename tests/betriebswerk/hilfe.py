"""Ein laufender Server je Test (das Modul unter /betriebswerk/, wie im Hub) und ein kleiner PDF-Erzeuger."""
import http.client
import json
import tempfile
import threading
import unittest

from pathlib import Path

from betriebswerk.modul import modul
from gemeinsam import web
from gemeinsam.modul import Kontext
from hub.loks import Loks


def pdf(*seiten: list[str]) -> bytes:
    """Ein gültiges PDF mit den gegebenen Zeilen je Seite (Courier, damit Spalten erhalten bleiben)."""
    objekte = [b"<</Type/Catalog/Pages 2 0 R>>", b"",
               b"<</Type/Font/Subtype/Type1/BaseFont/Courier/Encoding/WinAnsiEncoding>>"]
    kinder = []
    for zeilen in seiten:
        befehle = ["BT /F1 10 Tf 14 TL 40 800 Td"]
        for z in zeilen:
            z = z.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            befehle.append(f"({z}) Tj T*")
        strom = "\n".join([*befehle, "ET"]).encode("cp1252")
        nr = len(objekte) + 1
        kinder.append(f"{nr} 0 R")
        objekte.append(f"<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents {nr + 1} 0 R"
                       f"/Resources<</Font<</F1 3 0 R>>>>>>".encode())
        objekte.append(b"<</Length %d>>\nstream\n" % len(strom) + strom + b"\nendstream")
    objekte[1] = f"<</Type/Pages/Kids[{' '.join(kinder)}]/Count {len(kinder)}>>".encode()
    aus, orte = bytearray(b"%PDF-1.4\n"), []
    for nr, o in enumerate(objekte, 1):
        orte.append(len(aus))
        aus += b"%d 0 obj\n" % nr + o + b"\nendobj\n"
    xref = len(aus)
    aus += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objekte) + 1)
    aus += b"".join(b"%010d 00000 n \n" % o for o in orte)
    aus += b"trailer\n<</Size %d/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF\n" % (len(objekte) + 1, xref)
    return bytes(aus)


JPEG = b"\xff\xd8\xff\xe0" + b"bild" * 20 + b"\xff\xd9"


def betriebswerk_werk(m):
    """Das Werk hinter dem Modul: an `starten` hängt seine Texterkennung."""
    return m.starten.__self__.werk


class MitServer(unittest.TestCase):
    programm = ""          # ohne pdftotext; Tests der Texterkennung setzen einen Pfad

    def setUp(self):
        self._ordner = tempfile.TemporaryDirectory()
        self.addCleanup(self._ordner.cleanup)
        ordner = Path(self._ordner.name)
        (ordner / "betriebswerk").mkdir()
        self.loks = Loks(ordner / "hub")
        self.addCleanup(self.loks.schliessen)
        self.modul = modul(Kontext("betriebswerk", ordner / "betriebswerk", self.loks, None,
                                   {"pdftotext": self.programm}))
        self.addCleanup(self.modul.stoppen)
        self.werk = betriebswerk_werk(self.modul)
        wurzel = web.App("test", "Test")
        wurzel.einhaengen("betriebswerk", self.modul.app)
        self.server = web.erzeugen(wurzel)
        threading.Thread(target=self.server.serve_forever, args=(0.05,), daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def roh(self, methode, pfad, koerper=None, kopf=None):
        c = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        try:
            c.request(methode, "/betriebswerk" + pfad, koerper, kopf or {})
            a = c.getresponse()
            return a.status, dict(a.getheaders()), a.read()
        finally:
            c.close()

    def ruf(self, methode, pfad, daten=None, erwartet=(200, 204)):
        kopf = {} if methode == "GET" else {"Content-Type": "application/json"}
        status, _, roh = self.roh(methode, pfad, None if daten is None else json.dumps(daten), kopf)
        erwartet = (erwartet,) if isinstance(erwartet, int) else erwartet
        self.assertIn(status, erwartet, f"{methode} {pfad}: {status} {roh[:300]}")
        return json.loads(roh) if roh else None

    def hoch(self, pfad, inhalt, methode="POST", erwartet=200):
        status, _, roh = self.roh(methode, pfad, inhalt, {"X-Suite": "1", "Content-Type": "application/octet-stream"})
        self.assertEqual(status, erwartet, roh[:300])
        return json.loads(roh) if roh else None

    def fahrzeug(self, name="BR 218", art="lok"):
        return self.ruf("POST", "/api/fahrzeuge", {"name": name, "art": art})["id"]

    def akte(self, fid):
        return self.ruf("GET", "/api/fahrzeuge/" + fid)
