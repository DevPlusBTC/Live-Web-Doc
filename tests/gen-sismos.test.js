"use strict";
/* Regresión: la regeneración del caso real en un clon limpio.
 *
 * El caso real debe poder regenerarse desde la fuente (Zenodo) sin la caché
 * local. Ese camino estaba roto dos veces y la CI lo paga:
 *   1. `unzip -p /dev/stdin` con `execFileSync({ input })` falla (pipe no
 *      seekable): hay que extraer de un fichero.
 *   2. El zip lleva un DIRECTORIO RAÍZ con fecha, así que el miembro no es
 *      `CHILE_SEISMICITY_RELOCATED.csv` sino
 *      `<dir>/CHILE_SEISMICITY_RELOCATED.csv`: hay que localizarlo por sufijo.
 * Este test construye un zip con el mismo forma y verifica la extracción.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("child_process");
const { extraerCSVZip } = require("../tools/gen-sismos.js");

/* --- ZIP «store» (sin compresión) en Node puro, para no depender de `zip` --- */
const CRCT = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRCT[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function zipStore(miembros) {
  const partes = [];
  const central = [];
  let offset = 0;
  for (const [nombre, datos] of miembros) {
    const nb = Buffer.from(nombre, "utf8");
    const b = Buffer.from(datos, "utf8");
    const crc = crc32(b);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(b.length, 18);
    local.writeUInt32LE(b.length, 22);
    local.writeUInt16LE(nb.length, 26);
    local.writeUInt16LE(0, 28);
    partes.push(local, nb, b);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0, 8);
    cen.writeUInt16LE(0, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(b.length, 20);
    cen.writeUInt32LE(b.length, 24);
    cen.writeUInt16LE(nb.length, 28);
    cen.writeUInt16LE(0, 30);
    cen.writeUInt16LE(0, 32);
    cen.writeUInt16LE(0, 34);
    cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE(0, 38);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nb);

    offset += local.length + nb.length + b.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(miembros.length, 8);
  eocd.writeUInt16LE(miembros.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...partes, cd, eocd]);
}

test("gen-sismos: extrae el CSV aunque el zip lleve un directorio raíz", () => {
  assert.ok(typeof extraerCSVZip === "function", "extraerCSVZip exportado");
  const csv = "#,year,month\n0,1982,1\n1,1982,2\n";
  const zip = zipStore([["chilean_seismic_catalogue-1982-2020-publication_release/CHILE_SEISMICITY_RELOCATED.csv", csv]]);
  const temporal = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lwd-zip-")), "descarga.zip");
  fs.writeFileSync(temporal, zip);
  const sacado = extraerCSVZip(temporal).toString("utf8");
  assert.equal(sacado, csv, "saca el CSV del miembro anidado");
  fs.rmSync(path.dirname(temporal), { recursive: true, force: true });
});
