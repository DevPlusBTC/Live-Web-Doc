/* Conformidad de las vistas declarativas (spec §5) y el linaje (spec §7). */
"use strict";

function doc() {
  return new window.LiveWebDocCore.LiveWebDoc({
    schema: { collections: { c: { key: "id", fields: { id: "number", region: "string", monto: "number" } } } },
    data: { c: [
      { id: 1, region: "Norte", monto: 120 },
      { id: 2, region: "Sur", monto: 80 },
      { id: 3, region: "Norte", monto: 200 }
    ] },
    views: [
      { name: "por_region", from: "c", groupBy: ["region"], select: ["region", { total: { fn: "sum", field: "monto" } }] },
      { name: "grandes", fromView: "por_region", where: { total: { ">=": 150 } } }
    ]
  });
}

test(function () {
  var d = doc();
  assert_deep_equals(d.viewNames(), ["por_region", "grandes"], "viewNames conserva el orden");
  var r = d.view("por_region");
  assert_deep_equals(r.columns, ["region", "total"], "columns de la vista");
  assert_deep_equals(r.rows, [{ region: "Norte", total: 320 }, { region: "Sur", total: 80 }], "filas de la vista");
}, "view: evaluación de una vista agrupada");

test(function () {
  var d = doc();
  assert_deep_equals(d.view("grandes").rows, [{ region: "Norte", total: 320 }],
    "vista encadenada (fromView) con where");
}, "view: encadenadas con fromView");

test(function () {
  var d = doc();
  var lin = d.viewProvenance("grandes");
  assert_equals(lin.view, "grandes", "linaje: vista actual");
  assert_equals(lin.chain.length, 2, "linaje: dos saltos");
  assert_equals(lin.chain[0].view, "grandes", "linaje: primer eslabón");
  assert_equals(lin.chain[0].from, "por_region", "linaje: origen del primer eslabón");
  assert_equals(lin.chain[1].view, "por_region", "linaje: segundo eslabón");
  assert_equals(lin.chain[1].from, "c", "linaje: origen de datos");
  assert_equals(lin.chain[1].source, null, "sin procedencia declarada");
  assert_equals(typeof lin.computedAt, "string", "computedAt");
  assert_equals(typeof lin.revision, "number", "revision");
}, "view: linaje de varios saltos");

test(function () {
  var d = doc();
  d.provenance = { c: { source: "ventas-2026.csv" } };
  var lin = d.viewProvenance("grandes");
  assert_deep_equals(lin.chain[1].source, { source: "ventas-2026.csv" }, "linaje: procedencia de la colección");
}, "view: linaje con procedencia");

test(function () {
  var d = doc();
  d.registerView({ name: "a", fromView: "b" });
  d.registerView({ name: "b", fromView: "a" });
  assert_throws_js(Error, function () { d.view("a"); }, "vista circular lanzada");
  assert_throws_js(Error, function () { d.viewProvenance("a"); }, "linaje circular lanzado");
}, "view: ciclo detectado");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({
    data: { c: [{ id: 1 }] },
    views: [{ name: "ids", from: "c", select: ["id"] }]
  });
  assert_deep_equals(d.view("ids").rows, [{ id: 1 }], "antes de insertar");
  d.insert("c", { id: 2 });
  assert_deep_equals(d.view("ids").rows, [{ id: 1 }, { id: 2 }], "la vista se reevalúa al insertar");
}, "view: reactividad al insertar");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({
    data: { c: [{ id: 1 }, { id: 2 }] },
    views: [{ name: "anidada", definition: { from: "c", select: ["id"], where: { id: 1 } } }]
  });
  assert_deep_equals(d.view("anidada").rows, [{ id: 1 }], "se admite la forma {name, definition}");
}, "view: forma anidada");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({ data: { c: [{ id: 1 }] } });
  assert_throws_js(Error, function () { d.registerView({ name: "x" }); }, "la vista requiere from o fromView");
  assert_throws_js(Error, function () { d.view("nope"); }, "vista no registrada");
  assert_throws_js(Error, function () { d.registerView({}); }, "la vista requiere name");
}, "view: registros inválidos");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({
    data: { c: [{ id: 1, v: 1 }, { id: 2, v: 2 }] },
    views: [{ name: "pares", from: "c", where: { v: { ">=": 2 } }, select: ["id"] }]
  });
  assert_deep_equals(d.view("pares").rows, [{ id: 2 }], "la vista aplica where");
  d.unregisterView("pares");
  assert_deep_equals(d.viewNames(), [], "unregisterView");
}, "view: unregisterView");
