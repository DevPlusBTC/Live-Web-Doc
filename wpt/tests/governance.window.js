/* Conformidad de la gobernanza ejecutable (spec §10). */
"use strict";

function doc() {
  return new window.LiveWebDocCore.LiveWebDoc({
    meta: { policies: { c: {
      required: ["id", "n"],
      types: { id: "number", n: "string", fecha: "date" },
      unique: ["n"],
      maxRows: 5
    } } },
    schema: { collections: { c: { key: "id", fields: { id: "number", n: "string", fecha: "date" } } } },
    data: { c: [{ id: 1, n: "a", fecha: "2026-02-01" }, { id: 2, n: "b", fecha: "2025-12-01" }] }
  });
}

test(function () {
  var d = doc();
  assert_deep_equals(d.policyFor("c").required, ["id", "n"], "políticas normalizadas");
  assert_equals(d.policyFor("otra"), null, "sin política");
  assert_true(d.checkRow("c", { id: 1, n: "a", fecha: "2026-01-01" }).ok, "fila válida");
  assert_not_equals(d.policies().c, undefined, "policies() expone todas");
}, "gobernanza: checkRow");

test(function () {
  var d = doc();
  var r = d.checkRow("c", { id: "x", n: null });
  assert_false(r.ok, "fila inválida");
  assert_deep_equals(r.violations.map(function (v) { return v.code; }).sort(), ["required", "type"],
    "required y type se detectan a la vez");
}, "gobernanza: violaciones");

test(function () {
  var d = doc();
  assert_true(d.validate("c").ok, "colección conforme");
  // `insert` y `setData` aplican `unique` y lanzan; para comprobar que
  // `validate` también lo detecta, el duplicado se carga en un documento sin
  // esa política (p. ej. un estado previo o una colección importada).
  var sinUnique = new window.LiveWebDocCore.LiveWebDoc({
    meta: { policies: { c: { required: ["id", "n"], types: { id: "number", n: "string", fecha: "date" }, unique: ["n"] } } },
    schema: { collections: { c: { key: "id", fields: { id: "number", n: "string", fecha: "date" } } } },
    data: { c: [{ id: 1, n: "a", fecha: "2026-02-01" }, { id: 2, n: "b", fecha: "2025-12-01" },
                { id: 3, n: "a", fecha: "2026-01-01" }] }
  });
  d = sinUnique;
  var v = d.validate("c");
  assert_false(v.ok, "unique detectado en validate");
  assert_equals(v.violations[0].violation.code, "unique", "el código es unique");
}, "gobernanza: validate unique");

test(function () {
  var d = doc();
  assert_throws_js(window.LiveWebDocCore.PolicyError, function () { d.insert("c", { id: 4, n: "a", fecha: "2026-01-01" }); }, "unique se aplica al insertar");
}, "gobernanza: unique al insertar");

test(function () {
  var d = doc();
  for (var i = 3; i <= 5; i++) d.insert("c", { id: i, n: "n" + i, fecha: "2026-01-01" });
  assert_equals(d.collection("c").length, 5, "cinco filas dentro del máximo");
  assert_throws_js(window.LiveWebDocCore.PolicyError, function () { d.insert("c", { id: 6, n: "n6", fecha: "2026-01-01" }); }, "maxRows se aplica al insertar");
}, "gobernanza: maxRows");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({
    meta: { policies: { c: { readOnly: true } } },
    data: { c: [{ id: 1 }] }
  });
  assert_throws_js(window.LiveWebDocCore.PolicyError, function () { d.insert("c", { id: 2 }); }, "readOnly bloquea insert");
  assert_throws_js(window.LiveWebDocCore.PolicyError, function () { d.remove("c", 1); }, "readOnly bloquea remove");
  assert_throws_js(window.LiveWebDocCore.PolicyError, function () { d.update("c", 1, { id: 9 }); }, "readOnly bloquea update");
}, "gobernanza: readOnly");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({
    meta: { policies: { c: { immutable: true } } },
    data: { c: [{ id: 1 }] }
  });
  d.insert("c", { id: 2 });
  assert_throws_js(window.LiveWebDocCore.PolicyError, function () { d.update("c", 1, { id: 9 }); }, "immutable bloquea update");
  assert_throws_js(window.LiveWebDocCore.PolicyError, function () { d.remove("c", 1); }, "immutable bloquea remove");
}, "gobernanza: immutable");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({
    meta: { policies: { c: { retention: { field: "fecha", before: "2026-01-01" } } } },
    schema: { collections: { c: { key: "id", fields: { id: "number", fecha: "date" } } } },
    data: { c: [
      { id: 1, fecha: "2024-12-31" },
      { id: 2, fecha: "2026-01-15" },
      { id: 3, fecha: "sin fecha" }
    ] }
  });
  assert_deep_equals(d.collection("c").map(function (f) { return f.id; }), [2, 3],
    "retention descarta lo anterior a `before` y conserva lo no fechable");
}, "gobernanza: retention");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({
    meta: { policies: { privada: { noExport: true } } },
    data: { publica: [{ id: 1 }], privada: [{ id: 2 }] }
  });
  var exp = d.export();
  assert_not_equals(exp.data.publica, undefined, "la colección pública se exporta");
  assert_equals(exp.data.privada, undefined, "la colección con noExport no se exporta");
  assert_deep_equals(exp.excludedFromExport, ["privada"], "excludedFromExport");
}, "gobernanza: noExport");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({
    meta: { policies: { c: { maxRows: 2 } } },
    data: { c: [{ id: 1 }] }
  });
  var vistos = [];
  d.onChange(function (e) { if (e && e.type === "policy") vistos.push(e.code); });
  d.insert("c", { id: 2 });
  assert_throws_js(window.LiveWebDocCore.PolicyError, function () { d.insert("c", { id: 3 }); }, "maxRows se agota al insertar");
  assert_true(vistos.length >= 1, "la violación se notifica por el bus de eventos");
}, "gobernanza: evento policy");
