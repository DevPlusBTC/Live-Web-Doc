/*!
 * LiveWebDoc — conformidad de las dos implementaciones.
 *
 * Verifica que la implementación de referencia (JavaScript) y la segunda
 * implementación (Python, solo estándar) producen los mismos resultados sobre
 * el mismo lote de operaciones, y que la suite propia de Python pasa. Es la
 * evidencia de que la especificación no es ambigua (spec §14).
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { spawnSync } = require("child_process");

const RAIZ = path.resolve(__dirname, "..");

function ejecutar(cmd, args, opts) {
  return spawnSync(cmd, args, { encoding: "utf8", timeout: 900000, ...opts });
}

test("las dos implementaciones coinciden en el lote de operaciones", () => {
  const r = ejecutar(process.execPath, [path.join(RAIZ, "tools", "cross-check.js")]);
  const out = (r.stdout || "") + (r.stderr || "");
  assert.strictEqual(r.status, 0, out);
  assert.match(out, /0 diferencias\n?$/, out);
  assert.doesNotMatch(out, /FAIL /, out);
});

test("la implementación Python pasa su propia suite", () => {
  const r = ejecutar("python3", ["-m", "unittest", "discover", "-s", "tests"], {
    cwd: path.join(RAIZ, "python"),
  });
  const out = (r.stdout || "") + (r.stderr || "");
  assert.strictEqual(r.status, 0, out);
  assert.match(out, /\bOK\b/, out);
});

test("la implementación Python lee un documento y responde una consulta", () => {
  const r = ejecutar("python3", ["-m", "lwdpy", "query",
    path.join(RAIZ, "examples", "informe.lwd"), "ventas",
    "--where", JSON.stringify({ monto: { ">=": 100 } }), "--limit", "3"],
    { cwd: path.join(RAIZ, "python") });
  const out = (r.stdout || "") + (r.stderr || "");
  assert.strictEqual(r.status, 0, out);
  const filas = JSON.parse(r.stdout);
  assert.ok(Array.isArray(filas) && filas.length > 0 && filas.length <= 3, out);
  assert.ok(filas.every((f) => f.monto >= 100), out);
});
