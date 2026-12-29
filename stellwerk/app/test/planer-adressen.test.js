// Aufruf: node --test app/test/   (aus dem Ordner software)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const P = require("../planer.js");

/** Zip von Hand bauen (Größen im Kopf): [{name, daten, deflate}] */
function baueZip(eintraege) {
  const crc = b => zlib.crc32 ? zlib.crc32(b) : require("node:zlib").crc32(b);
  const teile = [], zentral = [];
  let offset = 0;
  for (const e of eintraege) {
    const name = Buffer.from(e.name), roh = e.deflate ? zlib.deflateRawSync(e.daten) : e.daten, c = crc(e.daten), m = e.deflate ? 8 : 0;
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(m, 8);
    l.writeUInt32LE(c, 14); l.writeUInt32LE(roh.length, 18); l.writeUInt32LE(e.daten.length, 22); l.writeUInt16LE(name.length, 26);
    const z = Buffer.alloc(46); z.writeUInt32LE(0x02014b50, 0); z.writeUInt16LE(20, 4); z.writeUInt16LE(20, 6); z.writeUInt16LE(m, 10);
    z.writeUInt32LE(c, 16); z.writeUInt32LE(roh.length, 20); z.writeUInt32LE(e.daten.length, 24); z.writeUInt16LE(name.length, 28);
    z.writeUInt32LE(offset, 42);
    teile.push(l, name, roh); zentral.push(z, name);
    offset += 30 + name.length + roh.length;
  }
  const zb = Buffer.concat(zentral), ende = Buffer.alloc(22);
  ende.writeUInt32LE(0x06054b50, 0); ende.writeUInt16LE(eintraege.length, 8); ende.writeUInt16LE(eintraege.length, 10);
  ende.writeUInt32LE(zb.length, 12); ende.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...teile, zb, ende]));
}

const layout = () => ({
  formatVersion: 6,
  pieces: [
    {uid: "w1", def: "t/weiche", placement: {x: 0, y: 0, z: 0, angle: 0}, state: "straight", flex: null, address: 7},
    {uid: "w2", def: "t/weiche", placement: {x: 0, y: 0, z: 0, angle: 0}, state: "straight", flex: null, address: null},
  ],
  connections: [],
  accessories: [{uid: "s1", def: "sig", piece: "w1", atMm: 0, at: null, side: "left", facing: true, addresses: []}],
});
const text = l => JSON.stringify(l, null, 2) + "\n";
const eintrag = (b, name) => P_eintraege(b).find(e => e.name === name);
function P_eintraege(b) {                       // Namen und rohe Bytes über das Verzeichnis
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let ende = b.length - 22; while (v.getUint32(ende, true) !== 0x06054b50) ende--;
  const n = v.getUint16(ende + 10, true); let p = v.getUint32(ende + 16, true); const aus = [];
  for (let i = 0; i < n; i++) {
    const nl = v.getUint16(p + 28, true), ex = v.getUint16(p + 30, true), ko = v.getUint16(p + 32, true), k = v.getUint32(p + 42, true);
    const cs = v.getUint32(p + 20, true), start = k + 30 + v.getUint16(k + 26, true) + v.getUint16(k + 28, true);
    aus.push({name: Buffer.from(b.subarray(p + 46, p + 46 + nl)).toString(), roh: Buffer.from(b.subarray(start, start + cs)), methode: v.getUint16(p + 10, true)});
    p += 46 + nl + ex + ko;
  }
  return aus;
}
const probe = deflate => baueZip([
  {name: "mimetype", daten: Buffer.from("application/vnd.omrp+zip")},
  {name: "layout.json", daten: Buffer.from(text(layout())), deflate},
  {name: "assets/bild.bin", daten: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]), deflate: true},
]);

for (const deflate of [false, true]) {
  test(`Adressen schreiben und zurücklesen (layout.json ${deflate ? "deflate" : "stored"})`, async () => {
    const alt = probe(deflate);
    const neu = await P.schreibeAdressen(alt, {w1: [12], w2: [13, 14], s1: [20, 21]});
    const l = await P.leseOmrp(neu);
    assert.equal(l.pieces[0].address, 12);
    assert.equal(l.pieces[1].address, 13);               // Dreiwegweiche: nur die erste
    assert.deepEqual(l.accessories[0].addresses, [20, 21]);
    assert.equal(l.formatVersion, 6);
    const a = P_eintraege(alt), n = P_eintraege(neu);
    assert.deepEqual(n.map(e => e.name), a.map(e => e.name));
    for (const name of ["mimetype", "assets/bild.bin"]) assert.ok(eintrag(neu, name).roh.equals(eintrag(alt, name).roh), name);
    assert.equal(zlib.inflateRawSync(eintrag(neu, "assets/bild.bin").roh).length, 8);
    assert.ok(eintrag(neu, "layout.json").roh.toString().startsWith('{\n  "formatVersion"'));
    assert.ok(eintrag(neu, "layout.json").roh.toString().endsWith("}\n"));
  });
}

test("A@-Felder, unbekannte uids und ungültige Zahlen werden ignoriert", async () => {
  const alt = probe(true);
  const neu = await P.schreibeAdressen(alt, {"A@w1": [99], zzz: [5], w1: [0], w2: [-3], s1: [1.5, 2]});
  assert.equal(neu, alt);                                 // nichts geändert → dieselben Bytes
  const l = await P.leseOmrp(await P.schreibeAdressen(alt, {w1: ["x"], w2: [8]}));
  assert.equal(l.pieces[0].address, 7);                  // ungültig: alte Adresse bleibt
  assert.equal(l.pieces[1].address, 8);
});

test("fehlende Ids in adressen löschen nichts", async () => {
  const l = await P.leseOmrp(await P.schreibeAdressen(probe(false), {w2: [3]}));
  assert.equal(l.pieces[0].address, 7);
});

test("blankes layout.json wird als JSON zurückgegeben", async () => {
  const neu = await P.schreibeAdressen(new TextEncoder().encode(text(layout())), {w2: [31]});
  const t = new TextDecoder().decode(neu);
  assert.equal(JSON.parse(t).pieces[1].address, 31);
  assert.ok(t.startsWith('{\n  "formatVersion"') && t.endsWith("\n"));
});

test("echte Planer-Datei: Roundtrip erhält Topologie, Adresse kommt an", async () => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "daten", "FirstCircle.omrp")));
  const l0 = await P.leseOmrp(bytes), w = l0.pieces.find(s => "address" in s);
  const adr = {[w.uid]: [4711]};
  const neu = await P.schreibeAdressen(bytes, adr);
  const l1 = await P.leseOmrp(neu);
  assert.equal(l1.pieces.find(s => s.uid === w.uid).address, 4711);
  l1.pieces.find(s => s.uid === w.uid).address = w.address;
  assert.deepEqual(l1, l0);
  const topo = await P.alsTopologie(neu);
  assert.ok(topo.nodes.find(k => k.id === w.uid).addresses.includes(4711));
  assert.equal(P_eintraege(neu).length, P_eintraege(bytes).length);
});

test("Format 1: Signal bekommt zusätzlich „address“, sonst verwirft die Migration des Planers die Adressen", async () => {
  const layout = {formatVersion: 1, pieces: [], accessories: [{uid: "s1", address: null}]};
  const neu = await P.schreibeAdressen(new TextEncoder().encode(JSON.stringify(layout)), {s1: [7, 8]});
  const l = JSON.parse(new TextDecoder().decode(neu));
  assert.deepEqual(l.accessories[0].addresses, [7, 8]);
  assert.equal(l.accessories[0].address, 7);
});

test("virtuelle Adresse -1 wird nie in den Gleisplan geschrieben", async () => {
  const alt = probe(true);
  assert.equal(await P.schreibeAdressen(alt, {w1: [-1], s1: [-1]}), alt);
  const l = await P.leseOmrp(await P.schreibeAdressen(alt, {w1: [-1], w2: [8]}));
  assert.equal(l.pieces[0].address, 7);                  // bleibt unberührt
  assert.equal(l.pieces[1].address, 8);
});
