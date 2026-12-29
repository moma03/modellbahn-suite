"""Der einzige Ort, an dem Programme gestartet werden (ip, iw, dhclient, hostapd, dnsmasq, wpa_supplicant).

Regeln: nur Argumentlisten (nie shell=True), überall Zeitgrenzen. Alles Langsame läuft in einem Arbeiter-Thread –
`ausfuehren()` kehrt sofort zurück, `beobachte()` zeigt den aktuellen Stand. can0, docker0 & Co. werden nie angefasst:
Schnittstellen werden nur über ihre Eigenschaften gewählt (echtes Gerät, Ethernet bzw. phy80211).
"""
from __future__ import annotations

import json
import logging
import os
import queue
import re
import signal
import socket
import struct
import subprocess
import threading
import time
from pathlib import Path

from . import konfig as kf
from .zustand import Aktion, Beobachtung

log = logging.getLogger("netz.system")

RESET_TREIBER = {"rtl8192cu"}       # brauchen vor jedem Verbinden einen USB-Neustart, siehe _adapter_zuruecksetzen
GESPERRT = ("lo", "can", "docker", "veth", "br-", "virbr", "tun", "tap", "wg", "bond", "dummy", "sit", "ip6", "gre")
HOTSPOT_ADRESSE = kf.HOTSPOT_ADRESSE
HOSTAPD_FRIST = 10                # s bis hostapd „AP-ENABLED“ melden muss, sonst nächste Stufe
BESCHAEFTIGT = {
    "lan_dhcp": "Das Kabelnetz wird neu eingerichtet …",
    "lan_pruefen": "Die feste Adresse wird geprüft …",
    "lan_fest": "Die feste Adresse wird gesetzt …",
    "wlan_verbinden": "Verbindung zum WLAN wird aufgebaut …",
    "hotspot_starten": "Der Hotspot wird gestartet …",
    "hotspot_stoppen": "Der Hotspot wird beendet …",
}


# ---------------------------------------------------------------- reine Hilfen (getestet)

def signal_prozent(dbm: float) -> int:
    return int(max(0, min(100, 2 * (dbm + 100))))


def parse_scan(text: str) -> list[dict]:
    """Ausgabe von `iw dev X scan` → [{ssid, signal (0–100), gesichert}], stärkstes Netz je Name zuerst."""
    netze: dict[str, dict] = {}
    for block in re.split(r"(?m)^BSS ", text)[1:]:
        m_ssid = re.search(r"(?m)^\s*SSID: (.*)$", block)
        if not m_ssid:
            continue
        ssid = re.sub(r"\\x([0-9a-fA-F]{2})", lambda m: chr(int(m.group(1), 16)), m_ssid.group(1))
        try:
            ssid = ssid.encode("latin-1").decode("utf-8")      # iw maskiert die Bytes einzeln
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
        if not ssid.strip() or "\x00" in ssid:
            continue
        m_sig = re.search(r"(?m)^\s*signal: (-?[\d.]+)", block)
        sig = signal_prozent(float(m_sig.group(1))) if m_sig else 0
        gesichert = bool(re.search(r"(?m)^\s*(RSN|WPA):", block)) or "Privacy" in block
        alt = netze.get(ssid)
        if alt is None or sig > alt["signal"]:
            netze[ssid] = {"ssid": ssid, "signal": sig, "gesichert": gesichert}
    return sorted(netze.values(), key=lambda n: (-n["signal"], n["ssid"].lower()))


def ap_faehig(iw_phy_info: str) -> bool:
    inmodus = False
    for z in iw_phy_info.splitlines():
        if "Supported interface modes" in z:
            inmodus = True
        elif inmodus:
            if z.strip().startswith("* "):
                if z.strip() == "* AP":
                    return True
            else:
                inmodus = False
    return False


def linklocal_aus_mac(mac: str) -> str:
    teile = [int(x, 16) for x in mac.split(":")]
    a = teile[4] if 1 <= teile[4] <= 254 else (teile[3] % 254) + 1
    b = teile[5]
    return f"169.254.{a}.{b}/16"


def arp_paket(quell_mac: bytes, quell_ip: str, ziel_ip: str) -> bytes:
    """Ethernet-Rahmen mit ARP-Anfrage (Wer hat ziel_ip?). quell_ip 0.0.0.0 = „Probe“ vor dem Setzen einer Adresse."""
    bc = b"\xff" * 6
    return (bc + quell_mac + b"\x08\x06" + struct.pack("!HHBBH", 1, 0x0800, 6, 4, 1) + quell_mac
            + socket.inet_aton(quell_ip) + b"\x00" * 6 + socket.inet_aton(ziel_ip))


def arp_antwort(rahmen: bytes, von_ip: str) -> str | None:
    """MAC des Absenders, wenn der Rahmen eine ARP-Antwort von von_ip ist."""
    if len(rahmen) < 42 or rahmen[12:14] != b"\x08\x06":
        return None
    if struct.unpack("!H", rahmen[20:22])[0] != 2 or rahmen[28:32] != socket.inet_aton(von_ip):
        return None
    return ":".join(f"{x:02x}" for x in rahmen[22:28])


def arp_anfrage(name: str, mac: str, quell_ip: str, ziel_ip: str, wartezeit: float) -> str | None:
    """Fragt per ARP (AF_PACKET, braucht root) und liefert die MAC des Antwortenden oder None."""
    eigene = bytes(int(x, 16) for x in mac.split(":"))
    s = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.htons(0x0806))
    try:
        s.bind((name, 0x0806))
        s.send(arp_paket(eigene, quell_ip, ziel_ip))
        ende = time.monotonic() + wartezeit
        while (rest := ende - time.monotonic()) > 0:
            s.settimeout(rest)
            try:
                antwort = arp_antwort(s.recv(256), ziel_ip)
            except socket.timeout:
                break
            if antwort:
                return antwort
    finally:
        s.close()
    return None


def rfkill_freigeben() -> None:
    """Hebt die Software-Sperre für WLAN auf – ohne das Programm rfkill (ist auf DietPi nicht installiert)."""
    try:
        with open("/dev/rfkill", "wb", buffering=0) as f:
            f.write(struct.pack("<IBBBB", 0, 1, 3, 0, 0))     # idx, Typ WLAN, Op CHANGE_ALL, soft=0, hard=0
        return
    except OSError:
        pass
    for d in Path("/sys/class/rfkill").glob("rfkill*"):
        try:
            if (d / "type").read_text().strip() == "wlan":
                (d / "soft").write_text("0")
        except OSError:
            pass


def dhclient_pids(name: str, proc: str = "/proc") -> list[int]:
    """Alle dhclient-Prozesse, die sich um diese Schnittstelle kümmern (egal, wer sie gestartet hat)."""
    pids = []
    for d in Path(proc).glob("[0-9]*"):
        try:
            args = (d / "cmdline").read_bytes().split(b"\0")
        except OSError:
            continue
        if args and os.path.basename(args[0]) == b"dhclient" and name.encode() in args[1:]:
            pids.append(int(d.name))
    return sorted(pids)


def dhclient_beenden(name: str) -> None:
    """Beendet dhclient über seine Prozessnummer. Nicht mit `dhclient -x`: das startet einen neuen, wenn keiner läuft."""
    for sig, frist in ((signal.SIGTERM, 3.0), (signal.SIGKILL, 1.0)):
        pids = dhclient_pids(name)
        if not pids:
            return
        for pid in pids:
            try:
                os.kill(pid, sig)
            except OSError:
                pass
        ende = time.monotonic() + frist
        while time.monotonic() < ende and dhclient_pids(name):
            time.sleep(0.05)


# ---------------------------------------------------------------- Kindprozesse

class Prozess:
    def __init__(self, name: str, args: list[str], zeile=None):
        self.name = name
        self.zeilen: list[str] = []
        self._zeile = zeile
        self.p = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace",
                                  stdin=subprocess.DEVNULL)
        threading.Thread(target=self._lesen, daemon=True, name=f"lies-{name}").start()

    def _lesen(self):
        for z in self.p.stdout:
            z = z.rstrip()
            self.zeilen = (self.zeilen + [z])[-30:]
            log.debug("%s: %s", self.name, z)
            if self._zeile:
                try:
                    self._zeile(z)
                except Exception:
                    log.exception("Auswertung von %s", self.name)

    def lebt(self) -> bool:
        return self.p.poll() is None

    def stoppen(self):
        if self.p.poll() is None:
            self.p.terminate()
            try:
                self.p.wait(3)
            except subprocess.TimeoutExpired:
                self.p.kill()
                self.p.wait(3)


# ---------------------------------------------------------------- System

class System:
    def __init__(self, lauf="/run/stellwerk-netz", sysnet="/sys/class/net", resolv="/etc/resolv.conf",
                 leases="/var/lib/dhcp"):
        self.lauf = Path(lauf)
        self.sysnet = Path(sysnet)
        self.resolv = Path(resolv)
        self.leases = Path(leases)
        self._sperre = threading.RLock()
        self._q: queue.Queue = queue.Queue()
        self._arbeit = 0
        self._text: str | None = None
        self._lan_modus: str | None = None
        self._pruefung: dict | None = None
        self._hochgefahren: set[str] = set()
        self._phy_ap: dict[str, bool] = {}
        self._wpa: Prozess | None = None
        self._wpa_zustand = "aus"
        self._wpa_assoziiert = False
        self._hs = {"soll": False, "bereit": False, "fehler": False, "hostapd": None, "dnsmasq": None}
        self._hs_stufe = 0                                # zuletzt funktionierende hostapd-Stufe (siehe konfig.hostapd_text)
        self._scan_cache: list[dict] = []
        self._scan_sperre = threading.Lock()
        self._link_cache = (0.0, "", None)
        self._wlan_name: str | None = None
        self._reset_laeuft = False
        self.lauf.mkdir(parents=True, exist_ok=True)
        threading.Thread(target=self._arbeiter, daemon=True, name="netz-arbeiter").start()

    # ------------------------------------------------------------ Befehle
    def _lauf(self, args: list[str], timeout: float = 10) -> tuple[int, str]:
        try:
            r = subprocess.run(args, capture_output=True, text=True, timeout=timeout, errors="replace",
                               stdin=subprocess.DEVNULL)
        except (OSError, subprocess.TimeoutExpired) as e:
            log.warning("%s: %s", " ".join(args[:3]), e)
            return 127, ""
        if r.returncode:
            log.debug("%s → %d %s", " ".join(args), r.returncode, r.stderr.strip())
        return r.returncode, r.stdout

    def _ip_json(self, *args: str):
        rc, out = self._lauf(["ip", "-j", *args], 5)
        try:
            return json.loads(out) if rc == 0 else []
        except ValueError:
            return []

    # ------------------------------------------------------------ Schnittstellen
    def _schnittstellen(self) -> tuple[str | None, str | None]:
        kabel = wlan = None
        try:
            namen = sorted(os.listdir(self.sysnet))
        except OSError:
            return None, None
        for n in namen:
            if n.startswith(GESPERRT):
                continue
            p = self.sysnet / n
            try:
                if not (p / "device").exists() or (p / "type").read_text().strip() != "1":
                    continue
            except OSError:
                continue
            if (p / "phy80211").exists() or (p / "wireless").exists():
                wlan = wlan or n
            else:
                kabel = kabel or n
        return kabel, wlan

    def _lesen(self, pfad: Path) -> str:
        try:
            return pfad.read_text().strip()
        except OSError:
            return ""

    def _prozess_lebt(self, pidfile: Path) -> bool:
        try:
            pid = int(pidfile.read_text().split()[0])
            os.kill(pid, 0)
            return True
        except (OSError, ValueError, IndexError):
            return False

    def _dhcp_pid(self, name: str, wlan: bool = False) -> Path:
        return Path(f"/run/dhclient.{name}.pid")        # nur diese Pfade erlaubt das AppArmor-Profil von dhclient

    # ------------------------------------------------------------ Beobachtung
    def beobachte(self) -> Beobachtung:
        b = Beobachtung()
        kabel, wlan = self._schnittstellen()
        if kabel:
            self._beobachte_lan(b, kabel)
        if not wlan and self._reset_laeuft:
            wlan = self._wlan_name                # nur kurz weg: für die Entscheidungslogik ist der Adapter nicht gezogen
        if wlan:
            self._beobachte_wlan(b, wlan)
        else:
            self._wlan_name = None
        with self._sperre:
            b.pruefung = self._pruefung
            b.beschaeftigt = self._text if self._arbeit else None
        return b

    def _beobachte_lan(self, b: Beobachtung, n: str):
        b.lan_name = n
        p = self.sysnet / n
        b.lan_mac = self._lesen(p / "address")
        carrier = self._lesen(p / "carrier")
        if carrier == "":                                   # Schnittstelle ist aus: nur einmal hochfahren
            if n not in self._hochgefahren:
                self._hochgefahren.add(n)
                self._lauf(["ip", "link", "set", n, "up"], 5)
        b.kabel = carrier == "1"
        adressen = (self._ip_json("-4", "addr", "show", "dev", n) or [{}])[0].get("addr_info", [])
        if not b.kabel:
            b.lan_rest = bool(adressen)
            return
        for a in adressen:
            if a.get("local", "").startswith("169.254."):
                b.linklocal = True
            elif a.get("scope") == "global" and not b.adresse:
                b.adresse = f"{a['local']}/{a['prefixlen']}"
        if b.adresse:
            rt = self._ip_json("-4", "route", "show", "default", "dev", n)
            b.gateway = rt[0].get("gateway", "") if rt else ""
        b.lan_prozess = self._prozess_lebt(self._dhcp_pid(n))
        with self._sperre:
            modus = self._lan_modus
        b.lease = bool(b.adresse and b.lan_prozess and modus != "fest")
        if b.adresse:
            b.lan_quelle = modus or ("dhcp" if b.lease else "selbst")

    def _beobachte_wlan(self, b: Beobachtung, n: str):
        b.wlan_name = n
        self._wlan_name = n
        if n not in self._phy_ap:
            phy = self._lesen(self.sysnet / n / "phy80211" / "name")
            rc, out = self._lauf(["iw", "phy", phy, "info"], 10) if phy else (1, "")
            if rc == 0:                                         # ein Fehlschlag gilt nicht für immer
                self._phy_ap[n] = ap_faehig(out)
        b.wlan_ap = self._phy_ap.get(n, False)
        with self._sperre:
            hs = dict(self._hs)
            wz, assoz, wpa = self._wpa_zustand, self._wpa_assoziiert, self._wpa
        if hs["soll"]:
            if hs["bereit"]:
                ok = hs["hostapd"] and hs["hostapd"].lebt() and hs["dnsmasq"] and hs["dnsmasq"].lebt()
                b.hotspot_zustand = "an" if ok else "tot"
                if ok:
                    b.geraete = self._geraete(n)
            else:
                b.hotspot_zustand = "tot" if hs["fehler"] else "startet"
            return
        if wpa is None:
            b.wlan_zustand = "aus"
            return
        adr = None
        for a in (self._ip_json("-4", "addr", "show", "dev", n) or [{}])[0].get("addr_info", []):
            if a.get("scope") == "global":
                adr = f"{a['local']}/{a['prefixlen']}"
        if wz == "falsch":
            b.wlan_zustand = "falsch"
        elif not wpa.lebt():
            b.wlan_zustand = "fehler"
        elif assoz and adr and self._prozess_lebt(self._dhcp_pid(n, True)):
            b.wlan_zustand = "verbunden"
            b.wlan_adresse = adr
            b.wlan_ssid, b.wlan_signal = self._link(n)
        else:
            b.wlan_zustand = "verbindet"

    def _link(self, n: str):
        t, ssid, sig = self._link_cache
        if time.monotonic() - t > 5:
            rc, out = self._lauf(["iw", "dev", n, "link"], 5)
            m = re.search(r"(?m)^\s*SSID: (.*)$", out)
            s = re.search(r"(?m)^\s*signal: (-?\d+)", out)
            ssid = m.group(1) if m else ""
            sig = signal_prozent(int(s.group(1))) if s else None
            self._link_cache = (time.monotonic(), ssid, sig)
        return self._link_cache[1], self._link_cache[2]

    def _geraete(self, n: str) -> list[dict]:
        rc, out = self._lauf(["iw", "dev", n, "station", "dump"], 5)
        macs = re.findall(r"(?m)^Station ([0-9a-f:]{17})", out)
        leases: dict[str, tuple[str, str]] = {}
        try:
            for z in (self.lauf / "dnsmasq.leases").read_text().splitlines():
                t = z.split()
                if len(t) >= 4:
                    leases[t[1].lower()] = (t[2], "" if t[3] == "*" else t[3])
        except OSError:
            pass
        return [{"mac": m, "ip": leases.get(m, ("", ""))[0], "name": leases.get(m, ("", ""))[1]} for m in macs]

    # ------------------------------------------------------------ Ausführen
    def ausfuehren(self, a: Aktion) -> None:
        """Stellt die Aktion in die Warteschlange und kehrt sofort zurück."""
        with self._sperre:
            if a.art == "lan_pruefen":
                self._pruefung = None             # sofort, damit kein altes Ergebnis stehen bleibt
            self._arbeit += 1
            self._text = BESCHAEFTIGT.get(a.art, self._text)
        self._q.put(a)

    def _arbeiter(self):
        while True:
            a = self._q.get()
            try:
                getattr(self, "_do_" + a.art)(**a.daten)
            except Exception:
                log.exception("Aktion %s fehlgeschlagen", a.art)
            finally:
                with self._sperre:
                    self._arbeit -= 1

    def warte_bis_fertig(self, timeout=30):               # für Tests/Skripte
        ende = time.monotonic() + timeout
        while self._arbeit and time.monotonic() < ende:
            time.sleep(0.05)

    # --- Adapter vorbereiten
    def _funk_vorbereiten(self, n: str, land: str | None):
        """Land setzen (ohne bleibt die Regel „00“), Sperre lösen, Betriebsart managed, Energiesparen aus."""
        rfkill_freigeben()
        if land:
            self._lauf(["iw", "reg", "set", land], 5)
        self._managed(n)
        self._lauf(["ip", "link", "set", n, "up"], 5)
        self._lauf(["iw", "dev", n, "set", "power_save", "off"], 5)

    def _adapter_zuruecksetzen(self, n: str) -> str:
        """Startet einen USB-Adapter mit heiklem Treiber neu und liefert seinen (gleichen) Namen.

        rtl8192cu (Edimax EW-7811Un) verbindet sich nach „aus und wieder an“ manchmal, überträgt dann aber nichts, bis er
        neu angemeldet wird. Darum vor jedem Verbinden und vor dem Hotspot.
        """
        geraet = (self.sysnet / n / "device").resolve()
        schalter = geraet.parent / "authorized"
        if (geraet / "driver").resolve().name not in RESET_TREIBER or not schalter.exists():
            return n
        self._reset_laeuft = True
        try:
            schalter.write_text("0")
            time.sleep(1)
            schalter.write_text("1")
            ende = time.monotonic() + 15
            while time.monotonic() < ende:
                neu = self._schnittstellen()[1]
                if neu:
                    return neu
                time.sleep(0.2)
            log.warning("%s ist nach dem Zurücksetzen nicht wieder da", n)
        except OSError as e:
            log.warning("%s nicht zurückgesetzt: %s", n, e)
        finally:
            self._reset_laeuft = False
        return n

    def _managed(self, n: str):
        """Nach dem Hotspot steht der Adapter noch im AP-Typ; vor Client und Suche ganz herunter und zurück auf managed."""
        rc, out = self._lauf(["iw", "dev", n, "info"], 5)
        if "type managed" not in out:
            self._lauf(["ip", "link", "set", n, "down"], 5)
            self._lauf(["iw", "dev", n, "set", "type", "managed"], 5)

    # --- Kabel
    def _lan(self) -> str | None:
        return self._schnittstellen()[0]

    def _dhcp_stoppen(self, n: str):
        dhclient_beenden(n)

    def _lan_leeren(self, n: str):
        self._dhcp_stoppen(n)
        self._lauf(["ip", "-4", "addr", "flush", "dev", n], 10)
        self._lauf(["ip", "link", "set", n, "up"], 5)

    def _do_lan_loesen(self):
        """Kabel gezogen: Linux behält Adresse und Standardroute, darum beides entfernen. Mit der Adresse gehen die Routen."""
        n = self._lan()
        if n:
            self._lan_leeren(n)
            with self._sperre:
                self._lan_modus = None

    def _do_lan_dhcp(self, modus: str, leeren: bool = True):
        n = self._lan()
        if not n:
            return
        if leeren:
            self._lan_leeren(n)
        with self._sperre:
            self._lan_modus = modus
        # Alte Adresse vergessen, sonst nimmt dhclient sie ohne Antwort vom Router einfach wieder (siehe konfig.interfaces_text)
        datei = self.leases / f"dhclient.{n}.leases"
        try:
            datei.unlink(missing_ok=True)
        except OSError as e:
            log.warning("%s: %s", datei, e)
        # -nw: kehrt sofort zurück und holt die Adresse im Hintergrund (ifup würde bis zu 60 s blockieren)
        self._lauf(["dhclient", "-4", "-nw", "-pf", str(self._dhcp_pid(n)), "-lf", str(datei), n], 15)

    def _do_lan_pruefen(self, adresse: str, gateway: str):
        n = self._lan()
        if not n:
            with self._sperre:
                self._pruefung = {"gateway": True}
            return
        self._lan_leeren(n)
        mac = self._lesen(self.sysnet / n / "address")
        ip = adresse.split("/")[0]
        for _ in range(10):                               # Schalter-Anschlüsse brauchen einen Moment
            if self._lesen(self.sysnet / n / "carrier") == "1":
                break
            time.sleep(0.5)
        ergebnis: dict = {"ok": True}
        try:
            for _ in range(3):
                dup = arp_anfrage(n, mac, "0.0.0.0", ip, 1.0)
                if dup:
                    ergebnis = {"doppelt": dup}
                    break
            if "doppelt" not in ergebnis and gateway:
                ergebnis = {"gateway": True}
                for _ in range(7):                        # zusammen etwa 20 s
                    if arp_anfrage(n, mac, ip, gateway, 3.0):
                        ergebnis = {"ok": True}
                        break
        except OSError as e:
            log.warning("ARP-Prüfung nicht möglich: %s", e)
            ergebnis = {"ok": True}                       # ohne Prüfung lieber setzen als nichts
        with self._sperre:
            self._pruefung = ergebnis

    def _do_lan_fest(self, adresse: str, gateway: str, dns: list):
        n = self._lan()
        if not n:
            return
        self._lan_leeren(n)
        self._lauf(["ip", "addr", "add", adresse, "dev", n], 5)
        if gateway:
            self._lauf(["ip", "route", "replace", "default", "via", gateway, "dev", n], 5)
        server = list(dns) or ([gateway] if gateway else [])
        if server:
            try:
                kf.schreibe_atomar(self.resolv, ("# von stellwerk-netz (feste Adresse)\n"
                                                 + "".join(f"nameserver {s}\n" for s in server)).encode(), 0o644)
            except OSError as e:
                log.warning("resolv.conf: %s", e)
        with self._sperre:
            self._lan_modus = "fest"

    def _do_linklocal_setzen(self):
        n = self._lan()
        if n:
            mac = self._lesen(self.sysnet / n / "address")
            self._lauf(["ip", "addr", "add", linklocal_aus_mac(mac), "dev", n, "label", f"{n}:ll"], 5)

    def _do_linklocal_entfernen(self):
        n = self._lan()
        if n:
            self._lauf(["ip", "addr", "flush", "dev", n, "label", f"{n}:ll"], 5)

    # --- WLAN-Client
    def _wlan_if(self) -> str | None:
        return self._schnittstellen()[1]

    def _wlan_beenden(self, n: str):
        with self._sperre:
            wpa, self._wpa = self._wpa, None
            self._wpa_zustand, self._wpa_assoziiert = "aus", False
        if wpa:
            wpa.stoppen()
        dhclient_beenden(n)
        self._lauf(["ip", "-4", "addr", "flush", "dev", n], 5)

    def _wpa_zeile(self, z: str):
        with self._sperre:
            if "WRONG_KEY" in z or "reason=15" in z or "4-Way Handshake failed" in z:
                self._wpa_zustand = "falsch"
            elif "CTRL-EVENT-CONNECTED" in z:
                self._wpa_assoziiert = True
                self._wpa_zustand = "verbindet"           # ein früherer Fehlversuch zählt nicht mehr
                threading.Thread(target=self._wlan_dhcp, daemon=True).start()
            elif "CTRL-EVENT-DISCONNECTED" in z:
                self._wpa_assoziiert = False

    def _wlan_dhcp(self):
        n = self._wlan_name
        if n:
            # Metrik 600: bei Kabel und WLAN bleibt das Kabel die Standardroute
            self._lauf(["dhclient", "-4", "-nw", "-e", "IF_METRIC=600", "-pf", str(self._dhcp_pid(n, True)),
                        "-lf", f"/var/lib/dhcp/dhclient.{n}.leases", n], 15)

    def _do_wlan_verbinden(self, ssid: str, passwort: str, land: str):
        n = self._wlan_if()
        if not n:
            return
        self._wlan_beenden(n)
        n = self._adapter_zuruecksetzen(n)
        self._funk_vorbereiten(n, land)
        ctrl = self.lauf / "wpa"
        ctrl.mkdir(exist_ok=True)
        conf = self.lauf / "wpa_supplicant.conf"
        kf.schreibe_atomar(conf, kf.wpa_text(ssid, passwort, land, str(ctrl)).encode())
        with self._sperre:
            self._wpa_zustand, self._wpa_assoziiert = "verbindet", False
            self._link_cache = (0.0, "", None)
            self._wpa = Prozess("wpa_supplicant", ["wpa_supplicant", "-i", n, "-c", str(conf), "-D", "nl80211"], self._wpa_zeile)

    def _do_wlan_trennen(self):
        n = self._wlan_if() or self._wlan_name
        if n:
            self._wlan_beenden(n)

    # --- Hotspot
    def _do_hotspot_starten(self, ssid: str, passwort: str, land: str):
        n = self._wlan_if()
        if not n:
            return
        with self._sperre:
            self._hs.update(soll=True, bereit=False, fehler=False)
        self._wlan_beenden(n)
        n = self._adapter_zuruecksetzen(n)
        self._funk_vorbereiten(n, land)
        self._scannen(n)                                  # vorher: viele Adapter können im AP-Betrieb nicht suchen
        self._lauf(["ip", "-4", "addr", "flush", "dev", n], 5)
        ctrl = self.lauf / "hostapd"
        ctrl.mkdir(exist_ok=True)
        conf = self.lauf / "hostapd.conf"
        hostapd = None
        for stufe in range(self._hs_stufe, 3):
            kf.schreibe_atomar(conf, kf.hostapd_text(n, ssid, passwort, land, str(ctrl), stufe).encode())
            bereit = threading.Event()
            h = Prozess("hostapd", ["hostapd", str(conf)], lambda z, e=bereit: e.set() if "AP-ENABLED" in z else None)
            if bereit.wait(HOSTAPD_FRIST) and h.lebt():
                if stufe != self._hs_stufe or stufe:
                    log.info("hostapd läuft mit Stufe %d (%s)", stufe, ("voll", "ohne PMF", "ohne PMF, n und WMM")[stufe])
                self._hs_stufe, hostapd = stufe, h
                break
            log.warning("hostapd Stufe %d startet nicht: %s", stufe, " | ".join(h.zeilen[-3:]))
            h.stoppen()
        if hostapd is None:
            self._hs_stufe = 0                            # beim nächsten Versuch wieder von vorn
            with self._sperre:
                self._hs.update(fehler=True)
            return
        self._lauf(["ip", "addr", "add", f"{HOTSPOT_ADRESSE}/24", "dev", n], 5)
        self._lauf(["ip", "link", "set", n, "up"], 5)
        self._lauf(["iw", "dev", n, "set", "power_save", "off"], 5)
        dconf = self.lauf / "dnsmasq.conf"
        kf.schreibe_atomar(dconf, kf.dnsmasq_text(n, HOTSPOT_ADRESSE, str(self.lauf / "dnsmasq.leases")).encode())
        dnsmasq = Prozess("dnsmasq", ["dnsmasq", "--keep-in-foreground", f"--conf-file={dconf}"])
        time.sleep(0.5)
        if not dnsmasq.lebt():
            log.error("dnsmasq startet nicht: %s", " | ".join(dnsmasq.zeilen[-3:]))
            hostapd.stoppen()
            with self._sperre:
                self._hs.update(fehler=True)
            return
        with self._sperre:
            self._hs.update(hostapd=hostapd, dnsmasq=dnsmasq, bereit=True)

    def _do_hotspot_stoppen(self):
        with self._sperre:
            hs = dict(self._hs)
            self._hs.update(soll=False, bereit=False, fehler=False, hostapd=None, dnsmasq=None)
        for p in (hs["dnsmasq"], hs["hostapd"]):
            if p:
                p.stoppen()
        n = self._wlan_if() or self._wlan_name
        if n:
            self._lauf(["ip", "-4", "addr", "flush", "dev", n], 5)
            self._lauf(["ip", "link", "set", n, "down"], 5)
            self._lauf(["iw", "dev", n, "set", "type", "managed"], 5)

    # ------------------------------------------------------------ Suche
    def _scannen(self, n: str) -> list[dict]:
        with self._scan_sperre:
            for _ in range(5):
                rc, out = self._lauf(["iw", "dev", n, "scan"], 25)
                if rc == 0:
                    self._scan_cache = parse_scan(out)
                    return self._scan_cache
                time.sleep(2)                             # „Device or resource busy“ (-16): gleich noch einmal
            return self._scan_cache

    def suchen(self, land: str | None = None) -> list[dict]:
        n = self._wlan_if()
        if not n:
            return []
        with self._sperre:
            im_ap = self._hs["soll"]
        if im_ap:
            return [dict(x, alt=True) for x in self._scan_cache]
        self._funk_vorbereiten(n, land)
        neu = self._scannen(n)
        return [dict(x) for x in neu]

    def aufraeumen(self):
        """Beim Beenden: Hotspot und WLAN-Client stoppen. Das Kabel bleibt unberührt."""
        n = self._wlan_name
        self._do_hotspot_stoppen()
        if n:
            self._wlan_beenden(n)
