"use strict";
/*! Gobernanza ejecutable (Ola 2): las políticas se aplican en cada escritura. */

const test = require("node:test");
const assert = require("node:assert/strict");
const { LiveWebDoc, PolicyError } = require("../src/core");

function docWith(policies, data) {
  return new LiveWebDoc({
    meta: { policies: policies },
    schema: { collections: {
      v: { key: "id", fields: { id: "number", monto: "number", fecha: "string" } },
      saldo: { key: "id", fields: { id: "number" } },
      privada: { key: "id", fields: { id: "number" } }
    } },
    data: data || { v: [], saldo: [], privada: [] }
  });
}

test("policies(): las políticas se normalizan y se pueden consultar", () => {
  const d = docWith({ v: { required: ["id"], types: { id: "number" } } });
  const p = d.policies();
  assert.deepEqual(p.v.required, ["id"]);
  assert.deepEqual(p.v.types, { id: "number" });
  assert.equal(p.v.readOnly, false);
  assert.equal(p.v.maxRows, null);
  assert.equal(d.policyFor("inexistente"), null);
});

test("required: insert sin campo obligatorio lanza PolicyError", () => {
  const d = docWith({ v: { required: ["id", "monto"] } });
  assert.throws(() => d.insert("v", { id: 1 }), (e) => e instanceof PolicyError && e.code === "required");
  assert.equal(d.collection("v").length, 0);
});

test("types: valida el tipo declarado de cada campo", () => {
  const d = docWith({ v: { types: { id: "number", monto: "number" } } });
  assert.throws(() => d.insert("v", { id: "uno", monto: 10 }), (e) => e.code === "type");
  assert.throws(() => d.insert("v", { id: 1, monto: "diez" }), (e) => e.code === "type");
  d.insert("v", { id: 1, monto: 10 });
  assert.equal(d.collection("v").length, 1);
});

test("unique: rechaza valores duplicados", () => {
  const d = docWith({ v: { unique: ["id"] } });
  d.insert("v", { id: 1 });
  assert.throws(() => d.insert("v", { id: 1 }), (e) => e.code === "unique");
  d.insert("v", { id: 2 });
  assert.equal(d.collection("v").length, 2);
});

test("unique: al actualizar no se choca consigo misma", () => {
  const d = docWith({ v: { unique: ["id"] } });
  d.insert("v", { id: 1, monto: 10 });
  d.update("v", 1, { monto: 20 });
  assert.equal(d.collection("v")[0].monto, 20);
});

test("maxRows: aplica el techo en insert y setData", () => {
  const d = docWith({ v: { maxRows: 2 } });
  d.insert("v", { id: 1 });
  d.insert("v", { id: 2 });
  assert.throws(() => d.insert("v", { id: 3 }), (e) => e.code === "maxRows");
  assert.throws(() => d.setData("v", [{ id: 1 }, { id: 2 }, { id: 3 }]), (e) => e.code === "maxRows");
});

test("readOnly: bloquea todas las escrituras", () => {
  const d = docWith({ saldo: { readOnly: true } }, { saldo: [{ id: 1 }] });
  assert.throws(() => d.insert("saldo", { id: 2 }), (e) => e.code === "readOnly");
  assert.throws(() => d.remove("saldo", 1), (e) => e.code === "readOnly");
  assert.throws(() => d.update("saldo", 1, {}), (e) => e.code === "readOnly");
  assert.throws(() => d.setData("saldo", []), (e) => e.code === "readOnly");
  assert.equal(d.collection("saldo").length, 1);
});

test("immutable: permite insertar pero no modificar ni borrar", () => {
  const d = docWith({ v: { immutable: true } });
  d.insert("v", { id: 1 });
  assert.throws(() => d.update("v", 1, { monto: 2 }), (e) => e.code === "immutable");
  assert.throws(() => d.remove("v", 1), (e) => e.code === "immutable");
  assert.throws(() => d.setData("v", []), (e) => e.code === "immutable");
});

test("retention: purga filas fuera de la ventana al cargar y al setData", () => {
  const vieja = "2020-01-01";
  const reciente = new Date().toISOString().slice(0, 10);
  const d = docWith({ v: { retention: { field: "fecha", maxDays: 365 } } }, { v: [
    { id: 1, fecha: vieja }, { id: 2, fecha: reciente }
  ] });
  assert.deepEqual(d.collection("v").map((r) => r.id), [2]);

  d.setData("v", [{ id: 3, fecha: vieja }, { id: 4, fecha: reciente }]);
  assert.deepEqual(d.collection("v").map((r) => r.id), [4]);
});

test("noExport: la colección no se vuelca en export()", () => {
  const d = docWith({ privada: { noExport: true } }, { privada: [{ id: 1, nota: "secreto" }] });
  const out = d.export();
  assert.equal(out.data.privada, undefined);
  assert.deepEqual(out.excludedFromExport, ["privada"]);
  assert.equal(JSON.stringify(out).includes("secreto"), false);
});

test("validate(): informa de violaciones del conjunto sin lanzar", () => {
  const d = docWith({ v: { required: ["id"], unique: ["id"] } }, { v: [{ id: 1 }, { id: 1 }, {}] });
  const r = d.validate("v");
  assert.equal(r.ok, false);
  assert.ok(r.violations.length >= 2);
  assert.equal(d.validate("inexistente").ok, true);
});

test("checkRow(): valida una fila sin tocar el store", () => {
  const d = docWith({ v: { required: ["id"], types: { monto: "number" } } });
  assert.equal(d.checkRow("v", { id: 1, monto: 5 }).ok, true);
  const bad = d.checkRow("v", { id: 1, monto: "x" });
  assert.equal(bad.ok, false);
  assert.equal(bad.violations[0].field, "monto");
  assert.equal(d.collection("v").length, 0);
});

test("evento: cada violación notifica por onChange con type=policy", () => {
  const d = docWith({ v: { required: ["id"] } });
  const seen = [];
  d.onChange((e) => seen.push(e));
  assert.throws(() => d.insert("v", {}));
  const pol = seen.filter((e) => e.type === "policy");
  assert.equal(pol.length, 1);
  assert.equal(pol[0].code, "required");
  assert.equal(pol[0].collection, "v");
});

test("sin políticas declaradas, todo sigue funcionando", () => {
  const d = new LiveWebDoc({ schema: { collections: { v: { key: "id" } } }, data: { v: [] } });
  d.insert("v", { id: 1 });
  d.update("v", 1, { x: 2 });
  d.remove("v", 1);
  assert.equal(d.collection("v").length, 0);
  assert.deepEqual(d.policies(), {});
});

test("setData aplica la unicidad en toda la colección", () => {
  const d = docWith({ v: { unique: ["id"] } });
  d.setData("v", [{ id: 1 }, { id: 2 }]);
  assert.throws(() => d.setData("v", [{ id: 1 }, { id: 1 }]), (e) => e.code === "unique");
  assert.deepEqual(d.collection("v").map((r) => r.id), [1, 2], "un fallo no debe tocar el store");
});

test("applyState reconstruye las políticas a partir del estado", () => {
  const d = docWith({ v: { maxRows: 5 } });
  d.applyState({ meta: { policies: { v: { readOnly: true } } }, data: { v: [] }, views: [] });
  assert.equal(d.policyFor("v").maxRows, null, "la política antigua ya no aplica");
  assert.equal(d.policyFor("v").readOnly, true);
  assert.throws(() => d.insert("v", { id: 1 }), (e) => e.code === "readOnly");
});

test("applyState sin meta conserva las políticas vigentes", () => {
  const d = docWith({ v: { readOnly: true } }, { v: [{ id: 1 }] });
  d.applyState({ data: { v: [{ id: 2 }] }, views: [] });
  assert.equal(d.policyFor("v").readOnly, true);
  assert.throws(() => d.insert("v", { id: 3 }), (e) => e.code === "readOnly");
});

test("applyState es atómico: una política bloqueante rechaza sin tocar el estado", () => {
  const d = docWith({ v: { unique: ["id"], maxRows: 2 } }, { v: [{ id: 1 }] });
  const antes = d.collection("v").map((r) => r.id);
  assert.throws(() => d.applyState({
    meta: { policies: { v: { unique: ["id"], maxRows: 2 } } },
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [{ id: 1 }, { id: 1 }, { id: 2 }, { id: 3 }] },
    views: []
  }), (e) => e.code === "unique" || e.code === "maxRows");
  assert.deepEqual(d.collection("v").map((r) => r.id), antes, "el estado activo no cambió");
});

test("applyState con atomico:false notifica las violaciones del estado restaurado", () => {
  const d = docWith({ v: { unique: ["id"], maxRows: 2 } }, { v: [{ id: 1 }] });
  const seen = [];
  d.onChange((e) => seen.push(e));
  d.applyState({
    meta: { policies: { v: { unique: ["id"], maxRows: 2 } } },
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [{ id: 1 }, { id: 1 }, { id: 2 }, { id: 3 }] },
    views: []
  }, { atomico: false });
  const codes = seen.filter((e) => e.type === "policy").map((e) => e.code);
  assert.ok(codes.includes("unique"), "unique notificada: " + codes.join(","));
  assert.ok(codes.includes("maxRows"), "maxRows notificada: " + codes.join(","));
});
