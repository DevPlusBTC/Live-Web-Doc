"use strict";
/*! Minificación del runtime inline (eficiencia): el build debe shrinking y el
 * documento minificado debe seguir funcionando. Se omite si no hay terser. */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { build } = require("../tools/build-lwd.js");

let terser = null;
try { terser = require("terser"); } catch (e) { terser = null; }

let JSDOM = null;
try { JSDOM = require("jsdom").JSDOM; } catch (e) { JSDOM = null; }

const RAIZ = path.join(__dirname, "..");
const MODULOS = ["src/codec.js", "src/persist.js", "src/core.js", "src/lwd.js"];
const crudo = MODULOS.reduce((n, f) => n + fs.readFileSync(path.join(RAIZ, f), "utf8").length, 0);

test("minify: el runtime inline minificado es más pequeño que los fuentes", { skip: !terser }, async () => {
  const out = path.join(os.tmpdir(), "lwd-minify.lwd");
  await build(path.join(RAIZ, "examples/src/informe.json"), out, true, { json: true });
  const html = fs.readFileSync(out, "utf8");
  const INLINE = html.indexOf("<script>");
  const FIN = html.lastIndexOf("</script>");
  const inline = html.slice(INLINE, FIN).length;
  assert.ok(inline < crudo, `inline ${inline} no menor que los fuentes ${crudo}`);
  assert.ok(inline < crudo * 0.7, `minificación pobre: ${inline} frente a ${crudo}`);
});

test("minify: --no-minify deja el runtime tal cual", { skip: !terser }, async () => {
  const out = path.join(os.tmpdir(), "lwd-nominify.lwd");
  await build(path.join(RAIZ, "examples/src/informe.json"), out, true, { json: true, minify: false });
  const html = fs.readFileSync(out, "utf8");
  const INLINE = html.indexOf("<script>");
  const FIN = html.lastIndexOf("</script>");
  const inline = html.slice(INLINE, FIN).length;
  assert.ok(inline > crudo, `sin minificar debería parecerse a los fuentes (${inline} vs ${crudo})`);
});

// El artefacto minificado es lo que se abre en el navegador: debe funcionar.
test("minify: el documento con runtime minificado carga y renderiza", { skip: !terser || !JSDOM }, async () => {
  const out = path.join(os.tmpdir(), "lwd-minify-runtime.lwd");
  await build(path.join(RAIZ, "examples/src/informe.json"), out, true, { json: true });
  const dom = await JSDOM.fromFile(out, {
    runScripts: "dangerously",
    resources: "usable",
    pretendToBeVisual: true
  });
  await new Promise((resolve) => {
    if (dom.window.document.lwd) return resolve();
    dom.window.document.addEventListener("lwd:ready", () => resolve(), { once: true });
    setTimeout(resolve, 2000);
  });
  const d = dom.window.document;
  assert.ok(d.lwd, "document.lwd existe con el runtime minificado");
  assert.ok(d.querySelectorAll("#tabla-region tbody tr").length >= 3, "vistas renderizadas");
  assert.equal(typeof d.lwd.contractHash, "function", "API intacta tras minificar");
});
