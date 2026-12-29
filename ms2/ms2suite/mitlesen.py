"""(Übernommen aus ms2-retter.) Mitlesen, was MS2, Gleisbox und Bootloader auf dem CAN-Bus sagen – im Klartext, ohne selbst zu senden.

Je Rahmen eine Zeile. Ein Datenstrom (Befehl 0x21) wird zusammengesetzt und seine CRC geprüft.
Am Ende steht, welche Geräte sich gemeldet haben und welche Firmware-Datei der CS3 zu ihnen gehört.
"""
from __future__ import annotations

import time

from .can import Rahmen
from .firmware import GLEISBOX, VARIANTEN, aufgefuellt, crc_ccitt, tausch_beheben

BEFEHLE = {0x00: "System", 0x04: "Lok-Fahrstufe", 0x05: "Lok-Richtung", 0x06: "Lok-Funktion", 0x0B: "Zubehör",
           0x18: "Ping", 0x19: "Update-Angebot", 0x1A: "Konfig lesen", 0x1B: "Bootloader CAN",
           0x1C: "Bootloader Gleis", 0x1D: "Statusdaten", 0x20: "Konfig anfordern", 0x21: "Konfig-Datenstrom"}
SYSTEM = {0x00: "Stop", 0x01: "Go", 0x02: "Halt", 0x03: "Lok-Nothalt", 0x08: "Gleisprotokolle freigeben",
          0x09: "mfx-Neuanmeldezähler", 0x0B: "Status", 0x0C: "Gerätekennung", 0x80: "System-Reset"}
GERAETE = {0x0000: "Gleisformatprozessor", 0x0010: "Gleisbox", 0x0020: "Connect 6021", 0x0030: "MS2",
           0x0031: "MS2", 0xFFFF: "CS2/CS3"}
BOOTLOADER = {0x11: "starten", 0xF5: "Ende markieren (MS2)"}


def geraet(typ: int) -> str:
    v = VARIANTEN.get(typ)
    return f"{v.text} 0x{typ:04X}" if v else f"{GERAETE.get(typ, 'Gerät')} 0x{typ:04X}"


def lesbar(d: bytes) -> bool:
    return all(32 <= b < 127 or b in (0, 10) for b in d)


def inhalt(r: Rahmen) -> str:
    d = r.daten
    uid = int.from_bytes(d[0:4], "big") if len(d) >= 4 else None
    if r.befehl == 0x00 and len(d) >= 5:
        wer = "alle" if uid == 0 else f"UID {uid:08X}"
        return f"{SYSTEM.get(d[4], f'Unterbefehl 0x{d[4]:02X}')} · {wer}" + (f" · {d[5:].hex(' ').upper()}" if len(d) > 5 else "")
    if r.befehl == 0x1B and not r.antwort and len(d) == 8 and r.hash & 0xFF00 == 0x0300:
        return f"Daten Teil {r.hash & 0xFF}: {d.hex(' ').upper()}"          # Firmware-Block, 8 Byte je Rahmen
    if r.befehl in (0x18, 0x1B) and len(d) == 8:          # Ping-Antwort, ebenso die Antwort eines Bootloaders
        return f"{geraet(int.from_bytes(d[6:8], 'big'))} · UID {uid:08X} · Software {d[4]}.{d[5]}"
    if r.befehl == 0x18:
        return "Wer ist da?"
    if r.befehl == 0x1B:
        if not d:
            return "Abfrage"
        if len(d) == 5 and d[4] == 0x11 and not r.antwort:
            return "starten (0x11)" + (" · alle" if uid == 0 else f" · UID {uid:08X}")
        if len(d) == 5 and r.antwort:
            return f"UID {uid:08X} · Antwort 0x{d[4]:02X}" + (" (Fehler)" if d[4] >= 0xF0 else "")
        if len(d) == 5:
            return f"UID {uid:08X} · {BOOTLOADER.get(d[4], f'Unterbefehl 0x{d[4]:02X}')}"
        if len(d) == 6 and d[4] == 0x44:
            return f"UID {uid:08X} · Block {d[5]} wählen"
        if len(d) == 7 and d[4] == 0x88:
            return f"UID {uid:08X} · Block-CRC 0x{d[5:7].hex().upper()}"
    if r.befehl == 0x20:
        text = d.rstrip(b"\0").decode("ascii", "replace")
        if r.antwort:
            return f"bestätigt „{text}“"
        if text.isdigit():
            return f"Block {int(text)} anfordern"
        return f"Datei „{text}“ anfordern" if text else "–"
    if r.befehl == 0x21 and len(d) in (6, 7):
        return f"Datenstrom: {int.from_bytes(d[0:4], 'big')} Byte, CRC 0x{d[4:6].hex().upper()}"
    if r.befehl == 0x21 and len(d) == 8:
        return "Daten " + (f"„{d.decode('ascii')}“".replace("\n", "⏎").replace("\0", "") if lesbar(d) else d.hex(" ").upper())
    return d.hex(" ").upper() or "–"


def zeile(r: Rahmen, zeit: float) -> str:
    t = time.strftime("%H:%M:%S", time.localtime(zeit)) + f".{int(zeit * 1000) % 1000:03d}"
    befehl = BEFEHLE.get(r.befehl, f"Befehl 0x{r.befehl:02X}")
    return f"{t}  {r.can_id:08X} {'A' if r.antwort else ' '}  {befehl:<17} {inhalt(r)}"


class Auswertung:
    """Was über einen Rahmen hinausgeht: Datenströme zusammensetzen, Geräte sammeln."""

    def __init__(self):
        self.stroeme: dict[int, dict] = {}
        self.geraete: dict[int, tuple[int, int, int, bool]] = {}     # UID → (major, minor, typ, zuletzt im Bootloader)
        self.anfragen: list[str] = []                                # Dateinamen, nach denen gefragt wurde
        self.fertig: list[tuple[int, bytes, bool]] = []              # (Hash, Nutzdaten, Prüfsumme stimmt)
        self.abgebrochen = 0                                         # Ströme, denen Rahmen fehlen

    def rahmen(self, r: Rahmen) -> str | None:
        d = r.daten
        if r.befehl in (0x18, 0x1B) and r.antwort and len(d) == 8:
            self.geraete[int.from_bytes(d[0:4], "big")] = (d[4], d[5], int.from_bytes(d[6:8], "big"), r.befehl == 0x1B)
        if r.befehl == 0x20 and not r.antwort:
            text = d.rstrip(b"\0").decode("ascii", "replace")
            if text and not text.isdigit() and text not in self.anfragen:
                self.anfragen.append(text)
        if r.befehl != 0x21:
            return None
        if len(d) in (6, 7):
            self.abgebrochen += r.hash in self.stroeme
            self.stroeme[r.hash] = {"laenge": int.from_bytes(d[0:4], "big"), "crc": int.from_bytes(d[4:6], "big"), "daten": b""}
            return None
        s = self.stroeme.get(r.hash)
        if not s or len(d) != 8:
            return None
        s["daten"] += d
        if len(s["daten"]) < len(aufgefuellt(bytes(s["laenge"]))):
            return None
        del self.stroeme[r.hash]
        ok, getauscht = crc_ccitt(s["daten"]) == s["crc"], False
        if not ok:
            b = s["daten"]
            geordnet = tausch_beheben([b[i:i + 8] for i in range(0, len(b), 8)], s["crc"])
            if geordnet is not None:
                s["daten"], ok, getauscht = geordnet, True, True
        nutz = s["daten"][:s["laenge"]]
        self.fertig.append((r.hash, nutz, ok))
        vorschau = nutz.decode("ascii").strip().replace("\n", " · ") if lesbar(nutz) else f"{nutz[:16].hex(' ').upper()} …"
        return f"   ⇒ Datenstrom fertig: {s['laenge']} Byte, CRC {'stimmt' if ok else 'FALSCH'}{' (zwei Rahmen zurückgetauscht)' if getauscht else ''} · {vorschau[:120]}"

    def zusammenfassung(self) -> list[str]:
        raus = []
        if not self.geraete:
            raus.append("Kein Gerät hat sich gemeldet (keine Ping- oder Bootloader-Antwort).")
        else:
            raus.append("Gemeldete Geräte:")
            for uid, (major, minor, typ, boot) in sorted(self.geraete.items()):
                v = VARIANTEN.get(typ) or (GLEISBOX if typ == GLEISBOX.typ else None)
                datei = f" → Firmware {v.datei} (Anfrage „{v.versionsname}“ / „{v.name}“)" if v else ""
                raus.append(f"  UID {uid:08X}: {geraet(typ)}, Software {major}.{minor}"
                            f"{' (zuletzt aus dem Bootloader)' if boot else ''}{datei}")
        if self.anfragen:
            raus.append("Angefragte Dateien: " + ", ".join(f"„{n}“" for n in self.anfragen))
        return raus
