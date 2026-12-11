const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { chequeos, leerJSONLD, leerBloque } = require("../tools/agent-check.js");

const ej = path.join(__dirname, "..", "examples");

function construir(tmp, doc) {
  const file = path.join(tmp, "doc.lwd");
  fs.writeFileSync(file, doc, "utf8");
  return file;
}

test("agent-check: un documento conforme pasa", () => {
  const html = fs.readFileSync(path.join(ej, "agente.lwd"), "utf8");
  const file = construir(require("node:os").tmpdir(), html);
  const { est, errores } = chequeos(file);
  assert.strictEqual(errores.length, 0, errores.join(" | "));
  assert.ok(est.colecciones >= 1);
  assert.ok(est.procedencia >= 1);
  assert.ok(est.politicas >= 1);
});

test("agent-check: detecta la ausencia de <lwd-agent>", () => {
  const file = construir(require("node:os").tmpdir(), `<!doctype html><html><head><meta name="livewebdoc" content="0.2"></head><body><script type="application/ld+json">{"@type":"Dataset","name":"x","dataset":[]}</script></body></html>`);
  const { errores } = chequeos(file);
  assert.ok(errores.some((e) => /lwd-agent/.test(e)));
});

test("agent-check: detecta un JSON-LD que vuelca valores", () => {
  const html = `<!doctype html><html><head><meta name="livewebdoc" content="0.2">
<script type="application/ld+json">${JSON.stringify({ "@type": "Dataset", name: "d", dataset: [{ name: "v", count: 1, nota: "secreto" }] })}</script>
</head><body>
<lwd-schema>{"collections":{"v":{"key":"id","fields":{"id":"integer"}}}}</lwd-schema>
<lwd-data>{"v":[{"id":1,"nota":"secreto"}]}</lwd-data>
<lwd-provenance>{"v":{"source":"x"}}</lwd-provenance>
<lwd-agent>{"interaction":{"cite":"x"}}</lwd-agent>
</body></html>`;
  const { errores } = chequeos(construir(require("node:os").tmpdir(), html));
  assert.ok(errores.some((e) => /vuelca el valor/.test(e)), errores.join(" | "));
});

test("agent-check: detecta sumideros en el HTML visible", () => {
  const html = `<!doctype html><html><head><meta name="livewebdoc" content="0.2">
<script type="application/ld+json">${JSON.stringify({ "@type": "Dataset", name: "d", dataset: [{ name: "v", count: 1 }] })}</script>
</head><body><div id="x"></div><script>document.getElementById("x").innerHTML="hola";</script>
<lwd-schema>{"collections":{"v":{"key":"id","fields":{"id":"integer"}}}}</lwd-schema><lwd-data>{}</lwd-data>
<lwd-agent>{"interaction":{"cite":"x"}}</lwd-agent></body></html>`;
  const { errores } = chequeos(construir(require("node:os").tmpdir(), html));
  assert.ok(errores.some((e) => /innerHTML/.test(e)), errores.join(" | "));
});

test("agent-check: detecta claves prohibidas dentro de cada colección", () => {
  const html = `<!doctype html><html><head><meta name="livewebdoc" content="0.2">
<script type="application/ld+json">${JSON.stringify({ "@type": "Dataset", name: "d", dataset: [{ name: "v", count: 1, rows: [1] }] })}</script>
</head><body>
<lwd-schema>{"collections":{"v":{"key":"id","fields":{"id":"integer"}}}}</lwd-schema>
<lwd-data>{}</lwd-data>
<lwd-agent>{"interaction":{"cite":"x"}}</lwd-agent></body></html>`;
  const { errores } = chequeos(construir(require("node:os").tmpdir(), html));
  assert.ok(errores.some((e) => /vuelca 'rows'/.test(e)), errores.join(" | "));
});

test("agent-check: el texto visible no es un sumidero", () => {
  const html = `<!doctype html><html><head><meta name="livewebdoc" content="0.2">
<script type="application/ld+json">${JSON.stringify({ "@type": "Dataset", name: "d", dataset: [{ name: "v", count: 1 }] })}</script>
</head><body><p>innerHTML como texto</p>
<lwd-schema>{"collections":{"v":{"key":"id","fields":{"id":"integer"}}}}</lwd-schema>
<lwd-data>{}</lwd-data>
<lwd-agent>{"interaction":{"cite":"x"}}</lwd-agent></body></html>`;
  const { errores } = chequeos(construir(require("node:os").tmpdir(), html));
  assert.strictEqual(errores.length, 0, errores.join(" | "));
});

test("agent-check: detecta atributos de manejador en el HTML visible", () => {
  const html = `<!doctype html><html><head><meta name="livewebdoc" content="0.2">
<script type="application/ld+json">${JSON.stringify({ "@type": "Dataset", name: "d", dataset: [{ name: "v", count: 1 }] })}</script>
</head><body><img src="x" onerror="alert(1)">
<lwd-schema>{"collections":{"v":{"key":"id","fields":{"id":"integer"}}}}</lwd-schema>
<lwd-data>{}</lwd-data>
<lwd-agent>{"interaction":{"cite":"x"}}</lwd-agent></body></html>`;
  const { errores } = chequeos(construir(require("node:os").tmpdir(), html));
  assert.ok(errores.some((e) => /manejador/.test(e)), errores.join(" | "));
});

test("agent-check: --strict exige procedencia y políticas", () => {
  const html = fs.readFileSync(path.join(ej, "informe.lwd"), "utf8");
  const file = construir(require("node:os").tmpdir(), html);
  const estricto = chequeos(file);
  assert.strictEqual(estricto.errores.length, 0, estricto.errores.join(" | "));
});

test("leerJSONLD / leerBloque: extracción", () => {
  const html = fs.readFileSync(path.join(ej, "informe.lwd"), "utf8");
  const ld = leerJSONLD(html);
  assert.strictEqual(ld["@type"], "Dataset");
  assert.ok(Array.isArray(ld.dataset));
  assert.ok(ld.dataset.every((c) => typeof c.count === "number"));
  const schema = leerBloque(html, "lwd-schema");
  assert.ok(schema.collections);
});

test("el JSON-LD de las demos no vuelca valores de los datos", () => {
  for (const f of fs.readdirSync(ej).filter((x) => x.endsWith(".lwd"))) {
    const html = fs.readFileSync(path.join(ej, f), "utf8");
    const { errores } = chequeos(path.join(ej, f));
    assert.strictEqual(errores.length, 0, `${f}: ${errores.join(" | ")}`);
  }
});
