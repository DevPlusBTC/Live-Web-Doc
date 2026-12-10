#!/usr/bin/env node
/*!
 * LiveWebDoc — verificación funcional en Firefox.
 *
 * El e2e completo (`tests/browser.test.js`) es inestable en este sandbox con
 * Firefox 159: cada navegación tarda 20-47 s y el navegador a veces se cierra.
 * Este script comprueba lo esencial con una página nueva por caso y tiempos
 * amplios, para separar «el runtime falla en Firefox» de «el navegador va mal
 * en el sandbox».
 *
 * Requiere las dependencias del sistema extraídas y el HOME auxiliar:
 *   export LD_LIBRARY_PATH=/tmp/pwlibs/root/usr/lib/x86_64-linux-gnu
 *   export HOME=/tmp/fhome
 *   node tools/firefox-check.js
 */
"use strict";

const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");
const { firefox } = require("playwright");

const BASE = process.env.BASE || "http://127.0.0.1:8080/";
const DIR = path.resolve(__dirname, "..", "examples");
const TIMEOUT = 90000;

let ok = 0;
let mal = 0;
const fallos = [];

function check(nombre, cond, detalle) {
  if (cond) { ok++; console.log("  ok  - " + nombre); }
  else { mal++; fallos.push(nombre + (detalle ? " :: " + detalle : "")); console.error("  FAIL- " + nombre + (detalle ? " :: " + detalle : "")); }
}

let navegador = null;

async function abrir() {
  if (navegador) { await navegador.close().catch(() => {}); navegador = null; }
  // En este sandbox Firefox a veces queda en un estado en el que el siguiente
  // arranque excede el timeout. Limpiar procesos huérfanos antes de relanzar.
  spawnSync("pkill", ["-9", "-f", "playwright/firefox"], { encoding: "utf8" });
  await new Promise((r) => setTimeout(r, 1500));
  navegador = await firefox.launch({ timeout: 180000 });
}

/** Ejecuta un caso; si el navegador se degrada (timeout de navegación), lo
 * reinicia y lo reintenta una vez. */
async function conPagina(fn) {
  for (let intento = 0; intento < 2; intento++) {
    if (!navegador) await abrir();
    const page = await navegador.newPage();
    const errores = [];
    page.on("pageerror", (e) => errores.push(String(e)));
    try {
      return await fn(page, errores);
    } catch (e) {
      await page.close().catch(() => {});
      const msg = String(e && e.message ? e.message : e);
      if (msg.includes("Timeout") && intento === 0) {
        console.error("  (reintento: el navegador se degrada en el sandbox)");
        navegador = null;
        continue;
      }
      throw e;
    } finally {
      await page.close().catch(() => {});
    }
  }
}

(async () => {
  await abrir();
  console.log("Firefox " + navegador.version());

  const solo = process.argv.includes("--solo") ? process.argv[process.argv.indexOf("--solo") + 1] : null;
  const quiero = (nombre) => !solo || solo === nombre;

  if (quiero("informe")) await conPagina(async (page, errores) => {
    await page.goto(BASE + "informe.lwd", { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    await page.waitForFunction(() => !!document.lwd, null, { timeout: TIMEOUT });
    const r = await page.evaluate(() => ({
      kpi: document.querySelector(".lwd-kpi-value") ? document.querySelector(".lwd-kpi-value").textContent : null,
      filas: document.querySelectorAll(".lwd-table tbody tr").length,
      errores: window.__none || 0
    }));
    check("informe: KPI 14520", r.kpi === "14520", "kpi=" + r.kpi);
    check("informe: vistas renderizadas", r.filas >= 3, "filas=" + r.filas);
    check("informe: sin errores JS", errores.length === 0, errores.join(" | "));
  });

  if (quiero("catalogo")) await conPagina(async (page, errores) => {
    await page.goto(BASE + "catalogo.lwd", { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    await page.waitForFunction(() => !!document.lwd, null, { timeout: TIMEOUT });
    const n = await page.locator("#tabla tbody tr").count();
    await page.selectOption("#cat", { label: "Software", timeout: 30000 });
    await page.waitForTimeout(300);
    const f = await page.locator("#tabla tbody tr").count();
    check("catalogo: filtra a 4 Software", f === 4, "filas=" + f);
    check("catalogo: sin errores JS", errores.length === 0, errores.join(" | "));
  });

  if (quiero("agente")) await conPagina(async (page, errores) => {
    await page.goto(BASE + "agente.lwd", { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    await page.waitForFunction(() => document.getElementById("contrato").children.length > 0, null, { timeout: TIMEOUT });
    const r = await page.evaluate(() => ({
      dt: document.getElementById("contrato").querySelectorAll("dt").length,
      ld: !!document.querySelector('script[type="application/ld+json"]'),
      hash: document.lwd.contractHash().hex
    }));
    check("agente: contrato con 7+ entradas", r.dt >= 7, "dt=" + r.dt);
    check("agente: JSON-LD en <head>", r.ld);
    check("agente: huella FNV", r.hash.length === 16, r.hash);
    check("agente: sin errores JS", errores.length === 0, errores.join(" | "));
  });

  if (quiero("red")) await conPagina(async (page, errores) => {
    await page.goto(BASE + "red.lwd", { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    await page.waitForFunction(() => !!document.lwd, null, { timeout: TIMEOUT });
    const r = await page.evaluate(() => ({
      filas: document.querySelectorAll(".lwd-table tbody tr").length,
      node: document.lwd.nodeId().slice(0, 4)
    }));
    check("red: CRDT cargado", r.filas === 3, "filas=" + r.filas);
    check("red: nodeId presente", !!r.node, r.node);
  });

  // Apertura local (file://) de las 8 demos.
  if (quiero("file")) for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith(".html") && x !== "index.html")) {
    await conPagina(async (page, errores) => {
      await page.goto("file://" + path.join(DIR, f), { waitUntil: "domcontentloaded", timeout: TIMEOUT });
      await page.waitForFunction(() => !!document.lwd, null, { timeout: TIMEOUT });
      const n = await page.evaluate(() => document.lwd.rowCount());
      check("file:// " + f, n > 0, "rowCount=" + n);
    });
  }

  // Dos contextos aislados convergiendo por bus inyectable.
  const ctxA = await navegador.newContext();
  const ctxB = await navegador.newContext();
  if (quiero("bus")) await (async () => {
    const pA = await ctxA.newPage();
    const pB = await ctxB.newPage();
    await pA.goto(BASE + "red.lwd", { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    await pB.goto(BASE + "red.lwd", { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    await pA.waitForFunction(() => !!document.lwd, null, { timeout: TIMEOUT });
    await pB.waitForFunction(() => !!document.lwd, null, { timeout: TIMEOUT });
    await pA.evaluate(() => document.lwd.setNodeId("A"));
    await pB.evaluate(() => document.lwd.setNodeId("B"));
    await pA.click("#conectar", { force: true, timeout: 30000 });
    await pA.waitForTimeout(1500);
    await pB.click("#escribirB", { force: true, timeout: 30000 });
    await pA.waitForTimeout(2500);
    const n = await pA.evaluate(() => document.querySelectorAll(".lwd-table tbody tr").length);
    check("red: dos contextos por bus convergen", n === 4, "filas=" + n);
    await ctxA.close().catch(() => {});
    await ctxB.close().catch(() => {});
  })();

  if (navegador) await navegador.close().catch(() => {});
  console.log(`\n${ok} ok, ${mal} fallos`);
  if (mal) { console.error("fallidos:\n  " + fallos.join("\n  ")); process.exit(1); }
})().catch((e) => { console.error("firefox-check: " + (e && e.message ? e.message : e)); process.exit(1); });
