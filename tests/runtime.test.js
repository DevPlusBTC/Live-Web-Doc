"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { build } = require("../tools/build-lwd.js");
const { siPocaRam } = require("./ram");

let JSDOM;
try {
  JSDOM = require("jsdom").JSDOM;
} catch (e) {
  console.warn("jsdom no instalado: se omite el test de runtime (npm install para activarlo)");
}

const EXAMPLES = path.join(__dirname, "..", "examples");

// jsdom no tiene CompressionStream, así que los tests de runtime cargan el
// documento en modo legible (json). Los e2e con navegador cubren la forma columnar.
async function loadLWD(name) {
  const input = path.join(EXAMPLES, "src", name + ".json");
  const out = path.join(os.tmpdir(), "lwd-runtime-" + name + ".lwd");
  await build(input, out, true, { json: true });
  const dom = await JSDOM.fromFile(out, {
    runScripts: "dangerously",
    resources: "usable",
    pretendToBeVisual: true
  });
  await new Promise((resolve) => {
    if (dom.window.document.lwd) return resolve();
    dom.window.document.addEventListener("lwd:ready", () => resolve(), { once: true });
    setTimeout(resolve, 2000);
  });
  return dom.window;
}

test("runtime: el informe renderiza KPIs y tablas", { skip: !JSDOM }, async () => {
  const w = await loadLWD("informe");
  const d = w.document;
  assert.ok(d.lwd, "document.lwd existe");
  assert.match(d.querySelector("#kpi-ingresos .lwd-kpi-value").textContent, /14520/);
  assert.ok(d.querySelectorAll("#tabla-region tbody tr").length >= 3, "tabla por región con filas");
  assert.ok(d.querySelectorAll("#tabla-producto tbody tr").length >= 3, "tabla por producto con filas");
});

test("runtime: el informe es reactivo al insertar", { skip: !JSDOM }, async () => {
  const w = await loadLWD("informe");
  const d = w.document;
  const antes = d.querySelector("#kpi-ingresos .lwd-kpi-value").textContent;
  d.getElementById("add").click();
  const despues = d.querySelector("#kpi-ingresos .lwd-kpi-value").textContent;
  assert.notEqual(antes, despues);
  assert.match(despues, /15000/);
  assert.match(d.getElementById("hint").textContent, /reevaluado/);
});

test("runtime: document.lwd.snapshot() existe y respeta noExport (spec §8)", { skip: !JSDOM }, async () => {
  const w = await loadLWD("gobernanza");
  const d = w.document;
  assert.equal(typeof d.lwd.snapshot, "function", "document.lwd.snapshot es un accesorio");
  const snap = d.lwd.snapshot();
  assert.equal(snap.format, "livewebdoc", "snapshot es un volcado de estado (spec §11)");
  assert.ok(Object.prototype.hasOwnProperty.call(snap, "crdt"), "snapshot incluye crdt");
  assert.ok(Object.prototype.hasOwnProperty.call(snap, "nodeId"), "snapshot incluye nodeId");
  const exp = d.lwd.export();
  assert.notEqual(snap.data.privada, undefined, "snapshot sí incluye la colección noExport");
  assert.equal(exp.data.privada, undefined, "export excluye la colección noExport");
  // jsdom crea los arrays en otro realm: `deepEqual` de Node exige el mismo
  // prototipo, así que se compara una copia convertida al realm del test.
  assert.deepEqual(Array.from(exp.excludedFromExport), ["privada"], "export la lista en excludedFromExport");
});

test("runtime: el catálogo filtra con la API query", { skip: !JSDOM }, async () => {
  const w = await loadLWD("catalogo");
  const d = w.document;
  const sel = d.getElementById("cat");
  sel.value = "Software";
  sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  const rows = d.querySelectorAll("#tabla tbody tr");
  assert.equal(rows.length, 4);
  assert.match(d.querySelector("#tabla").textContent, /Alpha/);
});

test("runtime: el documento de procedencia muestra linaje y contrato", { skip: !JSDOM }, async () => {
  const w = await loadLWD("procedencia");
  const d = w.document;
  assert.match(d.getElementById("linaje").textContent, /panel-2026\.csv/);
  assert.match(d.getElementById("policy").textContent, /retention/);
  assert.match(d.getElementById("agent").textContent, /livewebdoc/);
  assert.ok(d.querySelectorAll("#tabla-metricas tbody tr").length >= 5);
});

test("capabilities: el documento declara red y cifrado", { timeout: 120000 }, async (t) => {
  // Chromium necesita un colchón de RAM: sin él no arranca y el test se cuelga
  // hasta el timeout del runner, o el kernel lo mata con SIGKILL.
  if (siPocaRam(t, 400, "Chromium")) return;
  const navegador = require("playwright").chromium;
  const b = await navegador.launch();
  const p = await b.newPage();
  await p.goto("file://" + path.join(__dirname, "..", "examples", "diferido.html"),
    { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => !!document.lwd, null, { timeout: 30000 });
  const cap = await p.evaluate(() => document.lwd.capabilities());
  assert.equal(cap.transporte, true, "src/transport.js cargado");
  assert.equal(cap.cifrado, true, "cifrado disponible");
  await b.close();
});
