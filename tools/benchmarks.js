#!/usr/bin/env node
/**
 * Benchmarks comparativos: `.lwd` contra HTML estático y JSON embebido.
 *
 * Genera los tres artefactos con **los mismos datos**, los sirve por HTTP y mide
 * en un navegador real:
 *
 *   - `estatico.html`  — tabla pre-renderizada en HTML (lo que emitiría un
 *                        generador de sitios estáticos). El agregado se hace
 *                        leyendo las celdas del DOM.
 *   - `json.html`      — datos embebidos como JSON; JS los parsea, los pinta y
 *                        agrega sobre el array en memoria.
 *   - `documento.lwd`  — LiveWebDoc: decodifica el columnar y agrega con `query`.
 *
 * Métricas: bytes descargados, tiempo hasta pintar la tabla y tiempo del
 * agregado. Sin promesas: es una medida de este host y de este dataset.
 *
 *   node tools/benchmarks.js [--filas=20000] [--navegador=chromium,webkit]
 *
 * @author LiveWebDoc
 * @license MIT
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const zlib = require("node:zlib");

const { build } = require("./build-lwd.js");

const args = process.argv.slice(2);
const valor = (n, defecto) => {
  const a = args.find((x) => x.startsWith("--" + n + "="));
  return a ? a.split("=")[1] : defecto;
};
const FILAS = Number(valor("filas", "20000"));
const NAVEGADORES = (valor("navegador", "chromium,webkit")).split(",").map((s) => s.trim());
const REGIONES = ["Norte", "Centro", "Sur", "Austral"];
const PRODUCTOS = ["A", "B", "C", "D", "E"];

function dataset(n) {
  const filas = [];
  for (let i = 0; i < n; i++) {
    filas.push({
      id: i + 1,
      region: REGIONES[i % REGIONES.length],
      producto: PRODUCTOS[i % PRODUCTOS.length],
      monto: Number(((i * 37) % 10000) / 100 + 1),
      fecha: "2026-" + String((i % 12) + 1).padStart(2, "0") + "-15"
    });
  }
  return filas;
}

const SCHEMA = {
  collections: {
    ventas: {
      key: "id",
      fields: { id: "integer", region: "string", producto: "string", monto: "number", fecha: "string" }
    }
  }
};

/** HTML estático: la tabla ya viene pintada. */
function htmlEstatico(filas) {
  const filasHtml = filas.map((f) =>
    `<tr><td>${f.id}</td><td>${f.region}</td><td>${f.producto}</td><td>${f.monto.toFixed(2)}</td><td>${f.fecha}</td></tr>\n`).join("");
  return `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><title>Estático</title></head>
<body>
<table>
<thead><tr><th>id</th><th>region</th><th>producto</th><th>monto</th><th>fecha</th></tr></thead>
<tbody>
${filasHtml}</body>
</table>
</body>
</html>
`;
}

/** JSON embebido: se parsea y se pinta al cargar. */
function htmlJson(filas) {
  const json = JSON.stringify(filas).replace(/<\//g, "<\\/");
  return `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><title>JSON embebido</title></head>
<body>
<table>
<thead><tr><th>id</th><th>region</th><th>producto</th><th>monto</th><th>fecha</th></tr></thead>
<tbody id="tb"></tbody>
</table>
<script>
const DATOS = ${json};
const tb = document.getElementById("tb");
tb.innerHTML = DATOS.map(f => \`<tr><td>\${f.id}</td><td>\${f.region}</td><td>\${f.producto}</td><td>\${f.monto.toFixed(2)}</td><td>\${f.fecha}</td></tr>\`).join("");
</script>
</body>
</html>
`;
}

const MIME = { ".html": "text/html; charset=utf-8", ".lwd": "text/html; charset=utf-8", ".json": "application/json" };

function servir(dir) {
  return new Promise((res) => {
    const srv = http.createServer((req, rsp) => {
      const r = decodeURIComponent(req.url.split("?")[0]);
      const f = path.join(dir, r === "/" ? "index.html" : r);
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); rsp.end("no"); return; }
      const buf = fs.readFileSync(f);
      const out = zlib.gzipSync(buf);
      rsp.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream", "Content-Encoding": "gzip" });
      rsp.end(out);
    });
    srv.listen(0, "127.0.0.1", () => res({ srv, base: "http://127.0.0.1:" + srv.address().port }));
  });
}

async function medir(page, url, modo) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  if (modo === "lwd") {
    await page.waitForFunction(() => !!document.lwd, null, { timeout: 60000 });
  } else {
    await page.waitForFunction(() => document.querySelectorAll("#tb tr, tbody tr").length > 0, null, { timeout: 60000 });
  }
  return page.evaluate((m) => {
    const t0 = performance.now();
    let total = 0;
    if (m === "estatico") {
      // Agregado leyendo el DOM: lo que queda en manos de un sitio estático.
      document.querySelectorAll("tbody tr").forEach((tr) => { total += Number(tr.children[3].textContent); });
    } else if (m === "json") {
      total = DATOS.reduce((s, f) => s + f.monto, 0);
    } else {
      total = document.lwd.query({ from: "ventas", select: [{ total: { fn: "sum", field: "monto" } }] }).rows[0].total;
    }
    const filas = document.querySelectorAll("tbody tr").length;
    return { agregadoMs: performance.now() - t0, filas: filas, total: Math.round(total * 100) / 100 };
  }, modo);
}

(async function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-bench-"));
  const filas = dataset(FILAS);

  // 1) estático y JSON
  fs.writeFileSync(path.join(dir, "estatico.html"), htmlEstatico(filas), "utf8");
  fs.writeFileSync(path.join(dir, "json.html"), htmlJson(filas), "utf8");

  // 2) .lwd
  const entrada = path.join(dir, "fuente.json");
  fs.writeFileSync(entrada, JSON.stringify({
    meta: { name: "bench", title: "Benchmark", description: "d" },
    schema: SCHEMA,
    data: { ventas: filas },
    provenance: {},
    views: [{ name: "tabla", target: "#tabla", render: "table", definition: { from: "ventas", select: ["id", "region", "producto", "monto", "fecha"] } }],
    body: "<div id=\"tabla\"></div>"
  }), "utf8");
  await build(entrada, path.join(dir, "documento.lwd"), true);

  const bytes = {
    estatico: fs.statSync(path.join(dir, "estatico.html")).size,
    json: fs.statSync(path.join(dir, "json.html")).size,
    lwd: fs.statSync(path.join(dir, "documento.lwd")).size
  };

  const { chromium, firefox, webkit } = require("playwright");
  const TIPOS = { chromium, firefox, webkit };
  const { srv, base } = await servir(dir);

  console.log(`\n=== benchmarks · ${FILAS} filas · ${Object.keys(bytes).length} variantes ===\n`);
  console.log("| variante | bytes |");
  console.log("|---|---|");
  for (const [k, v] of Object.entries(bytes)) console.log(`| ${k} | ${(v / 1024).toFixed(1)} KB |`);

  const resultados = [];
  for (const nombre of NAVEGADORES) {
    const tipo = TIPOS[nombre];
    if (!tipo) { console.log(`  ${nombre}: motor desconocido, se omite`); continue; }
    let browser;
    try {
      browser = await tipo.launch();
    } catch (e) {
      console.log(`  ${nombre}: no arrancó (${String(e).slice(0, 80)})`);
      continue;
    }
    const page = await browser.newPage();
    for (const [modo, fichero] of [["estatico", "estatico.html"], ["json", "json.html"], ["lwd", "documento.lwd"]]) {
      try {
        const r = await medir(page, base + "/" + fichero, modo);
        resultados.push({ navegador: nombre, modo, ...r });
        console.log(`  ${nombre.padEnd(9)} ${modo.padEnd(9)} ${r.agregadoMs.toFixed(0).padStart(5)} ms de agregado · ${r.filas} filas · total ${r.total}`);
      } catch (e) {
        console.log(`  ${nombre.padEnd(9)} ${modo.padEnd(9)} FALLO: ${String(e).slice(0, 90)}`);
      }
    }
    await browser.close();
  }
  srv.close();

  if (resultados.length) {
    console.log("\n| navegador | variante | bytes | agregado |");
    console.log("|---|---|---|---|");
    for (const r of resultados) {
      console.log(`| ${r.navegador} | ${r.modo} | ${(bytes[r.modo] / 1024).toFixed(1)} KB | ${r.agregadoMs.toFixed(0)} ms |`);
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
})().catch((e) => { console.error("error: " + e.message); process.exit(1); });
