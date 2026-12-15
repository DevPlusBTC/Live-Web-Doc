import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const LWDCodec = require("../src/codec.js");
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");

/* Mismo helper que `tools/vector-codec.js`: el Reader real de `src/codec.js`,
 * recuperado de la fuente. Duplicado a propósito para que el test no dependa
 * de la herramienta de línea de comandos. */
function extraerClaseReader(src) {
  const inicio = src.indexOf("function Reader(");
  const fin = src.indexOf("/* ---------------- Inferencia de tipos", inicio);
  const codigo = src.slice(inicio, fin);
  const err = (m) => { throw new Error("LWDCodec: " + m); };
  return new Function("err", "return (function () {\n" + codigo + "\nreturn Reader;\n})();")(err);
}
function probarVarint(bytes) {
  const src = readFileSync(join(RAIZ, "src/codec.js"), "utf8");
  return new (extraerClaseReader(src))(new Uint8Array(bytes)).varint();
}

test("varint JS↔referencia: corpus versionado exhaustivo", () => {
  const vectores = JSON.parse(
    gunzipSync(readFileSync(join(RAIZ, "tests/fixtures/codec-vectores.json.gz"))).toString("utf8"),
  );
  assert.ok(vectores.length > 20000, "el corpus debe ser exhaustivo");
  let mal = 0;
  for (const v of vectores) {
    let jsOk = true;
    let jsVal;
    try {
      jsVal = probarVarint(Uint8Array.from(v.bytes));
    } catch {
      jsOk = false;
    }
    if (jsOk !== v.ok || (v.ok && jsVal !== v.valor)) mal++;
  }
  assert.equal(mal, 0, `${mal} vectores discrepantes`);
});

test("varint: rechaza >u32 en lugar de truncar", () => {
  // Regresión AUD-011: la variante truncante devolvía result & 0xFFFFFFFF.
  assert.throws(() => probarVarint(Uint8Array.from([0xFF, 0xFF, 0xFF, 0xFF, 0x10])), /varint/);
  assert.throws(() => probarVarint(Uint8Array.from([0x80, 0x80, 0x80, 0x80, 0x10])), /varint/);
  assert.equal(probarVarint(Uint8Array.from([0xFF, 0xFF, 0xFF, 0xFF, 0x0F])), 0xFFFFFFFF);
});
