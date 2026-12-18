"use strict";
/*! CRDT local-first (Ola 3): fusión convergente, LWW por campo y tumbas. */

const test = require("node:test");
const assert = require("node:assert/strict");
const { LiveWebDoc, PolicyError } = require("../src/core");

function docCrdt(filas, policy) {
  return new LiveWebDoc({
    meta: { policies: { t: Object.assign({ crdt: true }, policy || {}) } },
    schema: { collections: { t: { key: "id", fields: { id: "number", x: "string", y: "number" } } } },
    data: { t: filas || [] }
  });
}

function estadoDe(doc, filas, stamps) {
  return { data: { t: filas }, crdt: { t: { key: "id", rows: stamps || {} } } };
}

test("crdt: sólo las colecciones con crdt:true mantienen estampas", () => {
  const con = docCrdt([{ id: 1, x: "a" }]);
  assert.ok(con.crdt.t && con.crdt.t.rows["1"], "la colección CRDT tiene estampas");
  assert.ok(con.crdt.t.rows["1"].fields.x, "estampa por campo");

  const sin = new LiveWebDoc({ schema: { collections: { t: { key: "id" } } }, data: { t: [{ id: 1 }] } });
  assert.deepEqual(sin.crdt, {}, "sin la política no hay sobrecoste CRDT");
});

test("crdt: la fusión es conmutativa (merge(a,b) == merge(b,a))", () => {
  const a = docCrdt([{ id: 1, x: "a" }, { id: 2, x: "a2" }]);
  const b = new LiveWebDoc({
    meta: { policies: { t: { crdt: true } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [{ id: 1, x: "b" }, { id: 3, x: "b3" }] },
    nodeId: "nodo-b"
  });
  const ab = new LiveWebDoc(a.snapshot()); ab.mergeState(b.snapshot());
  const ba = new LiveWebDoc(b.snapshot()); ba.mergeState(a.snapshot());
  assert.deepEqual(ab.collection("t"), ba.collection("t"));
  assert.deepEqual(ab.crdt.t.rows, ba.crdt.t.rows, "las estampas también convergen");
});

test("crdt: la fusión es idempotente", () => {
  const a = docCrdt([{ id: 1, x: "a" }]);
  const b = docCrdt([{ id: 1, x: "b" }], );
  b.nodeId = "otro";
  const d = new LiveWebDoc(a.snapshot());
  d.mergeState(b.snapshot());
  const primera = JSON.stringify(d.snapshot());
  d.mergeState(b.snapshot());
  d.mergeState(b.snapshot());
  assert.equal(JSON.stringify(d.snapshot()), primera, "re-fusionar no cambia nada");
});

test("crdt: gana la estampa mayor en el mismo campo (l, luego w, luego n)", () => {
  const a = docCrdt([{ id: 1, x: "viejo" }]);
  // estampas explícitas para controlar el veredicto
  const b = estadoDe(a, [{ id: 1, x: "nuevo" }], {
    "1": { fields: { id: { l: 1, w: 999, n: "b" }, x: { l: 50, w: 1, n: "b" } }, del: null }
  });
  a.mergeState(b);
  assert.equal(a.collection("t")[0].x, "nuevo", "l=50 vence a la estampa local");

  const c = docCrdt([{ id: 2, x: "local" }]);
  const d = estadoDe(c, [{ id: 2, x: "remoto" }], {
    "2": { fields: { id: { l: 1, w: 1, n: "z" }, x: { l: 2, w: 1, n: "z" } }, del: null }
  });
  // la estampa local de x es l=1; la remota l=2 → gana la remota
  c.mergeState(d);
  assert.equal(c.collection("t")[0].x, "remoto");
});

test("crdt: los cambios en campos distintos sobreviven (merge campo a campo)", () => {
  const a = docCrdt([{ id: 1, x: "a", y: 1 }]);
  const sa = a.crdt.t.rows["1"].fields;
  const b = estadoDe(a, [{ id: 1, x: "a", y: 2 }], {
    "1": { fields: { id: sa.id, x: sa.x, y: { l: sa.y.l + 10, w: 1, n: "b" } }, del: null }
  });
  a.mergeState(b);
  const fila = a.collection("t")[0];
  assert.equal(fila.y, 2, "el cambio de y sobrevive");
  assert.equal(fila.x, "a", "x sin cambios se mantiene");
});

test("crdt: tumbas — borrado posterior gana, modificación posterior revive", () => {
  const a = docCrdt([{ id: 1, x: "a" }]);
  const sa = a.crdt.t.rows["1"].fields.x;

  // borrado con estampa posterior → la fila desaparece
  const borrada = estadoDe(a, [], { "1": { fields: { id: sa, x: sa }, del: { l: sa.l + 5, w: 1, n: "b" } } });
  const d1 = new LiveWebDoc(a.snapshot());
  d1.mergeState(borrada);
  assert.equal(d1.collection("t").length, 0, "tumba posterior: la fila desaparece");

  // modificación con estampa posterior al borrado → la fila revive
  const revive = estadoDe(a, [{ id: 1, x: "revivida" }], {
    "1": { fields: { id: { l: 1, w: 1, n: "b" }, x: { l: sa.l + 9, w: 1, n: "b" } }, del: { l: sa.l + 5, w: 1, n: "b" } }
  });
  const d2 = new LiveWebDoc(a.snapshot());
  d2.mergeState(revive);
  assert.equal(d2.collection("t").length, 1, "la modificación posterior al borrado revive la fila");
  assert.equal(d2.collection("t")[0].x, "revivida");
});

test("crdt: las colecciones sin crdt:true se ignoran al fusionar", () => {
  const a = new LiveWebDoc({
    meta: { policies: { t: { crdt: true } } },
    schema: { collections: { t: { key: "id" }, fija: { key: "id" } } },
    data: { t: [{ id: 1, x: "a" }], fija: [{ id: 1, x: "original" }] }
  });
  a.mergeState({
    data: { t: [{ id: 1, x: "b" }], fija: [{ id: 1, x: "foránea" }] },
    crdt: { t: { key: "id", rows: { "1": { fields: { id: { l: 9, w: 1, n: "b" }, x: { l: 9, w: 1, n: "b" } }, del: null } } } }
  });
  assert.equal(a.collection("t")[0].x, "b", "la colección CRDT se fusiona");
  assert.equal(a.collection("fija")[0].x, "original", "la colección no CRDT queda intacta");
});

test("crdt: una colección readOnly no se fusiona y notifica", () => {
  const a = docCrdt([{ id: 1, x: "a" }], { readOnly: true });
  const vistos = [];
  a.onChange((e) => vistos.push(e));
  a.mergeState(estadoDe(a, [{ id: 1, x: "b" }], { "1": { fields: { id: { l: 9, w: 1, n: "b" }, x: { l: 9, w: 1, n: "b" } }, del: null } }));
  assert.equal(a.collection("t")[0].x, "a", "readOnly no se toca");
  assert.ok(vistos.some((e) => e.type === "policy" && e.code === "readOnly"), "notifica la política");
});

test("crdt: export/snapshot conservan estampas y nodeId", () => {
  const a = docCrdt([{ id: 1, x: "a" }]);
  const out = a.export();
  assert.ok(out.crdt && out.crdt.t, "export incluye crdt");
  assert.equal(typeof out.nodeId, "string");
  const vuelta = new LiveWebDoc(out);
  assert.deepEqual(vuelta.crdt, a.crdt, "las estampas sobreviven a un viaje por export/fromJSON");
  assert.equal(vuelta.nodeId, a.nodeId);
});

test("crdt: applyState restaura las estampas y hace avanzar el reloj", () => {
  const a = docCrdt([{ id: 1, x: "a" }]);
  const otro = estadoDe(a, [{ id: 1, x: "remoto" }], {
    "1": { fields: { id: { l: 77, w: 1, n: "z" }, x: { l: 77, w: 1, n: "z" } }, del: null }
  });
  a.applyState(Object.assign({}, a.snapshot(), otro));
  assert.equal(a.crdt.t.rows["1"].fields.x.l, 77, "estampas restauradas");
  a.insert("t", { id: 2, x: "nuevo" });
  assert.ok(a.crdt.t.rows["2"].fields.x.l > 77, "la siguiente estampa supera a las ajenas");
});

test("crdt: al fusionar se notifican las violaciones de gobernanza (AUD-018)", () => {
  // AUD-018 (P2): la fusión remota no estaba sometida a gobernanza. Ahora el
  // resultado se valida **antes** de tocar `data`: si bloquea, la colección no
  // se fusiona y se reporta. Antes se aplicaba y se notificaba.
  const a = docCrdt([{ id: 1, x: "a" }], { unique: ["x"], maxRows: 1 });
  const vistos = [];
  a.onChange((e) => vistos.push(e));
  a.mergeState(estadoDe(a, [{ id: 2, x: "a" }], {
    "2": { fields: { id: { l: 9, w: 1, n: "b" }, x: { l: 9, w: 1, n: "b" } }, del: null }
  }));
  const codes = vistos.filter((e) => e.type === "policy").map((e) => e.code);
  assert.ok(codes.includes("unique"), "unique notificada: " + codes.join(","));
  assert.deepEqual(a.collection("t").map((r) => r.id), [1], "la fusión no debió aplicarse");
});

test("crdt: las filas sin clave no se fusionan (y no rompen)", () => {
  const a = docCrdt([{ x: "sin clave" }]);
  assert.throws(() => a.insert("t", { x: "otra" }), /required|unique|type|política/i);
  const b = estadoDe(a, [{ id: 1, x: "con clave" }], {
    "1": { fields: { id: { l: 5, w: 1, n: "b" }, x: { l: 5, w: 1, n: "b" } }, del: null }
  });
  const d = new LiveWebDoc(a.snapshot());
  d.mergeState(b);
  assert.equal(d.collection("t").some((r) => r.id === 1), true, "la fila con clave se fusiona");
});

test("crdt: mergeState con estado sin estampas no toca la colección", () => {
  const a = docCrdt([{ id: 1, x: "a" }]);
  a.mergeState({ data: { t: [{ id: 1, x: "intento" }] } });
  assert.equal(a.collection("t")[0].x, "a", "sin crdt remoto no hay fusión");
});
