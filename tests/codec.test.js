"use strict";
/*! Códec columnar comprimido (Ola 2b): roundtrip y casos borde. */

const test = require("node:test");
const assert = require("node:assert/strict");
const LWDCodec = require("../src/codec");

const DEMOS = ["informe", "catalogo", "procedencia", "gobernanza"];

for (const name of DEMOS) {
  test(`roundtrip columnar+gzip: ${name}`, async () => {
    const src = require(`../examples/src/${name}.json`);
    const b64 = await LWDCodec.pack(src.data, { gzip: true, schema: src.schema });
    const back = await LWDCodec.unpack(b64, { gzip: true });
    assert.equal(JSON.stringify(back), JSON.stringify(src.data));
  });
}

test("sin gzip también es idéntico", async () => {
  const src = require("../examples/src/informe.json");
  const b64 = await LWDCodec.pack(src.data, { gzip: false, schema: src.schema });
  const back = await LWDCodec.unpack(b64, { gzip: false });
  assert.equal(JSON.stringify(back), JSON.stringify(src.data));
});

test("casos borde: nulos, bool, floats, fechas y objetos", async () => {
  const data = {
    mixta: [{ v: 1 }, { v: "dos" }, { v: null }],
    floats: [{ v: 129.08 }, { v: 4.6 }, { v: null }],
    bools: [{ v: true }, { v: false }, { v: null }],
    fechas: [{ v: "2026-12-05" }, { v: null }],
    objetos: [{ v: { a: 1 } }, { v: [1, 2, 3] }, { v: null }],
    todoNulo: [{ v: null }, { v: null }]
  };
  const schema = { collections: {
    mixta: { fields: { v: "number" } },
    floats: { fields: { v: "number" } },
    bools: { fields: { v: "boolean" } },
    fechas: { fields: { v: "date" } },
    objetos: { fields: { v: "object" } },
    todoNulo: { fields: { v: "string" } }
  } };
  const b64 = await LWDCodec.pack(data, { gzip: true, schema });
  const back = await LWDCodec.unpack(b64, { gzip: true });
  assert.deepEqual(back, data);
});

test("una columna con enteros y decimales no pierde los decimales", async () => {
  const src = require("../examples/src/procedencia.json");
  const back = await LWDCodec.unpack(await LWDCodec.pack(src.data, { gzip: true, schema: src.schema }), { gzip: true });
  const ticket = back.metricas.find((m) => m.nombre === "Ticket medio");
  assert.equal(ticket.valor, 129.08);
});

test("base64: ida y vuelta de bytes", () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 255, 128, 65]);
  const b64 = LWDCodec.bytesToBase64(bytes);
  assert.deepEqual(Array.from(LWDCodec.base64ToBytes(b64)), Array.from(bytes));
});

test("codificación cruda: cabecera y decodificación", () => {
  const buf = LWDCodec.encodeColumnar({ t: [{ a: 1 }] });
  const u8 = new Uint8Array(buf);
  assert.equal(String.fromCharCode.apply(null, u8.slice(0, 5)), LWDCodec.MAGIC);
  assert.equal(u8[5], LWDCodec.VERSION);
  assert.deepEqual(LWDCodec.decodeColumnar(buf), { t: [{ a: 1 }] });
});

test("cabecera desconocida o versión no soportada lanzan error", () => {
  const bad = new Uint8Array([65, 65, 65, 65, 65, 1, 0, 0, 0, 0]).buffer;
  assert.throws(() => LWDCodec.decodeColumnar(bad), /cabecera desconocida/);
  const wrong = LWDCodec.encodeColumnar({ t: [] });
  new Uint8Array(wrong)[5] = 99;
  assert.throws(() => LWDCodec.decodeColumnar(wrong), /versión no soportada/);
});

test("la forma columnar+gzip es más compacta que el JSON", async () => {
  const src = require("../examples/src/informe.json");
  const json = Buffer.byteLength(JSON.stringify(src.data), "utf8");
  const b64 = await LWDCodec.pack(src.data, { gzip: true, schema: src.schema });
  assert.ok(Buffer.byteLength(b64, "utf8") < json, `b64 ${b64.length} no menor que JSON ${json}`);
});

/* ---------------- v2: dictionary + delta + RLE ---------------- */

/** Tipo, codificación y offset de ambos bytes en la primera columna. */
function firstColumn(u8) {
  let p = 5 + 1 + 4; // magic + versión + núm. colecciones
  const nameLen = u8[p] | (u8[p + 1] << 8);
  p += 2 + nameLen; // nombre de la colección
  p += 4; // núm. filas
  p += 2; // núm. columnas
  const fieldLen = u8[p] | (u8[p + 1] << 8);
  p += 2 + fieldLen; // nombre del campo
  return { typeOffset: p, encOffset: p + 1, type: u8[p], enc: u8[p + 1] };
}

test("v2: dictionary, delta y rle sobreviven al roundtrip con nulos", () => {
  const filas = [];
  for (let i = 0; i < 500; i++) {
    filas.push({
      id: i + 1,
      cat: ["A", "B", "C"][i % 3],
      flag: i % 2 === 0 ? true : i % 7 === 0 ? null : false,
      n: i < 10 ? null : (i * 3) % 1000,
      f: i % 5 === 0 ? null : i * 0.5
    });
  }
  const data = { t: filas };
  const buf = LWDCodec.encodeColumnar(data);
  assert.deepEqual(LWDCodec.decodeColumnar(buf), data);
});

test("v2: las columnas repetidas se codifican más pequeño que las aleatorias", () => {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const repetida = [], aleatoria = [];
  for (let i = 0; i < 500; i++) {
    repetida.push({ v: ["A", "B", "C"][i % 3] });
    aleatoria.push({ v: "fila-" + Math.floor(rnd() * 1e9) });
  }
  const a = new Uint8Array(LWDCodec.encodeColumnar({ t: repetida }));
  const b = new Uint8Array(LWDCodec.encodeColumnar({ t: aleatoria }));
  assert.ok(a.byteLength < b.byteLength / 2, `repetida ${a.byteLength} no mucho menor que aleatoria ${b.byteLength}`);
});

test("v2: la codificación elegida es la esperada por tipo de dato", () => {
  const n = 200;
  const col = (make) => ({ t: Array.from({ length: n }, (_, i) => ({ v: make(i) })) });
  const casos = [
    ["texto repetido", col((i) => "x" + (i % 4)), 4, LWDCodec.ENCODINGS.DICT],
    ["enteros secuenciales", col((i) => i), 2, LWDCodec.ENCODINGS.DELTA],
    ["booleanos en tramos largos", col((i) => i < 150), 1, LWDCodec.ENCODINGS.RLE],
    ["booleanos alternos", col((i) => i % 2 === 0), 1, LWDCodec.ENCODINGS.PLAIN],
    ["decimales", col((i) => i * 0.5), 3, LWDCodec.ENCODINGS.PLAIN]
  ];
  for (const [nombre, data, tipoEsperado, encEsperada] of casos) {
    const u8 = new Uint8Array(LWDCodec.encodeColumnar(data));
    const col = firstColumn(u8);
    assert.equal(col.type, tipoEsperado, nombre + ": tipo");
    assert.equal(col.enc, encEsperada, nombre + ": codificación");
  }
});

test("v2: enteros con alta entropía no se inflan (adaptativo)", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const alto = [], secuencial = [];
  for (let i = 0; i < 1000; i++) {
    alto.push({ v: Math.floor(rnd() * 2147483647) });
    secuencial.push({ v: i });
  }
  const a = new Uint8Array(LWDCodec.encodeColumnar({ t: alto }));
  const s = new Uint8Array(LWDCodec.encodeColumnar({ t: secuencial }));
  // 1000 enteros aleatorios no deberían ocupar mucho más que 4 bytes por valor
  assert.ok(a.byteLength < 1000 * 4 * 1.2, `enteros aleatorios inflados: ${a.byteLength}`);
  assert.ok(s.byteLength < a.byteLength / 3, `secuencial ${s.byteLength} no mucho menor que aleatorio ${a.byteLength}`);
});

test("v2: la codificación es determinista", () => {
  const src = require("../examples/src/escala.json");
  const a = Buffer.from(LWDCodec.encodeColumnar(src.data, src.schema));
  const b = Buffer.from(LWDCodec.encodeColumnar(src.data, src.schema));
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("v2: defensas contra datos corruptos", () => {
  const buf = new Uint8Array(
    LWDCodec.encodeColumnar({ t: Array.from({ length: 200 }, (_, i) => ({ v: "x" + (i % 4) })) })
  );
  const { typeOffset, encOffset } = firstColumn(buf);

  const malEnc = buf.slice();
  malEnc[encOffset] = 99;
  assert.throws(() => LWDCodec.decodeColumnar(malEnc.buffer), /codificación no soportada/);

  const malTipo = buf.slice();
  malTipo[typeOffset] = 2; // dictionary declarado sobre una columna de enteros
  assert.throws(() => LWDCodec.decodeColumnar(malTipo.buffer), /dictionary sobre tipo/);
});

test("v2: estado completo con la nueva cabecera LWD2S", async () => {
  const src = require("../examples/src/informe.json");
  const state = {
    format: "livewebdoc",
    version: "0.2",
    meta: src.meta,
    schema: src.schema,
    provenance: src.provenance || {},
    views: src.views || [],
    data: src.data
  };
  const packed = await LWDCodec.packState(state, { gzip: true });
  assert.ok(packed.startsWith(LWDCodec.STATE_MAGIC + "|"));
  const back = await LWDCodec.unpackState(packed, { gzip: true });
  assert.equal(JSON.stringify(back.data), JSON.stringify(src.data));
  assert.equal(back.meta.title, src.meta.title);
});

test("codec: unpack siempre rechaza, nunca lanza síncrono", async () => {
  // Regresión: con `gzip:false` la validación de cabecera se hacía fuera de la
  // promesa y `unpack` **lanzaba** síncronamente. Una API que a veces rechaza
  // y a veces lanza no es implementable de forma uniforme (WPT usa
  // `promise_rejects_exactly`, que exige una promesa).
  const malo = Buffer.from("XXXXX\x02\x00\x00\x00\x00").toString("base64");
  let lanzo = false;
  let promesa;
  try {
    promesa = LWDCodec.unpack(malo, { gzip: false });
  } catch (e) {
    lanzo = true;
  }
  assert.equal(lanzo, false, "no debe lanzar síncronamente");
  assert.ok(promesa && typeof promesa.then === "function", "debe devolver una promesa");
  await assert.rejects(() => promesa, /cabecera desconocida/);
});

test("codec: unpack con gzip rechaza igual de uniforme", async () => {
  const malo = Buffer.from("XXXXX\x02\x00\x00\x00\x00").toString("base64");
  await assert.rejects(() => LWDCodec.unpack(malo, { gzip: true }));
});

/* Entradas binarias hostiles: el archivo declara cuántas filas, colecciones,
   campos y diccionario tiene. El decodificador debe rechazar lo que no pueda
   respaldar con el buffer real — error controlado, sin reservar memoria ni
   buclear según lo que declare el archivo. */
function crudo(...partes) {
  const total = partes.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of partes) { out.set(p, off); off += p.length; }
  return out.buffer;
}
function aU32(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; }
function aU16(n) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b; }
function aU8(n) { return new Uint8Array([n & 0xff]); }
function aAscii(s) { return new Uint8Array(Array.from(s, (c) => c.charCodeAt(0))); }
const CAB = new Uint8Array([...aAscii("LWD2C"), ...aU8(2)]);

test("hostil: un buffer truncado se rechaza con error controlado", () => {
  assert.throws(() => LWDCodec.decodeColumnar(crudo(CAB, aU8(0), aU8(0))), /truncado/);
});

test("hostil: nRows enorme no reserva memoria ni buclea", () => {
  const buf = crudo(CAB, aU32(1), aU16(1), aAscii("t"), aU32(5000000),
    aU16(1), aU16(1), aAscii("v"), aU8(0)); // T_NULL: sin payload que lo respalde
  assert.throws(() => LWDCodec.decodeColumnar(buf), /filas|límite|truncado/);
});

test("hostil: número de colecciones fuera de límite se rechaza", () => {
  assert.throws(() => LWDCodec.decodeColumnar(crudo(CAB, aU32(5000))), /colecciones|límite/);
});

test("hostil: diccionario sobredimensionado se rechaza", () => {
  const buf = crudo(CAB, aU32(1), aU16(1), aAscii("t"), aU32(1), aU16(1),
    aU16(1), aAscii("v"), aU8(4), aU8(1), aU8(0x00), aU32(5000000));
  assert.throws(() => LWDCodec.decodeColumnar(buf), /diccionario|límite/);
});

test("hostil: bitmap más corto que lo declarado se rechaza", () => {
  const buf = crudo(CAB, aU32(1), aU16(1), aAscii("t"), aU32(1000), aU16(1),
    aU16(1), aAscii("v"), aU8(4), aU8(0), aU8(0x01));
  assert.throws(() => LWDCodec.decodeColumnar(buf), /bitmap|truncado/);
});

test("hostil: la suma filas×campos se rechaza antes de reservar columnas", () => {
  // 4096 campos (límite por campo) × 2000000 filas (límite por filas) pasa
  // las cotas sueltas pero son 8.192 M de celdas: sin presupuesto agregado
  // reservaba un `new Array(nRows)` por cada campo. AUD-011.
  const nRows = 2000000;
  const buf = crudo(CAB, aU32(1), aU16(1), aAscii("t"), aU32(nRows), aU16(4096));
  assert.throws(() => LWDCodec.decodeColumnar(buf), /celdas/);
});

test("hostil: varint de más de cinco bytes se rechaza", () => {
  const buf = crudo(CAB, aU32(1), aU16(1), aAscii("t"), aU32(1), aU16(1),
    aU16(1), aAscii("v"), aU8(4), aU8(1), aU8(0x00),
    aU32(1), aU16(1), aAscii("x"),
    aU8(0x80), aU8(0x80), aU8(0x80), aU8(0x80), aU8(0x80), aU8(0x80));
  assert.throws(() => LWDCodec.decodeColumnar(buf), /varint/);
});

test("hostil: rle con tramos que no cubren los valores se rechaza", () => {
  // 4 filas no nulas y un único tramo de longitud 10: sobran valores.
  const buf = crudo(CAB, aU32(1), aU16(1), aAscii("t"), aU32(4), aU16(1),
    aU16(1), aAscii("v"), aU8(1), aU8(3), aU8(0x0f),
    aU32(1), aU8(1), aU32(10));
  assert.throws(() => LWDCodec.decodeColumnar(buf), /rle/);
});

test("hostil: rle con valor distinto de 0/1 se rechaza", () => {
  const buf = crudo(CAB, aU32(1), aU16(1), aAscii("t"), aU32(1), aU16(1),
    aU16(1), aAscii("v"), aU8(1), aU8(3), aU8(0x00),
    aU32(1), aU8(2), aU32(1));
  assert.throws(() => LWDCodec.decodeColumnar(buf), /rle/);
});

test("hostil: bytes sobrantes al final se rechazan", () => {
  const completo = new Uint8Array(LWDCodec.encodeColumnar({ t: [{ a: 1 }] }));
  assert.throws(() => LWDCodec.decodeColumnar(crudo(completo, aU8(0))), /sobrantes/);
});
