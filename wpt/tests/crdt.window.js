/* Conformidad del CRDT (spec §13.1). */
"use strict";

function doc(id) {
  return new window.LiveWebDocCore.LiveWebDoc({
    version: "0.2",
    nodeId: id || "a",
    meta: { policies: { c: { crdt: true } } },
    schema: { collections: { c: { key: "id", fields: { id: "number", v: "number" } } } },
    data: { c: [{ id: 1, v: 10 }] }
  });
}

test(function () {
  var d = doc();
  assert_equals(d.nodeId, "a", "nodeId");
  var exp = d.export();
  assert_equals(exp.crdt.c.key, "id", "export: crdt.c.key");
  var fila = exp.crdt.c.rows["1"];
  assert_true(typeof fila === "object" && fila !== null, "export: fila indexada por clave en texto");
  var campo = fila.fields.v;
  assert_equals(campo.l, 1, "lww: reloj lógico");
  assert_true(typeof campo.w === "number", "lww: reloj de pared");
  assert_equals(campo.n, "a", "lww: nodeId");
}, "crdt: estampas LWW");

test(function () {
  var d = doc();
  assert_equals(d._isCrdt("c"), true, "la colección es CRDT");
  var d2 = new window.LiveWebDocCore.LiveWebDoc({ data: { c: [{ id: 1 }] } });
  assert_equals(d2._isCrdt("c"), false, "sin política crdt no se fusiona");
}, "crdt: sólo colecciones declaradas");

test(function () {
  var a = doc("a");
  a.update("c", 1, { v: 11 });
  var b = doc("b");
  b.mergeState(a.export());
  assert_equals(b.collection("c")[0].v, 11, "mergeState aplica el cambio remoto");
  assert_deep_equals(b.mergedWith(a.export()), b.snapshot(), "mergedWith no muta esta instancia");
}, "crdt: mergeState y mergedWith");

test(function () {
  var a = doc("a");
  var b = doc("b");
  a.update("c", 1, { v: 100 });
  b.update("c", 1, { v: 200 });
  a.mergeState(b.export());
  b.mergeState(a.export());
  assert_equals(a.collection("c")[0].v, b.collection("c")[0].v, "dos réplicas convergen");
}, "crdt: convergencia LWW");

test(function () {
  var a = doc("a");
  var b = doc("b");
  a.insert("c", { id: 2, v: 20 });
  b.mergeState(a.export());
  assert_equals(b.rowCount(), 2, "mergeState inserta filas nuevas");
}, "crdt: inserción remota");

test(function () {
  var a = doc("a");
  var b = doc("b");
  a.remove("c", 1);
  b.mergeState(a.export());
  assert_equals(b.rowCount(), 0, "el borrado remoto elimina la fila");
  assert_equals(b.export().crdt.c.rows["1"].del != null, true, "tumba con estampa");
}, "crdt: borrado remoto");

test(function () {
  // La revivificación es por fusión (spec §13.1): el borrado es una tumba con
  // estampa, y una escritura de campo posterior la reviva. `update` local sobre
  // una fila ya borrada no la encuentra (la fila salió del store), así que el
  // escenario correcto es borrar en A y actualizar en B antes de fusionar.
  var a = doc("a");
  var b = doc("b");
  a.remove("c", 1);
  b.update("c", 1, { v: 9 });
  assert_equals(b.rowCount(), 1, "B sigue teniendo la fila antes de fusionar");
  b.mergeState(a.export());
  assert_equals(b.rowCount(), 1, "la escritura posterior al borrado revive la fila");
  assert_equals(b.collection("c")[0].v, 9, "el valor resucitado es el de B");
}, "crdt: LWW revive la fila borrada por fusión");

test(function () {
  var a = doc("a");
  var b = doc("b");
  var antes = a.export();
  b.mergeState(antes);
  b.mergeState(antes);
  assert_equals(b.rowCount(), 1, "fusionar dos veces el mismo estado no duplica");
}, "crdt: idempotente");

test(function () {
  var a = doc("a");
  var b = doc("b");
  a.update("c", 1, { v: 5 });
  var copia = a.mergedWith(b.export());
  assert_equals(copia.data.c[0].v, 5, "mergedWith devuelve una copia fusionada");
  assert_equals(a.collection("c")[0].v, 5, "la instancia original no cambia");
}, "crdt: mergedWith es puro");

test(function () {
  var a = new window.LiveWebDocCore.LiveWebDoc({
    nodeId: "a",
    meta: { policies: { c: { crdt: true, readOnly: true } } },
    schema: { collections: { c: { key: "id", fields: { id: "number", v: "number" } } } },
    data: { c: [{ id: 1, v: 1 }] }
  });
  var b = doc("b");
  b.update("c", 1, { v: 99 });
  a.mergeState(b.export());
  assert_equals(a.collection("c")[0].v, 1, "readOnly bloquea la fusión");
}, "crdt: readOnly bloquea la fusión");
