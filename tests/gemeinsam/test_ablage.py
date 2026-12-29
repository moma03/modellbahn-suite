import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path

from gemeinsam.ablage import Datenbank, schreibe_atomar

S1 = "CREATE TABLE lok(id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE f(lok INTEGER REFERENCES lok(id));"


class Ablage(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.ordner = Path(t.name)

    def db(self, schemata):
        d = Datenbank(self.ordner / "neu" / "a.db", schemata)
        self.addCleanup(d.schliessen)
        return d

    def version(self, d):
        return d.zeile("PRAGMA user_version")[0]

    def test_migrationen(self):
        d = self.db([S1])
        self.assertEqual((self.version(d), d.zeile("PRAGMA journal_mode")[0], d.zeile("PRAGMA foreign_keys")[0]),
                         (1, "wal", 1))
        d.schliessen()
        d = self.db([S1, lambda v: v.execute("INSERT INTO lok(name) VALUES('a')"), "ALTER TABLE lok ADD x INT"])
        self.assertEqual((self.version(d), len(d.abfrage("SELECT x FROM lok"))), (3, 1))
        d.schliessen()
        d = self.db([S1, "x", "y"])
        self.assertEqual(self.version(d), 3)                  # schon angewendet
        d.schliessen()
        with self.assertRaises(RuntimeError):
            self.db([S1])

    def test_kaputte_migration_wirkt_nicht(self):
        def halb(v):
            v.execute("CREATE TABLE z(a)")
            raise KeyError("x")
        for schema, fehler in (("CREATE TABLE z(a); UNFUG;", sqlite3.OperationalError), (halb, KeyError)):
            with self.assertRaises(fehler):
                self.db([S1, schema])
            d = self.db([S1])
            self.assertEqual(self.version(d), 1)
            self.assertIsNone(d.zeile("SELECT name FROM sqlite_master WHERE name='z'"))
            d.schliessen()

    def test_transaktion(self):
        d = self.db([S1])
        with self.assertRaises(ZeroDivisionError), d.transaktion() as v:
            v.execute("INSERT INTO lok(name) VALUES('weg')")
            1 / 0
        with d.transaktion() as v:
            v.execute("INSERT INTO lok(name) VALUES('da')")
            with self.assertRaises(sqlite3.IntegrityError), d.transaktion():
                v.execute("INSERT INTO lok(name) VALUES('innen')")
                v.execute("INSERT INTO f VALUES(99)")
        self.assertEqual([z["name"] for z in d.abfrage("SELECT name FROM lok")], ["da"])

    def test_threads(self):
        d = self.db(["CREATE TABLE z(n INT); INSERT INTO z VALUES(0);"])

        def zaehle():
            for _ in range(50):
                with d.transaktion() as v:
                    n = v.execute("SELECT n FROM z").fetchone()[0]
                    v.execute("UPDATE z SET n=?", (n + 1,))
        ts = [threading.Thread(target=zaehle) for _ in range(4)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertEqual(d.zeile("SELECT n FROM z")[0], 200)

    def test_atomar(self):
        p = self.ordner / "a.json"
        schreibe_atomar(p, b"1")
        schreibe_atomar(p, b"2")
        self.assertEqual(p.read_bytes(), b"2")
        with self.assertRaises(TypeError):
            schreibe_atomar(p, "text")
        self.assertEqual((p.read_bytes(), [x.name for x in self.ordner.iterdir()]), (b"2", ["a.json"]))


if __name__ == "__main__":
    unittest.main()
