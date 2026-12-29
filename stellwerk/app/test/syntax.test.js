"use strict";
// Jede Skriptdatei der Oberfläche muss sich übersetzen lassen – auch die, die kein anderer Test lädt (editor.js, stelltisch.js …)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");

const ordner = path.join(__dirname, "..");
for (const datei of fs.readdirSync(ordner).filter(d => d.endsWith(".js"))) {
  test(`Syntax: ${datei}`, () => {
    assert.doesNotThrow(() => execFileSync(process.execPath, ["--check", path.join(ordner, datei)], {stdio: "pipe"}));
  });
}
