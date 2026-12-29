# Die Tests des Moduls brauchen die Suite (gemeinsam/ und den Bahn-Dienst). Sie ist der Hauptordner des Projekts, sonst SUITE_PFAD setzen.
import os
import sys
from pathlib import Path

SUITE = Path(os.environ.get("SUITE_PFAD") or Path(__file__).resolve().parents[2])
if str(SUITE) not in sys.path:
    sys.path.append(str(SUITE))
