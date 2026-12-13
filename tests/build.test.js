"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { build } = require("../tools/build-lwd.js");

function tmp(name, content) {
  const p = path.join(os.tmpdir(), "lwd-test-" + name);
  fs.writeFileSync(p, content, "utf8");
  return p;
}

test("build genera un .lwd autocontenido con runtime inline", async () => {
  const input = tmp("in.json", JSON.stringify({
    meta: { name: "demo", title: "Demo", description: "demo" },
    schema: { collections: { ventas: { key: "id", fields: { id: "number" } } } },
    data: { ventas: [{ id: 1 }] },
    provenance: {},
    views: [{ name: "v", target: "#v", render: "table", definition: { from: "ventas", select: ["id"] } }],
    body: "<h1>Demo</h1><div id=\"v\"></div>"
  }));
  const output = path.join(os.tmpdir(), "lwd-test-out.lwd");
  await build(input, output, true);
  const html = fs.readFileSync(output, "utf8");
  assert.ok(html.includes('<meta name="livewebdoc" content="0.2">'));
  assert.ok(html.includes("<lwd-schema>"));
  assert.ok(html.includes("<lwd-agent>"));
  assert.ok(html.includes('name="v"'));
  assert.ok(html.includes("LiveWebDocCore"));
  assert.ok(html.includes("LiveWebDocRuntime"));
  assert.ok(!html.includes('src="src/core.js"'));
  // Por defecto los datos NO van como texto: son columnares comprimidos.
  const tags = html.split("\n").filter((l) => l.trimStart().startsWith("<lwd-data"));
  assert.equal(tags.length, 1, "una sola etiqueta <lwd-data>");
  assert.ok(tags[0].includes('format="columnar"'), "formato columnar por defecto: " + tags[0]);
  // El BLOQUE DE DATOS no debe llevar los valores en texto (el esquema sí es JSON legible).
  const datos = html.slice(html.indexOf(tags[0]), html.indexOf("</lwd-data>"));
  assert.ok(!datos.includes('"ventas":['), "los datos no deben ir en texto dentro de <lwd-data>");
  assert.ok(!datos.includes('"id"'), "ni los campos en texto");
  fs.unlinkSync(input);
  fs.unlinkSync(output);
});

test("build --json emite el modo legible (depuración)", async () => {
  const input = tmp("in-json.json", JSON.stringify({
    meta: { name: "demo-json" },
    schema: { collections: { t: { key: "id", fields: { id: "integer" } } } },
    data: { t: [{ id: 1 }] },
    provenance: {},
    views: []
  }));
  const output = path.join(os.tmpdir(), "lwd-test-json.lwd");
  await build(input, output, true, { json: true });
  const html = fs.readFileSync(output, "utf8");
  const tags = html.split("\n").filter((l) => l.trimStart().startsWith("<lwd-data"));
  assert.equal(tags.length, 1);
  assert.equal(tags[0].trim(), "<lwd-data>", "modo legible: " + tags[0]);
  assert.ok(html.includes('"ventas"') || html.includes('"t"'), "en modo legible los datos son texto");
  fs.unlinkSync(input);
  fs.unlinkSync(output);
});

test("build (por defecto) emite la forma columnar comprimida", async () => {
  const input = tmp("in3.json", JSON.stringify({
    meta: { name: "demo3", title: "Demo columnar" },
    schema: { collections: { ventas: { key: "id", fields: { id: "integer", monto: "number" } } } },
    data: { ventas: [{ id: 1, monto: 10 }, { id: 2, monto: 20.5 }] },
    provenance: {},
    views: []
  }));
  const output = path.join(os.tmpdir(), "lwd-test-out3.lwd");
  await build(input, output, true);
  const html = fs.readFileSync(output, "utf8");
  // Solo la etiqueta real (al inicio de línea); los comentarios inline no cuentan.
  const tags = html.split("\n").filter((l) => l.trimStart().startsWith("<lwd-data"));
  assert.equal(tags.length, 1, "debe haber un solo <lwd-data>: " + tags.length);
  assert.ok(tags[0].includes('format="columnar"'), "formato columnar");
  assert.ok(tags[0].includes('encoding="gzip"'), "compresión gzip");
  assert.ok(html.includes("LWDCodec"), "runtime del códec inline");
  fs.unlinkSync(input);
  fs.unlinkSync(output);
});

test("build columnar con --no-gzip no declara encoding", async () => {
  const input = tmp("in4.json", JSON.stringify({
    meta: { name: "demo4" },
    schema: { collections: { t: { key: "id", fields: { id: "integer" } } } },
    data: { t: [{ id: 1 }] },
    provenance: {},
    views: []
  }));
  const output = path.join(os.tmpdir(), "lwd-test-out4.lwd");
  await build(input, output, true, { gzip: false });
  const html = fs.readFileSync(output, "utf8");
  const tags = html.split("\n").filter((l) => l.trimStart().startsWith("<lwd-data"));
  assert.equal(tags.length, 1, "debe haber un solo <lwd-data>: " + tags.length);
  assert.ok(tags[0].includes('format="columnar"'), "formato columnar");
  assert.ok(!tags[0].includes("encoding"), "no debe declarar gzip");
  fs.unlinkSync(input);
  fs.unlinkSync(output);
});

test("build con --no-inline referencia los scripts", async () => {
  const input = tmp("in2.json", JSON.stringify({
    meta: { name: "demo2" },
    schema: { collections: {} },
    data: {},
    provenance: {},
    views: []
  }));
  const output = path.join(os.tmpdir(), "lwd-test-out2.lwd");
  await build(input, output, false);
  const html = fs.readFileSync(output, "utf8");
  assert.ok(html.includes('src="src/core.js"'));
  assert.ok(html.includes('src="src/lwd.js"'));
  fs.unlinkSync(input);
  fs.unlinkSync(output);
});

test("build: un '</script>' en los metadatos no rompe los bloques JSON", async () => {
  const input = tmp("esc.json", JSON.stringify({
    meta: { name: "esc", title: "Esc", description: "a </script> b", author: "A", interaction: { cite: "x", avoid: ["</script>"] } },
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [{ id: 1 }] },
    provenance: { v: { source: "s</script>" } },
    views: [],
    body: "<h1>Esc</h1>"
  }));
  const output = path.join(os.tmpdir(), "lwd-test-esc.lwd");
  await build(input, output, true);
  const html = fs.readFileSync(output, "utf8");
  // El bloque <lwd-agent> debe contener el texto completo, escapado como <\/.
  const agent = html.slice(html.indexOf("<lwd-agent>"), html.indexOf("</lwd-agent>"));
  assert.ok(agent.includes("<\\/script>"), "el bloque no escapa </script>");
  assert.ok(!agent.includes("a </script> b"), "el bloque se cerró antes de tiempo");
  // El JSON-LD también debe conservar el valor.
  const abre0 = '<script type="application/ld+json">';
  const j0 = html.indexOf(abre0);
  const ld0 = JSON.parse(html.slice(j0 + abre0.length, html.indexOf("</script>", j0)));
  assert.equal(ld0.description, "a </script> b");
});

test("build: emite metadatos y JSON-LD derivados de meta", async () => {
  const input = tmp("meta.json", JSON.stringify({
    meta: { name: "m", title: "M", description: "d", author: "A", license: "CC-BY-4.0" },
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [{ id: 1 }] },
    provenance: {},
    views: [{ name: "w", target: "#w", render: "table", definition: { from: "v", select: ["id"] } }],
    body: "<div id=\"w\"></div>"
  }));
  const output = path.join(os.tmpdir(), "lwd-test-meta.lwd");
  await build(input, output, true);
  const html = fs.readFileSync(output, "utf8");
  assert.ok(html.includes('<meta name="description" content="d">'));
  assert.ok(html.includes('<meta name="author" content="A">'));
  assert.ok(html.includes('property="og:type" content="dataset"'));
  const abre = '<script type="application/ld+json">';
  const i0 = html.indexOf(abre);
  const ld = JSON.parse(html.slice(i0 + abre.length, html.indexOf("</script>", i0)));
  assert.equal(ld["@type"], "Dataset");
  assert.equal(ld.dataset.length, 1);
  assert.equal(ld.dataset[0].count, 1);
  assert.equal(ld.dataset[0].variableMeasured[0], "id");
  assert.equal(ld.subjectOf[0]["@type"], "DataTable");
  // Describe el esquema (los nombres de campo) pero no copia valores.
  const nodos = [ld].concat(ld.dataset);
  assert.ok(!nodos.some((n) => Object.prototype.hasOwnProperty.call(n, "rows")), "vuelca filas");
  assert.ok(!JSON.stringify(ld).includes('"count": 1,'), "el recuento no debe ir seguido de un valor");
});

test("build: el documento lleva la CSP embebida (protege también en file://)", async () => {
  const input = tmp("csp.json", JSON.stringify({
    meta: { name: "csp", title: "CSP", description: "d" },
    schema: { collections: { v: { key: "id", fields: { id: "number" } } } },
    data: { v: [{ id: 1 }] },
    provenance: {},
    views: [{ name: "w", target: "#w", render: "table", definition: { from: "v", select: ["id"] } }],
    body: "<div id=\"w\"></div>"
  }));
  const output = path.join(os.tmpdir(), "lwd-test-csp.lwd");
  await build(input, output, true);
  const html = fs.readFileSync(output, "utf8");
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/);
  assert.ok(m, "el documento declara la CSP en un <meta>");
  const csp = m[1];
  for (const directiva of ["default-src 'none'", "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'", "img-src 'self' data:", "object-src 'none'",
    "base-uri 'none'", "form-action 'none'"]) {
    assert.ok(csp.includes(directiva), "CSP embebida: " + directiva);
  }
  // `frame-ancestors` no se admite en un <meta>: lo aplica el servidor.
  assert.ok(!csp.includes("frame-ancestors"), "frame-ancestors sólo cabecera");
});
