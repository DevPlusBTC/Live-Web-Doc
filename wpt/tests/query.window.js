/* Conformidad de las consultas (spec-v0.md §4). */
"use strict";

function filas() {
  return [
    { id: 1, region: "Norte", monto: 120, activo: true },
    { id: 2, region: "Sur", monto: 80, activo: false },
    { id: 3, region: "Norte", monto: 200, activo: true },
    { id: 4, region: null, monto: 50, activo: true },
    { id: 5, region: "Centro", monto: 150, activo: false }
  ];
}

function doc() {
  return new window.LiveWebDocCore.LiveWebDoc({
    schema: { collections: { c: { key: "id", fields: { id: "number", region: "string", monto: "number", activo: "boolean" } } } },
    data: { c: filas() }
  });
}

function ids(filas) { return filas.map(function (f) { return f.id; }); }

test(function () {
  var d = doc();
  assert_deep_equals(ids(d.query("c", {})), [1, 2, 3, 4, 5], "todas las filas");
  assert_equals(d.query("c", { where: { id: 1 } }).length, 1, "valor primitivo ≡ ==");
  assert_equals(d.query("c", { where: {} }).length, 5, "where vacío no filtra");
}, "query: forma colección + opciones");

test(function () {
  var d = doc();
  assert_deep_equals(ids(d.query("c", { where: { monto: { ">": 100 } } })), [1, 3, 5], ">");
  assert_deep_equals(ids(d.query("c", { where: { monto: { ">=": 120 } } })), [1, 3, 5], ">=");
  assert_deep_equals(ids(d.query("c", { where: { monto: { "<": 100 } } })), [2, 4], "<");
  assert_deep_equals(ids(d.query("c", { where: { monto: { "<=": 80 } } })), [2, 4], "<=");
  assert_deep_equals(ids(d.query("c", { where: { id: { "!=": 1 } } })), [2, 3, 4, 5], "!=");
  assert_deep_equals(ids(d.query("c", { where: { monto: { between: [80, 150] } } })), [1, 2, 5], "between inclusivo");
}, "query: operadores de comparación y between");

test(function () {
  var d = doc();
  assert_deep_equals(ids(d.query("c", { where: { region: { in: ["Norte", "Sur"] } } })), [1, 2, 3], "in");
  assert_deep_equals(ids(d.query("c", { where: { region: { notIn: ["Norte"] } } })), [2, 4, 5], "notIn");
  assert_deep_equals(ids(d.query("c", { where: { region: { like: "N_rte" } } })), [1, 3], "like: _ es un carácter");
  assert_deep_equals(ids(d.query("c", { where: { region: { like: "N%" } } })), [1, 3], "like: % es secuencia");
  assert_equals(d.query("c", { where: { region: { like: ".*" } } }).length, 0,
    "like: el patrón nunca se evalúa como expresión regular");
  assert_deep_equals(ids(d.query("c", { where: { region: { ieq: "norte" } } })), [1, 3], "ieq insensible a mayúsculas");
  assert_deep_equals(ids(d.query("c", { where: { region: { startsWith: "N" } } })), [1, 3], "startsWith");
  assert_deep_equals(ids(d.query("c", { where: { region: { endsWith: "te" } } })), [1, 3], "endsWith");
  assert_deep_equals(ids(d.query("c", { where: { region: { contains: "ur" } } })), [2], "contains");
}, "query: operadores de texto y like");

test(function () {
  var d = doc();
  assert_deep_equals(ids(d.query("c", { where: { region: { isNull: true } } })), [4], "isNull");
  assert_deep_equals(ids(d.query("c", { where: { region: { isNotNull: true } } })), [1, 2, 3, 5], "isNotNull");
  assert_deep_equals(ids(d.query("c", { where: { region: { isNull: false } } })), [1, 2, 3, 5], "isNull:false ≡ isNotNull");
}, "query: nulidad");

test(function () {
  var d = doc();
  assert_deep_equals(ids(d.query("c", { where: { $and: [{ region: "Norte" }, { monto: { ">": 120 } }] } })), [3], "$and");
  assert_deep_equals(ids(d.query("c", { where: { $or: [{ region: "Sur" }, { monto: 200 }] } })), [2, 3], "$or");
  assert_deep_equals(ids(d.query("c", { where: { $nor: [{ region: "Sur" }] } })), [1, 3, 4, 5], "$nor conserva el orden de inserción");
  assert_deep_equals(ids(d.query("c", { where: { $not: { region: "Sur" } } })), [1, 3, 4, 5], "$not conserva el orden de inserción");
}, "query: operadores lógicos");

test(function () {
  var d = doc();
  assert_deep_equals(ids(d.query("c", { orderBy: ["monto"] })), [4, 2, 1, 5, 3], "orderBy asc");
  assert_deep_equals(ids(d.query("c", { orderBy: [{ field: "monto", dir: "desc" }] })), [3, 5, 1, 2, 4], "orderBy desc");
  assert_deep_equals(ids(d.query("c", { orderBy: ["region"] })), [5, 1, 3, 2, 4], "los nulos van al final también en asc");
  assert_deep_equals(ids(d.query("c", { orderBy: [{ field: "region", dir: "desc" }] })), [2, 1, 3, 5, 4], "los nulos van al final también en desc");
}, "query: orderBy y nulidad");

test(function () {
  var d = doc();
  assert_deep_equals(ids(d.query("c", { offset: 2, limit: 2 })), [3, 4], "offset y limit");
  assert_deep_equals(ids(d.query("c", { offset: 0, limit: 0 })), [], "limit 0 es válido");
  assert_equals(d.query("c", { offset: 99 }).length, 0, "offset fuera de rango");
}, "query: offset y limit");

test(function () {
  var d = doc();
  var r = d.query("c", { select: ["region", "monto"], limit: 2 });
  assert_deep_equals(r, [{ region: "Norte", monto: 120 }, { region: "Sur", monto: 80 }], "proyección por campos");
  var r2 = d.query("c", { select: ["region"], distinct: true, orderBy: ["region"] });
  assert_deep_equals(r2, [{ region: "Centro" }, { region: "Norte" }, { region: "Sur" }, { region: null }],
    "distinct tras la proyección");
}, "query: select y distinct");

test(function () {
  var d = doc();
  assert_throws_js(Error, function () { d.query("c", { where: { monto: { "~": 1 } } }); }, "operador desconocido");
}, "query: operador desconocido lanza");
