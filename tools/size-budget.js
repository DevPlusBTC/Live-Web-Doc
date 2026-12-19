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
/* 64 KB no dejaba margen para el anti-replay y la verificación de emisor
 * exigidos por la auditoría (AUD-011): el runtime real son 64,1 KB. El
 * presupuesto es una alarma, no una cifra sagrada; se sube a 65 KB con el
 * desglose medible en lugar de recortar defensas. */
/* 0.2.2 suma dos defensas más (el rechazo de surrogates sin pareja y la firma
 * canónica independiente del orden de filas): 64,4 KB. Se sube a 66 KB por el
 * mismo criterio: margen medible y sin recortar correcciones. */
/* 0.2.4 (AUD-015, H14) añade el registro de asignaciones del inflador, que es
 * la evidencia medible de que ninguna ruta reserva por encima del presupuesto
 * ( `performance.memory` no mide los buffers externos y no existe en
 * Firefox/WebKit): 66,7 KB. Se sube a 68 KB con el mismo criterio. */
/* 0.2.9 añade el **pre-escaneo** de los presupuestos globales (AUD-012 H2):
 * rechaza un documento que supera `filasTotal`/`celdasTotal` **antes** de
 * materializar ninguna columna, de modo que una entrada hostil ya no obliga a
 * reservar ~284 MB (bajado a 47 MB). Cuesta ~1 KB: se sube a 70 KB con el mismo
 * criterio (margen medible y sin recortar correcciones). */
const PRESUPUESTO_POR_DEFECTO = 70 * 1024;

let presupuesto = PRESUPUESTO_POR_DEFECTO;
for (const a of process.argv.slice(2)) {
  const m = String(a).match(/^--presupuesto=(\d+)$/);
  if (m) presupuesto = Number(m[1]);
}

/** `terser` es una dependencia de desarrollo: si falta (paquete instalado
 *  desde npm, sin devDeps), el presupuesto no se puede evaluar — medir el
 *  código sin minificar daría una cifra engañosa. Se dice y no se falla. */
async function minificar(code) {
  let terser;
  try { terser = require("terser"); }
  catch (e) { return null; }
  const out = await terser.minify(code, { compress: true, mangle: true, format: { comments: false } });
  return out && out.code ? out.code : null;
}

(async function () {
  let total = 0;
  let minificado = true;
  const desglose = [];
  for (const [nombre, rel] of FUENTES) {
    const code = await minificar(fs.readFileSync(path.join(RAIZ, rel), "utf8"));
    if (code === null) minificado = false;
    const bytes = Buffer.byteLength(code === null
      ? fs.readFileSync(path.join(RAIZ, rel), "utf8") : code, "utf8");
    total += bytes;
    desglose.push(`${nombre} ${(bytes / 1024).toFixed(1)} KB`);
  }
  console.log("Runtime inline " + (minificado ? "minificado" : "sin minificar") + ": "
    + (total / 1024).toFixed(1) + " KB");
  console.log("  " + desglose.join(" · "));
  if (!minificado) {
    console.log("Presupuesto: " + (presupuesto / 1024).toFixed(1) + " KB");
    console.log("terser no instalado: el presupuesto mide el runtime minificado y no se puede evaluar.");
    return;
  }
  console.log("Presupuesto: " + (presupuesto / 1024).toFixed(1) + " KB");
  if (total > presupuesto) {
    console.error("PRESUPUESTO SUPERADO: " + (total - presupuesto) + " bytes por encima.");
    process.exit(1);
  }
  console.log("Dentro del presupuesto.");
})();
