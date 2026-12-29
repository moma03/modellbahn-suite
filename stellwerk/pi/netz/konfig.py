"""Einstellungen laden, prüfen, speichern – und die LAN-Einstellungen im DietPi-Format nach interfaces.d schreiben.

Alles, was hier geprüft wird, landet später in hostapd-, wpa_supplicant-, dnsmasq- und ifupdown-Dateien. Darum sind
Zeilenumbrüche und Steuerzeichen überall verboten und SSIDs werden in den Dateien als Hex geschrieben.
"""
from __future__ import annotations

import hashlib
import ipaddress
import json
import os
import re
import secrets
from dataclasses import dataclass, field, replace
from pathlib import Path

HOTSPOT_NETZ = ipaddress.ip_network("10.60.60.0/24")
HOTSPOT_ADRESSE = "10.60.60.1"
# ohne verwechselbare Zeichen (0/o, 1/l/i) – das Passwort wird vom Bildschirm abgetippt
PASSWORT_ZEICHEN = "abcdefghjkmnpqrstuvwxyz23456789"
MARKE = "# Stellwerk-Netz: wird von stellwerk-netz geschrieben, Änderungen am besten dort vornehmen."


class KonfigFehler(ValueError):
    def __init__(self, text: str, feld: str = ""):
        super().__init__(text)
        self.text = text
        self.feld = feld


@dataclass(frozen=True)
class Lan:
    art: str = "dhcp"                      # dhcp | fest
    adresse: str = ""                      # 192.168.1.50/24
    gateway: str = ""
    dns: tuple = ()


@dataclass(frozen=True)
class Wlan:
    an: bool = False
    ssid: str = ""
    passwort: str = ""


@dataclass(frozen=True)
class Hotspot:
    art: str = "notfall"                   # notfall | immer | aus
    ssid: str = "Stellwerk"
    passwort: str = ""


@dataclass(frozen=True)
class Konfig:
    lan: Lan = field(default_factory=Lan)
    wlan: Wlan = field(default_factory=Wlan)
    hotspot: Hotspot = field(default_factory=Hotspot)
    land: str = "DE"

    def als_dict(self, wlan_passwort: bool = True) -> dict:
        w = {"an": self.wlan.an, "ssid": self.wlan.ssid}
        if wlan_passwort:
            w["passwort"] = self.wlan.passwort
        return {
            "lan": {"art": self.lan.art, "adresse": self.lan.adresse, "gateway": self.lan.gateway, "dns": list(self.lan.dns)},
            "wlan": w,
            "hotspot": {"art": self.hotspot.art, "ssid": self.hotspot.ssid, "passwort": self.hotspot.passwort},
            "land": self.land,
        }


def neues_passwort(laenge: int = 10) -> str:
    return "".join(secrets.choice(PASSWORT_ZEICHEN) for _ in range(laenge))


def standard() -> Konfig:
    return Konfig(hotspot=Hotspot(passwort=neues_passwort()))


# ---------------------------------------------------------------- Prüfung

def _text(wert, feld: str, name: str) -> str:
    if not isinstance(wert, str):
        raise KonfigFehler(f"{name}: Text erwartet.", feld)
    if any(ord(c) < 32 or ord(c) == 127 for c in wert):
        raise KonfigFehler(f"{name}: Zeilenumbrüche und Steuerzeichen sind nicht erlaubt.", feld)
    return wert


def _ssid(wert, feld: str, name: str, leer_ok: bool = False) -> str:
    s = _text(wert, feld, name)
    if not s and leer_ok:
        return s
    n = len(s.encode("utf-8"))
    if not 1 <= n <= 32:
        raise KonfigFehler(f"{name} muss 1 bis 32 Bytes lang sein (Umlaute zählen doppelt).", feld)
    return s


def _wpa(wert, feld: str, name: str, leer_ok: bool = False) -> str:
    s = _text(wert, feld, name)
    if not s and leer_ok:
        return s
    if not 8 <= len(s) <= 63 or not all(32 <= ord(c) < 127 for c in s):
        raise KonfigFehler(f"{name} muss 8 bis 63 Zeichen lang sein, nur ASCII (keine Umlaute).", feld)
    return s


def _ipv4(wert: str, feld: str, name: str) -> ipaddress.IPv4Address:
    try:
        return ipaddress.IPv4Address(wert.strip())
    except ValueError:
        raise KonfigFehler(f"{name}: „{wert}“ ist keine gültige IPv4-Adresse.", feld) from None


def pruefe_lan(d: dict, hotspot_art: str = "aus") -> Lan:
    art = _text(d.get("art", "dhcp"), "lan.art", "Art")
    if art not in ("dhcp", "fest"):
        raise KonfigFehler("Kabel: Art muss „dhcp“ oder „fest“ sein.", "lan.art")
    if art == "dhcp":
        return Lan("dhcp", "", "", ())
    adresse = _text(d.get("adresse", ""), "lan.adresse", "Adresse").strip()
    try:
        ifc = ipaddress.IPv4Interface(adresse)
    except ValueError:
        raise KonfigFehler("Adresse: bitte so eingeben: 192.168.1.50/24", "lan.adresse") from None
    if "/" not in adresse:
        raise KonfigFehler("Adresse: die Netzgröße fehlt, z. B. 192.168.1.50/24", "lan.adresse")
    netz = ifc.network
    if netz.prefixlen < 8 or netz.prefixlen > 30:
        raise KonfigFehler("Adresse: die Netzgröße muss zwischen /8 und /30 liegen.", "lan.adresse")
    ip = ifc.ip
    if ip == netz.network_address or ip == netz.broadcast_address:
        raise KonfigFehler("Adresse: das ist die Netz- oder Broadcast-Adresse, keine Geräteadresse.", "lan.adresse")
    if ip.is_loopback or ip.is_multicast or ip.is_link_local or ip.is_unspecified or ip.is_reserved:
        raise KonfigFehler("Adresse: diese Adresse kann nicht verwendet werden.", "lan.adresse")
    if hotspot_art != "aus" and netz.overlaps(HOTSPOT_NETZ):
        raise KonfigFehler("Adresse: das Netz 10.60.60.x ist für den Hotspot reserviert.", "lan.adresse")
    gw = _text(d.get("gateway", ""), "lan.gateway", "Router").strip()
    if gw:
        g = _ipv4(gw, "lan.gateway", "Router")
        if g not in netz or g == netz.network_address or g == netz.broadcast_address:
            raise KonfigFehler("Router: liegt nicht im Netz der Adresse.", "lan.gateway")
        if g == ip:
            raise KonfigFehler("Router: darf nicht die eigene Adresse sein.", "lan.gateway")
    dns_roh = d.get("dns", [])
    if isinstance(dns_roh, str):
        dns_roh = re.split(r"[\s,;]+", dns_roh)
    if not isinstance(dns_roh, (list, tuple)):
        raise KonfigFehler("DNS: Liste erwartet.", "lan.dns")
    dns = []
    for e in dns_roh:
        e = _text(e, "lan.dns", "DNS").strip()
        if e:
            dns.append(str(_ipv4(e, "lan.dns", "DNS")))
    if len(dns) > 3:
        raise KonfigFehler("DNS: höchstens drei Server.", "lan.dns")
    return Lan("fest", str(ifc), gw, tuple(dns))


def pruefe(daten, alt: Konfig | None = None) -> Konfig:
    """Daten (z. B. aus dem PUT) über die alten Einstellungen legen und streng prüfen."""
    alt = alt or standard()
    if not isinstance(daten, dict):
        raise KonfigFehler("Einstellungen müssen ein Objekt sein.")
    for abschnitt in ("lan", "wlan", "hotspot"):
        if abschnitt in daten and not isinstance(daten[abschnitt], dict):
            raise KonfigFehler(f"{abschnitt}: Objekt erwartet.", abschnitt)
    h_roh = daten.get("hotspot", {})
    h_art = _text(h_roh.get("art", alt.hotspot.art), "hotspot.art", "Hotspot")
    if h_art not in ("notfall", "immer", "aus"):
        raise KonfigFehler("Hotspot: Art muss „notfall“, „immer“ oder „aus“ sein.", "hotspot.art")
    h_ssid = _ssid(h_roh.get("ssid", alt.hotspot.ssid), "hotspot.ssid", "Hotspot-Name")
    h_pw = _wpa(h_roh.get("passwort", alt.hotspot.passwort), "hotspot.passwort", "Hotspot-Passwort")
    hotspot = Hotspot(h_art, h_ssid, h_pw)

    w_roh = daten.get("wlan", {})
    an = w_roh.get("an", alt.wlan.an)
    if not isinstance(an, bool):
        raise KonfigFehler("WLAN: „an“ muss ja oder nein sein.", "wlan.an")
    ssid = _ssid(w_roh.get("ssid", alt.wlan.ssid), "wlan.ssid", "WLAN-Name", leer_ok=not an)
    if "passwort" in w_roh and w_roh["passwort"] is not None:
        pw = _wpa(w_roh["passwort"], "wlan.passwort", "WLAN-Passwort", leer_ok=True)   # leer = offenes WLAN
    else:
        pw = alt.wlan.passwort if ssid == alt.wlan.ssid else ""
    wlan = Wlan(an, ssid, pw)
    if an and not ssid:
        raise KonfigFehler("WLAN: bitte einen Netzwerknamen wählen.", "wlan.ssid")
    if an and h_art == "immer":
        raise KonfigFehler("Der Hotspot „Immer“ belegt den WLAN-Adapter – dann kann sich der Pi nicht zugleich mit einem WLAN "
                           "verbinden. Schalte das WLAN aus oder wähle beim Hotspot „Notfall“.", "hotspot.art")

    land = _text(daten.get("land", alt.land), "land", "Land")
    if not re.fullmatch(r"[A-Z]{2}", land):
        raise KonfigFehler("Land: zwei Großbuchstaben, z. B. DE.", "land")
    lan = pruefe_lan(daten["lan"] if "lan" in daten else alt.als_dict()["lan"], h_art)
    return Konfig(lan, wlan, hotspot, land)


# ---------------------------------------------------------------- Datei

def schreibe_atomar(pfad: Path, daten: bytes, modus: int = 0o600) -> None:
    pfad = Path(pfad)
    pfad.parent.mkdir(parents=True, exist_ok=True)
    neu = pfad.with_name(pfad.name + ".neu")
    fd = os.open(neu, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, modus)
    with os.fdopen(fd, "wb") as f:
        f.write(daten)
        f.flush()
        os.fsync(f.fileno())
    os.chmod(neu, modus)
    os.replace(neu, pfad)
    try:
        ordner = os.open(pfad.parent, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(ordner)
    finally:
        os.close(ordner)


def speichere(pfad: Path, k: Konfig) -> None:
    schreibe_atomar(pfad, json.dumps(k.als_dict(), indent=2, ensure_ascii=False).encode("utf-8") + b"\n")


def lade(pfad: Path) -> Konfig:
    """Lädt die Einstellungen; fehlt die Datei oder ist sie kaputt, gelten Standardwerte (neues Hotspot-Passwort)."""
    pfad = Path(pfad)
    try:
        roh = json.loads(pfad.read_text("utf-8"))
        k = pruefe(roh, Konfig(hotspot=Hotspot(passwort=neues_passwort())))
    except (OSError, ValueError):
        k = standard()
        speichere(pfad, k)
        return k
    if k.als_dict() != roh:                  # z. B. fehlendes Hotspot-Passwort ergänzt
        speichere(pfad, k)
    return k


# ---------------------------------------------------------------- interfaces.d im DietPi-Format

def interfaces_text(name: str, lan: Lan) -> str:
    z = [MARKE, f"allow-hotplug {name}"]
    if lan.art == "dhcp":
        # Alte Adresse vergessen: antwortet kein DHCP-Server, nähme dhclient sie sonst ungefragt wieder. Ist der Router zugleich
        # per WLAN da, ginge dann alles ins tote Kabel.
        z += [f"iface {name} inet dhcp", f"    pre-up rm -f /var/lib/dhcp/dhclient.{name}.leases"]
    else:
        ifc = ipaddress.IPv4Interface(lan.adresse)
        z += [f"iface {name} inet static", f"address {ifc.ip}", f"netmask {ifc.netmask}"]
        if lan.gateway:
            z.append(f"gateway {lan.gateway}")
        if lan.dns:
            z.append("dns-nameservers " + " ".join(lan.dns))
    return "\n".join(z) + "\n"


def lese_interfaces(text: str, name: str) -> Lan | None:
    """Liest eine fremde (z. B. von dietpi-network geschriebene) Datei; None, wenn sie nicht verständlich ist."""
    art = None
    werte: dict[str, str] = {}
    for zeile in text.splitlines():
        t = zeile.strip()
        if not t or t.startswith("#"):
            continue
        teile = t.split()
        if teile[0] == "iface" and len(teile) >= 4 and teile[1] == name and teile[2] == "inet":
            art = teile[3]
        elif len(teile) >= 2 and teile[0] in ("address", "netmask", "gateway", "dns-nameservers"):
            werte[teile[0]] = " ".join(teile[1:])
    try:
        if art == "dhcp":
            return Lan("dhcp")
        if art == "static" and "address" in werte and "netmask" in werte:
            adr = werte["address"]
            if "/" not in adr:
                adr = f"{adr}/{ipaddress.IPv4Network('0.0.0.0/' + werte['netmask']).prefixlen}"
            return pruefe_lan({"art": "fest", "adresse": adr, "gateway": werte.get("gateway", ""),
                               "dns": werte.get("dns-nameservers", "")})
    except (ValueError, KonfigFehler):
        return None
    return None


def hat_marke(text: str) -> bool:
    return MARKE in text.splitlines()[:3]


def hex_ssid(ssid: str) -> str:
    return ssid.encode("utf-8").hex()


def psk_hex(ssid: str, passwort: str) -> str:
    return hashlib.pbkdf2_hmac("sha1", passwort.encode(), ssid.encode("utf-8"), 4096, 32).hex()


# ---------------------------------------------------------------- erzeugte Dateien für die Programme

def hostapd_text(schnittstelle: str, ssid: str, passwort: str, land: str, ctrl_ordner: str, stufe: int = 0) -> str:
    """Stufe 0: volle Ausstattung; 1: ohne Schutz der Verwaltungsrahmen (PMF); 2: zusätzlich ohne 802.11n/WMM.
    Schlichte Adapter (z. B. RTL8188CUS) starten oft erst mit einer einfacheren Stufe."""
    z = [f"interface={schnittstelle}", "driver=nl80211", f"ssid2={hex_ssid(ssid)}",
         f"country_code={land}", "ieee80211d=1", "hw_mode=g", "channel=6"]
    if stufe < 2:
        z += ["ieee80211n=1", "wmm_enabled=1"]
    z += ["auth_algs=1", "wpa=2", "wpa_key_mgmt=" + ("WPA-PSK WPA-PSK-SHA256" if stufe < 1 else "WPA-PSK"), "rsn_pairwise=CCMP"]
    if stufe < 1:
        z.append("ieee80211w=1")
    z += [f"wpa_passphrase={passwort}", "macaddr_acl=0", "max_num_sta=8", f"ctrl_interface={ctrl_ordner}", ""]
    return "\n".join(z)


def wpa_text(ssid: str, passwort: str, land: str, ctrl_ordner: str) -> str:
    if passwort:
        schluessel = f"    key_mgmt=WPA-PSK\n    psk={psk_hex(ssid, passwort)}"
    else:
        schluessel = "    key_mgmt=NONE"
    return (f"ctrl_interface=DIR={ctrl_ordner}\nupdate_config=0\ncountry={land}\n"
            f"network={{\n    ssid={hex_ssid(ssid)}\n{schluessel}\n    scan_ssid=1\n}}\n")


def dnsmasq_text(schnittstelle: str, adresse: str, leases: str) -> str:
    return "\n".join([
        "no-resolv", "no-hosts", "no-poll", "bind-interfaces", f"interface={schnittstelle}", "except-interface=lo",
        f"listen-address={adresse}", f"dhcp-range=10.60.60.10,10.60.60.100,255.255.255.0,1h", "dhcp-authoritative",
        f"dhcp-option=3,{adresse}", f"dhcp-option=6,{adresse}", f"dhcp-leasefile={leases}",
        f"address=/#/{adresse}", "pid-file=", ""])
