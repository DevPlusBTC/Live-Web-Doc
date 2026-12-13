/*!
 * Carga diferida y descarga parcial.
 *
 * El documento autocontenido no tiene por qué mostrarlo todo de una vez: las
 * filas entran cuando llegan, y las piezas del documento se pueden pedir por
 * rangos (`tools/rangos.js`).
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { build } = require("../tools/build-lwd.js");
const { loadLwd } = require("../tools/lwd-load.js");
const { cargarEnLotes } = require("../tools/diferido.js");
const R = require("../tools/rangos.js");

async function documento(datos) {
  const entrada = path.join(os.tmpdir(), "lwd-dif-in.json");
  const salida = path.join(os.tmpdir(), "lwd-dif.lwd");
  fs.writeFileSync(entrada, JSON.stringify({
    meta: { name: "diferido", title: "Diferido", description: "d" },
    schema: { collections: { v: { key: "id", fields: { id: "number", n: "string" } } } },
    data: { v: datos || [] },
    provenance: {},
    views: [{ name: "w", target: "#w", render: "table", definition: { from: "v", select: ["id", "n"] } }],
    body: "<div id=\"w\"></div>"
  }), "utf8");
  await build(entrada, salida, true);
  return fs.readFileSync(salida, "utf8");
}

test("diferido: un documento sin filas se abre y acepta filas después", async () => {
  const html = await documento([]);
  const { doc } = await loadLwdFrom(html);
  assert.equal(doc.rowCount(), 0, "abre vacío");
  doc.insert("v", { id: 1, n: "a" });
  assert.equal(doc.rowCount(), 1, "las filas entran después");
  assert.equal(doc.view("w").rows.length, 1, "la vista las recoge");
});

test("diferido: cargarEnLotes reparte sin bloquear", async () => {
  const lotes = [];
  await cargarEnLotes(["a", "b"], [[1, "x"], [2, "y"], [3, "z"], [4, "w"]],
    (l) => { lotes.push(l); }, { lote: 2, espera: 5 });
  assert.deepEqual(lotes, [[{ a: 1, b: "x" }, { a: 2, b: "y" }], [{ a: 3, b: "z" }, { a: 4, b: "w" }]]);
});

test("diferido: cargarCSV lee un CSV y lo aplica", async () => {
  const csv = path.join(os.tmpdir(), "lwd-dif.csv");
  fs.writeFileSync(csv, "id,n\n1,a\n2,b\n", "utf8");
  const html = await documento([]);
  const { doc } = await loadLwdFrom(html);
  await require("../tools/diferido.js").cargarCSV(csv, (lote) => doc.insert("v", lote));
  assert.equal(doc.rowCount(), 2, "dos filas del CSV");
});

test("diferido: el CSV pasa por la gobernanza", async () => {
  const csv = path.join(os.tmpdir(), "lwd-dif-gov.csv");
  fs.writeFileSync(csv, "id,n\n1,a\n", "utf8");
  const entrada = path.join(os.tmpdir(), "lwd-dif-gov.json");
  const salida = path.join(os.tmpdir(), "lwd-dif-gov.lwd");
  fs.writeFileSync(entrada, JSON.stringify({
    meta: { name: "gov", title: "G", description: "d", policies: { v: { readOnly: true } } },
    schema: { collections: { v: { key: "id", fields: { id: "number", n: "string" } } } },
    data: { v: [] },
    provenance: {},
    views: [],
    body: ""
  }), "utf8");
  await build(entrada, salida, true);
  const { doc } = await loadLwdFrom(fs.readFileSync(salida, "utf8"));
  await assert.rejects(() => require("../tools/diferido.js").cargarCSV(csv, (lote) => doc.insert("v", lote)),
    /readOnly|sólo lectura|read-only|política/i, "la colección protegida rechaza la carga");
});

test("rangos: el documento lleva el mapa de piezas", async () => {
  const html = await documento([{ id: 1, n: "a" }]);
  const mapa = R.mapaDe(html);
  assert.ok(mapa, "hay mapa");
  const tags = mapa.map((r) => r.tag).sort();
  assert.deepEqual(tags, ["lwd-agent", "lwd-data", "lwd-provenance", "lwd-schema"]);
  mapa.forEach((r) => assert.ok(r.fin > r.inicio && r.bytes > 0, "rango válido " + r.tag));
});

test("rangos: el esqueleto no contiene los datos", async () => {
  const html = await documento([{ id: 1, n: "a" }]);
  const esqueleto = R.esqueleto(html, R.mapaDe(html));
  assert.ok(!/^\s*<lwd-data\b[^>]*>[^<]/m.test(esqueleto), "el esqueleto no lleva datos");
  assert.ok(!/^\s*<lwd-schema\b[^>]*>[^<]/m.test(esqueleto), "ni esquema");
  assert.ok(/<\/body>/.test(esqueleto), "sigue siendo un documento");
});

test("rangos: rehidratar monta el documento al completo", async () => {
  const html = await documento([{ id: 1, n: "a" }]);
  const esqueleto = R.esqueleto(html, R.mapaDe(html));
  const montado = R.montar(esqueleto, {
    "lwd-schema": R.piezaDe(html, "schema"),
    "lwd-data": R.piezaDe(html, "data")
  });
  assert.ok(montado.length > esqueleto.length, "crece al rehidratar");
  const { doc } = await loadLwdFrom(montado);
  assert.equal(doc.rowCount(), 1, "el documento rehidratado funciona");
});

/** Carga un HTML desde memoria: lo escribe a un fichero temporal. */
async function loadLwdFrom(html) {
  const salida = path.join(os.tmpdir(), "lwd-dif-load.lwd");
  fs.writeFileSync(salida, html, "utf8");
  return loadLwd(salida);
}
