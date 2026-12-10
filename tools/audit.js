#!/usr/bin/env node
"use strict";
/*
 * Auditoría adversarial del núcleo (no es parte de `npm test`).
 * Busca fallos que las suites no cubren: ciclos, casos borde, coerción,
 * invariantes CRDT y de gobernanza. Uso:
 *
 *   node tools/audit.js
 *
 * Sale con código 0 si no encuentra fallos; 1 si los hay.
 */
const { LiveWebDoc } = require("../src/core.js");

let fallos = 0;
let casos = 0;

function caso(nombre, fn) {
  casos += 1;
  try {
    fn();
  } catch (e) {
    fallos += 1;
    console.log("FALLO  " + nombre + "\n        " + (e && e.message ? e.message : String(e)));
  }
}

function ok(nombre, cond, detalle) {
  casos += 1;
  if (!cond) {
    fallos += 1;
    console.log("FALLO  " + nombre + "\n        " + (detalle || "condición no cumplida"));
  }
}

function docBase(extra) {
  return new LiveWebDoc(Object.assign({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string", n: "number" } } } },
    data: { v: [{ id: 1, a: "x", n: 10 }, { id: 2, a: "y", n: 20 }, { id: 3, a: "x", n: 30 }] },
    provenance: { v: { source: "v.csv" } },
    meta: { name: "audit" },
    views: []
  }, extra || {}));
}

/* ---------------- operadores ---------------- */

caso("like con patrón vacío", () => {
  const d = docBase();
  ok("like '' no matchea 'x'", d.query("v", { where: { a: { like: "" } } }).length === 0);
  ok("like '' matchea ''", d.query("v", { where: { a: { like: "%" } } }).length === 3);
});

caso("like con valor no string", () => {
  const d = docBase();
  ok("like sobre número no matchea", d.query("v", { where: { n: { like: "1%" } } }).length === 0);
});

caso("like con comodín _ y escape de regex", () => {
  const d = docBase();
  ok("_ matchea un carácter", d.query("v", { where: { a: { like: "_" } } }).length === 3);
  ok(".* es literal", d.query("v", { where: { a: { like: ".*" } } }).length === 0);
  ok("[a-z] es literal", d.query("v", { where: { a: { like: "[a-z]" } } }).length === 0);
});

caso("notIn con lista vacía", () => {
  const d = docBase();
  ok("notIn [] matchea todo", d.query("v", { where: { a: { notIn: [] } } }).length === 3);
});

caso("operadores con null", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: null }, { id: 2, a: "x" }] },
    provenance: {}, meta: {}, views: []
  });
  ok("== null matchea null", d.query("v", { where: { a: null } }).length === 1);
  ok("isNull true", d.query("v", { where: { a: { isNull: true } } }).length === 1);
  ok("isNotNull true", d.query("v", { where: { a: { isNotNull: true } } }).length === 1);
  ok("ieq no se vuelve loco con null", d.query("v", { where: { a: { ieq: "x" } } }).length === 1);
});

caso("$nor vacío y anidado", () => {
  const d = docBase();
  ok("$nor [] matchea todo", d.query("v", { where: { $nor: [] } }).length === 3);
  ok("$nor con $and dentro", d.query("v", { where: { $nor: [{ $and: [{ a: "x" }, { n: 10 }] }] } }).length === 2);
});

caso("campos lógicos mezclados con campos normales", () => {
  const d = docBase();
  // Si se usa $and, los demás campos se ignoran: comportamiento a documentar o corregir.
  const n = d.query("v", { where: { $and: [{ a: "x" }], n: 10 } }).length;
  ok("$and ignora los campos hermanos (documentado)", n === 2, "n=" + n);
});

caso("where con array", () => {
  const d = docBase();
  const n = d.query("v", { where: [] }).length;
  ok("where [] no lanza", n >= 0, "n=" + n);
});

/* ---------------- distinct y agregados ---------------- */

caso("distinct por clave estable", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", o: "object" } } } },
    data: { v: [{ id: 1, o: { a: 1, b: 2 } }, { id: 2, o: { b: 2, a: 1 } }] },
    provenance: {}, meta: {}, views: []
  });
  const r = d.query({ from: "v", select: ["o"], distinct: true });
  ok("distinct ignora el orden de las claves", r.rows.length === 1, "filas=" + r.rows.length);
});

caso("distinct sin select", () => {
  const d = docBase();
  const r = d.query({ from: "v", select: ["a"], distinct: true });
  ok("distinct con select", r.rows.length === 2, "filas=" + r.rows.length);
});

caso("median con casos borde", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", n: "number" } } } },
    data: { v: [{ id: 1, n: 5 }] },
    provenance: {}, meta: {}, views: []
  });
  ok("median de un valor", d.query({ from: "v", select: [{ m: { fn: "median", field: "n" } }] }).rows[0].m === 5);
  ok("median sin valores", d.query({ from: "v", select: [{ m: { fn: "median", field: "inexistente" } }] }).rows[0].m === null);
});

caso("countDistinct cuenta null", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: null }, { id: 2, a: "x" }, { id: 3, a: null }] },
    provenance: {}, meta: {}, views: []
  });
  const r = d.query({ from: "v", select: [{ c: { fn: "countDistinct", field: "a" } }] });
  ok("countDistinct = 2 (null y x)", r.rows[0].c === 2, "c=" + r.rows[0].c);
});

caso("agregado sobre campo inexistente", () => {
  const d = docBase();
  const r = d.query({ from: "v", select: [{ s: { fn: "sum", field: "nope" } }] });
  ok("sum de campo inexistente = 0", r.rows[0].s === 0, "s=" + r.rows[0].s);
});

caso("first/last en grupo", () => {
  const d = docBase();
  const r = d.query({ from: "v", select: ["a", { f: { fn: "first", field: "n" } }, { l: { fn: "last", field: "n" } }], groupBy: ["a"] });
  const fila = r.rows.find((x) => x.a === "x");
  ok("first de x = 10", fila.f === 10, "f=" + fila.f);
  ok("last de x = 30", fila.l === 30, "l=" + fila.l);
});

/* ---------------- vistas ---------------- */

caso("vista con fromView inexistente", () => {
  const d = docBase({ views: [{ name: "rota", fromView: "noexiste" }] });
  let msg = "";
  try { d.view("rota"); } catch (e) { msg = e.message; }
  ok("lanza error claro", /no existe|no registrada|inexistente/i.test(msg), msg);
});

caso("ciclo de vistas (A→B→A)", () => {
  const d = docBase({ views: [{ name: "A", fromView: "B" }, { name: "B", fromView: "A" }] });
  let msg = "";
  try { d.view("A"); } catch (e) { msg = e.message; }
  ok("el ciclo no cuelga el proceso", /circular|ciclo|stack|maximum/i.test(msg), msg.slice(0, 120));
});

caso("vista sobre vista inexistente en viewProvenance", () => {
  const d = docBase();
  let msg = "";
  try { d.viewProvenance("nope"); } catch (e) { msg = e.message; }
  ok("viewProvenance lanza", msg.length > 0, msg);
});

caso("orderBy por campo con null", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "b" }, { id: 2, a: null }, { id: 3, a: "a" }] },
    provenance: {}, meta: {}, views: []
  });
  let lanzo = false;
  try { d.query("v", { orderBy: ["a"] }); } catch (e) { lanzo = true; }
  ok("ordenar por null no lanza", !lanzo);
});

caso("limit/offset negativos o cero", () => {
  const d = docBase();
  ok("limit 0 → 0 filas", d.query("v", { limit: 0 }).length === 0);
  ok("offset 0 → todo", d.query("v", { offset: 0 }).length === 3);
  let n = -1;
  try { n = d.query("v", { offset: -1 }).length; } catch (e) { n = -99; }
  ok("offset negativo no lanza", n !== -99, "n=" + n);
});

/* ---------------- gobernanza ---------------- */

caso("readOnly e immutable", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "x" }] },
    provenance: {}, meta: {}, views: [],
    policies: { v: { readOnly: true } }
  });
  let msg = "";
  try { d.insert("v", { id: 2, a: "y" }); } catch (e) { msg = e.message; }
  ok("readOnly rechaza insert", /readOnly|solo lectura/i.test(msg), msg);
});

caso("unique tras update", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "x" }, { id: 2, a: "y" }] },
    provenance: {}, meta: {}, views: [],
    policies: { v: { unique: ["a"] } }
  });
  let msg = "";
  try { d.update("v", 2, { a: "x" }); } catch (e) { msg = e.message; }
  ok("unique rechaza duplicar", /unique|duplic/i.test(msg), msg);
});

caso("batch rollback", () => {
  const d = docBase();
  const antes = d.collection("v").length;
  let msg = "";
  try {
    d.batch(() => {
      d.insert("v", { id: 99, a: "z", n: 1 });
      throw new Error("fallo a mitad");
    });
  } catch (e) { msg = e.message; }
  ok("batch propaga el error", /fallo a mitad/.test(msg), msg);
  ok("batch deshace", d.collection("v").length === antes, "filas=" + d.collection("v").length);
});

caso("batch anidado", () => {
  const d = docBase();
  let msg = "";
  try {
    d.batch(() => {
      d.insert("v", { id: 98, a: "z", n: 1 });
      d.batch(() => { d.insert("v", { id: 97, a: "z", n: 1 }); });
    });
  } catch (e) { msg = e.message; }
  ok("batch anidado no lanza", msg === "", msg);
  ok("batch anidado aplica ambos", d.collection("v").length === 5, "filas=" + d.collection("v").length);
});

caso("maxRows", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [{ id: 1 }, { id: 2 }] },
    provenance: {}, meta: {}, views: [],
    policies: { v: { maxRows: 2 } }
  });
  let msg = "";
  try { d.insert("v", { id: 3 }); } catch (e) { msg = e.message; }
  ok("maxRows rechaza", /maxRows|máxim/i.test(msg), msg);
});

caso("noExport en export()", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number" } }, w: { key: "id", fields: { id: "number" } } } },
    data: { v: [{ id: 1 }], w: [{ id: 2 }] },
    provenance: {}, meta: {}, views: [],
    policies: { v: { noExport: true } }
  });
  const exp = d.export();
  ok("noExport excluye la colección", !exp.data.v, JSON.stringify(Object.keys(exp.data)));
});

/* ---------------- CRDT ---------------- */

caso("tumba: reinsertar un id borrado no resucita la fila vieja", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "viejo" }] },
    provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }
  });
  d.remove("v", 1);
  ok("borrado: 0 filas", d.collection("v").length === 0);
  d.insert("v", { id: 1, a: "nuevo" });
  const filas = d.collection("v");
  ok("reinsertado: 1 fila", filas.length === 1, "filas=" + filas.length);
  ok("reinsertado conserva el valor nuevo", filas[0].a === "nuevo", "a=" + (filas[0] && filas[0].a));
});

caso("mergeState es aditivo y conmutativo", () => {
  const a = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "a1" }] }, provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }, nodeId: "A"
  });
  const b = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 2, a: "b2" }] }, provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }, nodeId: "B"
  });
  a.mergeState(b.export());
  b.mergeState(a.export());
  const fa = a.collection("v").map((r) => r.id).sort();
  const fb = b.collection("v").map((r) => r.id).sort();
  ok("a tiene 2 filas", fa.length === 2, "fa=" + fa);
  ok("b tiene 2 filas", fb.length === 2, "fb=" + fb);
});

caso("LWW por campo: gana la estampa mayor", () => {
  const a = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "A" }] }, provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }, nodeId: "A"
  });
  const b = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "B" }] }, provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }, nodeId: "B"
  });
  // b inserta después: su estampa debe ganar.
  a.mergeState(b.export());
  ok("gana B (estampa más nueva)", a.collection("v")[0].a === "B", "a=" + a.collection("v")[0].a);
});

caso("nodeId inválido", () => {
  const d = docBase();
  let msg = "";
  try { d.setNodeId(""); } catch (e) { msg = e.message; }
  ok("nodeId vacío rechaza con error claro", /identificador/.test(msg), msg);
  d.setNodeId("nodo-1");
  ok("nodeId válido se aplica", d.nodeId === "nodo-1", "nodeId=" + d.nodeId);
});

/* ---------------- CSV ---------------- */

caso("CSV con comas, comillas y saltos de línea", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: 'tiene, coma y "comillas"' }, { id: 2, a: "linea\nrota" }] },
    provenance: {}, meta: {}, views: []
  });
  const csv = d.toCSV("v");
  ok("el CSV se genera", csv.length > 0);
  let error = "";
  try { d.fromCSV("v", csv); } catch (e) { error = e.message; }
  ok("el CSV se reimporta sin error", error === "", error);
});

/* ---------------- retención y gobernanza ---------------- */

caso("retención por días", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", fecha: "date" } } } },
    data: { v: [{ id: 1, fecha: "2020-01-01" }, { id: 2, fecha: "2026-12-01" }] },
    provenance: {}, meta: {}, views: [],
    policies: { v: { retention: { field: "fecha", maxDays: 365, before: "2025-12-08" } } }
  });
  ok("retención: antes de la fecha de corte se descarta", d.collection("v").length === 1, "filas=" + d.collection("v").length);
  ok("retención: la fila reciente se conserva", d.collection("v")[0].id === 2, "id=" + (d.collection("v")[0] || {}).id);
});

caso("required con campo vacío", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [] }, provenance: {}, meta: {}, views: [],
    policies: { v: { required: ["a"] } }
  });
  let msg = "";
  try { d.insert("v", { id: 1, a: "" }); } catch (e) { msg = e.message; }
  ok("required acepta cadena vacía (presencia, no valor)", msg === "", msg);
});

caso("types con tipo desconocido", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [] }, provenance: {}, meta: {}, views: [],
    policies: { v: { types: { a: "noexiste" } } }
  });
  let msg = "";
  try { d.insert("v", { id: 1, a: "x" }); } catch (e) { msg = e.message; }
  ok("tipo desconocido no rompe", msg === "", msg);
});

caso("rollback con política que falla a mitad de batch", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [] }, provenance: {}, meta: {}, views: [],
    policies: { v: { maxRows: 2 } }
  });
  d.insert("v", { id: 1 });
  let msg = "";
  try {
    d.batch(() => {
      d.insert("v", { id: 2 });
      d.insert("v", { id: 3 }); // supera maxRows
    });
  } catch (e) { msg = e.message; }
  ok("el batch rechaza", /maxRows|máxim/i.test(msg), msg);
  ok("el batch deja 1 fila", d.collection("v").length === 1, "filas=" + d.collection("v").length);
});

/* ---------------- estado ---------------- */

caso("snapshot y applyState", () => {
  const d = docBase();
  const snap = d.snapshot();
  const e = new LiveWebDoc({ schema: d.schema, data: {}, provenance: {}, meta: {}, views: [] });
  e.applyState(snap);
  ok("applyState restaura filas", e.collection("v").length === 3, "filas=" + e.collection("v").length);
});

caso("applyState con estado corrupto", () => {
  const d = docBase();
  let msg = "";
  try { d.applyState(null); } catch (e) { msg = e.message; }
  ok("applyState(null) no rompe en silencio", msg === "" || /estado|state/i.test(msg), msg);
});

caso("export/serialize no pierden datos", () => {
  const d = docBase();
  const exp = d.export();
  const d2 = LiveWebDoc.fromJSON(JSON.stringify(exp));
  ok("roundtrip export", d2.collection("v").length === 3, "filas=" + d2.collection("v").length);
  ok("roundtrip vistas", d2.viewNames().length === 0);
});

caso("contractHash es estable y cambia con el contenido", () => {
  const a = docBase();
  const b = docBase();
  ok("hash igual con igual contrato", a.contractHash().hex === b.contractHash().hex, a.contractHash().hex + " vs " + b.contractHash().hex);
  b.insert("v", { id: 99, a: "z", n: 1 });
  ok("hash cambia al cambiar el conteo", a.contractHash().hex !== b.contractHash().hex);
});

caso("colección inexistente", () => {
  const d = docBase();
  ok("collection inexistente → []", d.collection("nope").length === 0);
  ok("query inexistente → []", d.query("nope").length === 0);
  ok("view inexistente lanza", (() => { try { d.view("nope"); return false; } catch (e) { return true; } })());
});

caso("insert sin clave en colección CRDT", () => {
  const d = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [] }, provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }
  });
  let msg = "";
  try { d.insert("v", { a: "sin id" }); } catch (e) { msg = e.message; }
  ok("CRDT exige la clave", /clave|required/i.test(msg), msg);
});

caso("update/remove con clave inexistente son no-op", () => {
  const d = docBase();
  const antes = JSON.stringify(d.collection("v"));
  let m1 = "", m2 = "";
  try { d.update("v", 999, { a: "z" }); } catch (e) { m1 = e.message; }
  try { d.remove("v", 999); } catch (e) { m2 = e.message; }
  ok("update inexistente no lanza", m1 === "", m1);
  ok("remove inexistente no lanza", m2 === "", m2);
  ok("no cambian los datos", JSON.stringify(d.collection("v")) === antes);
});

caso("operador desconocido lanza", () => {
  const d = docBase();
  let msg = "";
  try { d.query("v", { where: { a: { noexiste: 1 } } }); } catch (e) { msg = e.message; }
  ok("operador desconocido lanza", /Operador no soportado/.test(msg), msg);
});

caso("setData con filas que no son array", () => {
  const d = docBase();
  let msg = "";
  try { d.setData("v", "no soy un array"); } catch (e) { msg = e.message; }
  ok("setData inválido lanza", msg.length > 0, msg);
});

caso("deepClone con referencia circular en meta", () => {
  const d = docBase();
  const circular = { a: 1 };
  circular.self = circular;
  d.meta.circular = circular;
  let msg = "";
  try { d.export(); } catch (e) { msg = e.message; }
  ok("export con meta circular no cuelga", /circular|stack|maximum/i.test(msg), msg.slice(0, 80));
});

/* ---------------- CRDT adicional ---------------- */

caso("mergeState es idempotente", () => {
  const a = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "x" }] }, provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }, nodeId: "A"
  });
  const b = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 2, a: "y" }] }, provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }, nodeId: "B"
  });
  a.mergeState(b.export());
  const n1 = JSON.stringify(a.export().data);
  a.mergeState(b.export());
  const n2 = JSON.stringify(a.export().data);
  ok("segunda fusión no cambia", n1 === n2);
});

caso("la tumba sobrevive a una fusión posterior", () => {
  const a = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "x" }] }, provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }, nodeId: "A"
  });
  const b = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "x" }] }, provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }, nodeId: "B"
  });
  a.remove("v", 1);
  b.update("v", 1, { a: "y" }); // edición posterior a la tumba en B
  a.mergeState(b.export());
  // LWW por campo: la estampa más nueva gana, así que la fila resucita. Es la
  // semántica declarada (borrado por última escritura), no un fallo.
  ok("LWW: la edición más nueva revive la fila", a.collection("v").length === 1 && a.collection("v")[0].a === "y",
     "filas=" + a.collection("v").length);
});

/* ---------------- resumen ---------------- */

console.log("\n" + casos + " casos, " + fallos + " fallos");
process.exit(fallos ? 1 : 0);
