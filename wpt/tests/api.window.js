/* Conformidad de la superficie del núcleo (spec §8) y de las escrituras reactivas. */
"use strict";

function doc() {
  return new window.LiveWebDocCore.LiveWebDoc({
    schema: { collections: { c: { key: "id", fields: { id: "number", v: "number" } } } },
    data: { c: [{ id: 1, v: 1 }, { id: 2, v: 2 }] }
  });
}

test(function () {
  var d = doc();
  var metodos = ["collections", "collection", "view", "query", "setData", "insert", "update",
    "remove", "export", "serialize", "viewNames", "provenanceFor", "viewProvenance", "agentContract",
    "contractHash", "contractFingerprint", "batch", "rowCount", "snapshot", "toCSV", "fromCSV",
    "exportCSV", "policies", "policyFor", "checkRow", "validate", "mergeState", "mergedWith",
    "setNodeId", "onCollectionChange", "onChange", "registerView", "unregisterView", "saveState",
    "loadState", "hasState", "clearState", "applyState"];
  metodos.forEach(function (m) {
    assert_equals(typeof d[m], "function", "LiveWebDoc.prototype." + m);
  });
  assert_equals(d.format, "livewebdoc", "doc.format");
  assert_equals(d.version, "0.2", "doc.version");
}, "api: superficie del núcleo");

test(function () {
  var d = doc();
  assert_deep_equals(d.collections(), ["c"], "collections()");
  assert_deep_equals(d.collection("c").map(function (f) { return f.id; }), [1, 2], "collection()");
  assert_equals(d.collection("nope").length, 0, "colección inexistente = array vacío");
  assert_equals(d.rowCount(), 2, "rowCount()");
}, "api: acceso a los datos");

test(function () {
  var d = doc();
  var log = [];
  d.onCollectionChange(function (cambio) { log.push(cambio); });
  d.insert("c", { id: 3, v: 3 });
  d.update("c", 1, { v: 11 });
  d.remove("c", 2);
  assert_equals(log.length, 3, "tres notificaciones");
  assert_equals(log[0].collections[0], "c", "collections en la notificación");
  assert_equals(log[0].revision, 1, "revision incremental");
  assert_equals(log[2].revision, 3, "la revisión crece con cada escritura");
  assert_deep_equals(d.collection("c").map(function (f) { return f.id; }), [1, 3], "estado final");
}, "api: notificaciones y revisión");

test(function () {
  var d = doc();
  d.batch(function () {
    d.insert("c", { id: 3, v: 3 });
    d.insert("c", { id: 4, v: 4 });
    d.update("c", 1, { v: 11 });
  });
  assert_equals(d.rowCount(), 4, "batch agrupa las escrituras");
  var log = [];
  d.onCollectionChange(function (c) { log.push(c); });
  d.batch(function () { d.insert("c", { id: 5, v: 5 }); });
  assert_equals(log.length, 1, "batch notifica una sola vez");
}, "api: batch");

test(function () {
  var d = doc();
  var log = [];
  d.onCollectionChange(function (c) { log.push(c); });
  assert_throws_js(Error, function () {
    d.batch(function () {
      d.insert("c", { id: 3, v: 3 });
      d.remove("c", 1);
      throw new Error("fallo");
    });
  }, "el batch lanza");
  assert_deep_equals(d.collection("c").map(function (f) { return f.id; }), [1, 2], "rollback al fallar");
  assert_equals(log.length, 1, "el rollback notifica una sola vez");
  assert_equals(log[0].revision, 0, "la revisión restaurada es la previa al lote");
}, "api: batch con rollback");

test(function () {
  var d = doc();
  assert_throws_js(Error, function () { d.setData("c", {}); }, "setData con no-array lanza");
  assert_deep_equals(d.collection("c").map(function (f) { return f.id; }), [1, 2], "los datos no se pierden");
}, "api: setData inválido");

test(function () {
  var d = doc();
  assert_throws_js(Error, function () { d.setNodeId(""); }, "nodeId vacío inválido");
  d.setNodeId("otro");
  assert_equals(d.nodeId, "otro", "setNodeId");
}, "api: identidad de nodo");

test(function () {
  var d = doc();
  var h = d.contractHash();
  assert_equals(h.algorithm, "fnv1a64", "contractHash.algorithm");
  assert_equals(typeof h.hex, "string", "contractHash.hex");
  assert_equals(d.contractFingerprint() instanceof Promise, true, "contractFingerprint es una promesa");
}, "api: huellas del contrato");

test(function () {
  var d = doc();
  var c = d.agentContract();
  assert_equals(c.format, "livewebdoc", "agentContract.format");
  assert_equals(c.version, "0.2", "agentContract.version");
  assert_equals(c.collections.length, 1, "agentContract.collections");
  assert_equals(c.collections[0].name, "c", "nombre de la colección");
  assert_equals(c.collections[0].key, "id", "clave de la colección");
  assert_equals(c.collections[0].count, 2, "count de la colección");
  assert_equals(c.views.length, 0, "agentContract.views");
}, "api: agentContract");
