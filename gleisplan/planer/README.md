# Open Model Railway Planner

A browser-based model railway track planner. Data-driven track library, layout
validation, and a vehicle simulator that shows you what your curves actually do to a
long coach.

> **Status: early development (M4).** You can lay, connect, edit and rearrange track
> from a verified Märklin C-track library, save and reopen it, see what the plan still
> needs against what you own, and have it checked for the things that stop a layout
> running. The vehicle simulator is still to come. See [the milestones](#milestones).

## Why

The existing options are Windows-era desktop software, paid, or open source but dated.
None run in a browser, and none answer the question that decides whether a plan works:
*will my rolling stock actually get round that?*

## What it will do

- Place and connect track from a library of real systems, starting with Märklin C-track
- Import the track you already own, then see what a plan still needs
- Save and reload layouts as a single self-contained file
- Check a layout for minimum radius, S-curves, clearance, gradients and loop closure
- Push a defined vehicle around the layout to see body overhang in curves, and sweep it
  automatically to find every clearance violation — drag it onto any run of track, joined
  to the rest or not
- Print 1:1 paper templates for the baseboard
- Hand the plan to an interlocking or control panel as a topology: what joins what, what
  can be thrown, and where the signals stand

## Getting started

```bash
npm install
```

```bash
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm test` | Test suite |
| `npm run typecheck` | Types only |
| `npm run lint` | Biome check |
| `npm run format` | Biome check and fix |
| `npm run schema` | Regenerate JSON Schema from the Zod definitions |
| `npm run build` | Typecheck and production build |

## Using the editor

The bar along the top is the job in hand — **board**, **track**, **signals**, **catenary**,
**digital**, **test**, **files**, and **settings** past the divider — and the panel on the
left follows it: the baseboard, the track library, the signal library, the overhead line,
the decoder addresses, the test train, the document, the drawing board. Everything floats over the plan, which runs edge to edge underneath;
panels can be shut with their own button or by pressing the mode again, and framing works
to the part of the board you can actually see rather than the middle of the window.
Getting about lives on the right — select, pan, zoom, fit, and the button that joins two
ends — and the corner badge counts what the checks have found, with the log one press
away. The plan's name at the top left is editable: click it and type.

Click a piece in the palette and it attaches to the highlighted end, which then moves to
the new far end — so a whole run is laid by clicking the same entry repeatedly. Loops
close themselves: when a piece lands on an existing free end within tolerance, the joint
is made for you.

Ends that nearly meet are highlighted green while you drag, and click home exactly
on release — you don't have to land within half a millimetre by hand. New pieces
carry on bending the way the track already does, so a circle keeps closing instead
of kinking into an S.

Press `?` in the app for the full list. In short:

| | |
| --- | --- |
| Click a piece | Select it |
| **Double-click a piece** | **Select the whole connected run** — then move, turn, snap, copy or delete it as one |
| Drag | Move it; it detaches, and rejoins whatever it lands on |
| Drag from the library | Drop a new piece anywhere on the board |
| Shift-drag a *selected* piece | Turn it freely about its centre |
| Click an open end | Marks where the next piece goes, or sends the selected piece there |
| **Click the orange end again** | **Lays another copy of the selected piece** (or of the last one laid, if nothing is selected) — click, click, click to run out track |
| Click one end, then another | Joins those two ends — the ones you pointed at, not the entries |
| Shift-click / shift-drag background | Add to the selection / rubber-band select |
| Wheel, drag background | Zoom at the cursor, pan |
| `T` / `F` | Throw a turnout / flip a piece end for end |
| `R` / `Shift+R` / `M` | Rotate the selection ±15°, mirror it |
| `C` | Turn the view so the selection lies flat |
| `Cmd+C` `Cmd+V` `Cmd+D` `Cmd+A` | Copy, paste, duplicate, select all |
| `Cmd+Z` / `Shift+Cmd+Z` | Undo / redo |
| `Cmd+S` / `Cmd+O` | Save / open a layout |
| `1` … `8` | Board, track, signals, catenary, digital, test, files, settings |
| `H` | The hand: drag anywhere to pan |
| `Delete`, `Esc`, `?` | Remove the selection, clear it, show the shortcuts |

**Board** is where the baseboard is set out. Start from a rectangle, an oval or a circle,
or draw one corner by corner; shapes can overlap, and the board is whatever they cover
together — so an L is two rectangles, and a peninsula is a rectangle with a round end.
Drag a shape to move it or its handles to pull it about, or type the exact numbers beside
it; everything snaps to 5 cm, and holding alt turns that off.

The drawing tool works the way a CAD sketch does: the segment in hand reads out its length
and angle, snapped to 5 cm and 5°, and either number can be typed over to place a corner
exactly — 1200 at 90° is something you can say rather than approach. Enter closes the
shape, Backspace takes back a corner, Esc gives up on it.

What the plan is checked against is the union of those shapes: the wood you would cut. It
is drawn in a soft board-green with every edge measured in metres and centimetres — seams
where two boards overlap are not edges, and the area counts the overlap once. Once it is
right, **lock the board**: the shapes stay put, presses go back to the view, and the plate
everything else is measured against stops moving under a stray hand. The dropdown above the track
search picks which system the library offers, and can be typed into, because a library
anybody can contribute to does not stay short. **Settings** holds the grid, how signals are
drawn — a picture of the signal or the symbol a signal box diagram uses, at whatever size
suits the zoom you plan at — and whether joints between two systems are marked on the board.

Every piece is separated from its neighbours by a hairline across the ballast, so a run of
six straights reads as six pieces rather than one long one. **Files → Parts** can go
further and paint the board by article: each line of the parts list takes a colour, and
every piece of that article on the plan takes it too, which answers "where do the six
24188s actually go?" at a glance.

### Flexible track

A length of flex is the one piece whose shape is not decided in the catalogue. Lay one and
it arrives as it comes out of the packet — straight, and all 900 mm of it. Select it and
three handles appear: **the far end**, and one on each end's tangent.

Drag the far end and the rail bends to follow, as an even curve leaving the piece along
its own axis — the shape you would get bending the real thing. An even curve is a circle,
and that is exactly what gets laid: bend a flex round R 360 and it reads back as R 360, so
it mates with the catalogue curves either side of it and closes an R1 loop to the
millimetre. The two handles pull the curve harder or more gently out of each end, and at a
free end the handle also points it, which is how an S is made. The near end has no handle
of its own: that end is where the piece is laid, and moving it is moving the piece.

**The ends are not free where they are joined.** A flex track joined to something takes
that track's direction exactly, so the rail leaves the joint the way the joint points and
there is no kink at the rail joiner. Drop a free end on any open end and the two join: the
end takes that end's position and direction, and the curve between is eased out until it
is one the rail will actually take. Two pieces of flex joined to each other work the same
way — each carries its own shape, and the joint they share is one place with one
direction, so a run of them is a run of curves that meet cleanly.

It also refuses to be bent into shapes that do not exist. There is only so much rail in
the packet and rail only bends so far, so the end follows the pointer until one of those
runs out and then stops, exactly as it would in your hands. The readout beside it says
which is which: **rail used**, the **tightest radius** in the curve, and what is left to
cut off. Both figures come from the library — 900 mm of rail, and Märklin's own smallest
K-track curve for the bend limit, since they publish no bending figure of their own.

Two systems in the library have a flexible track: Märklin K-track (2205, 900 mm) and Piko
A-track (55209 with wooden sleepers, 55150 with concrete ones, both 940 mm). Piko publish a
bending figure of their own — under a radius of 358 mm larger locomotives and coaches may
derail — so their flex carries a real limit rather than a borrowed one, and will bend
tighter than R1. C-track and geoLine are roadbed systems and have no flexible track.

### Saving, and what to buy

Layouts save as a single `.omrp` file. Where the browser supports it (Chrome, Edge),
`⌘S` writes back to the file you opened; elsewhere it downloads and `⌘O` uploads.
No server is involved either way.

`.omrp` is a zip, so the format has room for the things a plan will grow — scenery
artwork, building icons, a photo of the room — without a second import path later.
The plan itself is `layout.json` inside, so it stays inspectable with any zip tool:

```bash
unzip -p plan.omrp layout.json
```

Anything under `assets/` that a build doesn't recognise is carried through a re-save
rather than dropped, so a file from a newer version survives a round trip. A bare
`layout.json` still opens too.

**Files → Parts** lists what the plan uses against what you own. Type the counts in,
or import a stock list — `article,quantity`, with or without a header, comma or
semicolon separated, either column order. Lines it can't read are reported rather than
skipped silently, since a missing line would otherwise resurface later as a shortfall
for track that's sitting in a box. Export the list as CSV to take shopping.

### Overhead line

**Catenary** is a library of what the three makers actually sell — Märklin, Sommerfeldt and
Viessmann — read by manufacturer and article number, because catenary is bought by the box
and the boxes differ between makers modelling the same wire. Masts are placed exactly as
signals are: drag one onto the board and it clicks against the nearest road, on the hand
you dropped it.

A mast is drawn **from above**, which is what a plan is a view of: its own footprint beside
the rail, with each bracket reaching out to the point it holds the wire at. That point is a
**pin**, and pins are what the overhead line is made of. Click the pin on one mast, then the
pin on the next, and wire is strung between them; keep clicking down the run and the far end
stays armed, so a line of masts is a line of clicks. Escape, or a press on empty board, stops.

Wire is cut to fit, so **masts may stand closer together than any piece of wire is long** —
where a mast goes is decided by the track under it, not by what is in the packet. Each span
is given the shortest plain piece that reaches, and the card at the wire says what that
leaves to trim: *360 mm piece, cut to 285 mm*. Insist on a particular article by clicking it
in the library, or change one run from its own card. Wire cut for a curve is never handed
out for a straight span — a piece bent to R 515 mm is that radius and no other.

Some things carry wire rather than being it. A **Quertragwerk** — a cross span — has a pin
at each foot and its own wire between them, crossing the tracks; contact wire hangs from that
wire wherever a road happens to run underneath, so you click the span itself rather than a
pin. Wire strung between two tower masts behaves the same way, because to the wire hanging
underneath there is no difference.

Move a mast and its wire moves with it; take a mast down and its wire comes down too, along
with anything that was hanging from that wire — and if a span is stretched past what its
piece will reach, the checks say so rather than letting a plan quietly claim 360 mm covers
420 mm.

Everything placed is counted in **Files → Parts** beside the track, because what has to be
bought is one question and a mast costs money the same way a curve does. Nothing here is
wired to anything: a mast holds a wire up and answers to no decoder, so it never appears in
the address list.

### Measuring, and a second road beside the first

The **ruler** in the rail answers the question you ask after building a ladder of turnouts:
click one end, then another, and the strip along the bottom says how far apart they are, how
far *across* one is from the other, and whether they are actually parallel — with a note when
that offset turns out to be the spacing the system is laid out on. Alt-clicking a second end
does the same thing without arming the tool.

Knowing the spacing is one thing; building to it is another, and that is what the two arrow
buttons in the selection card do. Select a road — double-click picks the whole run — and
they lay a **second road beside it, in flex**, to the left or to the right. At the spacing
you just measured, if you measured one; otherwise at the system's own.

Flexible track is what makes this possible at all. Offset a straight and you get a straight,
but offset a curve of radius R by the spacing and you get a curve of radius R ± spacing,
which is almost never something anybody sells — Piko's R1 one spacing out happens to be
their R2, but two spacings out, or the outside of a turnout's diverging road, is nothing in
a catalogue. A length of flex bends to exactly the arc that is wanted, so the parallel road
is built from flex whatever the first one was made of, joint for joint.

It refuses what cannot be built rather than laying it anyway: the inside of an R1 curve at
one Piko spacing is R 298 mm, tighter than the rail bends, so those pieces are named and left
out. A run needs a flexible track in its own system to be built from — Piko A-track or
Märklin K-track. K-track publishes no standard spacing, so there you measure one first, which
is also how you lay a road at platform spacing or at whatever a particular yard uses.

### Checks, and closing gaps

The badge in the bottom corner counts what the checks have found; opening it reports
what will not work (track overlapping other track, or
running off the board), what will work but bite (curves tighter than your stock takes,
counter-curves with no straight between them, gradients steeper than a locomotive
pulls), and what is merely worth knowing.

Findings stack by rule — one piece dropped on a yard throat overlaps six others, and thirty
copies of the same sentence bury everything else — so each rule is one line with a count
that opens on a press. Click a finding to be taken to it.

Where two open ends face each other, the log offers to close the gap — as does the
connect button on the rail, which asks you to point at the two ends rather than to know
that shift-click does it. Either way it searches the
library for the shortest run of track that joins them exactly, preferring pieces you
already own. It routinely finds five-piece answers in about a second — a 700 mm gap at
60° comes out as a straight, two 7.5° curves, an R3 and an R4, landing 0.4 mm from
perfect.

<details>
<summary>How that search works</summary>

Joining two ends is a search in SE(2): each piece is a fixed rigid transform from the
end you attach to, to the end you leave by, and a run is their product. A table over
poses is hopeless on its own — two metres at half a millimetre and half a degree is
billions of cells.

What saves it is the shape of the problem. Answers are two to six pieces long while the
library offers about sixty moves, so it is shallow and wide rather than deep and narrow.
Tabulating poses reachable in *i* moves from one end and *j* from the other, then
hash-joining the two tables, turns b<sup>n</sup> into roughly 2·b<sup>n/2</sup> — for
six pieces, thousands of states instead of 4×10<sup>10</sup>. It is still dynamic
programming; the memo key is a quantised pose, resting on the observation that two runs
arriving at the same pose are interchangeable from there on.

</details>

### Working off-axis

Track systems are built around their own distances — Märklin C-track lays out on a
360 mm route grid — so set the grid to that spacing and it shows you where the next
junction can land instead of just decorating the background.

For a yard that does not run square to the screen: select one of its ends, **anchor
the grid to it** (the grid takes the joint's position *and* direction), then **square
the view to it**. The whole board turns so you can work on that yard head-on, with a
grid running along it. The compass over the board keeps the view angle on show, because
a tilted view is otherwise easy to mistake for a tilted layout — and one press on it puts
the board back square.

## Architecture

```
src/core/    no DOM, no React. Geometry, library, layout graph, checks,
             simulation, file I/O. Pure logic, fully unit-testable.
src/render/  SVG rendering, camera, hit-testing, print export.
src/ui/      React components.
library/     track, signals and rolling stock as plain JSON, one file each.
```

`src/core` never imports React, the DOM, or the layers above it — [a test enforces
this](test/core-purity.test.ts), so the core stays testable in isolation and
publishable on its own later.

### The one abstraction

A track piece is **named ports** plus **paths between ports**, where a path is a chain
of line and arc segments and may be gated by a state. That single model covers
straights, curves, turnouts, three-way turnouts, crossings and double slips. The same
paths are what the vehicle simulator drives along and what route-finding traverses.

**Segments are authoritative; port positions are derived from them.** A library file
therefore cannot contain a port that disagrees with its own geometry — the
disagreement isn't representable.

## Adding a track piece

Drop a JSON file in `library/track/<system>/`. No code changes.

```jsonc
{
  "$schema": "../../../schema/track-piece.schema.json",
  "id": "maerklin-c/24130",
  "system": "maerklin-c",
  "article": "24130",
  "name": { "en": "Curved track, R1 = 360 mm, 30°" },
  "kind": "curve",
  "origin": "a",                 // this port sits at (0,0); the piece extends towards +x
  "paths": [
    { "from": "a", "to": "b", "segments": [{ "arc": { "radius": 360, "sweep": 30 } }] }
  ],
  "roadbedWidth": 40,
  "source": "https://www.maerklin.de/de/produkte/details/article/24130",
  "verified": true
}
```

Positive `sweep` curves right, negative curves left. The `$schema` reference gives you
autocomplete and inline validation in any modern editor.

A whole system can arrive as **one file** instead: `library/track/<system>.json`, holding
the system definition and every piece in it under `"system"` and `"pieces"`. That is how
K-track, geoLine and Piko A-track ship, and it reads better for a system that arrives in one
go — the radii at the top, the pieces that use them underneath. A directory may hold either
shape, and C-track stays a file per piece because that is how it was measured.

**A range is not a system.** Piko sell A-track with wooden sleepers, with concrete sleepers
and with a clip-on roadbed; they are the same rail at the same geometry and they join one
another, so they are one system here — tagged `wood`, `concrete` and `bedded`, drawn at
their own widths, and free to be mixed in a plan. What makes a separate system is track that
will not join: a different profile, a different roadbed, a joint that needs a transition
piece.

Flexible track says how much rail is in the packet and how far it may be bent. Its
`paths` hold the straight length it comes as, which is what the palette draws and what an
unbent piece is; the shape a laid one has been bent into belongs to the plan rather than
to the article, and is saved with the plan.

```jsonc
{
  "kind": "flex",
  "paths": [{ "from": "a", "to": "b", "segments": [{ "line": 900 }] }],
  "flex": { "maxLengthMm": 900, "minRadiusMm": 360 }
}
```

`minRadiusMm` is the honest weak point: makers publish the length but rarely a bending
limit, so where one is not published the entry uses that system's own smallest catalogue
curve, says so in `source`, and stays `verified: false`.

A piece whose whole job is to join two systems says so with
`"transitionTo": "<other system>"` — Märklin's 24922 takes C-track to K-track. Everywhere
else two systems meeting is an error the checks report, because it is track that cannot be
built.

Genuinely handed pieces name their counterpart with `"mirror"`, and both sides must name
each other. A turnout needs this — entered from the frog end, a left turnout is still a
left turnout, so the right-hand version is a separate article. A plain curve does not: it
is physically symmetric, and travelling it from the far end already curves the other way.

### Provenance rules

Every entry needs a `source`. `verified` stays `false` until a human has checked the
numbers against the catalog.

Put published catalog dimensions in `assertPorts`; they are checked against the derived
geometry on every test run, which turns the catalog into a regression test. Don't assert
a value you computed yourself — that proves nothing.

Geometry is sourced from manufacturers' own published data (radius, angle and length are
facts). **We do not copy track data from other planning tools**, whose data files carry
their own licences.

Where a figure the drawing needs is not published — K-track has no ballast bed, so its
"roadbed width" is the sleeper band; geoLine's bed width has not been found in a catalogue;
Piko publish neither a sleeper width nor a roadbed width — the entry says so in its
`source` and stays `verified: false`. Those figures affect drawing and the overlap check
and nothing else, and they are why those systems are unverified.

Turnouts are where the published figures do the most work, and where they are checked
hardest. Every maker states what a turnout is made of — Märklin's K-track: "Weichenbogen
22° 30'. Bogen entspricht 2232. Länge des geraden Gleises 168,9 mm" — and separately states
the spacing their turnout programme is laid out on. The two have to agree, and the library
does not hold the second figure at all: a turnout with its counter-curve comes out at
64,6 mm for K-track, 76,5 mm for geoLine and 61,88 mm for Piko because of the arcs, not
because anybody typed it in. Those are tests, so a wrong radius shows up as a wrong spacing.

Double slips are stricter still: a slip road of radius R joins two roads of length L only
when tan(angle/2) = L/(2R), so a maker's three printed figures are one equation with no
freedom in it. Piko's agree exactly. Märklin's K-track slim double slip does not — an arc
joining two 225 mm roads at 14° 26' is 888 mm and not the printed 902,4 mm — so the angle
and the length are kept, because they are what the piece has to share with the slim
crossing beside it, and the slip radius follows. The `source` says so.

Published figures can also disagree with each other, and then the disagreement is the thing
to record. Piko print the G119 as 119,54 mm and also say that two of them make a G239 of
239,07 mm; both cannot be exact. The library holds the half Piko's own relation implies, so
that two G119 lay to exactly one G239, and the printed figure is quoted in the `source`.

## Adding a signal

Drop a JSON file in `library/signals/<system>/`. Signals are described by prototype
**type** rather than by catalogue article, because that is where the facts are: what a
German home signal can display, and how far from the track it has to stand, are set out
in the signal book and are the same whoever moulded the plastic.

```jsonc
{
  "$schema": "../../../schema/signal.schema.json",
  "id": "db/hp-light",
  "system": "db",
  "name": { "en": "Colour-light home signal (Hp)" },
  "scale": "H0",
  "kind": "home",                // home | distant | combined | shunting
  "form": "light",               // light | semaphore
  "aspects": [
    { "id": "hp0", "name": { "en": "Hp 0 — stop" }, "colours": ["red"] },
    { "id": "hp1", "name": { "en": "Hp 1 — proceed" }, "colours": ["green"] }
  ],
  "heightMm": 69,
  "offsetMm": 34,                // mast centre to track centre
  "baseWidthMm": 20,
  "icon": {                      // SVG files, relative to library/signals/
    "signal": "icons/hp-light.svg",
    "schematic": "icons/hp-light.panel.svg"
  },
  "vendor": null,                // fill these in once a catalogue has been checked
  "article": null,
  "source": "DB Richtlinie 301 (Signalbuch); height and offset are prototype dimensions ÷ 87.",
  "verified": false
}
```

**Signals are drawn from SVG files, not from code.** `library/signals/icons/` holds two
drawings of each: `signal` is the thing itself, front on, and `schematic` is the symbol an
interlocking diagram uses — a head on its side with its lamps in a row. Redrawing a signal
means editing an SVG in whatever draws SVGs; nothing in the planner needs touching, and the
setting decides which of the two anybody sees. On the board the drawing lies along the
track and turns with it, so a plan swung round to work on a yard head-on keeps every signal
pointing the way the railway goes.

The library reads by manufacturer, the way the track library reads by system: Märklin's
articles are under `library/signals/maerklin/`, and the entries describing a prototype
rather than a product sit at the end, under the signalling system they belong to.

Aspects are what the signal can display, and they are what the drawings are checked
against; a plan says what a signal *is* rather than what it is showing this second.
`offsetMm` is not decoration: it is what decides whether a signal fits between two
parallel tracks, which the clearance check uses.

A signal may also carry an `icon` — a `viewBox` and a list of paths — drawn in the library
list in place of the generated head. Paths rather than markup, because definitions travel
inside layout files that anybody might have written.

Signals are dragged onto the board like track and click against the nearest road as they
land, taking the hand they were dropped on. Let one go clear of everything and it stays
where you put it, standing beside no track — drawn with a dashed ring and reported by the
checks, because a signal that governs nothing is worth saying out loud rather than snapping
somewhere nobody asked for. Dragging it onto a piece mounts it again.

Click a signal and a small card at the signal itself carries which side it stands on, which
way it faces and what it is wired to. Addresses are a list — a signal showing more than two
aspects is wired to more than one decoder output, and the second one is exactly what people
forget to write down.

**The prototype entries carry no article numbers.** Their aspects come from the German
signal book and their heights from prototype dimensions divided by 87; `baseWidthMm` is
model practice rather than a catalogue figure. All of them are `verified: false`, and
adding a manufacturer's article means filling in `vendor` and `article` and checking the
three dimensions against a catalogue.

The Märklin entries (76471, 76480, 76481, 76491, 76494, 76496) carry the article number and
the catalogue name, but their dimensions are still prototype figures divided by 87 rather
than measurements — so they too stay `verified: false` until somebody checks them.

## Adding catenary

Drop a JSON file in `library/catenary/<vendor>/`, with its drawing as an SVG under
`library/catenary/icons/` — and the view from above, which is what the plan shows, under
`library/catenary/icons/top/`.

```jsonc
{
  "$schema": "../../schema/catenary.schema.json",
  "id": "sommerfeldt/185",
  "vendor": "Sommerfeldt",
  "article": "185",
  "name": { "en": "Lineside mast, lattice type" },
  "scale": "H0",
  "kind": "mast",                // mast | middle-mast | anchor-mast | portal | wire
  "heightMm": 102,
  "offsetMm": 34,                // mast centre to track centre
  "baseWidthMm": 11,               // footprint, which is what the plan draws
  "icon": "icons/mast-lattice.svg",
  "topIcon": "icons/top/mast-lattice.svg",
  "source": "https://www.sommerfeldt.de/en/product-2-3.html — mast height 102 mm, ...",
  "verified": true
}
```

Catenary is described by **article** rather than by prototype, which is the other way round
from signals and for a good reason: what a German home signal can display is a fact about
railways, while how far a mast stands from track centre is a fact about a product.

`offsetMm` is the number that matters — it decides whether a mast clears the train beside
it. Sommerfeldt and Viessmann publish it per article; Märklin do not, so those entries fall
back to the 34 mm both of the others give for a plain H0 lineside mast, say so in their
`source`, and stay `verified: false`. Wire carries `lengthMm`, and `forRadiusMm` when it is
cut for a curve.

Where an article holds its wire follows from the rest and needs no saying: a mast holds it
over the middle of the road it stands beside, a centre mast over one road each way, a cross
span at each of its two feet. An article whose arms are somewhere else says so itself, in
millimetres from its own foot — along the rail, and across toward the road it serves:

```jsonc
  "pins": [{ "alongMm": 0, "acrossMm": 0 }]   // a tower mast, carrying a span from its top
```

## The topology export

A plan answers "where is every piece?" A signal box, a control panel or a timetable asks
something else: what is connected to what, what can be thrown, and where the signals
stand. The topology export is that answer, in the way a netlist is what a circuit board is
laid out from. It is defined by [`schema/topology.schema.json`](schema/topology.schema.json),
emitted from [`src/core/io/topology.ts`](src/core/io/topology.ts) like every other schema
here, and [`schema/examples/oval-with-passing-loop.topology.json`](schema/examples/oval-with-passing-loop.topology.json)
is a whole file to read first.

**The format comes before the button.** The schema is settled so that the program on the
other end — a SpDrS60-style signal box panel is the first — can be built against it; the
export command in **Files** is still to come.

- **Nodes** are what the railway branches or stops at: turnouts (three-way included),
  slips, crossings, and track ends — a buffer stop, or an open end nothing has been joined
  to yet. Each carries its ports, the roads between them with the state each needs, its
  length and how far it turns, and the decoder addresses it answers to.
- **Edges** are the plain track between two node ports, collapsed into a length. Six
  straights and a curve are one edge, because nothing downstream can tell them apart; the
  piece ids are kept on it so a finding can be traced back to the plan.
- **Signals** stand at a distance along an edge, apply in one direction — `forward` is
  from the edge's `from` end towards its `to` end — and keep their aspects and addresses.
  A signal standing beside no track is exported with no location rather than dropped.
- **Features** are the plain pieces somebody runs a wire to: contact, switch and
  uncoupling tracks, with the stretch of their edge they cover.

```jsonc
{
  "id": "p1.b~p6.b",                       // the two ports it joins, in sorted order
  "from": { "node": "p1", "port": "b" },
  "to": { "node": "p6", "port": "b" },
  "lengthMm": 736.6,
  "pieces": ["p2", "p3", "p4", "p5"]       // in order from `from` to `to`
}
```

Geometry stays, but only as a hint: every port carries where it sits on the board and the
way it points, so a program drawing a track diagram can start from an arrangement that
looks like the room. A schematic is allowed to straighten what the baseboard bends.

Ids are stable. Nodes and signals keep the plan's own ids and an edge is named after the
ports it joins, so a second export of a changed plan can be laid over the first without
redrawing what did not change. What JSON Schema cannot say — that every edge names a port
its node has, that no port is joined twice, that a signal stands within its edge — is
`topologyProblems`, and an importer in another language should check the same things.

## Milestones

| | |
| --- | --- |
| **M0** | Scaffold, schemas, geometry core, first verified pieces ✅ |
| **M1** | Placement, snapping, SVG canvas, undo/redo ✅ |
| **M2** | Märklin C-track library, turnout states, group edit ✅ |
| **M3** | Save/load, inventory import, parts list ✅ |
| **M4** | Layout checks and the loop-closure solver ✅ |
| **M5** | Vehicle simulation and clearance sweep ✅ |
| **M6** | Signals, aspects and decoder addresses ✅ |
| **M7** | 1:1 print export, i18n, docs |

## Licence

Part of the Modellbahn-Suite: free for private and other noncommercial use under the
[PolyForm Noncommercial License 1.0.0](../../LICENSE.md), commercial use needs a
[separate licence](../../COMMERCIAL.md). See also [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Trademarks

Märklin is a trademark of Gebr. Märklin & Cie. GmbH. This project is not affiliated with,
endorsed by, or connected to Märklin or any other manufacturer. No manufacturer artwork
or logos are included. Article numbers and geometric dimensions are cited as facts for
interoperability.
