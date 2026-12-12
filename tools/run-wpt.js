#!/usr/bin/env node
/**
 * Ejecuta la suite local de web-platform-tests contra el runtime de LiveWebDoc.
 *
 *   node tools/run-wpt.js              # Chromium
 *   node tools/run-wpt.js --firefox
 *   node tools/run-wpt.js --webkit
 *   node tools/run-wpt.js --todos
 *   node tools/run-wpt.js --upstream   # harness real de WPT (portabilidad)
 *
 * Sirve la raíz del repositorio sobre HTTP (los workers, `importScripts` y
 * `crypto.subtle` lo exigen), carga `wpt/local-harness/testharness.js` en cada
 * contexto, sirve los `*.window.js` como módulos y recoge `__WPT_RESULTS__`.
 *
 * Con `--upstream` usa `wpt/upstream/testharness.js` (el archivo que sirve el
 * propio WPT) y `wpt/runner-upstream.html`: es la comprobación de que la suite
 * es portable a un checkout real de `web-platform-tests` sin tocar los
 * `*.window.js`.
 *
 * @author LiveWebDoc
 * @license MIT
 */
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createRequire } = require("node:module");

const RAIZ = path.join(__dirname, "..");
const WPT = path.join(RAIZ, "wpt");
const NAVEGADORES = ["chromium", "firefox", "webkit"];

/**
 * Número de pruebas fallidas en un resultado de la suite.
 *
 * `estado` vale `"ok"` o `"error"`, así que el conteo debe comparar contra
 * `"ok"`. Un `filter(function (x) { return !x.estado; })` **siempre** daría 0,
 * porque `!"error"` es `false`: la suite entera habría pasado en verde con 44
 * fallos reales. `tests/wpt-runner.test.js` comprueba este conteo con un fallo
 * deliberado, para que el error no pueda volver.
 *
 * @param {Array<{estado: string}>} resultados
 * @returns {number}
 */
function contarFallos(resultados) {
  return (resultados || []).filter(function (x) { return x.estado !== "ok"; }).length;
}

/**
 * Número de fallos que aporta el `status` del harness de WPT.
 *
 * Con el harness real, la suite puede cerrarse por el tiempo de espera global
 * con todos los tests en PASS (el harness no llegó a `all_done()`), así que el
 * estado del harness es un fallo en sí mismo y no puede ignorarse. Códigos:
 * 0 = OK, 1 = ERROR, 2 = TIMEOUT, 3 = PRECONDITION_FAILED.
 *
 * @param {{status: number}|null} status
 * @returns {number}
 */
function resumenHarness(status) {
  if (!status || typeof status.status !== "number") return 0;
  return status.status === 0 ? 0 : 1;
}

module.exports = { contarFallos: contarFallos, resumenHarness: resumenHarness,
                   RAIZ: RAIZ, WPT: WPT, NAVEGADORES: NAVEGADORES };

function arg(nombre) {
  // Acepta tanto `--test codec` como `--test=codec`.
  const i = process.argv.indexOf(nombre);
  if (i !== -1) return process.argv[i + 1] || null;
  const prefijo = nombre + "=";
  const conPrefijo = process.argv.find(function (a) { return a.indexOf(prefijo) === 0; });
  return conPrefijo ? conPrefijo.slice(prefijo.length) : null;
}

const motor = process.argv.includes("--firefox") ? "firefox"
  : process.argv.includes("--webkit") ? "webkit" : "chromium";
const todos = process.argv.includes("--todos");
const upstream = process.argv.includes("--upstream");
const archivoFiltro = arg("--test");

/** @type {import("playwright-core")} */
const pw = createRequire(path.join(RAIZ, "node_modules", "playwright-core", "package.json"))("playwright-core");

/* Firefox y WebKit necesitan bibliotecas de sistema que en este sandbox se
 * descargaron sin `sudo` a rutas propias. Si el entorno ya las tiene, no se
 * toca; si no, se anteponen esas rutas para que el navegador arranque. */
function prepararEntorno() {
  const extra = [
    "/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu",
    "/home/user/.wkdeps/usr/lib/x86_64-linux-gnu",
    "/home/user/.wkdeps/usr/lib"
  ].filter(function (p) { return fs.existsSync(p); });
  if (!extra.length) return;
  process.env.LD_LIBRARY_PATH = extra.join(":") +
    (process.env.LD_LIBRARY_PATH ? ":" + process.env.LD_LIBRARY_PATH : "");
  // Firefox de Playwright necesita un `HOME` escribible con su perfil. Si el
  // entorno ya lo da, se respeta; si no, se usa uno auxiliar.
  // Firefox busca su perfil en `$HOME/.mozilla`. En este sandbox el `HOME` del
  // usuario no lo tiene, y Firefox aborta con "Could not find profile folder".
  // Se prepara un `HOME` auxiliar con ese directorio. El invocador puede
  // forzar el real con `LWD_WPT_HOME`.
  if (motor === "firefox") {
    if (process.env.LWD_WPT_HOME) { process.env.HOME = process.env.LWD_WPT_HOME; return; }
    const fhome = "/tmp/fhome";
    try {
      if (!fs.existsSync(fhome)) fs.mkdirSync(fhome, { recursive: true });
      const destino = path.join(fhome, ".mozilla");
      if (!fs.existsSync(destino)) fs.mkdirSync(destino, { recursive: true });
      process.env.HOME = fhome;
    } catch (e) { /* sin HOME auxiliar, se intenta con el real */ }
  }
}
prepararEntorno();

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".lwd": "application/octet-stream",
  ".css": "text/css; charset=utf-8", ".txt": "text/plain; charset=utf-8"
};

let puestos = 0;
function servir(puerto) {
  const servidor = http.createServer(function (req, res) {
    puestos++;
    if (puestos > 400) { res.writeHead(429).end("demasiadas peticiones"); return; }
    let ruta = decodeURIComponent((req.url || "/").split("?")[0]);
    if (ruta === "/") ruta = "/wpt/runner.html";
    const abs = path.join(RAIZ, ruta);
    if (!abs.startsWith(RAIZ)) { res.writeHead(403).end(); return; }
    fs.readFile(abs, function (err, buf) {
      if (err) { res.writeHead(404, { "content-type": "text/plain" }).end("404"); return; }
      const h = {
        "content-type": MIME[path.extname(abs)] || "application/octet-stream",
        "cache-control": "no-store",
        "content-length": buf.length
      };
      if (req.headers["if-none-match"] === String(buf.length)) { res.writeHead(304, h).end(); return; }
      res.writeHead(200, h).end(buf);
    });
  });
  return new Promise(function (res) {
    servidor.listen(puerto, "0.0.0.0", function () { res(servidor); });
  });
}

async function main() {
  const navegador = pw[motor];
  const servidor = await servir(0);
  const puerto = servidor.address().port;
  const base = `http://127.0.0.1:${puerto}`;

  const tests = fs.readdirSync(path.join(WPT, "tests"))
    .filter(function (f) { return /\.window\.js$/.test(f); })
    .sort()
    .filter(function (f) { return !archivoFiltro || f.indexOf(archivoFiltro) !== -1; });

  console.log(`\n=== web-platform-tests ${upstream ? "(harness real de WPT)" : "(shim local)"} · ${motor} · ${tests.length} archivos ===\n`);

  const b = await navegador.launch({ headless: true });
  const ctx = await b.newContext();
  const page = await ctx.newPage();
  page.on("pageerror", function (e) { console.log("  [pageerror]", String(e).split("\n")[0]); });
  page.on("console", function (m) {
    if (m.type() === "error" || process.env.LWD_WPT_DEBUG) console.log("  [console]", m.text());
  });

  let fallos = 0;
  const lineas = [];
  for (const archivo of tests) {
    const url = `${base}/wpt/${upstream ? "runner-upstream.html" : "runner.html"}?test=${encodeURIComponent(archivo)}`;
    await page.goto(url, { waitUntil: "load" });
    const res = await page.evaluate(async function () {
      const t0 = performance.now();
      // El runner evalúa los módulos y resuelve con el resultado; si un módulo
      // falla al cargarse, el propio runner devuelve igualmente los resultados.
      let r = await window.__WPT_PENDIENTE__;
      if (!r) {
        r = { resultados: window.__WPT_RESULTS__ || [], errores: window.__WPT_ERRORES__ || [],
              resumen: { total: 0, fallos: 0 } };
      }
      return { resultados: r.resultados, errores: r.errores, resumen: r.resumen,
               status: r.status || null, ms: Math.round(performance.now() - t0) };
    });
    // El harness real numera el estado (0 = PASS); el shim local usa "ok".
    // Se normaliza a "ok"/"error" para que `contarFallos` valga para los dos.
    if (upstream) {
      res.resultados = res.resultados.map(function (x) {
        return { nombre: x.nombre, estado: x.estado === 0 ? "ok" : "error", mensaje: x.mensaje || "" };
      });
    }
    if (upstream && process.env.LWD_WPT_DEBUG) {
      console.log("  [status]", JSON.stringify(res.status), "| crudos:", JSON.stringify(res.resultados.slice(0, 2)));
    }
    const n = res.resultados.length;
    // `status` de harness: 0 = OK, 1 = ERROR, 2 = TIMEOUT, 3 = PRECONDITION_FAILED.
    // Un `TIMEOUT` puede llegar con todos los tests en PASS (la suite se cerró
    // por el tiempo global), así que hay que contarlo aparte de los resultados.
    const estadoHarness = res.status ? res.status.status : null;
    const falloHarness = upstream && resumenHarness(res.status) > 0;
    const f = contarFallos(res.resultados) + (falloHarness ? 1 : 0);
    fallos += f;
    lineas.push(`  ${f === 0 ? "OK " : "FALLO"}  ${archivo}  ${n} pruebas, ${f} fallos` +
                (upstream ? ` · harness ${estadoHarness === null ? "?" : estadoHarness}` : "") +
                ` (${res.ms} ms)`);
    console.log(lineas[lineas.length - 1]);
    if (falloHarness) {
      console.log(`        [harness] estado ${estadoHarness}: ${(res.status.message || "").split("\n")[0].slice(0, 160)}`);
    }
    for (const r of res.resultados.filter(function (x) { return x.estado !== "ok"; })) {
      console.log(`        ✗ ${r.nombre}`);
      console.log(`          ${(r.mensaje || "").split("\n")[0].slice(0, 160)}`);
    }
    for (const e of res.errores) {
      console.log(`        [error] ${String(e).split("\n")[0].slice(0, 160)}`);
    }
  }
  await b.close();
  await new Promise(function (r) { servidor.close(r); });

  const total = lineas.reduce(function (a, l) { return a + Number(l.match(/(\d+) pruebas/)[1]); }, 0);
  console.log(`\n  ${total} pruebas · ${fallos} fallos · ${motor}\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

/* Sólo arranca si se ejecuta como script. `tests/wpt-runner.test.js` lo
 * requiere para comprobar `contarFallos`, y requerirlo no debe lanzar la
 * suite entera. */
if (require.main === module) {
  main().catch(function (e) { console.error(e); process.exit(1); });
}
