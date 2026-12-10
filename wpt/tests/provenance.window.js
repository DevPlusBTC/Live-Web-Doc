/* Conformidad del linaje (spec §7). */
"use strict";

function doc() {
  return new window.LiveWebDocCore.LiveWebDoc({
    schema: { collections: { c: { key: "id", fields: { id: "number", v: "number" } } } },
    data: { c: [{ id: 1, v: 10 }, { id: 2, v: 20 }] },
    provenance: { c: { source: "mediciones.csv", capturedAt: "2026-01-02", creator: "ana", license: "CC-BY-4.0" } },
    views: [{ name: "doble", from: "c", select: ["id", "v"] }]
  });
}

test(function () {
  var d = doc();
  var p = d.provenanceFor("c");
  assert_equals(p.source, "mediciones.csv", "source");
  assert_equals(p.capturedAt, "2026-01-02", "capturedAt");
  assert_equals(p.creator, "ana", "creator");
  assert_equals(p.license, "CC-BY-4.0", "license");
}, "provenance: campos");

test(function () {
  var d = doc();
  var lin = d.viewProvenance("doble");
  assert_equals(lin.view, "doble", "vista");
  assert_equals(lin.chain.length, 1, "un solo eslabón");
  assert_equals(lin.chain[0].from, "c", "origen");
  assert_equals(lin.chain[0].source.source, "mediciones.csv", "procedencia propagada");
}, "provenance: propagación al linaje");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({ data: { c: [{ id: 1 }] } });
  assert_equals(d.provenanceFor("c"), null, "sin procedencia");
  assert_throws_js(Error, function () { d.viewProvenance("nope"); }, "vista inexistente");
}, "provenance: sin procedencia");

test(function () {
  var d = doc();
  var exp = d.export();
  assert_deep_equals(exp.provenance, d.provenance, "la exportación conserva la procedencia");
  var c = d.agentContract();
  assert_deep_equals(c.provenance, d.provenance, "el contrato de agente la incluye");
}, "provenance: export y contrato");
