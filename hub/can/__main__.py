"""Der Bahn-Dienst als eigener Prozess: `python3 -m hub.can --bus sim`."""
from __future__ import annotations

import argparse
import logging
import os
import signal
import threading

from . import protokoll
from .dienst import CanDienst


def main(argv: list[str] | None = None) -> None:
    u = os.environ.get
    ap = argparse.ArgumentParser(prog="python3 -m hub.can", description="Bahn-Protokoll ↔ Zentrale")
    ap.add_argument("--bus", default=u("BAHN_BUS", "sim"), help="can:can0 · udp:<IP> · z21:<IP>[:Port] · dccex:<IP>[:Port]|<Gerät> · sim · sim:z21 · sim:dccex "
                         "(Umgebung BAHN_BUS)")
    ap.add_argument("--zubehoer-versatz", type=int, default=u("BAHN_ZUBEHOER_VERSATZ") or "0",
                    help="wird auf jede Zubehöradresse addiert (Versatz um 4)")
    ap.add_argument("--rbus-module", type=int, default=u("BAHN_RBUS_MODULE") or "0",
                    help="Z21: so viele R-Bus-Rückmeldemodule sind angeschlossen")
    ap.add_argument("--host", default=u("BAHN_HOST", "127.0.0.1"))
    ap.add_argument("--port", type=int, default=u("BAHN_PORT", str(protokoll.PORT)))
    ap.add_argument("--nur-lesen", action="store_true", default=u("BAHN_NUR_LESEN") == "1", help="nie senden")
    ap.add_argument("--gleisbox-starten", action="store_true", default=u("BAHN_GLEISBOX_STARTEN") == "1",
                    help="Gleisbox selbst starten – nur ohne MS2 nötig")
    a = ap.parse_args(argv)
    logging.basicConfig(level=u("BAHN_LOG", "INFO").upper(), format="%(asctime)s %(name)s %(levelname)s %(message)s")
    ende = threading.Event()
    for s in (signal.SIGTERM, signal.SIGINT):
        signal.signal(s, lambda *_: ende.set())
    dienst = CanDienst(a.bus, nur_lesen=a.nur_lesen, gleisbox_starten=a.gleisbox_starten, host=a.host, port=a.port,
                       zubehoer_versatz=a.zubehoer_versatz, rbus_module=a.rbus_module)
    dienst.starten()
    logging.getLogger("hub.can").info("Zentrale %s, Bahn-Protokoll auf %s:%d%s", a.bus, a.host, dienst.port,
                                      " – NUR LESEN, sendet nichts" if a.nur_lesen else "")
    ende.wait()
    dienst.stoppen()


if __name__ == "__main__":
    main()
