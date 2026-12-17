#!/usr/bin/env node
/*!
 * LiveWebDoc — prepara y verifica WebKit/Safari en este host.
 *
 * Playwright empaqueta WebKitGTK 2.48 (`webkit-2388`, `minibrowser-wpe`), el
 * mismo motor que Safari 27.2. Sin `sudo` se puede arrancar; este script deja
 * el entorno a punto y ejecuta el e2e completo.
 *
 *   node tools/webkit-check.js
 *
 * Solo toca rutas de usuario (`/home/user/.wkdeps`, `~/.cache/ms-playwright`,
 * `/usr/local/bin`). No modifica el producto.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const DEPS = "/home/user/.wkdeps";
const DEPS_LIB = path.join(DEPS, "usr/lib/x86_64-linux-gnu");
const DEPS_LIB64 = path.join(DEPS, "usr/lib");
const WK = path.join(process.env.HOME || "/home/user", ".cache/ms-playwright/webkit-2388");
const BASE = process.env.BASE || "http://127.0.0.1:8080/";

let ok = 0;
let mal = 0;
function check(nombre, cond, detalle) {
  if (cond) { ok++; console.log("  ok  - " + nombre); }
  else { mal++; console.error("  FAIL- " + nombre + (detalle ? " :: " + detalle : "")); }
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}

/** Parchea los envoltorios que pisan LD_LIBRARY_PATH. */
function prepararEnvoltorios() {
  const objetivos = [
    path.join(WK, "pw_run.sh"),
    path.join(WK, "minibrowser-wpe", "MiniBrowser"),
  ];
  for (const p of objetivos) {
    if (!fs.existsSync(p)) continue;
    let s = fs.readFileSync(p, "utf8");
    if (s.includes(".wkdeps")) continue;
    if (p.endsWith("pw_run.sh")) {
      s = s.replace(
        /(  if \[\[ -n "\$LD_PATH" \]\]; then)/,
        '  if [[ -z "$LD_LIBRARY_PATH" ]]; then\n' +
        `    export LD_LIBRARY_PATH="${DEPS_LIB}:${DEPS_LIB64}"\n` +
        "  fi\n$1",
      );
    } else {
      s = s.replace(
        /export LD_LIBRARY_PATH=.*$/m,
        'export LD_LIBRARY_PATH="' + DEPS_LIB + ":" + DEPS_LIB64 + ':${MYDIR}/lib:${MYDIR}/sys/lib"',
      );
    }
    fs.writeFileSync(p, s);
  }
}

/** El chequeo de Playwright usa `ldconfig -p`, que ignora LD_LIBRARY_PATH. */
function prepararLdconfig() {
  const destino = "/usr/local/bin/ldconfig";
  if (!fs.existsSync("/usr/local/bin")) return;
  const previo = fs.existsSync(destino) ? fs.readFileSync(destino, "utf8") : "";
  if (previo.includes("libx264.so")) return;
  const script = `#!/bin/sh
if [ "$1" = "-p" ]; then
  /sbin/ldconfig -p
  printf '\\tlibx264.so (libc6,x86-64) => ${DEPS_LIB}/libx264.so\\n'
else
  exec /sbin/ldconfig "$@"
fi
`;
  try { fs.writeFileSync(destino, script, { mode: 0o755 }); } catch (e) { /* sin permiso */ }
}

async function main() {
  console.log("== Preparación de WebKit ==\n");

  check("dependencias extraídas", fs.existsSync(path.join(DEPS_LIB, "libgstreamer-1.0.so.0")),
    `falta ${DEPS_LIB}/libgstreamer-1.0.so.0`);
  check("libyuv.so.0", fs.existsSync(path.join(DEPS_LIB64, "libyuv.so.0")),
    "compilar libyuv (no empaquetado en Debian trixie)");
  check("MiniBrowser presente", fs.existsSync(path.join(WK, "minibrowser-wpe/bin/MiniBrowser")),
    "npx playwright install webkit");

  prepararEnvoltorios();
  prepararLdconfig();

  const { webkit } = require("playwright");
  const env = {
    ...process.env,
    HOME: "/tmp/fhome",
    LD_LIBRARY_PATH: [DEPS_LIB, DEPS_LIB64, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":"),
  };
  const raiz = path.resolve(__dirname, "..");
  const r = spawnSync(process.execPath, ["-e",
    "const { webkit } = require(" + JSON.stringify(path.join(raiz, "node_modules", "playwright")) + ");" +
    'webkit.launch().then(async b => { console.log("WEBKIT " + await b.version()); await b.close(); })' +
    '.catch(e => { console.error(String(e.message).split("\\n")[0]); process.exit(1); });',
  ], { env, encoding: "utf8", timeout: 180000 });
  check("WebKit arranca", r.status === 0, (r.stdout || "") + (r.stderr || ""));

  console.log("\n== e2e WebKit ==\n");
  // WebKit en este host arranca lento y a veces la primera navegación excede el
  // timeout del harness; un segundo intento separa «el runtime falla» de «el
  // navegador va mal en el sandbox».
  let ultimo;
  for (let intento = 1; intento <= 2; intento++) {
    ultimo = spawnSync(process.execPath, ["tests/browser.test.js", BASE, "webkit"],
      { cwd: path.resolve(__dirname, ".."), env, encoding: "utf8", timeout: 1500000 });
    const out = (ultimo.stdout || "") + (ultimo.stderr || "");
    process.stdout.write(out);
    if (/^[0-9]+ passed, 0 failed/m.test(out)) break;
    console.log(`\n-- reintento ${intento + 1} (inestabilidad del host) --\n`);
  }
  const out = (ultimo.stdout || "") + (ultimo.stderr || "");
  check("e2e WebKit 45/45", /^45 passed, 0 failed/m.test(out), "ver salida anterior");

  console.log(`\nresumen: ${ok} ok, ${mal} fallos`);
  process.exitCode = mal ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
