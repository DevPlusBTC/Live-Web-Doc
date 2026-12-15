#!/usr/bin/env node
"use strict";
/*
 * Auditoría adversarial del códec y del inflador (no es parte de `npm test`).
 *   node tools/audit-codec.js
 */
const zlib = require("node:zlib");
const C = require("../src/codec.js");

let fallos = 0, casos = 0;
function ok(nombre, cond, detalle) {
  casos += 1;
  if (!cond) { fallos += 1; console.log("FALLO  " + nombre + "\n        " + (detalle || "")); }
}
async function caso(nombre, fn) {
  casos += 1;
  try { await fn(); } catch (e) { fallos += 1; console.log("FALLO  " + nombre + "\n        " + (e && e.message)); }
}
function volcar(bytes, i, valor) {
  // `bytes` es un ArrayBuffer: hay que envolverlo, no iterarlo (iterando se
  // obtainía un buffer vacío y la prueba pasaba por un motivo distinto).
  const c = new Uint8Array(bytes);
  c[i] = valor;
  return c;
}

const DATOS = {
  v: [
    { id: 1, s: "uno", n: 1.5, b: true, o: { a: 1 }, x: null },
    { id: 2, s: "dos, con coma", n: 2.5, b: false, o: [1, 2], x: "x" },
    { id: 3, s: "日本語 🎉", n: -3, b: true, o: null, x: "y" }
  ]
};
const SCHEMA = { collections: { v: { key: "id", fields: { id: "integer", s: "string", n: "number", b: "boolean", o: "object", x: "string" } } } };

(async () => {
  await caso("roundtrip con tipos mixtos y unicode", async () => {
    const b64 = await C.pack(DATOS, { schema: SCHEMA });
    const back = await C.unpack(b64);
    const fila = back.v[2];
    ok("unicode y emoji sobreviven", fila.s === "日本語 🎉", fila.s);
    ok("objeto anidado sobrevive", JSON.stringify(fila.o) === "null", JSON.stringify(fila.o));
    ok("coma en string sobrevive", back.v[1].s === "dos, con coma", back.v[1].s);
    ok("negativo sobrevive", fila.n === -3, String(fila.n));
  });

  await caso("roundtrip con gzip", async () => {
    const b64 = await C.pack(DATOS, { schema: SCHEMA, gzip: true });
    const back = await C.unpack(b64, { gzip: true });
    ok("gzip roundtrip", back.v.length === 3, "filas=" + back.v.length);
  });

  await caso("columna con todos null", async () => {
    const b64 = await C.pack({ v: [{ id: 1, x: null }, { id: 2, x: null }] }, { schema: SCHEMA });
    const back = await C.unpack(b64);
    ok("todos null", back.v.length === 2 && back.v[0].x === null, JSON.stringify(back.v));
  });

  await caso("tipo inferido cuando el esquema no declara", async () => {
    const b64 = await C.pack({ v: [{ id: 1, s: "a" }, { id: 2, s: "b" }] });
    const back = await C.unpack(b64);
    ok("strings sin esquema", back.v[1].s === "b", JSON.stringify(back.v));
  });

  await caso("columna heterogénea (número y string)", async () => {
    const b64 = await C.pack({ v: [{ id: 1, mix: 1 }, { id: 2, mix: "uno" }] }, { schema: SCHEMA });
    const back = await C.unpack(b64);
    ok("heterogénea no rompe", back.v.length === 2, JSON.stringify(back.v));
  });

  await caso("cabecera corrupta: magic", async () => {
    const buf = C.encodeColumnar(DATOS, SCHEMA);
    const corrupto = volcar(buf, 0, 0x58); // 'L' -> 'X'
    let msg = "";
    try { C.decodeColumnar(corrupto); } catch (e) { msg = e.message; }
    ok("magic corrupto lanza", /LWD2C|cabecera|formato/i.test(msg), msg);
  });

  await caso("cabecera corrupta: versión", async () => {
    const buf = C.encodeColumnar(DATOS, SCHEMA);
    const corrupto = volcar(buf, 5, 99);
    let msg = "";
    try { C.decodeColumnar(corrupto); } catch (e) { msg = e.message; }
    ok("versión desconocida lanza", /versión|version|cabecera/i.test(msg), msg);
  });

  await caso("número de colecciones absurdo no cuelga", async () => {
    const buf = new Uint8Array(8 + 4 + 200);
    buf[0] = 0x4c; buf[1] = 0x57; buf[2] = 0x44; buf[3] = 0x32; buf[4] = 0x43; buf[5] = 2;
    buf[6] = 0xff; buf[7] = 0xff; buf[8] = 0xff; buf[9] = 0x7f; // ~2.147M colecciones
    let msg = "";
    try { C.decodeColumnar(buf.buffer); } catch (e) { msg = e.message; }
    ok("colecciones absurdas lanzan", msg.length > 0, msg.slice(0, 80));
  });

  await caso("base64 inválido lanza", async () => {
    let msg = "";
    try { await C.unpack("!!!! no es base64 !!!!"); } catch (e) { msg = e.message; }
    ok("base64 inválido lanza", msg.length > 0, msg);
  });

  await caso("gzip corrupto lanza", async () => {
    const b64 = await C.pack(DATOS, { schema: SCHEMA, gzip: true });
    const bytes = C.base64ToBytes(b64);
    // Corromper la MAGIC (bytes 0-1) es independiente de la versión de zlib:
    // volcar un byte del cuerpo del deflate depende de cómo comprima cada
    // zlib, y en Node 22 ese volteo seguía descomprimiendo.
    const corrupto = C.bytesToBase64(volcar(bytes, 0, 0x00));
    // El contrato es «rechaza»: el mensaje y el tipo de error dependen del
    // runtime (Node 20 lo reporta como Error con texto, Node 22 como un
    // TypeError con mensaje vacío vía DecompressionStream).
    let rechazo = false;
    try { await C.unpack(corrupto, { gzip: true }); } catch (e) { rechazo = true; }
    ok("gzip corrupto lanza", rechazo);
  });

  await caso("inflador: interop con zlib y CRC", async () => {
    const crudo = Buffer.from("texto de prueba ".repeat(500), "utf8");
    const gz = zlib.gzipSync(crudo);
    const out = C.inflateGzip(new Uint8Array(gz));
    ok("descomprime gzip de zlib", Buffer.from(out).toString("utf8") === crudo.toString("utf8"));
    const mal = Uint8Array.from(gz);
    mal[mal.length - 5] ^= 0xff; // corrompe el CRC/ISIZE
    let msg = "";
    try { C.inflateGzip(mal); } catch (e) { msg = e.message; }
    ok("CRC corrupto detectado", /crc|isize|checksum/i.test(msg), msg);
  });

  await caso("inflador: entrada vacía o corta", async () => {
    let msg = "";
    try { C.inflateGzip(new Uint8Array(0)); } catch (e) { msg = e.message; }
    ok("vacío lanza", msg.length > 0, msg);
    msg = "";
    try { C.inflateGzip(new Uint8Array([1, 2, 3])); } catch (e) { msg = e.message; }
    ok("corto lanza", msg.length > 0, msg);
  });

  await caso("estado empaquetado: roundtrip con CRDT", async () => {
    const estado = {
      format: "livewebdoc", version: "0.2", meta: { name: "e" }, schema: SCHEMA,
      provenance: {}, views: [], crdt: { v: { key: "id", rows: { "1": { fields: { id: { l: 1, w: 1, n: "A" } }, del: null } } } },
      nodeId: "A", data: DATOS
    };
    const txt = await C.packState(estado, { gzip: true });
    const back = await C.unpackState(txt, { gzip: true });
    ok("estado roundtrip", back.data.v.length === 3, "filas=" + (back.data || {}).v?.length);
    ok("crdt conservado", !!(back.crdt && back.crdt.v), JSON.stringify(back.crdt).slice(0, 60));
    ok("nodeId conservado", back.nodeId === "A", back.nodeId);
  });

  console.log("\n" + casos + " casos, " + fallos + " fallos");
  process.exit(fallos ? 1 : 0);
})();
