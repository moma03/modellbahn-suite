# Modellbahn-Suite

Run a model railway from an iPad, a phone or a computer. One web app on a Raspberry Pi brings together a relay interlocking panel, a throttle, a workshop log, a track planner and tools for the Märklin Mobile Station 2.

![The hub with throttle, interlocking panel and second throttle side by side](docs/images/hub.jpg)

> [!WARNING]
> **Early version.** It is tested in simulation, not yet on every kind of real hardware. [See what is untested.](#status) Keep the power supply within reach.

The user interface is in German. The track planner is in English.

## Try it without hardware

You need Python 3.11 or newer, nothing else.

```sh
git clone https://github.com/moma03/modellbahn-suite.git
cd modellbahn-suite
python3 docker/alles-lokal.py
```

Open <http://127.0.0.1:8080>. The layout is simulated, and Ctrl+C stops everything.

## Modules

Use all of them side by side, or only one. With a single module switched on, the hub steps aside and it looks like an app of its own.

| Module | What it does |
|---|---|
| **Stellwerk** | Panel in the style of the German Sp Dr S60 relay interlocking: routes, points, signals, occupancy |
| **Fahrpult** | Throttle with named functions, for touch screens |
| **Betriebswerk** | Workshop log: decoder settings, manuals as PDF, spare parts, maintenance, notes |
| **Gleisplan** | Track planner with Märklin C and K, Roco geoLine and PIKO A track |
| **MS2** | Back up and restore Märklin Mobile Stations |

![The track planner with a Märklin C track layout](docs/images/planner.jpg)

## Command stations

One setting, `BAHN_BUS`, selects what is connected.

| Station | `BAHN_BUS` | Protocols | Notes |
|---|---|---|---|
| Märklin track box 60116 etc., over CAN | `can:can0` | MM, DCC, mfx | needs a CAN interface on the Pi |
| Märklin CS2, CS3 | `udp:<ip>` | MM, DCC, mfx | |
| Roco/Fleischmann Z21 | `z21:<ip>` | MM, DCC | RailCom, R-Bus, CAN and LocoNet detectors |
| DCC-EX | `dccex:<ip>` or `dccex:/dev/ttyUSB0` | DCC | sensors, F0 to F28 |
| Simulation | `sim`, `sim:z21`, `sim:dccex` | | no hardware, also `alles-lokal.py --zentrale sim:z21` |

Another station needs one driver file, see [`hub/can/treiber.py`](hub/can/treiber.py).

## Import and export

You see a preview first, and nothing is overwritten without asking.

- **Locos:** Märklin CS2 (`lokomotive.cs2`), Z21 app (`.z21`), JMRI roster, Rocrail, MS2 backup, CSV and JSON
- **Track plans:** XTrackCAD (`.xtc`), JMRI Layout Editor (also exported by AnyRail), DXF (for example from WinTrack) and images. Pieces the planner knows become real track, the rest becomes a drawing to trace

The native files of WinTrack, AnyRail and SCARM are undocumented and cannot be read. The planner tells you which export to use.

## Install on a Raspberry Pi

You need Docker with Compose and SSH access. The image is built on the Pi.

```sh
docker/auf-den-pi.sh --trocken user@raspberrypi    # show what would happen
docker/auf-den-pi.sh user@raspberrypi              # copy, build and start
```

Settings go into `~/suite/docker/.env` on the Pi. [`docker/env.beispiel`](docker/env.beispiel) lists them all.

> [!IMPORTANT]
> The suite starts **read-only**: it sends nothing that drives or switches, **not even STOP**. Check first that it shows your layout correctly. Then set `BAHN_NUR_LESEN=0`, start again, and try STOP with one slow loco before anything else.

The [full guide](docs/ANLEITUNG.md) is in German.

## How it works

```text
Browser ──HTTP──▶ hub ── loads ──▶ stellwerk · fahrpult · betriebswerk · gleisplan · ms2
                   │
                   └──TCP──▶ track service ──▶ track box, CS2/CS3, Z21 or DCC-EX
```

Only the track service talks to the layout. It is a separate process, so trains and STOP keep working while the web part restarts. Everything runs on the Python standard library and plain JavaScript, and nothing is loaded from the internet at run time.

The rules between the parts are in [VERTRAG.md](VERTRAG.md) (German).

## Status

Not yet tested on real hardware:

- driving through the track service on a Märklin track box, Z21 or DCC-EX
- the Docker image on a Raspberry Pi
- iPad and iPhone
- Bluetooth occupancy detectors

If you try one of these, please send a [hardware report](https://github.com/moma03/modellbahn-suite/issues/new?template=hardware.yml).

## Security

There is **no login**. Use it only in your home network and never expose it to the internet. More in [SECURITY.md](SECURITY.md).

## Licence

Free for private and other noncommercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). [Commercial use needs a separate licence](COMMERCIAL.md). The bundled libraries keep [their own licences](THIRD_PARTY.md).

Contributions are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).

Märklin, mfx, Roco, Z21, PIKO and all other names belong to their owners. This project is not connected to them.
