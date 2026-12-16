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
const { extraerCSVZip, parsearPortada } = require("../tools/gen-sismos.js");
const RAIZ = path.join(__dirname, "..");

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

test("gen-sismos: la procedencia de cada colección es la suya (AUD-013 H12)", () => {
  // Antes la fecha de recuperación era la de la caché más reciente de las dos,
  // estampada en ambas: actualizar los vivos cambiaba la fecha del catálogo sin
  // que este se hubiera vuelto a descargar.
  const { fechasDeRecuperacion } = require("../tools/gen-sismos.js");
  assert.equal(typeof fechasDeRecuperacion, "function", "fechasDeRecuperacion exportada");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-prov-"));
  const csv = path.join(dir, "csv.txt");
  const vivos = path.join(dir, "vivos.json");
  const antes = new Date("2020-01-01T00:00:00Z").getTime() / 1000;
  const despues = new Date("2026-01-01T00:00:00Z").getTime() / 1000;
  fs.writeFileSync(csv, "x");
  fs.writeFileSync(vivos, "{}");
  fs.utimesSync(csv, antes, antes);
  fs.utimesSync(vivos, despues, despues);

  const r = fechasDeRecuperacion({ catalogo: csv, vivos });
  assert.equal(r.catalogo, "2020-01-01T00:00:00.000Z", "el catálogo conserva su fecha");
  assert.equal(r.vivos, "2026-01-01T00:00:00.000Z", "los vivos conservan la suya");
  assert.equal(r.hayCache, true);

  // Sin caché: la fecha es la del build y se marca que no hubo recuperación.
  const sin = fechasDeRecuperacion({ catalogo: path.join(dir, "no.csv"), vivos: path.join(dir, "no.json") });
  assert.equal(sin.hayCache, false);
  assert.ok(!Number.isNaN(Date.parse(sin.catalogo)), "aun sin caché es una fecha válida");

  fs.rmSync(dir, { recursive: true, force: true });
});

test("gen-sismos: el parser de la portada contra la respuesta real (AUD-013 H11)", () => {
  // Fixture capturada de https://www.sismologia.cl/ (2026-12-16). Sin ella, un
  // cambio de estructura en la fuente pasaba desapercibido.
  const ruta = path.join(RAIZ, "tests", "fixtures", "csn-portada-real.html");
  if (!fs.existsSync(ruta)) return; // un clon sin la fixture no falla
  const html = fs.readFileSync(ruta, "utf8");
  const avisos = [];
  const filas = parsearPortada(html, { avisos });
  assert.ok(filas.length > 0, "la portada real produce filas");
  assert.ok(filas.length <= 200, "respeta el tope de la colección viva");
  for (const f of filas) {
    assert.equal(typeof f.id, "number");
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(f.fechaLocal), "fecha local con forma: " + f.fechaLocal);
    assert.ok(f.lugar && f.lugar.length > 0, "la plaza se interpreta");
  }
  assert.deepEqual(avisos, [], "la portada real no produce avisos: " + avisos.join(", "));
});

test("gen-sismos: una portada vacía o cambiada no se vuelve datos válidos (AUD-013 H11)", () => {
  const vacia = [];
  assert.deepEqual(parsearPortada("", { avisos: vacia }), [], "vacía: sin filas");
  assert.deepEqual(vacia, [], "vacía: sin aviso (no hay respuesta que interpretar)");

  const cambiada = [];
  const html = "<html><body><table><tr><td>sin enlace de informe</td></tr></table></body></html>";
  assert.deepEqual(parsearPortada(html, { avisos: cambiada }), [], "estructura cambiada: sin filas");
  assert.ok(cambiada.some((a) => /no produjo ninguna fila/.test(a)),
    "el cambio de estructura se registra: " + cambiada.join(", "));

  const rota = [];
  const conCamposAusentes = "<html><body><table><tr>" +
    '<td><a href="/sismicidad/informes/2026/12/1.html">2026-12-09 07:47:00</a><br></td>' +
    "<td></td><td class=\"magnitud\"></td></tr></table></body></html>";
  const filas = parsearPortada(conCamposAusentes, { avisos: rota });
  assert.equal(filas.length, 1, "la fila existe");
  assert.ok(rota.some((a) => /sin magnitud/.test(a)), "el campo ausente se avisa");
  assert.ok(rota.some((a) => /sin lugar/.test(a)), "la plaza ausente se avisa");
});
