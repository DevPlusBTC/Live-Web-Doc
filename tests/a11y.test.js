"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ej = path.join(__dirname, "..", "examples");
const css = fs.readFileSync(path.join(ej, "informe.lwd"), "utf8").match(/<style>([\s\S]*?)<\/style>/)[1];

function luminancia(rgb) {
  const c = rgb.map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function ratio(fondo, texto) {
  const a = luminancia(fondo);
  const b = luminancia(texto);
  const mayor = Math.max(a, b);
  const menor = Math.min(a, b);
  return (mayor + 0.05) / (menor + 0.05);
}

// Extrae las opacidades de las reglas que atenúan texto.
function opacidades() {
  const out = {};
  for (const m of css.matchAll(/\.([a-z-]+)\s*\{[^}]*opacity:\s*\.([0-9]+)[^}]*\}/g)) {
    out[m[1]] = parseFloat("0." + m[2]);
  }
  return out;
}

test("a11y: el texto atenuado supera 4.5:1 en modo claro y oscuro (WCAG AA)", () => {
  const ops = opacidades();
  assert.ok(Object.keys(ops).length >= 3, "no se encontraron opacidades: " + JSON.stringify(ops));
  for (const [clase, alpha] of Object.entries(ops)) {
    // Modo claro: texto oscuro (0,0,0) atenuado sobre fondo blanco.
    const claro = ratio([255, 255, 255], [255 * (1 - alpha), 255 * (1 - alpha), 255 * (1 - alpha)]);
    // Modo oscuro (color-scheme: light dark): texto claro atenuado sobre fondo negro.
    const oscuro = ratio([0, 0, 0], [255 * alpha, 255 * alpha, 255 * alpha]);
    assert.ok(claro >= 4.5, clase + " claro " + claro.toFixed(2));
    assert.ok(oscuro >= 4.5, clase + " oscuro " + oscuro.toFixed(2));
  }
});

test("a11y: el documento declara lang, título, viewport y soporta modo oscuro", () => {
  for (const f of fs.readdirSync(ej).filter((x) => x.endsWith(".lwd"))) {
    const html = fs.readFileSync(path.join(ej, f), "utf8");
    assert.match(html, /<html lang="[a-z-]+">/, f + " sin lang");
    assert.match(html, /<title>[^<]+<\/title>/, f + " sin title");
    assert.match(html, /name="viewport"/, f + " sin viewport");
    assert.match(html, /color-scheme:\s*light dark/, f + " sin color-scheme");
  }
});

test("a11y: la vista declarativa genera columnas y filas legibles", () => {
  const Core = require("../src/core.js");
  const doc = new Core.LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", n: "string" } } } },
    data: { v: [{ id: 1, n: "a" }] },
    provenance: {},
    views: [{ name: "tabla", from: "v", select: ["id", "n"], target: "#t" }],
    meta: {}
  });
  const r = doc.view("tabla");
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.columns, ["id", "n"]);
});
