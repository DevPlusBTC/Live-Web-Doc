"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { LiveWebDoc, FORMAT, VERSION } = require("../src/core.js");

function sample() {
  return new LiveWebDoc({
    schema: {
      collections: {
        ventas: {
          key: "id",
          fields: { id: "number", region: "string", producto: "string", monto: "number" }
        }
      }
    },
    data: {
      ventas: [
        { id: 1, region: "Norte", producto: "A", monto: 100 },
        { id: 2, region: "Sur", producto: "B", monto: 200 },
        { id: 3, region: "Norte", producto: "A", monto: 50 }
      ]
    },
    provenance: {
      ventas: { source: "ventas.csv", retrievedAt: "2026-12-01T00:00:00Z", query: "select * from ventas" }
    },
    meta: {
      name: "demo-ventas",
      policies: { retention: "1y", redistribution: "Attribution-ShareAlike" },
      agent: { name: "demo-ventas", license: "CC-BY-4.0" }
    },
    views: [
      {
        name: "norte",
        from: "ventas",
        where: { region: "Norte" },
        select: ["id", "producto", "monto"],
        orderBy: [{ field: "monto", dir: "desc" }]
      },
      {
        name: "porRegion",
        from: "ventas",
        select: ["region", { total: { fn: "sum", field: "monto" } }, { n: { fn: "count" } }],
        groupBy: ["region"],
        orderBy: [{ field: "total", dir: "desc" }]
      },
      {
        name: "top",
        fromView: "porRegion",
        select: ["region", "total"],
        limit: 1
      }
    ]
  });
}

test("formato y versión", () => {
  assert.equal(FORMAT, "livewebdoc");
  assert.equal(VERSION, "0.2");
  const doc = sample();
  assert.equal(doc.format, "livewebdoc");
  assert.equal(doc.version, "0.2");
});

test("colecciones y datos", () => {
  const doc = sample();
  assert.deepEqual(doc.collections(), ["ventas"]);
  assert.equal(doc.collection("ventas").length, 3);
});

test("vista con filtro, proyección y orden", () => {
  const doc = sample();
  const v = doc.view("norte");
  assert.deepEqual(v.columns, ["id", "producto", "monto"]);
  assert.deepEqual(v.rows, [
    { id: 1, producto: "A", monto: 100 },
    { id: 3, producto: "A", monto: 50 }
  ]);
});

test("vista agrupada con agregados", () => {
  const doc = sample();
  const v = doc.view("porRegion");
  assert.deepEqual(v.columns, ["region", "total", "n"]);
  assert.deepEqual(v.rows, [
    { region: "Sur", total: 200, n: 1 },
    { region: "Norte", total: 150, n: 2 }
  ]);
});

test("vista sobre otra vista (cadena de dependencias)", () => {
  const doc = sample();
  const v = doc.view("top");
  assert.deepEqual(v.rows, [{ region: "Sur", total: 200 }]);
});

test("reactividad: insertar actualiza la vista", () => {
  const doc = sample();
  assert.equal(doc.view("porRegion").rows.find(r => r.region === "Norte").total, 150);
  doc.insert("ventas", { id: 4, region: "Norte", producto: "B", monto: 300 });
  const v = doc.view("porRegion");
  assert.equal(v.rows.find(r => r.region === "Norte").total, 450);
  assert.equal(v.rows.find(r => r.region === "Norte").n, 3);
});

test("reactividad: actualizar y eliminar", () => {
  const doc = sample();
  doc.update("ventas", 1, { monto: 1000 });
  assert.equal(doc.view("norte").rows[0].monto, 1000);
  doc.remove("ventas", 3);
  assert.equal(doc.view("norte").rows.length, 1);
});

test("early cutoff: un insert que no afecta al filtro no cambia la vista", () => {
  const doc = sample();
  const antes = doc.view("norte");
  doc.insert("ventas", { id: 5, region: "Sur", producto: "C", monto: 999 });
  const despues = doc.view("norte");
  assert.deepEqual(despues, antes);
});

test("lotes: un batch emite un solo cambio", () => {
  const doc = sample();
  let emits = 0;
  doc.onChange(() => { emits++; });
  doc.batch(() => {
    doc.insert("ventas", { id: 6, region: "Norte", producto: "A", monto: 10 });
    doc.insert("ventas", { id: 7, region: "Norte", producto: "A", monto: 20 });
    doc.update("ventas", 2, { monto: 250 });
  });
  assert.equal(emits, 1);
});

test("linaje: procedencia de la colección", () => {
  const doc = sample();
  const p = doc.provenanceFor("ventas");
  assert.equal(p.source, "ventas.csv");
  assert.equal(p.query, "select * from ventas");
});

test("linaje: cadena de vista con procedencia", () => {
  const doc = sample();
  const p = doc.viewProvenance("top");
  assert.equal(p.view, "top");
  assert.equal(p.chain.length, 2);
  assert.equal(p.chain[0].from, "porRegion");
  assert.equal(p.chain[1].from, "ventas");
  assert.equal(p.chain[1].source.source, "ventas.csv");
});

test("operadores de consulta", () => {
  const doc = sample();
  const q = doc.query("ventas", { where: { monto: { ">=": 100 }, region: { in: ["Norte", "Sur"] } }, orderBy: ["monto"] });
  assert.deepEqual(q.map(r => r.id), [1, 2]);
  const q2 = doc.query("ventas", { where: { producto: { startsWith: "A" } } });
  assert.equal(q2.length, 2);
  const q3 = doc.query("ventas", { where: { monto: { between: [60, 250] } } });
  assert.equal(q3.length, 2);
});

test("export/serialize", () => {
  const doc = sample();
  const out = doc.export();
  assert.equal(out.format, "livewebdoc");
  assert.equal(out.views.length, 3);
  const round = LiveWebDoc.fromJSON(JSON.parse(doc.serialize()));
  assert.equal(round.view("porRegion").rows.length, 2);
});

test("lotes: concurrentes y anidados emiten una sola vez", async () => {
  const doc = new LiveWebDoc({ schema: { collections: { v: { key: "id" } } }, data: { v: [] } });
  let emits = 0;
  doc.onChange(() => { emits++; });
  await Promise.all([
    doc.batch(() => Promise.resolve().then(() => { doc.insert("v", { id: 1 }); })),
    doc.batch(() => Promise.resolve().then(() => { doc.insert("v", { id: 2 }); }))
  ]);
  assert.equal(doc.rowCount(), 2);
  assert.equal(emits, 1, "dos lotes concurrentes deben emitir una sola vez");

  const doc2 = new LiveWebDoc({ schema: { collections: { v: { key: "id" } } }, data: { v: [] } });
  doc2.batch(() => { doc2.batch(() => { doc2.insert("v", { id: 1 }); }); doc2.insert("v", { id: 2 }); });
  assert.equal(doc2.rowCount(), 2);
});

test("lotes: rollback también en el camino asíncrono", async () => {
  const doc = new LiveWebDoc({
    meta: { policies: { v: { required: ["id"] } } },
    schema: { collections: { v: { key: "id" } } },
    data: { v: [] }
  });
  await doc.batch(() => Promise.resolve().then(() => { doc.insert("v", { id: 1 }); }));
  assert.equal(doc.rowCount(), 1);

  await assert.rejects(
    () => doc.batch(() => Promise.resolve().then(() => {
      doc.insert("v", { id: 2 });
      throw new Error("fallo");
    })),
    /fallo/
  );
  assert.equal(doc.rowCount(), 1, "solo debe quedar la fila del primer lote");
});

test("lotes: onCollectionChange es transaccional (una notificación por lote)", () => {
  // Antes, cada operación intermedia notificaba: un lote de dos inserciones
  // producía dos avisos y el rollback avisaba por cada paso deshecho.
  const doc = sample();
  const avisos = [];
  doc.onCollectionChange((p) => avisos.push(p));
  doc.batch(() => {
    doc.insert("ventas", { id: 6, region: "Norte", producto: "A", monto: 10 });
    doc.insert("ventas", { id: 7, region: "Norte", producto: "A", monto: 20 });
  });
  assert.equal(avisos.length, 1, "el commit notifica una sola vez");
  assert.deepEqual(avisos[0].collections, ["ventas"]);

  const rollback = [];
  doc.onCollectionChange((p) => rollback.push(p));
  assert.throws(() => doc.batch(() => {
    doc.insert("ventas", { id: 8, region: "Norte", producto: "A", monto: 30 });
    doc.remove("ventas", 1);
    throw new Error("fallo");
  }), /fallo/);
  assert.deepEqual(doc.collection("ventas").map((f) => f.id), [1, 2, 3, 6, 7],
    "el rollback deja los datos como estaban");
  assert.equal(rollback.length, 1, "el rollback también notifica una sola vez");
  assert.deepEqual(rollback[0].collections, ["ventas"]);
});

test("sin prototype pollution: una clave __proto__ en los datos no toca el prototipo", () => {
  const doc = new LiveWebDoc({ schema: { collections: { v: { key: "id" } } }, data: { v: [] } });
  const fila = JSON.parse('{"id":1,"__proto__":{"contaminado":true}}');
  doc.insert("v", fila);
  assert.equal(Object.prototype.contaminado, undefined, "Object.prototype limpio tras insert");
  assert.equal({}.contaminado, undefined, "los objetos nuevos no heredan la clave");

  const guardada = doc.collection("v")[0];
  assert.equal(Object.prototype.hasOwnProperty.call(guardada, "__proto__"), true, "la clave se guarda como propia");

  doc.update("v", 1, JSON.parse('{"__proto__":{"otro":1}}'));
  assert.equal(Object.prototype.otro, undefined, "Object.prototype limpio tras update");
  assert.equal({}.otro, undefined);
  const actualizada = doc.collection("v")[0];
  assert.equal(Object.prototype.hasOwnProperty.call(actualizada, "__proto__"), true, "tras update la clave sigue siendo propia");

  doc.setData("v", [JSON.parse('{"id":2,"__proto__":{"mas":1}}')]);
  assert.equal(Object.prototype.mas, undefined, "Object.prototype limpio tras setData");
  const reemplazada = doc.collection("v")[0];
  assert.equal(Object.prototype.hasOwnProperty.call(reemplazada, "__proto__"), true, "tras setData la clave sigue siendo propia");
});

test("query acepta la forma (name, opts) y la forma de objeto de las vistas", () => {
  const doc = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", region: "string", monto: "number" } } } },
    data: { v: [{ id: 1, region: "N", monto: 10 }, { id: 2, region: "S", monto: 20 }, { id: 3, region: "N", monto: 30 }] },
    provenance: {},
    views: [],
    meta: {}
  });
  // Forma histórica: devuelve un array de filas.
  const filas = doc.query("v", { where: { region: "N" }, select: ["id"] });
  assert.deepEqual(filas, [{ id: 1 }, { id: 3 }]);
  // Forma de objeto (la de las vistas y la skill): devuelve { columns, rows }.
  const agg = doc.query({ from: "v", select: [{ n: { fn: "count" } }, { s: { fn: "sum", field: "monto" } }] });
  assert.deepEqual(agg.rows, [{ n: 3, s: 60 }]);
  assert.deepEqual(agg.columns, ["n", "s"]);
  const grp = doc.query({ from: "v", select: ["region", { s: { fn: "sum", field: "monto" } }], groupBy: ["region"], orderBy: [{ field: "s", dir: "desc" }] });
  assert.deepEqual(grp.rows, [{ region: "N", s: 40 }, { region: "S", s: 20 }]);
  // Sin agregados, la forma de objeto también proyecta.
  const proy = doc.query({ from: "v", select: ["id"], limit: 2 });
  assert.deepEqual(proy.rows, [{ id: 1 }, { id: 2 }]);
});

/* ------------------------------------------------------------------ *
 *  Ola 5 — semántica: operadores, distinct, agregados y linaje
 * ------------------------------------------------------------------ */

function ventasConsultas() {
  return [
    { id: 1, region: "Norte", producto: "Alpha", monto: 100 },
    { id: 2, region: "Sur", producto: "Beta", monto: 200 },
    { id: 3, region: "Norte", producto: "Gamma", monto: 300 },
    { id: 4, region: "Este", producto: "Alpha", monto: 400 },
    { id: 5, region: "Sur", producto: "Alpha", monto: 420 },
    { id: 6, region: "Este", producto: "Beta", monto: 460 },
    { id: 7, region: "Norte", producto: "Beta", monto: 470 },
    { id: 8, region: null, producto: "Alpha", monto: 520 },
    { id: 9, region: "Sur", producto: "Beta", monto: 600 },
    { id: 10, region: "Sur", producto: "Alpha", monto: 700 },
    { id: 11, region: "Norte", producto: "Alpha", monto: 800 },
    { id: 12, region: null, producto: "Gamma", monto: 900 }
  ];
}

function docConsultas() {
  return new LiveWebDoc({
    schema: { collections: { ventas: { key: "id", fields: { id: "number", region: "string", producto: "string", monto: "number" } } } },
    data: { ventas: ventasConsultas() },
    provenance: { ventas: { source: "ventas-2026.csv", retrievedAt: "2026-12-01T00:00:00Z" } },
    meta: { name: "consultas" },
    views: [
      { name: "por_region", from: "ventas", select: ["region", { total: { fn: "sum", field: "monto" } }], groupBy: ["region"] },
      { name: "grandes", fromView: "por_region", where: { total: { ">": 1000 } } },
      { name: "top", fromView: "grandes", select: ["region", "total"], orderBy: [{ field: "total", dir: "desc" }], limit: 3 }
    ]
  });
}

test("Ola 5: operadores like, notIn, isNull, isNotNull, ieq y $nor", () => {
  const doc = docConsultas();
  const ids = (where) => doc.query("ventas", { where, select: ["id"] }).map((r) => r.id);
  assert.deepEqual(ids({ region: { like: "N%" } }), [1, 3, 7, 11], "like N%");
  assert.deepEqual(ids({ region: { like: "N_rte" } }), [1, 3, 7, 11], "like con _");
  assert.deepEqual(ids({ region: { notIn: ["Norte"] } }), [2, 4, 5, 6, 8, 9, 10, 12], "notIn");
  assert.deepEqual(ids({ region: { isNull: true } }), [8, 12], "isNull true");
  assert.deepEqual(ids({ region: { isNull: false } }), [1, 2, 3, 4, 5, 6, 7, 9, 10, 11], "isNull false");
  assert.deepEqual(ids({ region: { isNotNull: true } }), [1, 2, 3, 4, 5, 6, 7, 9, 10, 11], "isNotNull");
  assert.deepEqual(ids({ region: { ieq: "norte" } }), [1, 3, 7, 11], "ieq insensible a mayúsculas");
  assert.deepEqual(ids({ $nor: [{ region: "Sur" }, { producto: "Gamma" }] }), [1, 4, 6, 7, 8, 11], "$nor");
});

test("Ola 5: like no evalúa el patrón como expresión regular", () => {
  const doc = docConsultas();
  // ".*" es literal en LIKE: no debe matchear todo.
  assert.deepEqual(doc.query("ventas", { where: { region: { like: ".*" } } }), [], ".* literal");
  // Un metacarácter de regex escapado tampoco matchea una región real.
  assert.deepEqual(doc.query("ventas", { where: { region: { like: "N.rte" } } }), [], "el punto es literal");
  assert.equal(doc.query("ventas", { where: { region: { like: "N_rte" } } }).length, 4, "el guion bajo sí es comodín");
});

test("Ola 5: distinct tras la proyección, en vistas y en query", () => {
  const doc = docConsultas();
  const regiones = doc.query({ from: "ventas", select: ["region"], distinct: true }).rows.map((r) => r.region);
  assert.deepEqual(regiones, ["Norte", "Sur", "Este", null], "distinct por proyección");
  const regiones2 = doc.query("ventas", { select: ["region"], distinct: true }).map((r) => r.region);
  assert.deepEqual(regiones2, ["Norte", "Sur", "Este", null], "distinct en la forma (name, opts)");
  assert.equal(doc.query({ from: "ventas", select: ["region"] }).rows.length, 12, "sin distinct no deduplica");
});

test("Ola 5: countDistinct y median, global y por grupo", () => {
  const doc = docConsultas();
  const g = doc.query({ from: "ventas", select: [{ c: { fn: "countDistinct", field: "region" } }, { m: { fn: "median", field: "monto" } }] });
  assert.deepEqual(g.rows, [{ c: 4, m: 465 }], "countDistinct y median globales");
  const por = doc.query({
    from: "ventas",
    select: ["region", { c: { fn: "countDistinct", field: "producto" } }, { m: { fn: "median", field: "monto" } }],
    groupBy: ["region"],
    orderBy: [{ field: "region", dir: "asc" }]
  });
  const filas = {};
  por.rows.forEach((r) => { filas[String(r.region)] = r; });
  assert.equal(filas.Norte.c, 3, "Norte tiene 3 productos distintos");
  assert.equal(filas.Norte.m, 385, "mediana de Norte");
  assert.equal(filas.Sur.m, 510, "mediana de Sur");
});

test("Ola 5: vistas encadenadas con linaje de tres saltos", () => {
  const doc = docConsultas();
  const linaje = doc.viewProvenance("top");
  assert.deepEqual(linaje.chain.map((c) => c.view), ["top", "grandes", "por_region"], "cadena de vistas");
  assert.equal(linaje.chain[linaje.chain.length - 1].source.source, "ventas-2026.csv", "fuente final");
  assert.equal(doc.view("top").rows.length, 3, "top devuelve 3 filas");
});

test("Ola 5: la vista derivada se reevalúa al insertar en el origen", () => {
  const doc = docConsultas();
  const antes = doc.view("top").rows.length;
  doc.insert("ventas", { id: 13, region: "Norte", producto: "Alpha", monto: 1000 });
  const despues = doc.view("top").rows.length;
  assert.equal(antes, 3, "3 filas antes");
  assert.equal(despues, 3, "la vista se reevalúa (Norte ya estaba en el top)");
  const linaje = doc.viewProvenance("top");
  assert.equal(linaje.revision > 0, true, "la revisión avanzó");
});

/* ------------------------------------------------------------------ *
 *  Regresiones de la auditoría adversarial
 * ------------------------------------------------------------------ */

test("regresión: las vistas circulares lanzan un error claro", () => {
  const doc = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [{ id: 1 }] },
    provenance: {}, meta: {},
    views: [{ name: "A", fromView: "B" }, { name: "B", fromView: "A" }]
  });
  assert.throws(() => doc.view("A"), /circular/i);
  assert.throws(() => doc.viewProvenance("A"), /circular/i);
});

test("regresión: setData con un no-array no vacía la colección en silencio", () => {
  const doc = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [{ id: 1 }] }, provenance: {}, meta: {}, views: []
  });
  assert.throws(() => doc.setData("v", "no soy un array"), /se esperaba un array/i);
  assert.equal(doc.collection("v").length, 1, "los datos siguen intactos");
  doc.setData("v", null);
  assert.equal(doc.collection("v").length, 0, "null sí vacía (intencionado)");
});

test("regresión: limit 0 y offset 0 son valores válidos", () => {
  const doc = docConsultas();
  assert.equal(doc.query("ventas", { limit: 0 }).length, 0, "limit 0 → ninguna fila");
  assert.equal(doc.query("ventas", { offset: 0 }).length, 12, "offset 0 → todas");
  assert.equal(doc.query({ from: "ventas", limit: 0 }).rows.length, 0);
  assert.equal(doc.query({ from: "ventas", offset: 0 }).rows.length, 12);
  assert.equal(doc.query("ventas", { limit: -1 }).length, 0, "limit negativo → ninguna");
});

test("regresión: fromCSV entiende saltos de línea en campos entrecomillados", () => {
  const doc = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [] }, provenance: {}, meta: {}, views: []
  });
  const csv = "id,a\n1,\"línea uno\nlínea dos\"\n2,\"con, coma\"";
  doc.fromCSV("v", csv);
  assert.equal(doc.collection("v").length, 2, "dos filas");
  assert.equal(doc.collection("v")[0].a, "línea uno\nlínea dos", "salto de línea preservado");
  assert.equal(doc.collection("v")[1].a, "con, coma", "coma preservada");
});

test("regresión: roundtrip CSV de un campo con salto de línea", () => {
  const doc = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [{ id: 1, a: "una\ndos" }] }, provenance: {}, meta: {}, views: []
  });
  const csv = doc.toCSV("v");
  const otro = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: [] }, provenance: {}, meta: {}, views: []
  });
  otro.fromCSV("v", csv);
  assert.equal(otro.collection("v")[0].a, "una\ndos", "el valor sobrevive al viaje");
});

test("versionado: un documento con versión mayor que el runtime se rechaza", () => {
  assert.throws(
    () => new LiveWebDoc({ version: "0.3", schema: { collections: {} }, data: {}, provenance: {}, meta: {}, views: [] }),
    /versión|version/i
  );
});

test("versionado: la versión llega al contrato y a capabilities", () => {
  const doc = docConsultas();
  assert.equal(doc.agentContract().version, "0.2");
});

test("insert: un lote de filas pasa una sola vez por la gobernanza", () => {
  const d = new LiveWebDoc({
    meta: { name: "lote" },
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [] },
    provenance: {}
  });
  d.insert("v", [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.deepEqual(d.collection("v").map((r) => r.id), [1, 2, 3], "las tres entran");
  assert.equal(d.rowCount(), 3);
  // Un lote que viola la política no deja las filas válidas a medias.
  const protegido = new LiveWebDoc({
    meta: { name: "protegido" },
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [] },
    provenance: {},
    policies: { v: { maxRows: 4 } }
  });
  protegido.insert("v", [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.throws(() => protegido.insert("v", [{ id: 4 }, { id: 5 }]), /maxRows/, "el lote entero se descarta");
  assert.equal(protegido.rowCount(), 3, "ninguna fila del lote se escribió");
});
