#!/usr/bin/env node
"use strict";
/*
 * Auditoría de accesibilidad real (AUD-012 H7): ejecuta axe-core sobre las demos
 * servidas por `tools/serve.js` e informa de las violaciones WCAG 2.2 AA.
 *
 * No es parte de `npm test` porque necesita navegador y un servidor; la CI la
 * ejecuta aparte. Uso:
 *
 *   node tools/serve.js examples 8080 &
 *   node tools/audit-a11y.js --base http://127.0.0.1:8080 [--demo informe.lwd]
 *
 * Sale con 0 si no hay violaciones; 1 si las hay.
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const RAIZ = path.join(__dirname, "..");
const DEMOS = path.join(RAIZ, "examples");

function argumentos() {
  const out = { base: "http://127.0.0.1:8080", demos: [] };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--base") out.base = a[++i];
    else if (a[i] === "--demo") out.demos.push(a[++i]);
    else if (a[i] === "--ayuda" || a[i] === "-h") {
      console.log("uso: node tools/audit-a11y.js [--base URL] [--demo nombre.lwd]");
      process.exit(0);
    } else out.demos.push(a[i]);
  }
  return out;
}

function arrancarServidor(puerto) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(RAIZ, "tools", "serve.js"), DEMOS, String(puerto)],
      { stdio: ["ignore", "pipe", "pipe"] });
    let buf = "";
    const sobre = (d) => {
      buf += String(d);
      const m = buf.match(/:(\d+)\/?\s/);
      if (m && buf.includes("sirviendo")) { resolve({ p, puerto: Number(m[1]) }); return true; }
      return false;
    };
    p.stdout.on("data", sobre);
    p.stderr.on("data", sobre);
    p.on("exit", (c) => reject(new Error("el servidor murió con código " + c)));
    setTimeout(() => reject(new Error("el servidor no arrancó: " + buf)), 5000);
  });
}

async function main() {
  const opts = argumentos();
  let servidor = null;
  let base = opts.base;
  if (!/^https?:\/\//.test(base)) {
    const puerto = 8080;
    servidor = await arrancarServidor(puerto);
    base = "http://127.0.0.1:" + servidor.puerto;
  }
  const demos = opts.demos.length
    ? opts.demos
    : fs.readdirSync(DEMOS).filter((f) => f.endsWith(".lwd")).sort();

  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch (e) {
    console.log("playwright no instalado: se omite la auditoría de accesibilidad (npm install).");
    if (servidor) servidor.p.kill();
    process.exit(0);
  }

  // axe-core se inyecta desde `node_modules`: no es una dependencia del paquete
  // (es una herramienta de auditoría), así que la CI la instala con
  // `npm install --no-save axe-core`. Si no está, se avisa con claridad.
  const ficheroAxe = path.join(RAIZ, "node_modules", "axe-core", "axe.min.js");
  if (!fs.existsSync(ficheroAxe)) {
    console.log("axe-core no instalado: se omite la auditoría de accesibilidad.");
    console.log("  npm install --no-save axe-core");
    if (servidor) servidor.p.kill();
    process.exit(0);
  }
  const axe = fs.readFileSync(ficheroAxe, "utf8");

  const navegador = await chromium.launch();
  const page = await navegador.newPage();
  const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
  let total = 0;
  try {
    for (const demo of demos) {
      await page.goto(base + "/" + demo, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !!document.lwd, null, { timeout: 15000 });
      await page.addScriptTag({ content: axe });
      const res = await page.evaluate(async (tags) => {
        return await window.axe.run(document, {
          runOnly: { type: "tag", values: tags },
          resultTypes: ["violations"]
        });
      }, TAGS);
      total += res.violations.length;
      console.log(demo + ": " + res.violations.length + " violaciones");
      for (const v of res.violations) {
        console.log("  [" + (v.impact || "?") + "] " + v.id + " — " + v.help);
        for (const n of v.nodes.slice(0, 5)) {
          console.log("      " + n.target.join(" ") + " :: " +
            String(n.failureSummary || "").replace(/\s+/g, " ").slice(0, 160));
        }
      }
    }
  } finally {
    await navegador.close();
    if (servidor) servidor.p.kill();
  }
  console.log("TOTAL violaciones: " + total);
  process.exit(total === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("audit-a11y: " + (e && e.message ? e.message : e));
  process.exit(1);
});
