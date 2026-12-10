/* Conformidad de la exportación y del intercambio tabular (spec §8 y §11). */
"use strict";

function doc() {
  return new window.LiveWebDocCore.LiveWebDoc({
    version: "0.2",
    meta: { policies: { c: { noExport: true } } },
    schema: { collections: { c: { key: "id", fields: { id: "number", n: "string" } } } },
    data: { c: [{ id: 1, n: "a" }, { id: 2, n: "b" }] },
    provenance: { c: { source: "x.csv" } }
  });
}

test(function () {
  var exp = doc().export();
  assert_equals(exp.format, "livewebdoc", "format");
  assert_equals(exp.version, "0.2", "version");
  assert_not_equals(exp.schema, undefined, "schema");
  assert_not_equals(exp.data, undefined, "data");
  assert_equals(exp.data.c, undefined, "noExport excluye la colección");
  assert_deep_equals(exp.excludedFromExport, ["c"], "excludedFromExport");
  assert_not_equals(exp.meta, undefined, "meta");
  assert_equals(exp.meta.policies.c.noExport, true, "la política viaja en meta");
  assert_equals(exp.nodeId != null, true, "export incluye nodeId");
  assert_not_equals(exp.crdt, undefined, "export incluye crdt");
}, "export: forma completa y exclusión");

test(function () {
  var d = doc();
  var snap = d.snapshot();
  assert_not_equals(snap.data.c, undefined, "snapshot no aplica noExport");
  assert_equals(snap.excludedFromExport, undefined, "snapshot no marca exclusiones");
}, "export: snapshot sí incluye noExport");

test(function () {
  var d = doc();
  var s = d.serialize();
  assert_equals(typeof s, "string", "serialize devuelve una cadena");
  var deVuelta = JSON.parse(s);
  assert_equals(deVuelta.version, "0.2", "serialize es JSON válido");
  assert_equals(deVuelta.data.c, undefined, "serialize respeta noExport");
  assert_deep_equals(deVuelta.excludedFromExport, ["c"], "serialize marca la exclusión");
  // Recargar una exportación que excluye colecciones es legítimo: el documento
  // resultante es más pequeño, no inválido.
  var deVuelta2 = new window.LiveWebDocCore.LiveWebDoc(JSON.parse(s));
  assert_equals(deVuelta2.collection("c").length, 0, "la colección excluida queda vacía");
}, "export: serialize");

test(function () {
  var d = doc();
  assert_equals(d.toCSV("c"), "id,n\n1,a\n2,b", "toCSV con cabecera");
  var d2 = new window.LiveWebDocCore.LiveWebDoc({
    schema: { collections: { c: { key: "id", fields: { id: "number" } } } },
    data: { c: [] }
  });
  d2.fromCSV("c", "id\n1\n2\n");
  assert_deep_equals(d2.collection("c").map(function (f) { return f.id; }), [1, 2], "fromCSV numérico");
  var d3 = new window.LiveWebDocCore.LiveWebDoc({
    schema: { collections: { c: { key: "id", fields: { id: "number", n: "string" } } } },
    data: { c: [] }
  });
  d3.fromCSV("c", "id,n\n1,a\n2,b\n");
  assert_deep_equals(d3.collection("c").map(function (f) { return f.n; }), ["a", "b"], "fromCSV textual");
}, "export: CSV");

test(function () {
  var d = doc();
  var todos = d.exportCSV();
  assert_equals(typeof todos.c, "string", "exportCSV devuelve un mapa por colección");
  assert_equals(todos.c, "id,n\n1,a\n2,b", "exportCSV con el mismo formato que toCSV");
}, "export: exportCSV");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({ data: { c: [{ id: 1 }, { id: 2 }] } });
  var d2 = window.LiveWebDocCore.LiveWebDoc.fromJSON(JSON.stringify(d.export()));
  assert_deep_equals(d2.collection("c").map(function (f) { return f.id; }), [1, 2], "roundtrip de la exportación");
}, "export: roundtrip");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({
    schema: { collections: { c: { key: "id", fields: { id: "number" } } } },
    data: { c: [] }
  });
  assert_throws_js(Error, function () { d.fromCSV("c", "id\na\n"); }, "fromCSV con un número inválido lanza");
}, "export: fromCSV valida los tipos");
