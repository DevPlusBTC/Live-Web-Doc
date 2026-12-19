/*!
 * AUD-019 — regresiones de la segunda revisión adversarial (2026-12-19).
 *
 * Tres hallazgos, cada uno reproducido antes de corregir:
 *
 *   AUD-019-01  `fileHub` seguía los **enlaces simbólicos**: con
 *               `lwd-<id>.lwd.json` apuntando a un fichero ajeno, el estado se
 *               escribía fuera del directorio. Ahora la ruta enlazada se rechaza
 *               y la escritura es atómica (temporal + `rename`), que no atraviesa
 *               el enlace de destino.
 *   AUD-019-02  la fusión CRDT perdió un campo llamado `__proto__`:
 *               `row["__proto__"] = v` sobre un objeto normal no crea la clave.
 *               `mergeCrdtRow` define ahora las claves con `defineProperty`.
 *   AUD-019-03  `offset: 0` y `limit: 0` se convertían en `null`
 *               (`def.offset || null` y `d.get("offset") or None`).
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const RAIZ = path.resolve(__dirname, "..");
const { LiveWebDoc } = require("../src/core.js");
const T = require("../src/transport.js");

const CORE = fs.readFileSync(path.join(RAIZ, "src/core.js"), "utf8");
const CODEC = fs.readFileSync(path.join(RAIZ, "src/codec.js"), "utf8");
const LWD = fs.readFileSync(path.join(RAIZ, "src/lwd.js"), "utf8");

let JSDOM = null;
try { JSDOM = require("jsdom").JSDOM; } catch (e) { /* sin jsdom: se omite el caso JS */ }

function doc(nodeId) {
  return new LiveWebDoc({
    meta: { name: nodeId },
    schema: { collections: { t: { key: "id" } } },
    policies: { t: { crdt: true } }
  }, { nodeId: nodeId });
}

/* ---------------- AUD-019-01: enlaces simbólicos en fileHub ---------------- */

test("AUD-019-01: fileHub no sigue un symlink que apunte fuera del directorio", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-aud019-hub-"));
  const dir = path.join(base, "hub");
  fs.mkdirSync(dir);
  const fuera = path.join(base, "ajeno.json");
  fs.writeFileSync(fuera, "CONTENIDO AJENO", "utf8");
  fs.symlinkSync(fuera, path.join(dir, "lwd-x.lwd.json"));

  const d = doc("x");
  const h = T.fileHub(d, { dir: dir, peers: [], interval: 10 });
  await new Promise((r) => setTimeout(r, 250));
  h.stop();

  assert.equal(fs.readFileSync(fuera, "utf8"), "CONTENIDO AJENO", "el fichero ajeno fue sobrescrito");
  assert.match(String(h.error), /enlace simb[oó]lico/i);
  fs.rmSync(base, { recursive: true, force: true });
});

test("AUD-019-01: fileHub sigue escribiendo con normalidad sin symlink", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-aud019-ok-"));
  const dir = path.join(base, "hub");
  fs.mkdirSync(dir);
  const d = doc("x");
  const h = T.fileHub(d, { dir: dir, peers: [], interval: 10 });
  await new Promise((r) => setTimeout(r, 250));
  h.stop();
  assert.equal(h.error, null, "error inesperado: " + h.error);
  assert.ok(fs.existsSync(path.join(dir, "lwd-x.lwd.json")), "no se escribió el estado");
  fs.rmSync(base, { recursive: true, force: true });
});

test("AUD-019-01: si la escritura se interrumpe, el estado anterior no se corrompe", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-aud019-atom-"));
  const dir = path.join(base, "hub");
  fs.mkdirSync(dir);
  const d = doc("x");
  const h = T.fileHub(d, { dir: dir, peers: [], interval: 15 });
  await new Promise((r) => setTimeout(r, 120));
  h.stop();
  const ruta = path.join(dir, "lwd-x.lwd.json");
  assert.ok(fs.existsSync(ruta), "no se escribió el estado");
  const antes = fs.readFileSync(ruta, "utf8");

  /* Simula un corte a mitad: la escritura del estado se interrumpe dejando
   * basura. Con la escritura atómica (temporal + `rename`) el fichero
   * existente no se toca; con una escritura directa quedaría corrupto. */
  const fsReal = require("fs");
  const originalW = fsReal.writeFileSync;
  fsReal.writeFileSync = function (ruta, datos, opts) {
    if (String(ruta) === ruta) {
      originalW.call(fsReal, ruta, "CORRUPTO", "utf8");
      throw new Error("simulado: la escritura se interrumpió");
    }
    return originalW.apply(fsReal, arguments);
  };
  const h2 = T.fileHub(d, { dir: dir, peers: [], interval: 15 });
  try {
    await new Promise((r) => setTimeout(r, 120));
  } finally {
    h2.stop();
    fsReal.writeFileSync = originalW;
  }
  assert.equal(fs.readFileSync(ruta, "utf8"), antes, "el estado anterior se corrompió");
  fs.rmSync(base, { recursive: true, force: true });
});

/* ---------------- AUD-019-02: `__proto__` en la fusión CRDT ---------------- */

test("AUD-019-02: la fusión CRDT conserva un campo llamado __proto__", () => {
  // Un literal `{ "__proto__": v }` NO crea clave propia: hay que usar JSON.parse
  const filaA = JSON.parse('{"id":1,"__proto__":"valorA"}');
  const filaB = JSON.parse('{"id":1,"__proto__":"valorB"}');
  assert.ok(Object.prototype.hasOwnProperty.call(filaA, "__proto__"), "preparación inválida");

  const a = doc("a");
  const b = doc("b");
  a.insert("t", filaA);
  b.insert("t", filaB);
  a.mergeState(b.snapshot());

  const fila = a.collection("t").filter((r) => r.id === 1)[0];
  assert.ok(Object.prototype.hasOwnProperty.call(fila, "__proto__"), "el campo __proto__ se perdió en la fusión");
  assert.equal(fila["__proto__"], "valorB", "se conservó con el valor antiguo");
});

test("AUD-019-02: el estado fusionado serializa __proto__ como clave propia", () => {
  const a = doc("a");
  const b = doc("b");
  a.insert("t", JSON.parse('{"id":1,"__proto__":"valorA"}'));
  b.insert("t", JSON.parse('{"id":1,"__proto__":"valorB"}'));
  a.mergeState(b.snapshot());
  const json = JSON.stringify(a.collection("t")[0]);
  assert.match(json, /"__proto__"\s*:/, "la fila fusionada no conserva la clave");
});

/* ---------------- AUD-019-03: offset 0 y limit 0 ---------------- */

function parsePy(cuerpo) {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lwd-aud019-")), "doc.lwd");
  fs.writeFileSync(ruta, `<!doctype html><html><body>${cuerpo}</body></html>`, "utf8");
  const r = spawnSync("python3", ["-c",
    "import sys,json;sys.path.insert(0,'" + path.join(RAIZ, "python") + "');from lwdpy.parser import load_file;" +
    "d=load_file(sys.argv[1]);print(json.dumps({'views':d['views']}))",
    ruta], { encoding: "utf8" });
  fs.rmSync(path.dirname(ruta), { recursive: true, force: true });
  if (r.status !== 0) throw new Error("Python rechazó el documento: " + (r.stderr || "").slice(0, 200));
  return JSON.parse(r.stdout).views[0];
}

function parseJS(cuerpo) {
  const html = `<!doctype html><html><body><lwd-schema>{"collections":{}}</lwd-schema><lwd-data>{}</lwd-data></body></html>`;
  const dom = new JSDOM(html, { runScripts: "dangerously" });
  const w = dom.window;
  w.self = w;
  w.eval(CORE + "\n" + CODEC + "\n" + LWD);
  return new Promise((resolve) => {
    const listo = () => {
      try {
        w.document.body.innerHTML = cuerpo;
        resolve(w.LiveWebDocRuntime.parseDocument());
      } catch (e) { resolve({ error: String(e.message || e) }); }
    };
    if (w.document.lwd) return listo();
    w.document.addEventListener("lwd:ready", listo, { once: true });
    setTimeout(() => resolve({ error: "timeout" }), 1500);
  });
}

const CUERPO_CERO = '<lwd-view name="v">{"from":"t","offset":0,"limit":0}</lwd-view>';
const CUERPO_AUSENTE = '<lwd-view name="v">{"from":"t"}</lwd-view>';

test("AUD-019-03: offset 0 y limit 0 se conservan en Python", () => {
  const v = parsePy(CUERPO_CERO);
  assert.equal(v.offset, 0, "offset 0 se convirtió en " + JSON.stringify(v.offset));
  assert.equal(v.limit, 0, "limit 0 se convirtió en " + JSON.stringify(v.limit));
});

test("AUD-019-03: la ausencia de offset/limit sigue siendo null en Python", () => {
  const v = parsePy(CUERPO_AUSENTE);
  assert.equal(v.offset, null);
  assert.equal(v.limit, null);
});

test("AUD-019-03: offset 0 y limit 0 se conservan en el runtime JS", { skip: !JSDOM }, async () => {
  const p = await parseJS(CUERPO_CERO);
  assert.ok(!p.error, "el parser JS falló: " + p.error);
  assert.equal(p.views[0].offset, 0, "offset 0 se convirtió en " + JSON.stringify(p.views[0].offset));
  assert.equal(p.views[0].limit, 0, "limit 0 se convirtió en " + JSON.stringify(p.views[0].limit));
});

test("AUD-019-03: la ausencia de offset/limit sigue siendo null en JS", { skip: !JSDOM }, async () => {
  const p = await parseJS(CUERPO_AUSENTE);
  assert.ok(!p.error, "el parser JS falló: " + p.error);
  assert.equal(p.views[0].offset, null);
  assert.equal(p.views[0].limit, null);
});
