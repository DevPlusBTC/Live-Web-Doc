/*!
 * Invariantes del motor CRDT (Ola 3).
 *
 * Auditoría adversaria: conmutatividad, asociatividad, idempotencia, tumbas,
 * reloj Lamport, identidad de nodo y preservación de políticas al exportar.
 * Corregida tras encontrar dos fallos reales: la pérdida de `policies` en
 * `export()` (que desactivaba el modo CRDT al recargar) y la imposibilidad de
 * fijar la identidad de una réplica (`setNodeId`).
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { LiveWebDoc: D } = require("../src/core.js");

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function mk(name, nodeId) {
  return new D({
    meta: { name },
    schema: { collections: { t: { key: "id", fields: { id: "integer", texto: "string" } } } },
    data: { t: [{ id: 1, texto: "a" }, { id: 2, texto: "b" }] },
    policies: { t: { crdt: true, required: ["id", "texto"] } }
  }, { nodeId: nodeId || name });
}
const S = (e, col, k) => ((e.crdt[col] || {}).rows || {})[String(k)];
const rows = (e) => JSON.stringify(e.data.t);
const exportOf = (d) => d.export();

test("CRDT: conmutativa, asociativa e idempotente", () => {
  const A = mk("a"), B = mk("b"), C = mk("c");
  A.update("t", 1, { texto: "A1" }); B.update("t", 1, { texto: "B1" }); B.update("t", 2, { texto: "B2" });
  C.update("t", 1, { texto: "C" });
  const Ab = A.export(), Bb = B.export(), Cb = C.export();
  const m1 = new D(Ab, { nodeId: "M" }).mergeState(Bb).export();
  const m2 = new D(Bb, { nodeId: "M" }).mergeState(Ab).export();
  assert.equal(rows(m1), rows(m2), "merge(A,B) != merge(B,A)");
  const left = new D(new D(Ab, { nodeId: "M" }).mergeState(Bb).export(), { nodeId: "L" }).mergeState(Cb).export();
  const right = new D(Ab, { nodeId: "R" }).mergeState(new D(Bb, { nodeId: "N" }).mergeState(Cb).export()).export();
  assert.equal(rows(left), rows(right), "(A+B)+C != A+(B+C)");
  const once = new D(Ab, { nodeId: "M" }).mergeState(Ab).export();
  const twice = new D(once, { nodeId: "N" }).mergeState(Ab).export();
  assert.equal(rows(once), rows(twice), "la segunda fusión cambió el estado");
});

test("CRDT: tumbas con estampa y revive por escritura posterior", () => {
  const A = mk("a"), B = mk("b");
  B.remove("t", 1);
  const m = new D(A.export(), { nodeId: "M" }).mergeState(B.export()).export();
  assert.ok(!m.data.t.some((r) => r.id === 1), "el borrado no se propagó");
  sleep(5);
  A.update("t", 1, { texto: "revive" });
  const m2 = new D(B.export(), { nodeId: "M" }).mergeState(A.export()).export();
  assert.ok(m2.data.t.some((r) => r.id === 1 && r.texto === "revive"), "no revivió: " + rows(m2));
  const A2 = mk("a2"), B2 = mk("b2");
  B2.update("t", 1, { texto: "B" });
  sleep(5);
  B2.remove("t", 1);
  A2.mergeState(B2.export());
  assert.ok(!A2.collection("t").some((r) => r.id === 1), "un borrado posterior perdió contra la edición");
});

test("CRDT: fusión campo a campo gana la estampa mayor", () => {
  const A = mk("a"), B = mk("b");
  A.update("t", 1, { texto: "A" });
  const Ab = A.export();
  B.update("t", 1, { texto: "B" });
  const m = new D(Ab, { nodeId: "M" }).mergeState(B.export()).export();
  assert.equal(m.data.t.find((r) => r.id === 1).texto, "B");
});

test("CRDT: export() conserva las políticas y la identidad (no se degrada al recargar)", () => {
  const A = mk("a");
  const e = A.export();
  assert.ok(e.policies && e.policies.t && e.policies.t.crdt === true, "policies perdidas: " + JSON.stringify(e.policies));
  const B = new D(e, { nodeId: "B" });
  assert.ok(B._isCrdt("t"), "la colección re-cargada perdió el modo CRDT");
  assert.equal(e.nodeId, "a");
  const s = S(e, "t", 1).fields.texto;
  assert.ok(s.l >= 1 && typeof s.w === "number" && typeof s.n === "string", "estampa incompleta");
  assert.ok(S(e, "t", 1).del === null, "del debe ser null en una fila viva");
});

test("CRDT: el reloj no retrocede al cargar y Lamport queda acotado", () => {
  const A = mk("a");
  for (let i = 0; i < 5; i++) A.insert("t", { id: 10 + i, texto: "x" });
  const e = A.export();
  const maxL = Math.max.apply(null, Object.keys(e.crdt.t.rows).map((k) => e.crdt.t.rows[k].fields.id.l));
  const B = new D(e, { nodeId: "B" });
  B.insert("t", { id: 50, texto: "y" });
  assert.ok(S(B.export(), "t", 50).fields.id.l >= maxL, "el reloj retrocedió");
  // Lamport es un contador global por nodo: cada escritura consume exactamente
  // una estampa, así que 100 `update` deben consumir 100 (y no más).
  let llamadas = 0;
  const original = A.hlc.now.bind(A.hlc);
  A.hlc.now = function () { llamadas += 1; return original(); };
  for (let i = 0; i < 100; i++) A.update("t", 1, { texto: "v" + i });
  assert.equal(llamadas, 100, "un update consumió " + llamadas / 100 + " estampas de reloj");
});

test("CRDT: setNodeId cambia la identidad de las escrituras y rechaza vacíos", () => {
  const A = mk("a");
  A.setNodeId("otro-nodo");
  A.update("t", 1, { texto: "nuevo" });
  assert.equal(S(A.export(), "t", 1).fields.texto.n, "otro-nodo");
  assert.throws(() => A.setNodeId(""), /identificador/);
});

test("CRDT: una estampa hostil __proto__ no contamina el prototipo", () => {
  const A = mk("a");
  const evil = A.export();
  evil.crdt.t.rows["1"].fields.texto = { l: 999999, w: 999999, n: "__proto__" };
  new D(A.export(), { nodeId: "M" }).mergeState(evil).export();
  assert.equal(Object.prototype.polluted, undefined);
});

test("CRDT: colecciones sin crdt no fusionan y crdt sin clave efectiva rechaza", () => {
  const X = new D({ meta: { name: "x" }, schema: { collections: { t: { key: "id", fields: { id: "integer", v: "string" } } } }, data: { t: [{ id: 1, v: "uno" }] } }, { nodeId: "X" });
  const Y = new D({ meta: { name: "y" }, schema: { collections: { t: { key: "id", fields: { id: "integer", v: "string" } } } }, data: { t: [{ id: 1, v: "dos" }] } }, { nodeId: "Y" });
  X.mergeState(Y.export());
  assert.equal(X.collection("t")[0].v, "uno", "fusionó una colección sin crdt");
  const Z = new D({ meta: { name: "z" }, schema: { collections: { t: { fields: { nombre: "string" } } } }, data: { t: [{ nombre: "a" }] }, policies: { t: { crdt: true } } });
  assert.throws(() => Z.insert("t", { nombre: "b" }), /clave/i);
});

test("CRDT: readOnly bloquea la fusión; la fusión es aditiva y notifica maxRows", () => {
  const A = new D({ meta: { name: "a" }, schema: { collections: { t: { key: "id", fields: { id: "integer", texto: "string" } } } }, data: { t: [{ id: 1, texto: "a" }] }, policies: { t: { crdt: true, readOnly: true } } }, { nodeId: "a" });
  const B = mk("b");
  B.update("t", 1, { texto: "B" });
  A.mergeState(B.export());
  assert.equal(A.collection("t")[0].texto, "a", "readOnly dejó fusionar");
  const C = new D({ meta: { name: "c" }, schema: { collections: { t: { key: "id", fields: { id: "integer", texto: "string" } } } }, data: { t: [{ id: 1, texto: "a" }, { id: 2, texto: "b" }] }, policies: { t: { crdt: true, maxRows: 2 } } }, { nodeId: "c" });
  const avisos = [];
  C.onChange((e) => { if (e && e.type === "policy") avisos.push(e); });
  const B2 = mk("b2");
  B2.insert("t", { id: 50, texto: "extra" });
  C.mergeState(B2.export());
  /* AUD-018 (P2): la fusión está sometida a gobernanza. Tres filas violan
   * `maxRows: 2`, así que la colección **no** se fusiona y se reporta. */
  assert.equal(C.collection("t").length, 2, "la fusión destruyó datos");
  assert.ok(avisos.some((e) => e.code === "maxRows"), "no notificó maxRows: " + JSON.stringify(avisos));
});

/** Fila con estampas controladas: permite aislar el orden total de estampas. */
function conEstampa(nodeId, l, w, v) {
  const s = { l, w, n: nodeId };
  return {
    meta: { name: "x" },
    schema: { collections: { t: { key: "id", fields: { id: "integer", v: "string" } } } },
    data: { t: [{ id: 1, v }] },
    policies: { t: { crdt: true } },
    nodeId,
    crdt: { t: { key: "id", rows: { 1: { fields: { id: { l: 1, w: 1, n: "semilla" }, v: s }, del: null } } } }
  };
}

test("CRDT: el orden de estampas es total y determinista (l, luego w, luego nodeId)", () => {
  // l manda sobre w: 6@1 gana a 5@9999
  const a = new D(conEstampa("a", 6, 1, "seis"), { nodeId: "M" });
  const b = new D(conEstampa("b", 5, 9999, "cinco"), { nodeId: "M" });
  a.mergeState(b.export());
  assert.equal(a.collection("t")[0].v, "seis", "l no mandó sobre w");
  // Con l y w iguales, desempata el nodeId (lexicográfico, el mayor gana)
  const c = new D(conEstampa("a", 5, 1000, "de-a"), { nodeId: "M" });
  const d = new D(conEstampa("b", 5, 1000, "de-b"), { nodeId: "M" });
  c.mergeState(d.export());
  assert.equal(c.collection("t")[0].v, "de-b", "el nodeId no desempató: " + c.collection("t")[0].v);
  d.mergeState(c.export());
  assert.equal(d.collection("t")[0].v, "de-b", "el ganador dependió del orden de fusión");
  // Un nodeId alto no puede ganar a una estampa con l mayor
  const e = new D(conEstampa("zzz", 1, 1, "bajo"), { nodeId: "M" });
  const f = new D(conEstampa("a", 2, 1, "alto"), { nodeId: "M" });
  e.mergeState(f.export());
  assert.equal(e.collection("t")[0].v, "alto");
});

test("CRDT: update sella el campo modificado con una estampa nueva", () => {
  const A = mk("a");
  const antes = S(A.export(), "t", 1).fields.texto;
  const antesId = S(A.export(), "t", 1).fields.id;
  A.update("t", 1, { texto: "nuevo" });
  const despues = S(A.export(), "t", 1).fields.texto;
  assert.ok(despues.l > antes.l, "el reloj no avanzó: " + JSON.stringify([antes, despues]));
  assert.equal(despues.n, "a", "la estampa no lleva el nodeId");
  assert.deepEqual(S(A.export(), "t", 1).fields.id, antesId, "la clave se re-selló sin necesidad");
});
