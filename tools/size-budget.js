#!/usr/bin/env node
"use strict";
/*
 * Presupuesto de tamaño del runtime inline (el autocontenido lo exige: el
 * runtime viaja dentro de cada documento). Falla si el total minificado supera
 * el presupuesto, para que la CI avise cuando el runtime crezca.
 *
 * Uso: node tools/size-budget.js [--presupuesto=60480]
 */
const fs = require("fs");
const path = require("path");

const RAIZ = path.join(__dirname, "..");
const FUENTES = [
  ["codec", "src/codec.js"],
  ["persist", "src/persist.js"],
  ["core", "src/core.js"],
  ["stream", "src/stream.js"],
  ["transport", "src/transport.js"],
  ["runtime", "src/lwd.js"]
];
const PRESUPUESTO_POR_DEFECTO = 64 * 1024; // 64 KB (margen para el cifrado integrado)

let presupuesto = PRESUPUESTO_POR_DEFECTO;
for (const a of process.argv.slice(2)) {
  const m = String(a).match(/^--presupuesto=(\d+)$/);
  if (m) presupuesto = Number(m[1]);
}

async function minificar(code) {
  const terser = require("terser");
  const out = await terser.minify(code, { compress: true, mangle: true, format: { comments: false } });
  return out && out.code ? out.code : code;
}

(async function () {
  let total = 0;
  const desglose = [];
  for (const [nombre, rel] of FUENTES) {
    const code = await minificar(fs.readFileSync(path.join(RAIZ, rel), "utf8"));
    const bytes = Buffer.byteLength(code, "utf8");
    total += bytes;
    desglose.push(`${nombre} ${(bytes / 1024).toFixed(1)} KB`);
  }
  console.log("Runtime inline minificado: " + (total / 1024).toFixed(1) + " KB");
  console.log("  " + desglose.join(" · "));
  console.log("Presupuesto: " + (presupuesto / 1024).toFixed(1) + " KB");
  if (total > presupuesto) {
    console.error("PRESUPUESTO SUPERADO: " + (total - presupuesto) + " bytes por encima.");
    process.exit(1);
  }
  console.log("Dentro del presupuesto.");
})();
