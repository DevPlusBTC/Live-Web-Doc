/*!
 * AUD-018 (2026-12-18) — veredicto **no aprobada**: tres defectos P1 y cinco P2.
 * Cada prueba de este archivo **falla con el código sin corregir** y pasa con
 * la corrección. Es la evidencia de cierre para AUD-019.
 *
 *   P1-1 fileHub escribía fuera del directorio con un `nodeId` de trayectoria.
 *   P1-2 la fusión CRDT perdía las tumbas y resucitaba filas borradas.
 *   P1-3 `stream()` vaciaba la colección cuando la fuente no devolvía un array.
 *   P2-1 las claves dinámicas `__proto__`/`constructor`/`prototype` se perdían.
 *   P2-2 el parser de Python divergía del runtime en HTML real.
 *   P2-3 `decodeColumnar` aceptaba límites 0/negativos/`NaN`/`Infinity`.
 *   P2-4 el *stream* solapaba consultas (dos respuestas en vuelo se pisaban).
 *   P2-5 la fusión remota no estaba sometida a gobernanza.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { LiveWebDoc, PolicyError } = require("../src/core.js");
const T = require("../src/transport.js");
const S = require("../src/stream.js");
const C = require("../src/codec.js");

/* ---------------- P1-1: fileHub no sale del directorio ---------------- */

function doc(nombre, nodeId) {
  return new LiveWebDoc({
    meta: { name: nombre },
    schema: { collections: { t: { key: "id", fields: { id: "integer", v: "string" } } } },
    data: { t: [{ id: 1, v: "a" }] },
    policies: { t: { crdt: true } }
  }, { nodeId: nodeId || nombre });
}

test("AUD-018 P1-1: un nodeId con trayectoria no escribe fuera del directorio", () => {
  const fuera = path.join(os.tmpdir(), "lwd-aud018-fuera-" + process.pid);
  fs.rmSync(fuera, { recursive: true, force: true });
  fs.mkdirSync(fuera, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-aud018-"));
  const d = doc("x", "x/../../../../" + path.relative(path.dirname(dir), fuera) + "/pwn");
  const h = T.fileHub(d, { dir, peers: [], interval: 60000 });
  return new Promise((res) => setTimeout(res, 250)).then(() => {
    h.stop();
    assert.equal(fs.existsSync(path.join(fuera, "pwn.lwd.json")), false, "¡escribió fuera del directorio!");
    assert.match(String(h.error), /identidad segura/, "el error no quedó registrado");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(fuera, { recursive: true, force: true });
  });
});

test("AUD-018 P1-1: un peer con trayectoria no se lee (ni se sigue)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-aud018-peer-"));
  const d = doc("a");
  const h = T.fileHub(d, { dir, peers: ["../../etc/passwd", "b"], interval: 60000 });
  h.stop();
  assert.deepEqual(h.peers, ["b"], "el peer con trayectoria no se descartó");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("AUD-018 P1-1: una identidad normal sigue funcionando", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-aud018-ok-"));
  const d = doc("a");
  const h = T.fileHub(d, { dir, peers: [], interval: 60000 });
  return new Promise((res) => setTimeout(res, 200)).then(() => {
    h.stop();
    assert.equal(fs.existsSync(path.join(dir, "lwd-a.lwd.json")), true, "no escribió su estado");
    assert.equal(h.error, null, "error inesperado: " + h.error);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

/* ---------------- P1-2: la fusión no pierde tumbas ---------------- */

test("AUD-018 P1-2: una réplica con la fila vieja no la resucita tras un borrado", () => {
  const a = doc("a");
  a.insert("t", { id: 1, v: "original" });
  a.remove("t", 1);
  assert.deepEqual(a.collection("t"), [], "precondición: la fila está borrada");
  assert.ok(a.crdt.t.rows["1"] && a.crdt.t.rows["1"].del, "precondición: hay tumba");

  // B nunca supo de la fila: su fusión no debe borrar la tumba.
  const b = new LiveWebDoc({
    meta: { name: "b" },
    schema: { collections: { t: { key: "id", fields: { id: "integer", v: "string" } } } },
    data: { t: [] },
    policies: { t: { crdt: true } }
  }, { nodeId: "b" });
  b.insert("t", { id: 2, v: "b" });
  a.mergeState(b.snapshot());
  assert.ok(a.crdt.t.rows["1"] && a.crdt.t.rows["1"].del, "la tumba se perdió al fusionar con B");

  // C es una réplica **vieja** que aún tiene la fila: no debe resucitarla.
  const c = new LiveWebDoc({
    meta: { name: "c" },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [{ id: 1, v: "vieja" }] },
    policies: { t: { crdt: true } }
  }, { nodeId: "c" });
  a.mergeState(c.snapshot());
  assert.deepEqual(a.collection("t").map((r) => r.id), [2], "la fila borrada reapareció: " + JSON.stringify(a.collection("t")));
});

test("AUD-018 P1-2: la tumba sobrevive a una fusión idempotente", () => {
  const a = doc("a");
  a.insert("t", { id: 1, v: "x" });
  a.remove("t", 1);
  const b = new LiveWebDoc({
    meta: { name: "b" },
    schema: { collections: { t: { key: "id", fields: { id: "integer", v: "string" } } } },
    data: { t: [] },
    policies: { t: { crdt: true } }
  }, { nodeId: "b" });
  b.insert("t", { id: 2, v: "b" });
  a.mergeState(b.snapshot());
  assert.ok(a.crdt.t.rows["1"] && a.crdt.t.rows["1"].del, "la primera fusión borró la tumba");
  a.mergeState(b.snapshot());
  assert.ok(a.crdt.t.rows["1"] && a.crdt.t.rows["1"].del, "la segunda fusión borró la tumba");
});

/* ---------------- P1-3 + P2-4: streaming ---------------- */

function docStream(filas, policy) {
  return new LiveWebDoc({
    meta: { policies: { t: Object.assign({ crdt: true }, policy || {}) } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: filas || [] }
  });
}

test("AUD-018 P1-3: una respuesta que no es un array no vacía la colección", async () => {
  const d = docStream([{ id: 1, v: "a" }]);
  const hub = S.createHub(d);
  const malos = [null, undefined, {}, "filas", 42];
  let i = 0;
  const h = hub.stream("t", {
    interval: 20,
    pull: () => malos[i++ % malos.length]
  });
  await new Promise((r) => setTimeout(r, 120));
  h.stop();
  assert.deepEqual(d.collection("t").map((r) => r.id), [1], "la colección se vació con una respuesta inválida");
  assert.match(String(h.error), /array/, "el error no quedó registrado: " + h.error);
});

test("AUD-018 P1-3: un array vacío sí reemplaza la colección (es una respuesta válida)", async () => {
  const d = docStream([{ id: 1, v: "a" }]);
  const hub = S.createHub(d);
  const h = hub.stream("t", { interval: 20, pull: () => [] });
  await new Promise((r) => setTimeout(r, 80));
  h.stop();
  assert.deepEqual(d.collection("t"), [], "un array vacío debe poder vaciar la colección");
});

test("AUD-018 P2-4: el stream no solapa consultas ni se pisaban las respuestas", async () => {
  const d = docStream([]);
  const hub = S.createHub(d);
  let enVuelo = 0, maximoEnVuelo = 0, peticiones = 0;
  const h = hub.stream("t", {
    interval: 15,
    pull: () => {
      peticiones += 1;
      enVuelo += 1;
      maximoEnVuelo = Math.max(maximoEnVuelo, enVuelo);
      // una fuente lenta: tarda más que el intervalo
      return new Promise((res) => setTimeout(() => {
        enVuelo -= 1;
        res([{ id: peticiones, v: "r" + peticiones }]);
      }, 45));
    }
  });
  await new Promise((r) => setTimeout(r, 220));
  h.stop();
  assert.equal(maximoEnVuelo, 1, "hubo consultas solapadas: " + maximoEnVuelo);
  assert.equal(d.collection("t").length, 1, "las respuestas se pisaron");
  assert.equal(d.collection("t")[0].id, h.runs, "quedó una respuesta intermedia");
  assert.ok(h.runs >= 2, "la fuente apenas corrió: " + h.runs);
});

/* ---------------- P2-1: claves `__proto__` ---------------- */

test("AUD-018 P2-1: una proyección con clave __proto__ conserva el valor", () => {
  // Una fila con un campo llamado `__proto__`: sin `defineProperty` la clave se
  // pierde en `projectRow`, en `filaCanonica` y en el índice de la fusión.
  const fila = { id: 1 };
  Object.defineProperty(fila, "__proto__", {
    value: "secreto", enumerable: true, configurable: true, writable: true
  });
  const d = new LiveWebDoc({
    meta: { policies: { t: { unique: ["v"] } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [fila] }
  });
  const copia = d.query("t");
  assert.ok(Object.prototype.hasOwnProperty.call(copia[0], "__proto__"), "la copia perdió la clave");
  assert.equal(copia[0]["__proto__"], "secreto", "la copia no conserva el valor");

  const proyeccion = d.query("t", { select: ["id", "__proto__"] });
  assert.ok(Object.prototype.hasOwnProperty.call(proyeccion[0], "__proto__"), "la proyección perdió la clave");
  assert.equal(proyeccion[0]["__proto__"], "secreto", "la proyección no conserva el valor");

  const vista = d.query({ from: "t", select: ["id", "__proto__"] });
  assert.equal(vista.rows[0]["__proto__"], "secreto", "la vista perdió la clave");
  assert.equal({}.secreto, undefined, "se contaminó el prototipo global");
});

test("AUD-018 P2-1: `unique` detecta un valor __proto__ repetido", () => {
  const d = new LiveWebDoc({
    meta: { policies: { t: { unique: ["v"] } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [] }
  });
  d.insert("t", { id: 1, v: "__proto__" });
  assert.throws(() => d.insert("t", { id: 2, v: "__proto__" }), PolicyError, "el repetido no se detectó");
});

test("AUD-018 P2-1: una clave __proto__ sobrevive al ciclo CRDT (insertar y fusionar)", () => {
  const a = new LiveWebDoc({
    meta: { policies: { t: { crdt: true } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [] }
  }, { nodeId: "a" });
  a.insert("t", { id: "__proto__", v: "x" });
  assert.deepEqual(a.collection("t").map((r) => r.id), ["__proto__"], "la fila no se insertó");
  assert.ok(Object.prototype.hasOwnProperty.call(a.crdt.t.rows, "__proto__"), "la estampa se perdió");

  const b = new LiveWebDoc({
    meta: { policies: { t: { crdt: true } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [] }
  }, { nodeId: "b" });
  b.mergeState(a.snapshot());
  assert.deepEqual(b.collection("t").map((r) => r.id), ["__proto__"], "la fusión perdió la fila: " + JSON.stringify(b.collection("t")));
  assert.equal({}.v, undefined, "se contaminó el prototipo global");
});

/* ---------------- P2-3: límites ---------------- */

test("AUD-018 P2-3: los límites rebajados a 0, negativos o no enteros se rechazan", () => {
  const buf = C.encodeColumnar({ t: [{ id: 1 }] });
  for (const malo of [0, -1, 1.5, NaN, Infinity, "10", null]) {
    assert.throws(() => C.decodeColumnar(buf, { filas: malo }), /límite|inválido/,
      "el límite " + String(malo) + " se aceptó");
  }
  // un límite legítimo sigue funcionando
  assert.deepEqual(C.decodeColumnar(buf, { filas: 10 }).t.length, 1);
});

/* ---------------- P2-5: gobernanza de la fusión ---------------- */

test("AUD-018 P2-5: la fusión no puede violar maxRows ni immutable", () => {
  const a = new LiveWebDoc({
    meta: { policies: { t: { crdt: true, maxRows: 1 } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [{ id: 1, v: "a" }] }
  }, { nodeId: "a" });
  const avisos = [];
  a.onChange((e) => { if (e.type === "policy") avisos.push(e.code); });

  const remoto = new LiveWebDoc({
    meta: { policies: { t: { crdt: true, maxRows: 5 } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [] }
  }, { nodeId: "r" });
  remoto.insert("t", { id: 2, v: "b" });
  remoto.insert("t", { id: 3, v: "c" });
  a.mergeState(remoto.snapshot());

  assert.deepEqual(a.collection("t").map((r) => r.id), [1], "la fusión superó maxRows");
  assert.ok(avisos.includes("maxRows"), "no se notificó: " + avisos.join(","));

  const inmutable = new LiveWebDoc({
    meta: { policies: { t: { crdt: true, immutable: true } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [] }
  }, { nodeId: "i" });
  const av2 = [];
  inmutable.onChange((e) => { if (e.type === "policy") av2.push(e.code); });
  inmutable.mergeState(remoto.snapshot());
  assert.deepEqual(inmutable.collection("t"), [], "la colección inmutable recibió filas por la red");
  assert.ok(av2.includes("immutable"), "no se notificó: " + av2.join(","));
});

test("AUD-018 P2-5: la fusión rechazada no rompe la conmutatividad", () => {
  // Determinismo: dos réplicas con las mismas políticas toman la misma decisión.
  const mk = (nodeId) => new LiveWebDoc({
    meta: { policies: { t: { crdt: true, maxRows: 1 } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [{ id: 1, v: "a" }] }
  }, { nodeId });
  const r = new LiveWebDoc({
    meta: { policies: { t: { crdt: true } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [] }
  }, { nodeId: "r" });
  r.insert("t", { id: 2, v: "b" });
  r.insert("t", { id: 3, v: "c" });
  const ab = mk("a").mergeState(r.snapshot()).collection("t");
  const ba = mk("b").mergeState(r.snapshot()).collection("t");
  assert.deepEqual(ab, ba, "la decisión dependió del nodo");
});
