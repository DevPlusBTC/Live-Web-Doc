/*!
 * Diferencial JS ↔ Python del **parser de HTML** (AUD-018 P2).
 *
 * El runtime de referencia (``src/lwd.js``) y la segunda implementación
 * (``python/lwdpy/parser.py``) deben leer el mismo documento. Aquí se comparan
 * sobre casos de HTML real: atributos con comillas simples o sin comillas, un
 * ``>`` dentro de un atributo, comentarios dentro del bloque, meta sin
 * comillas y bloques en mayúsculas.
 *
 * Requiere ``jsdom`` (devDependency); sin él el test se omite.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

let JSDOM;
try {
  JSDOM = require("jsdom").JSDOM;
} catch (e) {
  JSDOM = null;
}

const RAIZ = path.resolve(__dirname, "..");
const CORE = fs.readFileSync(path.join(RAIZ, "src/core.js"), "utf8");
const CODEC = fs.readFileSync(path.join(RAIZ, "src/codec.js"), "utf8");
const LWD = fs.readFileSync(path.join(RAIZ, "src/lwd.js"), "utf8");

const CASOS = {
  simple: `<lwd-schema>{"collections":{"t":{"key":"id"}}}</lwd-schema><lwd-data>{"t":[{"id":1}]}</lwd-data>`,
  comillasSimples: `<lwd-view name='v' description='x'></lwd-view><lwd-schema>{"collections":{}}</lwd-schema>`,
  mayorEnAttr: `<lwd-view name="v" title="a>b">{"from":"t"}</lwd-view><lwd-schema>{"collections":{}}</lwd-schema>`,
  mayusculas: `<LWD-SCHEMA>{"collections":{}}</LWD-SCHEMA><LWD-DATA>{"t":[]}</LWD-DATA>`,
  comentario: `<lwd-schema><!-- c -->{"collections":{"t":{"key":"id"}}}</lwd-schema>`,
  metaSinComillas: `<meta name=livewebdoc content=0.2><lwd-agent>{"name":"a"}</lwd-agent>`,
  dataAttrs: `<lwd-data format="json" encoding="identity">{"t":[{"id":1}]}</lwd-data>`,
  viewJSON: `<lwd-view name="b">{"fromView":"a","where":{"x":1}}</lwd-view><lwd-view name="a">{"from":"t"}</lwd-view>`,
  viewCero: `<lwd-view name="v">{"from":"t","offset":0,"limit":0}</lwd-view>`,
  attrSinComillas: `<lwd-view name=v></lwd-view>`,
  viewAttrs: `<lwd-view name="v" description="d" target="#x" render="list" label="L">{"from":"t"}</lwd-view>`
};

function normaliza(v) {
  return JSON.parse(JSON.stringify(v, (k, val) => (val === undefined ? null : val)));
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
        const p = w.LiveWebDocRuntime.parseDocument();
        resolve({ ok: true, data: normaliza({ schema: p.schema, views: p.views, meta: p.meta, dataFormat: p.dataFormat }) });
      } catch (e) { resolve({ ok: false, error: String(e.message || e) }); }
    };
    if (w.document.lwd) return listo();
    w.document.addEventListener("lwd:ready", listo, { once: true });
    setTimeout(() => resolve({ ok: false, error: "timeout" }), 1500);
  });
}

function parsePy(cuerpo) {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lwd-py-")), "doc.lwd");
  fs.writeFileSync(ruta, `<!doctype html><html><body>${cuerpo}</body></html>`, "utf8");
  const r = spawnSync("python3", ["-c",
    "import sys,json;sys.path.insert(0,'" + path.join(RAIZ, "python") + "');from lwdpy.parser import load_file;" +
    "d=load_file(sys.argv[1]);print(json.dumps({'schema':d['schema'],'views':d['views'],'meta':d['meta'],'dataFormat':d['dataFormat']},default=str))",
    ruta], { encoding: "utf8" });
  fs.rmSync(path.dirname(ruta), { recursive: true, force: true });
  if (r.status !== 0) return { ok: false, error: "rechazado" };
  return { ok: true, data: normaliza(JSON.parse(r.stdout)) };
}

test("AUD-018 P2: el parser de Python coincide con el runtime en HTML real", { skip: !JSDOM }, async () => {
  let diferencias = 0;
  for (const [nombre, cuerpo] of Object.entries(CASOS)) {
    const js = await parseJS(cuerpo);
    const py = parsePy(cuerpo);
    // Ambos deben aceptar o rechazar; si aceptan, el contenido debe ser igual.
    assert.equal(js.ok, py.ok, nombre + ": uno acepta y el otro no (js=" + js.ok + ", py=" + py.ok + ")");
    if (js.ok) assert.deepEqual(js.data, py.data, nombre + ": contenido distinto");
    else diferencias++;
  }
  assert.equal(diferencias, 0, "ningún caso debe rechazar: " + diferencias);
});

test("AUD-019-03: el cero de offset/limit no se normaliza a null", { skip: !JSDOM }, async () => {
  const js = await parseJS(CASOS.viewCero);
  const py = await parsePy(CASOS.viewCero);
  assert.equal(js.ok, true);
  assert.equal(py.ok, true);
  assert.equal(js.data.views[0].offset, 0, "JS convirtió offset 0 en " + JSON.stringify(js.data.views[0].offset));
  assert.equal(js.data.views[0].limit, 0, "JS convirtió limit 0 en " + JSON.stringify(js.data.views[0].limit));
  assert.equal(py.data.views[0].offset, 0, "Python convirtió offset 0 en " + JSON.stringify(py.data.views[0].offset));
  assert.equal(py.data.views[0].limit, 0, "Python convirtió limit 0 en " + JSON.stringify(py.data.views[0].limit));
});
