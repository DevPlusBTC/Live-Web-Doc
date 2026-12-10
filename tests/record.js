/*!
 * Graba capturas de los demos en un navegador real.
 *   node tests/record.js [urlBase] [dirOut]
 */
"use strict";
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const BASE = process.argv[2] || "http://127.0.0.1:8081/";
const OUT = path.resolve(process.argv[3] || "shots");

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });

  // informe: antes y después de pulsar «Simular venta»
  await p.goto(BASE + "informe.lwd", { waitUntil: "load" });
  await p.waitForFunction(() => !!document.lwd);
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(OUT, "informe-antes.png"), fullPage: true });
  await p.click("#add");
  await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(OUT, "informe-despues.png"), fullPage: true });

  await p.goto(BASE + "catalogo.lwd", { waitUntil: "load" });
  await p.waitForFunction(() => !!document.lwd);
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(OUT, "catalogo.png"), fullPage: true });

  await p.goto(BASE + "procedencia.lwd", { waitUntil: "load" });
  await p.waitForFunction(() => !!document.lwd);
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(OUT, "procedencia.png"), fullPage: true });

  await b.close();
  console.log("capturas en " + OUT);
})().catch((e) => { console.error(e); process.exit(1); });
