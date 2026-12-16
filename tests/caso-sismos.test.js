"use strict";
/* Caso de uso real: catálogo sísmico del CSN.
 *
 * No es una demo sintética: verifica los números del documento contra el CSV
 * original (recuenta independiente), la procedencia declarada, la gobernanza
 * aplicada y la medición honesta de peso (columnar+gzip frente a JSON).
 *
 * El CSV vive en `datasets/csn/` (caché de `tools/gen-sismos.js`). Si no está,
 * los tests de recuenta se saltan y se avisa: el documento sigue verificándose
 * contra los valores de referencia publicados por la fuente.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { loadLwd } = require("../tools/lwd-load.js");
const LWDCodec = require("../src/codec.js");

const RAIZ = path.join(__dirname, "..");
const LWD = path.join(RAIZ, "examples", "sismos.lwd");
const CSV = path.join(RAIZ, "datasets", "csn", "CHILE_SEISMICITY_RELOCATED.csv");

// Valores de referencia, verificados por el autor contra la fuente y el paper:
// el sismo de Maule (27F) fue el 2010-02-27 a las 06:34:08 UTC con magnitud
// 8,8 Mw; el catálogo cubre 1982 a mediados de 2020 con 118.004 eventos.
const REF = {
  filas: 118004,
  magnitudMaxima: 8.8,
  sinMagnitud: 8694,
  inicio: "1982-01-08",
  maule: { fecha: "2010-02-27", hora: "06:34", magnitud: 8.8, lat: -36.260371, lon: -73.194144 }
};

let cargado = null;
async function cargar() {
  if (!cargado) cargado = await loadLwd(LWD);
  return cargado;
}

test("caso real: el documento existe y es autocontenido en columnar+gzip", async () => {
  assert.ok(fs.existsSync(LWD), "examples/sismos.lwd existe");
  const html = fs.readFileSync(LWD, "utf8");
  assert.ok(html.includes('<meta name="livewebdoc" content="0.2">'), "meta 0.2");
  const { parsed } = await cargar();
  assert.equal(parsed.dataFormat, "columnar", "formato columnar");
  assert.equal(parsed.dataEncoding, "gzip", "compresión gzip");
  // Los datos no viajan como texto: el bloque no contiene ni los campos ni
  // los valores del catálogo.
  assert.ok(!/macrozona/.test(parsed.rawData), "el payload no es texto legible");
  // La copia .html para apertura local es el mismo documento.
  const copia = LWD.replace(/\.lwd$/, ".html");
  assert.ok(fs.existsSync(copia), "existe la copia .html");
  assert.equal(fs.readFileSync(copia, "utf8"), html, "la copia .html es idéntica");
});

test("caso real: los números del catálogo son los de la fuente", async () => {
  const { doc } = await cargar();
  const filas = doc.collection("catalogo");
  assert.equal(filas.length, REF.filas, "número de eventos");
  assert.equal(doc.view("kpi_total").rows[0].total, REF.filas, "KPI total");
  assert.equal(doc.view("kpi_maxima").rows[0].max, REF.magnitudMaxima, "magnitud máxima");
  assert.equal(doc.view("kpi_sin_medida").rows[0].total, REF.sinMagnitud, "sin magnitud");

  const maule = doc.query("catalogo", {
    where: { magnitud: { ">=": 8.8 } }, orderBy: [{ field: "fecha", dir: "asc" }]
  })[0];
  assert.ok(maule, "el evento de magnitud 8,8 existe");
  assert.equal(maule.fecha, REF.maule.fecha, "fecha del 27F");
  assert.equal(maule.hora, REF.maule.hora, "hora del 27F (UTC)");
  assert.equal(maule.lat, REF.maule.lat, "latitud del 27F");
  assert.equal(maule.lon, REF.maule.lon, "longitud del 27F");

  // Agregados por macrozona: deben sumar el total.
  const zonas = doc.view("por_macrozona").rows;
  assert.equal(zonas.reduce((a, z) => a + z.n, 0), REF.filas, "las macrozonas suman el total");
});

test("caso real: recuenta independiente contra el CSV original", { skip: !fs.existsSync(CSV) && "no está la caché datasets/csn/" }, async () => {
  const { doc } = await cargar();
  const lineas = fs.readFileSync(CSV, "utf8").split(/\r?\n/).slice(1).filter(Boolean);
  assert.equal(lineas.length, REF.filas, "el CSV tiene las mismas filas");

  let sinMagnitud = 0;
  let maxima = -Infinity;
  let primeraFecha = null;
  const porAnio = new Map();
  for (const l of lineas) {
    const p = l.split(",");
    const mag = p[11] === "" ? null : Number(p[11]);
    if (mag == null) sinMagnitud++; else if (mag > maxima) maxima = mag;
    const anio = Number(p[1]);
    porAnio.set(anio, (porAnio.get(anio) || 0) + 1);
    const fecha = new Date(Date.UTC(Number(p[1]), Number(p[2]) - 1, Number(p[3]))).toISOString().slice(0, 10);
    if (primeraFecha === null || fecha < primeraFecha) primeraFecha = fecha;
  }
  assert.equal(sinMagnitud, REF.sinMagnitud, "sin magnitud (recuenta)");
  assert.equal(maxima, REF.magnitudMaxima, "magnitud máxima (recuenta)");
  assert.equal(primeraFecha, REF.inicio, "primera fecha (recuenta)");

  // La vista por año debe coincidir con el recuenta.
  const vistaAnio = doc.view("por_anio").rows;
  assert.equal(vistaAnio.length, porAnio.size, "años distintos");
  for (const f of vistaAnio) {
    assert.equal(f.n, porAnio.get(f.anio), "año " + f.anio);
  }
});

test("caso real: la procedencia es verificable y declarada", async () => {
  const { doc, parsed } = await cargar();
  const p = doc.provenanceFor("catalogo");
  assert.equal(p.doi, "10.5281/zenodo.13146436", "DOI del dataset");
  assert.equal(p.license, "CC-BY-4.0", "licencia");
  assert.equal(p.timezone, "UTC", "zona horaria del catálogo");
  assert.ok(/10\.1785\/0220240047/.test(p.citation), "cita el artículo");
  assert.ok(/piso/.test(p.limitacion), "declara la limitación de las réplicas");
  // La colección viva declara su fuente y su zona horaria distinta.
  const v = doc.provenanceFor("vivos");
  assert.match(v.source, /sismologia\.cl/, "fuente viva");
  assert.equal(v.timezone, "local (Chile)", "la fuente viva es hora local");
  // El meta del documento es 0.2.
  assert.equal(parsed.version, "0.2");
});

test("caso real: la gobernanza se aplica", async () => {
  const { doc } = await cargar();
  assert.equal(doc.policyFor("catalogo").readOnly, true, "el catálogo es de solo lectura");
  assert.equal(doc.policyFor("catalogo").unique[0], "id", "unicidad por id");
  assert.equal(doc.policyFor("vivos").crdt, true, "la colección viva es CRDT");
  assert.equal(doc.policyFor("vivos").maxRows, 200, "tope de la colección viva");
  assert.deepEqual(doc.validate("catalogo").ok, true, "el catálogo es conforme");

  assert.throws(() => doc.insert("catalogo", { id: 999999 }), /política|readOnly|PolicyError/i,
    "readOnly bloquea insert");
  // Los vivos sí admiten escritura (CRDT).
  doc.insert("vivos", { id: 1, fechaLocal: "2026-12-09", horaLocal: "07:47:00",
    lugar: "prueba", profundidadKm: 10, magnitud: 2.0 });
  doc.remove("vivos", 1);
});

test("caso real: la vista encadenada y la source viva", async () => {
  const { doc } = await cargar();
  // `mayores_por_zona` se apoya en `mayores`, no en la colección.
  const enc = doc.viewProvenance("mayores_por_zona");
  // `viewProvenance` resuelve la cadena: el primer eslabón apunta a la vista
  // de la que depende y el último a la colección de origen.
  assert.equal(enc.chain[0].from, "mayores", "la vista encadenada declara su origen");
  assert.equal(enc.chain[1].from, "catalogo", "y la colección de origen");
  assert.ok(enc.chain[1].source && enc.chain[1].source.doi, "con la procedencia de la fuente");
  const zona = doc.view("mayores_por_zona").rows;
  assert.ok(zona.length >= 1, "la vista encadenada da resultado");
  assert.equal(zona.reduce((a, z) => a + z.n, 0), doc.view("mayores").rows.length,
    "la vista encadenada agrega sobre `mayores`");

  // La colección viva trae datos reales parseados de la portada.
  const vivos = doc.collection("vivos");
  assert.ok(vivos.length > 0, "la colección viva no está vacía");
  assert.ok(vivos.every((f) => f.lugar && f.lugar.length > 0), "la plaza se parseó (no vacía)");
  assert.ok(vivos.every((f) => typeof f.magnitud === "number"), "la magnitud es numérica");
});

test("caso real: los valores del CSV vienen limpios", async () => {
  const { doc } = await cargar();
  const tipos = new Set(doc.collection("catalogo").map((f) => f.tipo));
  for (const t of tipos) {
    assert.equal(t, t.trim(), "el tipo de magnitud no lleva espacios: " + JSON.stringify(t));
  }
  // El CSV real tiene "W " con espacio final: si no se recortara, estaría aquí.
  assert.ok(!tipos.has("W "), "el tipo 'W' está recortado");
});

test("caso real: medición honesta de peso (columnar frente a JSON)", async () => {
  // El caso real es también la evidencia de dónde gana el formato y dónde no.
  const { doc } = await cargar();
  const data = { catalogo: doc.collection("catalogo") };
  const schema = doc.schema;
  const columnar = await LWDCodec.pack(data, { gzip: true, schema });
  const jsonCrudo = JSON.stringify(data);
  const jsonGzip = zlib.gzipSync(Buffer.from(jsonCrudo)).toString("base64");

  // El columnar+gzip debe ser claramente menor que el JSON crudo.
  assert.ok(columnar.length < jsonCrudo.length / 4,
    "columnar+gzip es < 25 % del JSON crudo (" +
    (columnar.length / 1024).toFixed(0) + " KB vs " + (jsonCrudo.length / 1024 / 1024).toFixed(1) + " MB)");
  // Y no debe ser peor que el JSON comprimido para un conjunto tan grande.
  assert.ok(columnar.length <= jsonGzip.length * 1.05,
    "columnar+gzip no es peor que JSON+gzip en el catálogo completo (" +
    (columnar.length / 1024).toFixed(0) + " KB vs " + (jsonGzip.length / 1024).toFixed(0) + " KB)");

  // En cambio, para un subconjunto pequeño el formato empata: esa es la
  // limitación declarada, y se verifica con el subconjunto real.
  const pequeno = { catalogo: doc.collection("catalogo").filter((f) => f.magnitud != null && f.magnitud >= 5) };
  const colP = await LWDCodec.pack(pequeno, { gzip: true, schema });
  const jgP = zlib.gzipSync(Buffer.from(JSON.stringify(pequeno))).toString("base64");
  assert.ok(Math.abs(colP.length - jgP.length) / jgP.length < 0.10,
    "en subconjuntos pequeños columnar y JSON+gzip quedan dentro del 10 % (" +
    (colP.length / 1024).toFixed(0) + " KB vs " + (jgP.length / 1024).toFixed(0) + " KB)");
});

test("caso real: el documento se carga y rinde en un tiempo razonable", async () => {
  const t0 = Date.now();
  const { doc } = await cargar();
  const carga = Date.now() - t0;
  assert.ok(carga < 5000, "la carga decodifica en menos de 5 s (" + carga + " ms)");
  const t1 = Date.now();
  doc.view("por_anio");
  doc.view("por_macrozona");
  doc.view("mayores");
  const vistas = Date.now() - t1;
  assert.ok(vistas < 2000, "las vistas agregadas se calculan en menos de 2 s (" + vistas + " ms)");
});

test("caso real: la fecha de recuperación es determinista (no la del build)", { skip: !fs.existsSync(CSV) && "no está la caché datasets/csn/" }, async () => {
  // Hallazgo de la auditoría: `retrievedAt` era `new Date()`, así que
  // reconstruir cambiaba el .lwd byte a byte y la procedencia mentía. Debe ser
  // la fecha de la caché, no la del momento de compilar.
  // (En un clon limpio no hay caché: se omite, igual que el recuenta.)
  // AUD-013 (H12): cada colección informa de **su** caché. Antes se tomaba la
  // más reciente de las dos y se la estampaba a ambas, de modo que actualizar
  // los vivos cambiaba la fecha del catálogo sin re-descargarlo.
  const { doc } = await cargar();
  const vividos = path.join(RAIZ, "datasets", "csn", "vivos.json");
  const deCache = (p) => fs.existsSync(p) ? new Date(fs.statSync(p).mtimeMs).toISOString() : null;
  assert.equal(doc.provenanceFor("catalogo").retrievedAt, deCache(CSV),
    "el catálogo informa de la fecha de su propia caché");
  assert.equal(doc.provenanceFor("vivos").retrievedAt, deCache(vividos),
    "los vivos informan de la fecha de su propia caché");
  assert.notEqual(doc.provenanceFor("catalogo").retrievedAt, doc.provenanceFor("vivos").retrievedAt,
    "no son la misma fecha: cada fuente tiene la suya");
  // AUD-014 (H17): la procedencia individual incluye si se recuperó y la huella.
  assert.equal(doc.provenanceFor("catalogo").recovered, true);
  assert.equal(doc.provenanceFor("vivos").recovered, true);
  assert.match(doc.provenanceFor("catalogo").sha256, /^[0-9a-f]{64}$/,
    "la huella del catálogo viaja en el documento");
});
