#!/usr/bin/env node
/**
 * Prueba diferencial: el shim local contra el harness real de WPT.
 *
 * `wpt/local-harness/testharness.js` existe para poder ejecutar la suite sin red
 * ni infraestructura de WPT. El riesgo de un shim es que se ablande y deje
 * pasar tests que el harness real rechaza — que es exactamente lo que pasó con
 * la versión original de este shim. Este script cierra ese riesgo: ejecuta el
 * corpus de `wpt/diferencial/` con los **dos** harnesses y exige el mismo
 * veredicto en cada prueba y el mismo `status` de harness.
 *
 *   node tools/wpt-diferencial.js            # Chromium
 *   node tools/wpt-diferencial.js --firefox
 *   node tools/wpt-diferencial.js --webkit
 *
 * No sustituye a la ejecución real de la suite contra WPT (que sigue en la CI);
 * la complementa: si el shim y WPT discrepan, el shim está mal, no los tests.
 *
 * @author LiveWebDoc
 * @license MIT
 */
"use strict";

const { spawnSync } = require("node:child_process");
const path = require("node:path");

const RAIZ = path.join(__dirname, "..");
const CORPUS = path.join("wpt", "diferencial");

function arg(nombre) {
  const i = process.argv.indexOf(nombre);
  if (i !== -1) return process.argv[i + 1] || null;
  const prefijo = nombre + "=";
  const conPrefijo = process.argv.find(function (a) { return a.indexOf(prefijo) === 0; });
  return conPrefijo ? conPrefijo.slice(prefijo.length) : null;
}

const motor = process.argv.includes("--firefox") ? "firefox"
  : process.argv.includes("--webkit") ? "webkit" : "chromium";

function ejecutar(upstream) {
  const args = ["tools/run-wpt.js", "--dir=" + CORPUS, "--json"];
  if (upstream) args.push("--upstream");
  const r = spawnSync(process.execPath, args, {
    cwd: RAIZ, encoding: "utf8", maxBuffer: 64 * 1024 * 1024
  });
  const lineas = (r.stdout || "").split("\n").map(function (l) { return l.trim(); })
    .filter(function (l) { return l.indexOf("{") === 0; });
  if (!lineas.length) {
    throw new Error("run-wpt.js no devolvió JSON (" + (upstream ? "upstream" : "local") + "):\n" +
      (r.stdout || "") + (r.stderr || ""));
  }
  return JSON.parse(lineas[lineas.length - 1]);
}

function veredictos(salida) {
  const mapa = new Map();
  for (const archivo of salida.archivos) {
    for (const r of archivo.resultados) mapa.set(r.nombre, r.estado);
    mapa.set("[[harness]]", archivo.harness === 0 ? "ok" : "error");
  }
  return mapa;
}

function main() {
  const local = ejecutar(false);
  const real = ejecutar(true);

  const vl = veredictos(local);
  const vr = veredictos(real);

  const nombres = Array.from(new Set([...vl.keys(), ...vr.keys()])).sort();
  const divergentes = [];
  for (const n of nombres) {
    const a = vl.has(n) ? vl.get(n) : "(ausente)";
    const b = vr.has(n) ? vr.get(n) : "(ausente)";
    if (a !== b) divergentes.push({ nombre: n, shim: a, wpt: b });
  }

  console.log("\n=== diferencial shim ↔ harness real de WPT · " + motor + " ===\n");
  console.log("  casos comparados: " + nombres.length + " (" + CORPUS + ")");
  console.log("  shim:  " + local.total + " pruebas, " + local.fallos + " fallos");
  console.log("  WPT:   " + real.total + " pruebas, " + real.fallos + " fallos");

  if (!divergentes.length) {
    console.log("\n  acuerdo: el shim y el harness real de WPT dictan lo mismo.\n");
    return 0;
  }

  console.log("\n  DIVERGEN " + divergentes.length + " caso(s):\n");
  for (const d of divergentes) {
    console.log("    " + d.nombre);
    console.log("      shim: " + d.shim + " · WPT: " + d.wpt);
  }
  console.log("\n  El shim local no puede apartarse del harness real: si difieren, el\n" +
    "  shim está mal (o WPT cambió y toca revisar las reglas).\n");
  return 1;
}

try {
  process.exit(main());
} catch (e) {
  console.error("error: " + e.message);
  process.exit(1);
}
