#!/usr/bin/env node
"use strict";
/*
 * Auditoría adversarial de la red local (stream + transporte).
 *   node tools/audit-net.js
 */
const { LiveWebDoc } = require("../src/core.js");
const LWDStream = require("../src/stream.js");
const LWDTransport = require("../src/transport.js");

let fallos = 0, casos = 0;
function ok(nombre, cond, detalle) {
  casos += 1;
  if (!cond) { fallos += 1; console.log("FALLO  " + nombre + "\n        " + (detalle || "")); }
}
async function caso(nombre, fn) {
  casos += 1;
  try { await fn(); } catch (e) { fallos += 1; console.log("FALLO  " + nombre + "\n        " + (e && e.message)); }
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function doc(nodo, filas) {
  return new LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", a: "string" } } } },
    data: { v: filas || [] }, provenance: {}, meta: {}, views: [],
    policies: { v: { crdt: true } }, nodeId: nodo
  });
}

(async () => {
  await caso("stream: pull que lanza no detiene el ciclo", async () => {
    const d = doc("A");
    let llamadas = 0;
    const h = LWDStream.createHub(d);
    const handle = h.stream("v", {
      interval: 10,
      pull: function () {
        llamadas += 1;
        if (llamadas === 1) throw new Error("fallo de red");
        return [{ id: 1, a: "x" }];
      }
    });
    await espera(60);
    handle.stop();
    ok("el stream sigue vivo tras el error", llamadas >= 2, "llamadas=" + llamadas);
    ok("aplicó los datos del segundo intento", d.collection("v").length === 1, "filas=" + d.collection("v").length);
  });

  await caso("stream: interval corto y stop limpio", async () => {
    const d = doc("A");
    const h = LWDStream.createHub(d);
    const handle = h.stream("v", { interval: 10, pull: () => [{ id: 1, a: "x" }] });
    await espera(40);
    handle.stop();
    const n = h.stats();
    ok("stats responde", typeof n === "object", JSON.stringify(n));
    ok("tras stop no crece", (await (async () => { await espera(40); return d.collection("v").length; })()) === 1);
  });

  await caso("stream: colección inexistente no rompe", async () => {
    const d = doc("A");
    const h = LWDStream.createHub(d);
    let msg = "";
    try { h.stream("nope", { interval: 10, pull: () => [{ id: 1 }] }); } catch (e) { msg = e.message; }
    ok("stream sobre colección inexistente no lanza al crearse", msg === "", msg);
  });

  await caso("subscribe recibe cambios y se puede cancelar", async () => {
    const d = doc("A", [{ id: 1, a: "x" }]);
    const h = LWDStream.createHub(d);
    let avisos = 0;
    const off = h.subscribe("v", () => { avisos += 1; });
    d.insert("v", { id: 2, a: "y" });
    off();
    d.insert("v", { id: 3, a: "z" });
    ok("un aviso antes de cancelar", avisos === 1, "avisos=" + avisos);
  });

  await caso("subscribe(null) recibe todas las colecciones", async () => {
    const d = new LiveWebDoc({
      schema: { collections: { v: { key: "id", fields: { id: "number" } }, w: { key: "id", fields: { id: "number" } } } },
      data: { v: [{ id: 1 }], w: [{ id: 2 }] }, provenance: {}, meta: {}, views: []
    });
    const h = LWDStream.createHub(d);
    let avisos = 0;
    const off = h.subscribe(null, () => { avisos += 1; });
    d.insert("w", { id: 3 });
    off();
    ok("aviso en la otra colección", avisos === 1, "avisos=" + avisos);
  });

  await caso("busHub: dos máquinas convergen y no entran en eco", async () => {
    const a = doc("A", [{ id: 1, a: "a" }]);
    const b = doc("B", [{ id: 2, a: "b" }]);
    const bus = { subs: [], send(m) { this.subs.slice().forEach((f) => f(m)); }, subscribe(f) { this.subs.push(f); } };
    const ha = LWDTransport.busHub(a, { send: (m) => bus.send(m), onMessage: (f) => bus.subscribe(f) });
    const hb = LWDTransport.busHub(b, { send: (m) => bus.send(m), onMessage: (f) => bus.subscribe(f) });
    await espera(120);
    ok("A tiene 2 filas", a.collection("v").length === 2, "filas=" + a.collection("v").length);
    ok("B tiene 2 filas", b.collection("v").length === 2, "filas=" + b.collection("v").length);
    ok("sin eco: envíos acotados", ha.envios <= 4 && hb.envios <= 4, "A=" + ha.envios + " B=" + hb.envios);
    ha.stop(); hb.stop();
  });

  await caso("busHub: mensaje malformado no rompe", async () => {
    const a = doc("A", [{ id: 1, a: "a" }]);
    const h = LWDTransport.busHub(a, { send: () => {}, onMessage: (f) => { try { f(null); f({}); f({ data: "no" }); } catch (e) { throw e; } } });
    await espera(20);
    ok("sigue vivo", a.collection("v").length === 1);
    h.stop();
  });

  await caso("normalizarPeers descarta el propio nodo y acepta objetos", () => {
    const d = doc("A");
    const p = LWDTransport.normalizarPeers([{ nodeId: "A" }, { nodeId: "B" }, "C", null, 5], d);
    ok("descarta el propio nodo, nulos y números", p.length === 2 && p[0] === "B" && p[1] === "C", JSON.stringify(p));
  });

  await caso("httpHub: errores de red aislados", async () => {
    const d = doc("A", [{ id: 1, a: "a" }]);
    const h = LWDTransport.httpHub(d, {
      peers: ["B"],
      baseURL: "http://127.0.0.1:9",
      fetch: () => Promise.reject(new Error("ECONNREFUSED")),
      pollMs: 10
    });
    await espera(60);
    ok("el error queda registrado", !!h.error, String(h.error));
    ok("el documento sigue con sus datos", d.collection("v").length === 1);
    h.stop();
  });

  await caso("sync responde sin romper (con o sin BroadcastChannel)", () => {
    const d = doc("A", [{ id: 1, a: "a" }]);
    const h = LWDStream.createHub(d);
    const s = h.sync();
    ok("sync responde un handle", s && typeof s.soportado === "boolean", JSON.stringify(s));
    ok("el canal es null o un nombre de canal", s.canal === null || typeof s.canal === "string", JSON.stringify(s));
  });

  console.log("\n" + casos + " casos, " + fallos + " fallos");
  process.exit(fallos ? 1 : 0);
})();
