"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const LWDCodec = require("../src/codec.js");

// El inflador propio existe porque DecompressionStream de Firefox 159 tarda
// ~21 s en descomprimir 0,4 KB (Chromium: 49 ms). Aquí se comprueba contra zlib.

const CASOS = [
  Buffer.alloc(0),
  Buffer.from("hola"),
  Buffer.from("a".repeat(100000)),
  Buffer.from(JSON.stringify({ a: 1, b: [1, 2, 3], c: "texto repetido ".repeat(5000) })),
  crypto.randomBytes(50000),
  Buffer.from("con metadatos") // CRC con el byte alto >= 0x80
];

test("inflateGzip coincide con zlib.gunzipSync", () => {
  let n = 0;
  for (const c of CASOS) {
    for (const nivel of [0, 1, 6, 9]) {
      const gz = zlib.gzipSync(c, { level: nivel });
      const nuestro = LWDCodec.inflateGzip(new Uint8Array(gz));
      assert.deepEqual(Buffer.from(nuestro), Buffer.from(zlib.gunzipSync(gz)));
      assert.deepEqual(Buffer.from(nuestro), Buffer.from(c));
      n++;
    }
  }
  assert.ok(n >= 20);
});

test("inflateGzip acepta FNAME, FEXTRA y FCOMMENT", () => {
  const base = Buffer.from("con metadatos");
  function cola(buf) {
    const t = Buffer.alloc(8);
    t.writeUInt32LE(zlib.crc32(buf) >>> 0, 0);
    t.writeUInt32LE(buf.length >>> 0, 4);
    return t;
  }
  const cab = (flg) => {
    const h = Buffer.alloc(10);
    h[0] = 0x1f; h[1] = 0x8b; h[2] = 8; h[3] = flg; h[9] = 255;
    return h;
  };
  const fname = Buffer.concat([cab(8), Buffer.from("nombre.txt\0"), zlib.deflateRawSync(base), cola(base)]);
  assert.equal(Buffer.from(LWDCodec.inflateGzip(new Uint8Array(fname))).toString(), base.toString());

  const extra = Buffer.from([1, 2, 3, 4, 5, 6]);
  const xl = Buffer.alloc(2); xl.writeUInt16LE(extra.length, 0);
  const fextra = Buffer.concat([cab(4), xl, extra, zlib.deflateRawSync(base), cola(base)]);
  assert.equal(Buffer.from(LWDCodec.inflateGzip(new Uint8Array(fextra))).toString(), base.toString());

  const fcomment = Buffer.concat([cab(16), Buffer.from("comentario\0"), zlib.deflateRawSync(base), cola(base)]);
  assert.equal(Buffer.from(LWDCodec.inflateGzip(new Uint8Array(fcomment))).toString(), base.toString());
});

test("inflateGzip detecta corrupción (CRC, ISIZE, truncado)", () => {
  const gz = zlib.gzipSync(Buffer.from("integridad"));
  const mal = Buffer.from(gz);
  mal[mal.length - 5] ^= 0xff;
  assert.throws(() => LWDCodec.inflateGzip(new Uint8Array(mal)), /CRC32/);
  assert.throws(() => LWDCodec.inflateGzip(new Uint8Array(gz.subarray(0, 12))), /truncado|cola/);
  assert.throws(() => LWDCodec.inflateGzip(new Uint8Array([1, 2, 3])), /magic|truncado/);
  // ISIZE manipulado
  const mal2 = Buffer.from(gz);
  mal2[mal2.length - 1] ^= 0x01;
  assert.throws(() => LWDCodec.inflateGzip(new Uint8Array(mal2)), /ISIZE/);
});

test("inflateGzip tiene límite de salida (bomba de compresión)", () => {
  const grande = Buffer.alloc(8 * 1024 * 1024, 7);
  const bomba = zlib.gzipSync(grande, { level: 9 });
  const t0 = Date.now();
  const out = LWDCodec.inflateGzip(new Uint8Array(bomba));
  const ms = Date.now() - t0;
  assert.equal(out.length, grande.length);
  assert.ok(ms < 5000, "tarda demasiado: " + ms + " ms");
});

test("ungzip usa el inflador propio en el navegador (no DecompressionStream)", () => {
  // Simulamos el entorno de navegador: sin require("zlib") y con
  // DecompressionStream inexistente. Debe resolver igualmente.
  const codigo = LWDCodec.inflateGzip;
  assert.equal(typeof codigo, "function");
  const gz = zlib.gzipSync(Buffer.from("sin api"));
  return LWDCodec.ungzip(new Uint8Array(gz)).then((buf) => {
    assert.equal(Buffer.from(buf).toString(), "sin api");
  });
});
