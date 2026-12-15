"use strict";
/**
 * Diferencial de varint JS↔Python contra el corpus versionado
 * `tests/fixtures/codec-vectores.json.gz`.
 *
 * Definición de referencia (regla de conformidad, no copia del código bajo
 * prueba): como máximo 5 bytes; con el 5.º consumido, el resultado debe ser
 * ≤ 0xFFFFFFFF; truncado o fuera de rango ⇒ error.
 *
 * Uso: node tools/vector-codec.js [--json]
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const codec = require("../src/codec.js");
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");

/* Helper de conformidad: decodifica un varint aislado con el Reader REAL de
 * `src/codec.js`. El módulo no exporta su lector (viaja inline en cada
 * documento y no debe pagar por utilidades de prueba), así que el runner lo
 * recupera de la fuente sin modificarla y lo evalúa en un contexto donde
 * `TextEncoder` existe: mismo bytecode, mismo comportamiento. */
function probarVarint(bytes) {
  const src = readFileSync(join(RAIZ, "src/codec.js"), "utf8");
  const clase = extraerClaseReader(src);
  const r = new clase(new Uint8Array(bytes));
  return r.varint();
}

/** Extrae la región `Reader` (constructor + prototipo) de la fuente y la
 *  evalúa con el mismo contrato de `err`. Sin tocar el runtime: es una
 *  utilidad de verificación, no una API pública. */
function extraerClaseReader(src) {
  const inicio = src.indexOf("function Reader(");
  if (inicio === -1) throw new Error("no se encontró Reader en src/codec.js");
  // La región Reader termina antes de la inferencia de tipos (que usa `DECLARED`).
  const fin = src.indexOf("/* ---------------- Inferencia de tipos", inicio);
  if (fin === -1) throw new Error("no se encontró el fin de la región Reader");
  const codigo = src.slice(inicio, fin);
  const err = (m) => { throw new Error("LWDCodec: " + m); };
  // Se envuelve en un bloque para que `Reader` sea un nombre local y sus
  // asignaciones de prototipo queden dentro del mismo ámbito.
  return new Function("err", "return (function () {\n" + codigo + "\nreturn Reader;\n})();")(err);
}

function main() {
  const vectores = JSON.parse(gunzipSync(readFileSync(join(RAIZ, "tests/fixtures/codec-vectores.json.gz"))).toString("utf8"));
  let mal = 0;
  const ejemplos = [];
  for (const v of vectores) {
    let jsOk = true;
    let jsVal = null;
    try { jsVal = probarVarint(Uint8Array.from(v.bytes)); }
    catch { jsOk = false; }
    const ok = jsOk === v.ok && (!v.ok || jsVal === v.valor);
    if (!ok) {
      mal++;
      if (ejemplos.length < 10) ejemplos.push({ bytes: v.bytes, ref: v, jsOk, jsVal });
    }
  }
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ total: vectores.length, discrepancias: mal, ejemplos }));
  } else {
    console.log(`varint JS↔ref: ${vectores.length - mal}/${vectores.length} conformes`);
    for (const e of ejemplos) {
      console.log("  " + JSON.stringify(e.bytes) + " ref=" + JSON.stringify(e.ref) + " jsOk=" + e.jsOk + " jsVal=" + e.jsVal);
    }
  }
  process.exit(mal ? 1 : 0);
}

main();
