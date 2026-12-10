"use strict";
/*! Persistencia local (Ola 2b) e intercambio CSV. */

const test = require("node:test");
const assert = require("node:assert/strict");
const { LiveWebDoc } = require("../src/core");
const persist = require("../src/persist");

function doc() {
  return LiveWebDoc.fromJSON({
    meta: { name: "test-persistencia" },
    schema: { collections: { ventas: { key: "id", fields: {
      id: "integer", fecha: "date", region: "string", units: "integer", monto: "number"
    } } } },
    data: { ventas: [
      { id: 1, fecha: "2026-01-15", region: "Norte", units: 10, monto: 1200 },
      { id: 2, fecha: "2026-01-22", region: "Sur", units: 5, monto: 750.5 }
    ] },
    provenance: {},
    views: [{ name: "v", from: "ventas", select: ["id"], target: "#v", render: "table" }]
  });
}

test("backend: memoria cuando no hay IndexedDB (Node)", () => {
  assert.equal(persist.backend(), "memory");
  assert.equal(persist.isPersistent(), false);
});

test("saveState/loadState: roundtrip completo del documento", async () => {
  const d = doc();
  const r = await d.saveState();
  assert.equal(r.rows, 2);
  assert.equal(r.id, "test-persistencia");

  const d2 = doc();
  d2.insert("ventas", { id: 3, fecha: "2026-02-01", region: "Centro", units: 1, monto: 100 });
  assert.equal(d2.rowCount(), 3);
  const loaded = await d2.loadState();
  assert.ok(loaded, "debió restaurar");
  assert.equal(d2.rowCount(), 2, "el estado restaurado manda");
  assert.deepEqual(d2.collection("ventas"), d.collection("ventas"));
  assert.deepEqual(d2.viewNames(), ["v"], "las vistas se restauran");
});

test("hasState/clearState", async () => {
  const d = doc();
  await d.clearState();
  assert.equal(await d.hasState(), false);
  await d.saveState();
  assert.equal(await d.hasState(), true);
  await d.clearState();
  assert.equal(await d.hasState(), false);
});

test("loadState sin estado devuelve null", async () => {
  const d = doc();
  d.meta.name = "sin-estado-" + Date.now();
  assert.equal(await d.loadState(), null);
});

test("applyState: meta, schema, datos y vistas", () => {
  const d = doc();
  d.applyState({
    meta: { name: "otro" },
    schema: { collections: { t: { key: "id", fields: { id: "integer" } } } },
    data: { t: [{ id: 7 }] },
    provenance: {},
    views: [{ name: "w", from: "t", select: ["id"] }]
  });
  assert.equal(d.meta.name, "otro");
  assert.equal(d.rowCount(), 1);
  assert.deepEqual(d.viewNames(), ["w"]);
  assert.equal(d.view("w").rows[0].id, 7);
});

test("toCSV: cabecera del esquema y valores", () => {
  const d = doc();
  const csv = d.toCSV("ventas");
  const lines = csv.split("\n");
  assert.equal(lines[0], "id,fecha,region,units,monto");
  assert.equal(lines.length, 3);
  assert.ok(lines[2].includes("750.5"), "el decimal se conserva");
});

test("fromCSV: aplica los tipos del esquema", () => {
  const d = doc();
  const csv = "id,fecha,region,units,monto\n10,2026-03-01,Norte,3,99.5\n";
  d.fromCSV("ventas", csv);
  const row = d.collection("ventas")[0];
  assert.equal(row.id, 10);
  assert.equal(row.units, 3);
  assert.equal(row.monto, 99.5);
  assert.equal(typeof row.id, "number", "coerción a número");
});

test("CSV: escape de comas y comillas, ida y vuelta", () => {
  const d = new LiveWebDoc({
    schema: { collections: { t: { key: "id", fields: { id: "integer", txt: "string", n: "number", b: "boolean" } } } },
    data: { t: [] }
  });
  d.insert("t", { id: 1, txt: 'hola, "mundo"', n: 1.5, b: true });
  d.insert("t", { id: 2, txt: "simple", n: 2, b: false });
  const csv = d.toCSV("t");
  assert.ok(csv.includes('"hola, ""mundo"""'), "escape correcto");
  const d2 = new LiveWebDoc({ schema: d.schema, data: { t: [] } });
  d2.fromCSV("t", csv);
  assert.deepEqual(d2.collection("t"), d.collection("t"));
});

test("exportCSV: todas las colecciones", () => {
  const d = doc();
  const all = d.exportCSV();
  assert.ok(all.ventas.includes("id,fecha"));
});

test("batch transaccional: rollback si una política falla a mitad", () => {
  const d = new LiveWebDoc({
    meta: { policies: { v: { required: ["id"] } } },
    schema: { collections: { v: { key: "id" } } },
    data: { v: [] }
  });
  assert.throws(() => {
    d.batch(() => {
      d.insert("v", { id: 1 });
      d.insert("v", {}); // viola la política
    });
  }, /required/);
  assert.equal(d.rowCount(), 0, "el lote debe deshacer la inserción previa");
});

test("saveState conserva las colecciones noExport (no es exportar)", async () => {
  const id = "prueba-noexport-" + Date.now();
  await persist.remove(id);
  const d = new LiveWebDoc({
    meta: { name: id, policies: { priv: { noExport: true } } },
    schema: { collections: { priv: { key: "id" }, pub: { key: "id" } } },
    data: { priv: [{ id: 1, nota: "secreto" }], pub: [{ id: 2 }] }
  });
  assert.equal(d.export().data.priv, undefined, "export() sí lo excluye");
  await d.saveState();
  const d2 = new LiveWebDoc({ meta: { name: id }, schema: { collections: {} }, data: {} });
  await d2.loadState();
  assert.deepEqual(d2.data.priv, [{ id: 1, nota: "secreto" }], "la persistencia no debe perderla");
  await persist.remove(id);
});

test("fromCSV: un número inválido lanza en vez de propagar NaN", () => {
  const d = new LiveWebDoc({
    schema: { collections: { t: { key: "id", fields: { id: "integer", n: "number" } } } },
    data: { t: [] }
  });
  assert.throws(() => d.fromCSV("t", "id,n\n1,abc\n"), /no es un número/);
  assert.equal(d.rowCount(), 0, "no debe aplicar datos corruptos");
});

test("fromCSV: una celda vacía en un campo numérico es null", () => {
  const d = new LiveWebDoc({
    schema: { collections: { t: { key: "id", fields: { id: "integer", n: "number" } } } },
    data: { t: [] }
  });
  d.fromCSV("t", "id,n\n1,\n");
  assert.equal(d.collection("t")[0].n, null);
});
