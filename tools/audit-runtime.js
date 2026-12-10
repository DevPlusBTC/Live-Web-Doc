#!/usr/bin/env node
"use strict";
/*
 * Auditoría adversarial del empaquetador y del runtime (no es parte de `npm test`).
 *   node tools/audit-runtime.js
 * Sale con 0 si no encuentra fallos; 1 si los hay.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { build } = require("../tools/build-lwd.js");

let JSDOM, VirtualConsole;
try {
  ({ JSDOM, VirtualConsole } = require("jsdom"));
} catch (e) {
  console.log("jsdom no instalado: se omite la auditoría de runtime (npm install).");
  process.exit(0);
}

let fallos = 0;
let casos = 0;
function ok(nombre, cond, detalle) {
  casos += 1;
  if (!cond) { fallos += 1; console.log("FALLO  " + nombre + "\n        " + (detalle || "")); }
}
function caso(nombre, fn) {
  casos += 1;
  try { fn(); } catch (e) { fallos += 1; console.log("FALLO  " + nombre + "\n        " + (e && e.message)); }
}

const tmp = (nombre, contenido) => {
  const p = path.join(os.tmpdir(), "lwd-audit-" + nombre);
  fs.writeFileSync(p, contenido, "utf8");
  return p;
};

function cargar(html) {
  const vc = new VirtualConsole();
  const logs = [];
  vc.on("error", (...a) => logs.push(a.join(" ")));
  vc.on("jsdomError", (e) => logs.push("jsdomError: " + e.message));
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc });
  return new Promise((resolve) => {
    const w = dom.window;
    if (w.document.lwd) return resolve({ w, logs });
    w.document.addEventListener("lwd:ready", () => resolve({ w, logs }), { once: true });
    setTimeout(() => resolve({ w, logs }), 2500);
  });
}

const base = (extra) => Object.assign({
  meta: { name: "audit-rt", title: "Audit", description: "descripción" },
  schema: { collections: { v: { key: "id", fields: { id: "number", a: "string", n: "number" } } } },
  data: { v: [{ id: 1, a: "x", n: 10 }, { id: 2, a: "y", n: 20 }] },
  provenance: { v: { source: "v.csv" } },
  views: [],
  body: "<h1>Audit</h1><div id=\"t\"></div>"
}, extra || {});

async function buildYCargar(doc, opts) {
  const p = tmp("doc-" + Math.random().toString(36).slice(2) + ".json", JSON.stringify(doc));
  const out = path.join(os.tmpdir(), "lwd-audit-" + Math.random().toString(36).slice(2) + ".lwd");
  await build(p, out, true, opts || { json: true });
  return cargar(fs.readFileSync(out, "utf8"));
}

(async () => {
  /* ---------------- build ---------------- */

  caso("build: vista plana con fromView emite la definición", async () => {
    const { w } = await buildYCargar(base({ views: [
      { name: "a", from: "v", select: ["id"] },
      { name: "b", fromView: "a", where: { id: 1 } }
    ] }));
    const html = fs.readFileSync(path.join(os.tmpdir(), "noimporta"), "utf8").catch(() => "");
    ok("document.lwd existe", !!w.document.lwd);
    ok("vista b registrada", w.document.lwd.viewNames().indexOf("b") !== -1, w.document.lwd.viewNames().join(","));
    ok("vista b se evalúa", w.document.lwd.view("b").rows.length === 1);
  });

  caso("build: vista sin from ni fromView no rompe el documento", async () => {
    const { w, logs } = await buildYCargar(base({ views: [{ name: "rota", select: ["id"] }] }));
    ok("document.lwd existe pese a la vista rota", !!w.document.lwd);
  });

  caso("build: descripción con </script> no cierra el bloque", async () => {
    const { w } = await buildYCargar(base({ meta: { name: "x", description: "cierre </script><script>alert(1)</script>" } }));
    ok("el documento sigue vivo", !!w.document.lwd);
  });

  caso("build: el JSON-LD no vuelca valores de los datos", async () => {
    const p = tmp("jsonld.json", JSON.stringify(base({ meta: { name: "x", description: "d" } })));
    const out = path.join(os.tmpdir(), "lwd-audit-jsonld.lwd");
    await build(p, out, true, { json: true });
    const html = fs.readFileSync(out, "utf8");
    const ld = html.slice(html.indexOf("application/ld+json"), html.indexOf("application/ld+json") + 4000);
    ok("el JSON-LD no incluye el valor y", !ld.includes("\"y\""), ld.slice(0, 120));
    ok("el JSON-LD incluye el nombre", ld.includes("audit-rt") || ld.includes("\"name\""), "");
  });

  /* ---------------- runtime ---------------- */

  caso("runtime: operador desconocido en una vista no rompe el documento", async () => {
    const { w, logs } = await buildYCargar(base({ views: [
      { name: "mala", target: "#t", render: "table", from: "v", where: { a: { noexiste: 1 } } },
      { name: "buena", target: "#t2", render: "table", from: "v", select: ["id"] }
    ], body: "<div id=\"t\"></div><div id=\"t2\"></div>" }));
    ok("document.lwd existe", !!w.document.lwd);
    let msg = "";
    try { w.document.lwd.view("mala"); } catch (e) { msg = e.message; }
    ok("la vista mala lanza error claro", /Operador no soportado/.test(msg), msg);
    ok("la vista buena funciona", w.document.lwd.view("buena").rows.length === 2);
  });

  caso("runtime: fromView inexistente no rompe el documento", async () => {
    const { w } = await buildYCargar(base({ views: [{ name: "rota", fromView: "nope" }] }));
    ok("document.lwd existe", !!w.document.lwd);
    let msg = "";
    try { w.document.lwd.view("rota"); } catch (e) { msg = e.message; }
    ok("lanza error claro", /no existe|no registrada|inexistente/i.test(msg), msg);
  });

  caso("runtime: vistas circulares no rompen el documento", async () => {
    const { w } = await buildYCargar(base({ views: [{ name: "A", fromView: "B" }, { name: "B", fromView: "A" }] }));
    ok("document.lwd existe", !!w.document.lwd);
    let msg = "";
    try { w.document.lwd.view("A"); } catch (e) { msg = e.message; }
    ok("lanza error de circularidad", /circular/i.test(msg), msg);
  });

  caso("runtime: target inexistente no rompe", async () => {
    const { w } = await buildYCargar(base({ views: [{ name: "v", target: "#noexiste", render: "table", from: "v" }] }));
    ok("document.lwd existe y la vista responde", w.document.lwd.view("v").rows.length === 2);
  });

  caso("runtime: body con script que lanza no impide lwd:ready", async () => {
    const { w } = await buildYCargar(base({ body: "<div id=\"t\"></div><script>throw new Error('fallo del autor');</script>" }));
    ok("document.lwd existe pese al script que lanza", !!w.document.lwd);
  });

  caso("runtime: evento lwd:policy al violar readOnly", async () => {
    const { w } = await buildYCargar(base({
      policies: { v: { readOnly: true } },
      body: "<div id=\"policy-warnings\" hidden></div>"
    }));
    let evento = null;
    w.document.addEventListener("lwd:policy", (e) => { evento = e.detail || e; });
    let msg = "";
    try { w.document.lwd.insert("v", { id: 3, a: "z", n: 5 }); } catch (e) { msg = e.message; }
    ok("el insert rechaza", /readOnly|solo lectura/i.test(msg), msg);
    ok("se emitió lwd:policy", !!evento, JSON.stringify(evento));
  });

  caso("runtime: save/load sin IndexedDB degrada a memoria", async () => {
    const { w } = await buildYCargar(base({}));
    ok("backend de persistencia no es IndexedDB en jsdom", w.document.lwd.backend() !== "indexeddb", w.document.lwd.backend());
    let error = "";
    try { await w.document.lwd.save(); } catch (e) { error = e.message; }
    ok("save no rompe", error === "", error);
    ok("hasState responde", typeof w.document.lwd.hasState() === "boolean");
  });

  caso("runtime: la API completa está presente", async () => {
    const { w } = await buildYCargar(base({}));
    const d = w.document.lwd;
    const faltan = ["doc", "ready", "collections", "collection", "view", "query", "setData", "insert",
      "update", "remove", "export", "viewNames", "provenanceFor", "agentContract", "viewProvenance",
      "batch", "rowCount", "save", "load", "hasState", "clearState", "toCSV", "fromCSV", "exportCSV",
      "backend", "capabilities", "contractHash", "contractFingerprint", "renderAll", "policyFor",
      "checkRow", "validate", "policies"].filter((k) => typeof d[k] === "undefined");
    ok("no faltan métodos", faltan.length === 0, "faltan: " + faltan.join(","));
  });

  console.log("\n" + casos + " casos, " + fallos + " fallos");
  process.exit(fallos ? 1 : 0);
})();
