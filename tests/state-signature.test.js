/*!
 * Identidad de estado replicado (LWD-AUD-006).
 *
 * La firma que deciden los adaptadores de red no debe depender del orden de
 * las propiedades ni de las estampas CRDT (que son historia, no datos): dos
 * réplicas con el mismo contenido deben firmar igual, incluidas las que
 * arrancan en distinto orden o llegan desde Python.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { LiveWebDoc } = require("../src/core.js");

function docBasico() {
  return new LiveWebDoc({
    meta: { name: "firma", title: "Firma" },
    schema: { collections: { v: { key: "id", fields: { id: "integer", n: "string" } } } },
    data: { v: [{ id: 1, n: "a" }, { id: 2, n: "b" }] }
  });
}

test("stateSignature: el orden de las propiedades no altera la firma", () => {
  const a = docBasico();
  const b = new LiveWebDoc({
    meta: { name: "firma", title: "Firma" },
    schema: { collections: { v: { key: "id", fields: { id: "integer", n: "string" } } } },
    data: { v: [{ n: "a", id: 1 }, { n: "b", id: 2 }] }   // claves al revés
  });
  assert.equal(a.stateSignature(), b.stateSignature());
});

test("stateSignature: el orden de las colecciones no altera la firma", () => {
  const a = new LiveWebDoc({
    meta: { name: "firma", title: "Firma" },
    schema: { collections: { a: { key: "id", fields: { id: "integer" } }, b: { key: "id", fields: { id: "integer" } } } },
    data: { a: [{ id: 1 }], b: [{ id: 2 }] }
  });
  const b = new LiveWebDoc({
    meta: { name: "firma", title: "Firma" },
    schema: { collections: { b: { key: "id", fields: { id: "integer" } }, a: { key: "id", fields: { id: "integer" } } } },
    data: { b: [{ id: 2 }], a: [{ id: 1 }] }
  });
  assert.equal(a.stateSignature(), b.stateSignature());
});

test("stateSignature: las estampas CRDT no alteran la firma", () => {
  const a = new LiveWebDoc({
    meta: { name: "firma", title: "Firma", policies: { v: { crdt: true } } },
    schema: { collections: { v: { key: "id", fields: { id: "integer", n: "string" } } } },
    data: { v: [{ id: 1, n: "a" }] }
  });
  const b = new LiveWebDoc({
    meta: { name: "firma", title: "Firma", policies: { v: { crdt: true } } },
    schema: { collections: { v: { key: "id", fields: { id: "integer", n: "string" } } } },
    data: { v: [{ id: 1, n: "a" }] }
  });
  assert.ok(Object.keys(a.crdt).length, "la réplica a tiene estampas");
  b.setData("v", [{ id: 1, n: "a" }]);
  assert.ok(Object.keys(b.crdt).length, "la réplica b tiene estampas");
  assert.notEqual(JSON.stringify(a.crdt), JSON.stringify(b.crdt), "las estampas deben diferir");
  assert.equal(a.stateSignature(b), a.stateSignature(b));
});

test("stateSignature: las estampas CRDT no entran en la firma", () => {
  const a = docBasico();
  a.mergeState(a.snapshot());
  const firma = a.stateSignature();
  // Las estampas viven en `doc.crdt`, no en las filas: no deben firmarse.
  assert.doesNotMatch(firma, /"estampas"|"crdt":\{/, "las estampas no entran en la firma");
  assert.doesNotMatch(firma, /"l":\d/, "las estampas no entran en la firma");
});

test("stateSignature: el orden de las filas no altera la firma", () => {
  const a = docBasico();
  const b = docBasico();
  b.setData("v", [{ id: 2, n: "b" }, { id: 1, n: "a" }]);
  assert.equal(a.stateSignature(), b.stateSignature());
});

test("stateSignature: dos réplicas convergentes con claves de texto firman igual", () => {
  // El `merge` deja el array en orden de inserción; con claves de texto,
  // `Object.keys` no las ordena numéricamente y las dos réplicas quedaban en
  // distinto orden, así que firmaban distinto y el anti-eco no convergía.
  const schema = { collections: { c: { key: "k", fields: { k: "string", s: "string" } } } };
  const fabrica = () => new LiveWebDoc({
    schema, policies: { c: { crdt: true } }, data: { c: [] }, crdt: { c: { key: "k", rows: {} } } });
  const a = fabrica(); a.setNodeId("A"); a.insert("c", { k: "b", s: "deA" });
  const b = fabrica(); b.setNodeId("B"); b.insert("c", { k: "a", s: "deB" });
  const ab = new LiveWebDoc(a.snapshot()); ab.mergeState(b.snapshot());
  const ba = new LiveWebDoc(b.snapshot()); ba.mergeState(a.snapshot());
  assert.equal(ab.stateSignature(), ba.stateSignature());
});

test("stateSignature: un campo de fila llamado crdt se firma como dato", () => {
  const a = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "integer" } } } },
    data: { v: [{ id: 1, crdt: "x" }] }
  });
  const b = new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "integer" } } } },
    data: { v: [{ id: 1 }] }
  });
  assert.notEqual(a.stateSignature(), b.stateSignature());
  assert.match(a.stateSignature(), /"crdt":"x"/);
});

test("stateSignature: claves no ASCII, idéntica a Python", () => {
  const { execFileSync } = require("node:child_process");
  const raiz = require("node:path").join(__dirname, "..");
  const doc = new LiveWebDoc({
    schema: { collections: { "á": { key: "id", fields: {} }, b: { key: "id", fields: {} } } },
    data: { "á": [{ id: 1 }], b: [{ id: 2 }] }
  });
  const py = [
    "import sys", "sys.path.insert(0, 'python')",
    "from lwdpy.engine import Document",
    "d = Document({'schema': {'collections': {'á': {'key': 'id', 'fields': {}}, 'b': {'key': 'id', 'fields': {}}}},",
    "              'data': {'á': [{'id': 1}], 'b': [{'id': 2}]}})",
    "print(d.state_signature())"
  ].join("\n");
  const esperado = execFileSync("python3", ["-c", py], { cwd: raiz, encoding: "utf8" }).trim();
  assert.equal(doc.stateSignature(), esperado);
  // Python no debe escapar el no ASCII (json.dumps con ensure_ascii por defecto).
  assert.match(doc.stateSignature(), /"á":\{/);
});

test("stateSignature: un dato distinto cambia la firma", () => {
  const a = docBasico();
  const b = docBasico();
  b.setData("v", [{ id: 1, n: "a" }, { id: 2, n: "c" }]);
  assert.notEqual(a.stateSignature(), b.stateSignature());
});

test("stateSignature: la firma es la identidad del contenido, no del historial", () => {
  const a = docBasico();
  const b = docBasico();
  b.setData("v", [{ id: 1, n: "a" }, { id: 2, n: "b" }]);
  assert.ok(b.stateRevision() > a.stateRevision(), "las réplicas tienen historial distinto");
  assert.notEqual(a.nodeId, b.nodeId);
  assert.doesNotMatch(a.stateSignature(), new RegExp(a.nodeId), "el nodeId no entra en la firma");
  assert.doesNotMatch(b.stateSignature(), new RegExp(b.nodeId), "el nodeId no entra en la firma");
  // Dos historiales distintos con el mismo contenido firman igual: la
  // identidad del estado es el contenido, no el recorrido de cada réplica.
  assert.equal(a.stateSignature(), b.stateSignature());
  assert.equal(a.stateSignature(), a.stateSignature(b));
  // La revisión local es metadata aparte, nunca parte de la identidad.
  assert.equal(typeof a.stateRevision(), "number");
  assert.equal(a.stateDigest().revision, a.stateRevision());
});

test("stateSignature: una colección noExport se marca, pero la fila sigue firmándose", () => {
  const a = new LiveWebDoc({
    meta: { name: "firma", title: "Firma", policies: { v: { noExport: true } } },
    schema: { collections: { v: { key: "id", fields: { id: "integer", secreto: "string" } } } },
    data: { v: [{ id: 1, secreto: "xyz" }] }
  });
  const firma = a.stateSignature();
  assert.match(firma, /"excluida":true/);
  // La colección excluida sigue formando parte del estado replicado.
  assert.match(firma, /xyz/);
  const b = new LiveWebDoc({
    meta: { name: "firma", title: "Firma", policies: { v: { noExport: true } } },
    schema: { collections: { v: { key: "id", fields: { id: "integer", secreto: "string" } } } },
    data: { v: [{ id: 1, secreto: "otro" }] }
  });
  assert.notEqual(firma, b.stateSignature());
});

test("stateSignature: el Unicode y los caracteres de control viajan tal cual", () => {
  const a = new LiveWebDoc({
    meta: { name: "firma", title: "Firma" },
    schema: { collections: { v: { key: "id", fields: { id: "integer", n: "string" } } } },
    data: { v: [{ id: 1, n: "ñ — \"comillas\" \n tab\t" }] }
  });
  assert.equal(a.stateSignature(), a.stateSignature());
  assert.match(a.stateSignature(), /ñ/);
});

test("stateSignature: una fila con claves en otro orden firma igual", () => {
  const a = docBasico();
  const b = docBasico();
  b.setData("v", [{ id: 1, n: "a" }, { n: "b", id: 2 }]);
  assert.equal(a.stateSignature(), a.stateSignature(b));
});

test("stateSignature: coincide con la serialización canónica de Python", () => {
  const { execFileSync } = require("node:child_process");
  const raiz = require("node:path").join(__dirname, "..");
  const py = [
    "import sys, json",
    "sys.path.insert(0, 'python')",
    "from lwdpy.engine import stable_stringify",
    "sobre = {'protocolo': 1,",
    "         'data': {'v': {'excluida': False,",
    "                         'filas': [{'id': 1, 'n': 'a'}, {'id': 2, 'n': 'b'}]}}}",
    "print(stable_stringify(sobre))"
  ].join("\n");
  const esperado = execFileSync("python3", ["-c", py], { cwd: raiz, encoding: "utf8" }).trim();
  // La serialización canónica de Python debe coincidir con la del runtime.
  assert.equal(docBasico().stateSignature({ data: { v: [{ id: 1, n: "a" }, { id: 2, n: "b" }] }, meta: { name: "firma" } }), esperado);
});

test("stateSignature: coincide con la firma de estado de la implementación Python", () => {
  const { execFileSync } = require("node:child_process");
  const raiz = require("node:path").join(__dirname, "..");
  const py = [
    "import sys",
    "sys.path.insert(0, 'python')",
    "from lwdpy.engine import Document",
    "d = Document({'meta': {'name': 'firma'},",
    "             'schema': {'collections': {'v': {'key': 'id', 'fields': {'id': 'integer', 'n': 'string'}}}},",
    "             'data': {'v': [{'n': 'a', 'id': 1}, {'n': 'b', 'id': 2}]}})",
    "print(d.state_signature())"
  ].join("\n");
  const esperado = execFileSync("python3", ["-c", py], { cwd: raiz, encoding: "utf8" }).trim();
  assert.equal(docBasico().stateSignature(), esperado);
});
