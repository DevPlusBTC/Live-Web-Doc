#!/usr/bin/env node
/**
 * Descarga y verifica el harness **real** de web-platform-tests.
 *
 * El harness (`resources/testharness.js` de `w3c/web-platform-tests`) no se
 * versiona: se descarga bajo demanda y se comprueba su huella SHA-256. Así el
 * repositorio y el paquete npm no contienen código de terceros (el harness es
 * BSD-3-Clause, no MIT) y, a la vez, la verificación contra él es
 * reproducible: si WPT publica una versión nueva, la descarga deja de coincidir
 * con la huella registrada y el fallo es explícito en lugar de silencioso.
 *
 *   node tools/wpt-harness.js            # verifica si está descargado
 *   node tools/wpt-harness.js --fetch    # descarga (o re-descarga) y verifica
 *   node tools/wpt-harness.js --json     # veredicto en JSON
 *
 * `tools/run-wpt.js --upstream` invoca `descargar()` cuando el archivo no está
 * presente, así que correr la suite contra el harness real no requiere ningún
 * paso manual.
 *
 * @author LiveWebDoc
 * @license MIT
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const RAIZ = path.join(__dirname, "..");
const URL = "https://raw.githubusercontent.com/web-platform-tests/wpt/master/resources/testharness.js";
/* Huella del archivo descargado el 2026-12-12. Si WPT actualiza el harness,
 * actualizar esta huella **después** de comprobar que el shim estricto sigue
 * acordando con él (`node tools/wpt-diferencial.js`). */
const SHA256 = "7a108d7cfa98ac413ddb38f82fd509fb2037dfcc25ccf466567520cbb6bdf1fa";
const RUTA = path.join(RAIZ, "wpt", "upstream", "testharness.js");

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function existe() {
  return fs.existsSync(RUTA);
}

/** Veredicto de la copia local, sin descargar. */
function verificar() {
  if (!existe()) return { ok: false, motivo: "ausente", ruta: RUTA };
  const hex = sha256(fs.readFileSync(RUTA));
  if (hex !== SHA256) {
    return { ok: false, motivo: "huella distinta", hex: hex, esperado: SHA256, ruta: RUTA };
  }
  return { ok: true, hex: hex, bytes: fs.statSync(RUTA).size, ruta: RUTA };
}

/**
 * Descarga el harness y lo escribe sólo si la huella coincide.
 * @returns {Promise<{hex: string, bytes: number}>}
 */
async function descargar() {
  fs.mkdirSync(path.dirname(RUTA), { recursive: true });
  let res;
  try {
    res = await fetch(URL);
  } catch (e) {
    throw new Error("no se pudo descargar el harness de WPT: " + e.message);
  }
  if (!res.ok) throw new Error("HTTP " + res.status + " al descargar " + URL);
  const buf = Buffer.from(await res.arrayBuffer());
  const hex = sha256(buf);
  if (hex !== SHA256) {
    throw new Error(
      "el harness descargado no coincide con la huella registrada.\n" +
      "  descargado: " + hex + "\n" +
      "  esperado:   " + SHA256 + "\n" +
      "  WPT publicó una versión nueva. Actualiza SHA256 en tools/wpt-harness.js\n" +
      "  sólo después de comprobar que el shim estricto sigue acordando con ella:\n" +
      "    node tools/wpt-harness.js --fetch   # o con la huella nueva ya fijada\n" +
      "    node tools/wpt-diferencial.js");
  }
  const tmp = RUTA + ".tmp";
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, RUTA);
  return { hex: hex, bytes: buf.length };
}

module.exports = { URL: URL, SHA256: SHA256, RUTA: RUTA, sha256: sha256, existe: existe,
                   verificar: verificar, descargar: descargar };

if (require.main === module) {
  const args = process.argv.slice(2);
  const comoJson = args.includes("--json");
  const forzar = args.includes("--fetch") || args.includes("--forzar");

  (async function () {
    if (forzar) {
      try {
        const r = await descargar();
        if (comoJson) console.log(JSON.stringify({ ok: true, accion: "descargado", ...r }));
        else console.log("harness de WPT descargado y verificado (" + r.bytes + " bytes, sha256 " + r.hex + ")");
        return;
      } catch (e) {
        if (comoJson) console.log(JSON.stringify({ ok: false, error: e.message }));
        else console.error("error: " + e.message);
        process.exit(1);
      }
    }
    const v = verificar();
    if (comoJson) { console.log(JSON.stringify(v)); return; }
    if (v.ok) console.log("harness de WPT verificado (" + v.bytes + " bytes, sha256 " + v.hex + ")");
    else if (v.motivo === "ausente") {
      console.log("harness de WPT no descargado. Ejecuta: node tools/wpt-harness.js --fetch");
    } else {
      console.error("harness de WPT " + v.motivo + ": " + v.hex);
      process.exit(1);
    }
  })();
}
