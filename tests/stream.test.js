"use strict";
/*! Red local (Ola 3): suscripción empujada, streaming de fuentes y sync CRDT
 * entre pestañas vía BroadcastChannel, sin servidor. */

const test = require("node:test");
const assert = require("node:assert/strict");
const { LiveWebDoc } = require("../src/core");
const { createHub, tieneBroadcastChannel } = require("../src/stream");

function docCrdt(filas) {
  return new LiveWebDoc({
    meta: { policies: { t: { crdt: true } }, name: "prueba" },
    schema: { collections: { t: { key: "id", fields: { id: "number", x: "string" } } } },
    data: { t: filas || [] }
  });
}

test("stream: subscribe recibe cambios de su colección", () => {
  const d = docCrdt([{ id: 1, x: "a" }]);
  const hub = createHub(d);
  const vistos = [];
  const off = hub.subscribe("t", (e) => vistos.push(e));
  d.insert("t", { id: 2, x: "b" });
  assert.equal(vistos.length, 1);
  assert.deepEqual(Object.keys(vistos[0].rows), ["t"]);
  assert.equal(vistos[0].rows.t.length, 2);
  off();
  d.insert("t", { id: 3, x: "c" });
  assert.equal(vistos.length, 1, "al cancelar no llegan más");
});

test("stream: subscribe sin colepción recibe todas las colecciones", () => {
  const d = docCrdt([{ id: 1, x: "a" }]);
  const hub = createHub(d);
  const vistos = [];
  hub.subscribe((e) => vistos.push(e.collections));
  d.insert("t", { id: 2, x: "b" });
  assert.ok(vistos.length >= 1);
  assert.ok(vistos[0].indexOf("t") !== -1);
});

test("stream: una fuente con pull aplica las filas y es cancelable", async () => {
  const d = docCrdt([]);
  const hub = createHub(d);
  let llamadas = 0;
  const handle = hub.stream("t", {
    interval: 20,
    pull: () => [{ id: ++llamadas, x: "r" + llamadas }]
  });
  await new Promise((r) => setTimeout(r, 90));
  handle.stop();
  assert.ok(handle.runs >= 1, "la fuente corrió al menos una vez");
  assert.equal(d.collection("t").length, 1, "cada pull reemplazó la colección");
  assert.equal(d.collection("t")[0].id, handle.runs, "la última respuesta es la que queda");
  assert.ok(typeof handle.last === "string" && handle.last.length > 0, "registra la hora del último pull");
});

test("stream: una respuesta que no es un array no vacía la colección", async () => {
  const d = docCrdt([{ id: 1, x: "a" }]);
  const hub = createHub(d);
  let llamadas = 0;
  const handle = hub.stream("t", {
    interval: 20,
    pull: () => { llamadas++; return llamadas === 1 ? { id: 2 } : [{ id: 1, x: "a" }]; }
  });
  await new Promise((r) => setTimeout(r, 130));
  handle.stop();
  assert.equal(d.collection("t").length, 1, "la colección se vació con una respuesta que no era un array");
  assert.equal(d.collection("t")[0].id, 1, "se perdió la fila que ya estaba");
  /* El diagnóstico es del stream, no de `setData`: si el stream aceptara la
   * respuesta y se la pasara a `setData`, el mensaje sería el de `setData`. */
  assert.match(String(handle.error), /fuente devolvió/i, "el stream no rechazó la respuesta: " + handle.error);
});

test("stream: un pull que falla no rompe el hub y registra el error", async () => {
  const d = docCrdt([]);
  const hub = createHub(d);
  const handle = hub.stream("t", { interval: 15, pull: () => Promise.reject(new Error("fuente caída")) });
  await new Promise((r) => setTimeout(r, 50));
  handle.stop();
  assert.match(handle.error, /fuente caída/);
  assert.equal(d.collection("t").length, 0);
});

test("stream: la fuente pasa por gobernanza y CRDT", async () => {
  const d = new LiveWebDoc({
    meta: { policies: { t: { crdt: true, required: ["id", "x"] } } },
    schema: { collections: { t: { key: "id" } } },
    data: { t: [] }
  });
  const hub = createHub(d);
  const avisos = [];
  d.onChange((e) => { if (e.type === "policy") avisos.push(e.code); });
  const handle = hub.stream("t", { interval: 15, pull: () => [{ id: 1 }] }); // falta x
  await new Promise((r) => setTimeout(r, 40));
  handle.stop();
  assert.ok(avisos.includes("required"), "la fuente respeta las políticas");
});

test("stream: sync fusiona dos documentos en proceso (BroadcastChannel)", { skip: !tieneBroadcastChannel() }, async () => {
  const a = docCrdt([{ id: 1, x: "a" }]);
  const b = docCrdt([{ id: 1, x: "b" }, { id: 2, x: "b2" }]);
  b.nodeId = "nodo-b";
  const ha = createHub(a);
  const hb = createHub(b);
  const sa = ha.sync({ channel: "lwd-test-" + Date.now() });
  const sb = hb.sync({ channel: sa.canal });
  assert.equal(sa.soportado, true);

  // que el otro documento cambie: debe llegar la fusión
  b.insert("t", { id: 3, x: "b3" });
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(a.collection("t").some((r) => r.id === 3), "la fila remota llegó a A");
  assert.ok(b.collection("t").some((r) => r.id === 2), "B conserva lo suyo");

  // A responde y B se entera
  a.insert("t", { id: 4, x: "a4" });
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(b.collection("t").some((r) => r.id === 4), "la fila de A llegó a B");
  assert.deepEqual(
    a.collection("t").map((r) => r.id).sort(),
    b.collection("t").map((r) => r.id).sort(),
    "ambas réplicas convergen al mismo conjunto"
  );
  sa.stop();
  sb.stop();
});

test("stream: sync sin BroadcastChannel degrada con soportado=false", { skip: tieneBroadcastChannel() }, () => {
  const d = docCrdt([{ id: 1, x: "a" }]);
  const h = createHub(d).sync({ channel: "x" });
  assert.equal(h.soportado, false);
  h.stop();
});

test("stream: un pull que viola políticas no detiene el ciclo ni corrompe el estado", async () => {
  const d = docCrdt([{ id: 1, x: "a" }]);
  d._policies.t.maxRows = 1;
  const hub = createHub(d);
  let veces = 0;
  const h = hub.stream("t", {
    interval: 20,
    immediate: true,
    pull: () => {
      veces += 1;
      return [
        { id: 1, x: "a" },
        { id: 2, x: "b" }
      ];
    }
  });
  await new Promise((r) => setTimeout(r, 120));
  h.stop();
  assert.ok(veces >= 2, "el stream se detuvo tras el error: " + veces);
  assert.ok(h.error, "el error no quedó registrado");
  assert.equal(d.collection("t").length, 1, "el estado quedó corrupto tras la violación");
});

test("stream: un pull que lanza queda aislado y el error se registra", async () => {
  const d = docCrdt([{ id: 1, x: "a" }]);
  const hub = createHub(d);
  let veces = 0;
  const h = hub.stream("t", {
    interval: 20,
    immediate: true,
    pull: () => {
      veces += 1;
      if (veces === 1) throw new Error("fallo puntual");
      return [{ id: 9, x: "y" }];
    }
  });
  await new Promise((r) => setTimeout(r, 120));
  h.stop();
  assert.ok(veces >= 2, "el stream se detuvo tras el fallo");
  assert.match(String((h.error && h.error.message) || h.error), /fallo puntual/);
  assert.deepEqual(d.collection("t").map((r) => r.id), [9], "el pull posterior no se aplicó");
});

test("subscribe: colección concreta vs todas", () => {
  const d = docCrdt([{ id: 1, x: "a" }]);
  const hub = createHub(d);
  const todas = [];
  const una = [];
  hub.subscribe(null, (e) => todas.push(e));
  hub.subscribe("t", (e) => una.push(e));
  d.insert("t", { id: 2, x: "b" });
  d.insert("otra", { id: 3, x: "c" });
  assert.equal(todas.length, 2, "subscribe(null) no vio todos los cambios");
  assert.equal(una.length, 1, 'subscribe("t") recibió cambios de otra colección');
  assert.deepEqual(una[0].collections, ["t"]);
  assert.ok(una[0].revision > 0, "sin revision");
});

test("stream: sync no entra en eco una vez convergado", { skip: !tieneBroadcastChannel() }, async () => {
  const a = docCrdt([{ id: 1, x: "a" }]);
  const b = docCrdt([{ id: 1, x: "a" }]);
  const hub = createHub(a);
  const sa = hub.sync({ channel: "eco-" + Date.now() });
  const sb = createHub(b).sync({ channel: sa.canal });
  await new Promise((r) => setTimeout(r, 400));
  const estable = sa.mensajes;
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(sa.mensajes, estable, "eco: los envíos no se estabilizaron (" + estable + " -> " + sa.mensajes + ")");
  sa.stop();
  sb.stop();
});
