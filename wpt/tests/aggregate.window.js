/* Conformidad de la agregación y la forma de objeto de `query` (spec §4.2). */
"use strict";

function filas() {
  return [
    { id: 1, region: "Norte", monto: 120 },
    { id: 2, region: "Sur", monto: 80 },
    { id: 3, region: "Norte", monto: 200 },
    { id: 4, region: null, monto: 50 },
    { id: 5, region: "Centro", monto: 150 }
  ];
}

function doc() {
  return new window.LiveWebDocCore.LiveWebDoc({
    schema: { collections: { c: { key: "id", fields: { id: "number", region: "string", monto: "number" } } } },
    data: { c: filas() }
  });
}

test(function () {
  var r = doc().query({ from: "c", select: [
    { suma: { fn: "sum", field: "monto" } },
    { n: { fn: "count" } },
    { media: { fn: "avg", field: "monto" } },
    { minimo: { fn: "min", field: "monto" } },
    { maximo: { fn: "max", field: "monto" } },
    { primero: { fn: "first", field: "monto" } },
    { ultimo: { fn: "last", field: "monto" } },
    { distintos: { fn: "countDistinct", field: "region" } },
    { mediana: { fn: "median", field: "monto" } }
  ] });
  assert_deep_equals(r.columns, ["suma", "n", "media", "minimo", "maximo", "primero", "ultimo", "distintos", "mediana"],
    "la forma de objeto devuelve columns");
  var f = r.rows[0];
  assert_equals(f.suma, 600, "sum");
  assert_equals(f.n, 5, "count");
  assert_equals(f.media, 120, "avg");
  assert_equals(f.minimo, 50, "min");
  assert_equals(f.maximo, 200, "max");
  assert_equals(f.primero, 120, "first");
  assert_equals(f.ultimo, 150, "last");
  assert_equals(f.distintos, 4, "countDistinct cuenta null como valor");
  assert_equals(f.mediana, 120, "median con cantidad impar");
}, "agregados sobre una colección");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({ data: { c: [{ v: 1 }, { v: 2 }, { v: 3 }, { v: 4 }] } });
  var f = d.query({ from: "c", select: [{ m: { fn: "median", field: "v" } }] }).rows[0];
  assert_equals(f.m, 2.5, "median con cantidad par promedia los dos centrales");
}, "median par");

test(function () {
  var r = doc().query({
    from: "c", groupBy: ["region"],
    select: ["region", { n: { fn: "count" } }, { suma: { fn: "sum", field: "monto" } }],
    orderBy: ["region"]
  });
  assert_deep_equals(r.rows.map(function (x) { return [x.region, x.n, x.suma]; }),
    [["Centro", 1, 150], ["Norte", 2, 320], ["Sur", 1, 80], [null, 1, 50]],
    "groupBy con agregados y orderBy");
}, "groupBy");

test(function () {
  assert_throws_js(Error, function () {
    doc().query({ from: "c", groupBy: ["region"], select: ["monto"] });
  }, "un campo fuera de groupBy en una vista agrupada lanza");
}, "groupBy exige los campos en la lista");

test(function () {
  assert_throws_js(Error, function () {
    doc().query({ from: "c", select: [{ x: { fn: "noexiste", field: "monto" } }] });
  }, "agregación desconocida lanza");
}, "agregación desconocida");

test(function () {
  var d = doc();
  var r = d.query({ from: "c", select: [{ s: { fn: "sum", field: "monto" } }], where: { region: "Norte" } });
  assert_equals(r.rows[0].s, 320, "el agregado respeta el where");
  var r2 = d.query({ from: "c", select: [{ s: { fn: "sum", field: "monto" } }], limit: 2 });
  assert_equals(r2.rows[0].s, 600, "el agregado se calcula sobre todas las filas; limit no recorta grupos");
}, "orden de operaciones en la forma de objeto");
