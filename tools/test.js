#!/usr/bin/env node
"use strict";
/*
 * Ejecutor de la suite Node: **un proceso por archivo**.
 *
 * Por qué: `node --test <muchos archivos>` los carga y ejecuta todos en el
 * mismo proceso. La memoria de cada archivo se acumula (el recolector no llega
 * a liberar entre archivos) y en un host con poca RAM el kernel mata el proceso
 * con SIGKILL; `node --test` lo reporta como un fallo del archivo, no como un
 * omito. Fue lo que rompió la CI de AUD-018 en `856411d`.
 *
 * Aquí cada archivo se lanza en un proceso nuevo: al terminar, su memoria se
 * libera entera. Se reimprime un único resumen global (suma de los parciales)
 * para que `tools/validate.js` y la CI sigan parseando `# tests / # pass /
 * # fail` igual que antes.
 */
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const { margenMb } = require("../tests/ram");

const RAIZ = path.join(__dirname, "..");
const RESUMEN = /^# (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b/;

/* Margen mínimo que se exige antes de arrancar un archivo. En un sandbox con
 * 2 GB y varios servicios (juicefs, jupyter, el preview) la RAM libre cae a
 * decenas de MB y el kernel mata el proceso del test con SIGKILL. Esperar a
 * que se libere es más barato que diagnosticar un falso fallo. En CI (varios
 * GB) nunca se espera. */
const MARGEN_MINIMO_MB = 80;
const ESPERA_MAXIMA_S = 90;

function esperarMargen() {
  let esperado = 0;
  while (margenMb() < MARGEN_MINIMO_MB && esperado < ESPERA_MAXIMA_S) {
    if (esperado === 0) process.stdout.write(`(esperando margen de ${MARGEN_MINIMO_MB} MB: queda ${margenMb()} MB)\n`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
    esperado += 5;
  }
}

/* Se ejecutan todos los `tests/*.test.js`, en orden alfabético: son
 * independientes entre sí. Antes la lista estaba escrita a mano en
 * `package.json` y se desincronizaba; así no.
 *
 * Quedan fuera los que tienen su propio script y su propio presupuesto de
 * tiempo y memoria: `browser.test.js` son los e2e de tres motores
 * (`npm run test:browser`, la CI los ejecuta en tres jobs) y `wpt-runner.test.js`
 * es el harness de web-platform-tests (`npm run wpt`). Incluirlos aquí haría
 * `npm test` enormes y con Chromium compitiendo por la RAM del sandbox. */
const EXCLUIDOS = new Set(["browser.test.js", "wpt-runner.test.js"]);

function archivos() {
  if (process.env.LWD_TEST_ONLY) {
    return process.env.LWD_TEST_ONLY.split(",").map((f) => "tests/" + f.trim()).filter(Boolean);
  }
  const dir = path.join(RAIZ, "tests");
  return fs.readdirSync(dir)
    .filter((f) => /\.test\.js$/.test(f) && !EXCLUIDOS.has(f))
    .sort()
    .map((f) => "tests/" + f);
}

function main() {
  const lista = archivos();
  let falla = false;
  const total = { tests: 0, pass: 0, fail: 0, skipped: 0 };
  const rotos = [];

  for (const archivo of lista) {
    let r = null, out = "", m = null;
    for (let intento = 1; intento <= 3; intento++) {
      esperarMargen();
      r = cp.spawnSync(process.execPath, ["--test", archivo], {
        cwd: RAIZ, encoding: "utf8", env: process.env, maxBuffer: 64 * 1024 * 1024,
      });
      out = String((r && r.stdout) || "") + String((r && r.stderr) || "");
      m = out.match(/# tests (\d+)[\s\S]*?# pass (\d+)[\s\S]*?# fail (\d+)[\s\S]*?# skipped (\d+)/);
      /* El archivo **murió** (el kernel lo mata con SIGKILL cuando el sandbox
       * se queda sin RAM) y el reporter se limita a contar el archivo como un
       * único test fallido: `# tests 1 / # fail 1`. No es un fallo de los tests,
       * que habrían dejado su recuento, así que se reintenta. */
      const murio = Boolean(r.signal) || /signal: 'SIGKILL'/.test(out)
        || Boolean(m && Number(m[1]) === 1 && Number(m[3]) > 0);
      if ((m && !murio) || r.error) break;
      process.stdout.write(`(${archivo}: murió (${r.signal || "SIGKILL del ejecutor"}; ${m ? "tests " + m[1] + ", fail " + m[3] : "sin resumen"}); reintento ${intento})\n`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
    }
    const lineas = out.split("\n").filter((l) => !RESUMEN.test(l));
    process.stdout.write(lineas.join("\n"));

    if (!r || r.error) {
      falla = true;
      rotos.push(archivo + " (no arrancó: " + ((r && r.error && r.error.code) || "sin proceso") + ")");
    } else if (r.status !== 0 && m) {
      falla = true;
      rotos.push(archivo + (r.signal ? " (" + r.signal + ")" : ""));
    }
    if (m) {
      total.tests += Number(m[1]);
      total.pass += Number(m[2]);
      total.fail += Number(m[3]);
      total.skipped += Number(m[4]);
    } else if (!r || !r.error) {
      falla = true;
      rotos.push(archivo + " (sin resumen tras 3 intentos)");
    }
  }

  console.log(`# tests ${total.tests}`);
  console.log(`# suites 0`);
  console.log(`# pass ${total.pass}`);
  console.log(`# fail ${total.fail}`);
  console.log(`# cancelled 0`);
  console.log(`# skipped ${total.skipped}`);
  console.log(`# todo 0`);
  if (rotos.length) {
    console.log(`# archivos con fallo: ${rotos.join(", ")}`);
    process.exitCode = 1;
  }
  return total;
}

if (require.main === module) main();
module.exports = { main, archivos };
