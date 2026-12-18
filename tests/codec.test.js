"use strict";
/*! Códec columnar comprimido (Ola 2b): roundtrip y casos borde. */

const test = require("node:test");
const assert = require("node:assert/strict");
const LWDCodec = require("../src/codec");
/* Memoria: `siPocaRam` omite los tests que reservan cientos de MB si el sandbox
 * no tiene margen (el kernel los mataría con SIGKILL). */
const { siPocaRam } = require("./ram");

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
/* ASCII/latin1 de **exactamente** `s.length` bytes. `charCodeAt` sobre un
 * carácter no BMP daría un valor de 16 bits (y `& 0xff` lo truncaría en silencio,
 * desalineando el vector), así que se rechaza en vez de callar. */
function aAscii(s) {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0xff) throw new Error("aAscii: carácter no latin1 en " + JSON.stringify(s));
    b[i] = c;
  }
  return b;
}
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

/* Cabeceras de `nCols` colecciones, cada una con `nFields` campos T_NULL (sin
 * payload). `Array.from(..., () => [..])` produce arrays de arrays: al aplanar,
 * `Uint8Array.set` desplaza los bytes y corrompe el vector, así que se usa
 * `push`. Los nombres son de **un byte** (`String.fromCharCode(97 + c)`) porque
 * el `nameLen` se escribe como u16: un nombre de dos bytes desalinearía todo.
 *
 * El formato es secuencial: el lector consume los campos de una colección antes
 * de pasar a la siguiente, así que el vector tiene que traerlos todos. */
function cabeceras(nCols, nRows, nFields) {
  const partes = [];
  for (let c = 0; c < nCols; c++) {
    partes.push(aU16(1), aAscii(String.fromCharCode(97 + c)), aU32(nRows), aU16(nFields));
    for (let f = 0; f < nFields; f++) partes.push(aU16(1), aAscii("v"), aU8(0));
  }
  return partes;
}

test("hostil: el presupuesto global de filas se aplica al documento, no a cada colección", (t) => {
  // Construir las filas declaradas reserva cientos de MB antes de que el
  // presupuesto global las rechace: sin margen, el proceso muere (AUD-018).
  if (siPocaRam(t, 250, "las 4,5 M de filas declaradas")) return;
  // 3 colecciones de 1.500.000 filas: cada una pasa `filas` (2 M), pero juntas
  // suman 4.500.000, por encima de `filasTotal` (4 M). AUD-012 (H2): sin
  // límite global, el documento entero se reserva sin cota agregada.
  const nCols = 3, nRows = 1500000, nFields = 1;
  const partes = [CAB, aU32(nCols), ...cabeceras(nCols, nRows, nFields)];
  assert.throws(() => LWDCodec.decodeColumnar(crudo(...partes)),
    /presupuesto global de filas/);
});

test("hostil: el presupuesto global de celdas se aplica al documento", (t) => {
  // Construir las filas declaradas reserva cientos de MB antes de que el
  // presupuesto global las rechace: sin margen, el proceso muere (AUD-018).
  if (siPocaRam(t, 250, "las 16 M de celdas declaradas")) return;
  // 4 colecciones de 1.000.000 filas x 4 campos: cada una cabe en `celdas` (5 M)
  // y en `filas` (2 M), y las filas suman exactamente `filasTotal` (4 M), pero
  // las celdas suman 16 M, por encima de `celdasTotal` (12 M).
  const nCols = 4, nRows = 1000000, nFields = 4;
  const partes = [CAB, aU32(nCols), ...cabeceras(nCols, nRows, nFields)];
  assert.throws(() => LWDCodec.decodeColumnar(crudo(...partes)),
    /presupuesto global de celdas/);
});

test("hostil: un documento legítimo con varias colecciones sigue decodificándose", () => {
  // El caso real (118.004 filas en `catalogo`) cabe de sobra.
  const nCols = 2, nRows = 100, nFields = 3;
  // Bitmap de 13 bytes (100 filas): el bit 0 a 0 deja la fila 0 con valor y el
  // resto a 1 las marca como nulas. El bitmap va antes de los valores.
  const bitmap = new Uint8Array(13).fill(0xff);
  bitmap[0] = 0xfe;
  const partes = [CAB, aU32(nCols)];
  for (let c = 0; c < nCols; c++) {
    partes.push(aU16(1), aAscii(String.fromCharCode(97 + c)), aU32(nRows), aU16(nFields));
    for (let f = 0; f < nFields; f++) {
      partes.push(aU16(1), aAscii("v"), aU8(4), aU8(0), bitmap, aU32(1), aAscii("x"));
    }
  }
  const out = LWDCodec.decodeColumnar(crudo(...partes));
  assert.equal(Object.keys(out).length, nCols);
  assert.equal(out["a"].length, nRows);
  assert.equal(out["b"].length, nRows);
  assert.equal(out["a"][0].v, "x", "la fila 0 conserva su valor");
  assert.equal(out["a"][1].v, null, "las demás son nulas");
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

test("hostil: una bomba gzip se rechaza sin inflar más de la cuenta (AUD-012 H3)", async (t) => {
  // 300 MB de ceros comprimidos en ~300 KB: sin cota, `gunzipSync` reservaría
  // 300 MB antes de poder comprobar nada. La cota debe cortar antes.
  if (siPocaRam(t, 250, "la bomba de 300 MB")) return;
  const zlib = require("node:zlib");
  const bomba = zlib.gzipSync(Buffer.alloc(300 * 1024 * 1024, 0));
  assert.ok(bomba.length < 1024 * 1024, "la bomba debe ser pequeña en disco");
  await assert.rejects(() => LWDCodec.ungzip(new Uint8Array(bomba)), /TOO_LARGE|inflada/);
});

test("hostil: un gzip corrupto se rechaza con error controlado", async () => {
  const malo = new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff, 1, 2, 3, 4, 5, 6, 7, 8]);
  await assert.rejects(() => LWDCodec.ungzip(malo));
});

test("ungzip sigue sirviendo un gzip legítimo", async () => {
  const zlib = require("node:zlib");
  const gz = new Uint8Array(zlib.gzipSync(Buffer.from("hola LiveWebDoc")));
  const out = await LWDCodec.ungzip(gz);
  assert.equal(Buffer.from(out).toString(), "hola LiveWebDoc");
});

test("hostil: los nombres __proto__/constructor/prototype sobreviven al roundtrip (AUD-012 H6)", () => {
  // En JS, `obj["__proto__"] = v` no crea una propiedad: invoca el setter
  // heredado y el valor se pierde. El decodificador debe crear la propiedad de
  // datos con `defineProperty`, igual que Python trata la clave como un string.
  const fila = Object.create(null);
  Object.defineProperty(fila, "__proto__", { value: 1, enumerable: true, writable: true, configurable: true });
  fila.constructor = 2;
  fila.prototype = 3;
  fila.normal = 4;
  const out = LWDCodec.decodeColumnar(LWDCodec.encodeColumnar({ t: [fila] }));
  const decodificada = out.t[0];
  assert.deepEqual(Object.getOwnPropertyNames(decodificada).sort(),
    ["__proto__", "constructor", "normal", "prototype"], "las cuatro claves quedan");
  assert.equal(decodificada["__proto__"], 1);
  assert.equal(decodificada.constructor, 2);
  assert.equal(decodificada.prototype, 3);
  assert.equal(decodificada.normal, 4);
  // Y no se contamina el prototipo global.
  assert.equal({}.normal, undefined);
});

test("hostil: una colección llamada __proto__ no se pierde ni contamina (AUD-012 H6)", () => {
  const doc = Object.create(null);
  Object.defineProperty(doc, "__proto__", { value: [{ a: 1 }], enumerable: true, writable: true, configurable: true });
  doc.constructor = [{ a: 2 }];
  const out = LWDCodec.decodeColumnar(LWDCodec.encodeColumnar(doc));
  assert.deepEqual(Object.getOwnPropertyNames(out).sort(), ["__proto__", "constructor"]);
  assert.deepEqual(out["__proto__"], [{ a: 1 }]);
  assert.deepEqual(out.constructor, [{ a: 2 }]);
  assert.equal({}.a, undefined);
});

test("hostil: el fallback DecompressionStream no materializa por encima del límite (AUD-013 H8)", async () => {
  // `Response.arrayBuffer()` inflaba la salida entera antes de comprobar. Con la
  // lectura incremental, un stream que supera `GZIP_MAX` se cancela y jamás se
  // concatena: la salida no llega a existir completa.
  const pedazos = [new Uint8Array(64 * 1024).fill(1), new Uint8Array(64 * 1024).fill(2)];
  const stream = new ReadableStream({
    start(c) { for (const p of pedazos) c.enqueue(p); c.close(); }
  });
  const out = new Uint8Array(await LWDCodec.leerLimitado(stream));
  assert.equal(out.length, 128 * 1024, "concatena los trozos");
  assert.equal(out[0], 1);
  assert.equal(out[64 * 1024], 2);
});

test("hostil: leerLimitado cancela al superar el límite (AUD-013 H8)", async (t) => {
  // Un solo trozo por encima de `GZIP_MAX`: debe rechazarse sin devolver nada.
  if (siPocaRam(t, 250, "el trozo de 256 MB")) return;
  const porEncima = GZIP_MAX_PRUEBA();
  const stream = new ReadableStream({
    start(c) { c.enqueue(porEncima); c.close(); }
  });
  await assert.rejects(() => LWDCodec.leerLimitado(stream), /inflada/);
});

function GZIP_MAX_PRUEBA() {
  // 256 MiB + 1 B: la cota es `> GZIP_MAX`.
  return new Uint8Array(256 * 1024 * 1024 + 1);
}

test("hostil: la salida inflada usa buffer tipado, sin amplificación de memoria (AUD-014 H14)", async () => {
  // Antes `inflateRaw` guardaba la salida en un array normal de JS: un output de
  // N bytes consumía varios N de memoria. El buffer tipado mide lo que dice.
  const zlib = require("node:zlib");
  const grande = Buffer.alloc(4 * 1024 * 1024, 7);
  const gz = new Uint8Array(zlib.gzipSync(grande));
  const out = await LWDCodec.ungzip(gz);
  assert.equal(out.byteLength, grande.length, "la salida mide lo que debe");
  // `ungzip` devuelve un ArrayBuffer: su tamaño es exacto, no la capacidad interna.
  const u8 = new Uint8Array(out);
  assert.equal(u8[0], 7);
  assert.equal(u8[u8.length - 1], 7);
});

test("hostil: un output justo por debajo del límite se infla; por encima, se rechaza (AUD-014 H14)",
  async (t) => {
  // 256 MiB de ceros: el límite es `> GZIP_MAX`, así que exactamente en el
  // límite debe pasar; el bomber de 300 MB debe seguir cortando.
  if (siPocaRam(t, 250, "el output de 256 MB")) return;
  const zlib = require("node:zlib");
  const enElLimite = Buffer.alloc(256 * 1024 * 1024, 0);
  const gzLimite = new Uint8Array(zlib.gzipSync(enElLimite));
  const out = await LWDCodec.ungzip(gzLimite);
  assert.equal(out.byteLength, enElLimite.length, "el límite es de bytes de salida, no de memoria");

  const bomba = Buffer.alloc(300 * 1024 * 1024, 0);
  const gzBomba = new Uint8Array(zlib.gzipSync(bomba));
  await assert.rejects(() => LWDCodec.ungzip(gzBomba), /TOO_LARGE|inflada/);
});

test("hostil: el inflador no pre-reserva el ISIZE y mide el solape (AUD-017 H14-T09)", async () => {
  // AUD-017 (H14): el ISIZE es un **techo**, no una autorización a reservar. La
  // capacidad crece con lo que el cuerpo produce; el peor solape al duplicar es
  // el último salto (mitad + total) = 1,5× la salida.
  const zlib = require("node:zlib");
  const grande = Buffer.alloc(1024 * 1024, 7); // 2^20
  const gz = new Uint8Array(zlib.gzipSync(grande));
  LWDCodec.reiniciarRegistroInflado();
  const out = new Uint8Array(await LWDCodec.ungzip(gz));
  const s = LWDCodec.estadisticasDeInflado();
  assert.equal(out.length, grande.length, "tamaño");
  assert.equal(s.reservado, grande.length, "reservado: " + JSON.stringify(s));
  assert.equal(s.pico, grande.length, "un solo buffer por encima de la salida: " + JSON.stringify(s));
  assert.equal(s.copias, 0, "copia final: " + JSON.stringify(s));
  assert.equal(s.transitorio, Math.round(1.5 * grande.length), "solape: " + JSON.stringify(s));
  assert.equal(s.concurrente, s.transitorio + s.entrada, "concurrente: " + JSON.stringify(s));
  assert.ok(s.concurrente <= 1.5 * grande.length + gz.length,
    "por encima de 1,5× la salida + la entrada: " + JSON.stringify(s));
});

test("hostil: un ISIZE enorme con cuerpo corto no reserva nada desproporcionado (AUD-017 H14-T03)", async () => {
  const zlib = require("node:zlib");
  const gz = Buffer.from(zlib.gzipSync(Buffer.from("x")));
  gz[gz.length - 4] = 0x00; gz[gz.length - 3] = 0x00;
  gz[gz.length - 2] = 0x00; gz[gz.length - 1] = 0x10; // ISIZE = 256 MiB
  LWDCodec.reiniciarRegistroInflado();
  await assert.rejects(() => LWDCodec.ungzip(new Uint8Array(gz)), /ISIZE|deflate/);
  const s = LWDCodec.estadisticasDeInflado();
  assert.ok(s.pico <= 4096, "reserva desproporcionada: " + JSON.stringify(s));
  assert.ok(s.concurrente <= 8192, "concurrente desproporcionado: " + JSON.stringify(s));
});

test("hostil: ISIZE 0 con salida no vacía se rechaza sin reservar (AUD-017 H14-T01)", async () => {
  const zlib = require("node:zlib");
  const gz = Buffer.from(zlib.gzipSync(Buffer.from("x")));
  gz[gz.length - 4] = 0; gz[gz.length - 3] = 0; gz[gz.length - 2] = 0; gz[gz.length - 1] = 0;
  LWDCodec.reiniciarRegistroInflado();
  await assert.rejects(() => LWDCodec.ungzip(new Uint8Array(gz)), /ISIZE declara 0/);
  assert.equal(LWDCodec.estadisticasDeInflado().pico, 0,
    "ISIZE 0 reservó: " + JSON.stringify(LWDCodec.estadisticasDeInflado()));
});

test("hostil: ISIZE menor que la salida se rechaza al momento (AUD-017 H14-T02)", async () => {
  const zlib = require("node:zlib");
  // ISIZE 1 con 10 bytes reales.
  const gz = Buffer.from(zlib.gzipSync(Buffer.from("abcdefghij")));
  gz[gz.length - 4] = 0x01; gz[gz.length - 3] = 0; gz[gz.length - 2] = 0; gz[gz.length - 1] = 0;
  LWDCodec.reiniciarRegistroInflado();
  await assert.rejects(() => LWDCodec.ungzip(new Uint8Array(gz)), /ISIZE/);
  assert.ok(LWDCodec.estadisticasDeInflado().pico <= 4096,
    "reservó de más: " + JSON.stringify(LWDCodec.estadisticasDeInflado()));
});

test("hostil: ISIZE = GZIP_MAX con contenido válido se infla entero (AUD-017 H14-T04)",
  async (t) => {
    if (siPocaRam(t, 250, "el cuerpo de 256 MB")) return;
    const zlib = require("node:zlib");
    const G = 256 * 1024 * 1024; // GZIP_MAX
    const bueno = Buffer.from(zlib.gzipSync(Buffer.alloc(G - 1, 3)));
    assert.equal(zlib.gunzipSync(bueno).length, G - 1, "tamaño del cuerpo");
    LWDCodec.reiniciarRegistroInflado();
    const out = new Uint8Array(await LWDCodec.ungzip(new Uint8Array(bueno)));
    assert.equal(out.length, G - 1, "el techo es el ISIZE: " + JSON.stringify(LWDCodec.estadisticasDeInflado()));
  });

test("hostil: ISIZE por encima de GZIP_MAX se rechaza sin reservar (AUD-017 H14-T05)", async () => {
  const zlib = require("node:zlib");
  const base = Buffer.from(zlib.gzipSync(Buffer.from("x")));
  base[base.length - 4] = 0x01; base[base.length - 3] = 0x00;
  base[base.length - 2] = 0x00; base[base.length - 1] = 0x10; // GZIP_MAX + 1
  LWDCodec.reiniciarRegistroInflado();
  await assert.rejects(() => LWDCodec.ungzip(new Uint8Array(base)), /inflada/);
  assert.equal(LWDCodec.estadisticasDeInflado().pico, 0,
    "el rechazo por límite reservó: " + JSON.stringify(LWDCodec.estadisticasDeInflado()));
});

test("hostil: magic, cabecera y CRC corruptos se rechazan sin reserva desproporcionada (AUD-017 H14-T06)", async () => {
  const zlib = require("node:zlib");
  const bueno = Buffer.from(zlib.gzipSync(Buffer.from("contenido de prueba")));
  const cuerpoCorrupto = Buffer.from(bueno);
  cuerpoCorrupto[15] ^= 0xFF;
  const casos = [
    ["magic inválido", new Uint8Array([1, 2, 3]), /truncado/],
    ["cabecera truncada", new Uint8Array(bueno.subarray(0, 12)), /truncado|cola/],
    ["cuerpo corrupto", new Uint8Array(cuerpoCorrupto), /deflate|CRC32|ISIZE/]
  ];
  for (const [nombre, gz, esperado] of casos) {
    LWDCodec.reiniciarRegistroInflado();
    await assert.rejects(() => LWDCodec.ungzip(gz), esperado, nombre + " no se rechazó");
    assert.ok(LWDCodec.estadisticasDeInflado().pico <= Math.max(4096, bueno.length),
      nombre + ": reserva desproporcionada " + JSON.stringify(LWDCodec.estadisticasDeInflado()));
  }
  const malCrc = Buffer.from(bueno);
  malCrc[malCrc.length - 8] ^= 0xFF;
  LWDCodec.reiniciarRegistroInflado();
  await assert.rejects(() => LWDCodec.ungzip(new Uint8Array(malCrc)), /CRC32/);
  assert.equal(LWDCodec.estadisticasDeInflado().pico, "contenido de prueba".length,
    "reserva: " + JSON.stringify(LWDCodec.estadisticasDeInflado()));
});

test("hostil: el ISIZE final ha de coincidir con la salida exacta (AUD-017 H14-T07)", async () => {
  const zlib = require("node:zlib");
  const bueno = Buffer.from(zlib.gzipSync(Buffer.from("contenido de prueba")));
  const malIsize = Buffer.from(bueno);
  malIsize[malIsize.length - 1] = (malIsize[malIsize.length - 1] + 1) & 0xFF;
  LWDCodec.reiniciarRegistroInflado();
  await assert.rejects(() => LWDCodec.ungzip(new Uint8Array(malIsize)), /ISIZE/);
});

test("hostil: varias descompresiones simultáneas caben en el presupuesto (AUD-017 H14-T08)", async () => {
  const zlib = require("node:zlib");
  const n = 8;
  const gz = new Uint8Array(zlib.gzipSync(Buffer.alloc(1024 * 1024, 7)));
  LWDCodec.reiniciarRegistroInflado();
  const salidas = await Promise.all(Array.from({ length: n }, () => LWDCodec.ungzip(gz)));
  for (const s of salidas) assert.equal(s.byteLength, 1024 * 1024, "tamaño");
  const e = LWDCodec.estadisticasDeInflado();
  // Un solo buffer nunca supera la salida; el total es el de n operaciones.
  assert.ok(e.pico <= 1024 * 1024, "un solo buffer por encima de la salida: " + JSON.stringify(e));
  assert.ok(e.concurrente <= n * (1.5 * 1024 * 1024 + gz.length),
    "concurrente fuera de presupuesto: " + JSON.stringify(e));
});

test("hostil: la salida por encima del límite global no se materializa (AUD-017 H14-T10)", async (t) => {
  // El propio test construye el trozo de 256 MiB: sin margen, el pico del
  // archivo (314 MB medidos) mata el proceso antes de poder comprobar nada.
  if (siPocaRam(t, 250, "el trozo de 256 MB")) return;
  const porEncima = new Uint8Array(256 * 1024 * 1024 + 1);
  const stream = new ReadableStream({ start(c) { c.enqueue(porEncima); c.close(); } });
  LWDCodec.reiniciarRegistroInflado();
  await assert.rejects(() => LWDCodec.leerLimitado(stream), /inflada/);
  // Sólo el buffer inicial de 4 KiB: el exceso jamás se materializa.
  assert.ok(LWDCodec.estadisticasDeInflado().pico <= 4096,
    "reservó antes de rechazar: " + JSON.stringify(LWDCodec.estadisticasDeInflado()));
});

test("hostil: leerLimitado registra el solape de la ampliación (AUD-016 H14)", async () => {
  // Longitud desconocida: al ampliar conviven el buffer viejo y el nuevo.
  const pedazos = [new Uint8Array(64 * 1024).fill(1), new Uint8Array(64 * 1024).fill(2)];
  const stream = new ReadableStream({
    start(c) { for (const p of pedazos) c.enqueue(p); c.close(); }
  });
  LWDCodec.reiniciarRegistroInflado();
  const out = new Uint8Array(await LWDCodec.leerLimitado(stream));
  const s = LWDCodec.estadisticasDeInflado();
  assert.equal(out.length, 128 * 1024);
  assert.equal(s.copias, 0, "copia final: " + JSON.stringify(s));
  assert.ok(s.transitorio > s.pico, "el solape no se registró: " + JSON.stringify(s));
  assert.equal(s.concurrente, s.transitorio, "concurrente != solape: " + JSON.stringify(s));
  assert.ok(s.concurrente <= 1.5 * out.length + 4096, "por encima de 1,5× la salida: " + JSON.stringify(s));
  assert.equal(s.entrada, 128 * 1024, "la entrada acumulada: " + JSON.stringify(s));
});

/* AUD-017 (H14) — fronteras de memoria. La cifra «1,5×» de 0.2.6 era el mejor
 * caso (salida 2^k); el peor está en salida = 2^k + 1, donde el último salto
 * deja vivos 2^k y 2^k + 1. El límite real es < 2× la salida + la entrada. */

test("hostil: frontera byte a byte — el solape es < 2× la salida (AUD-017 H14-T11)", async () => {
  const zlib = require("node:zlib");
  const tamaños = [4096, 4097, 8191, 8192, 8193, 65536, 65537, 1048576, 1048577];
  for (const n of tamaños) {
    const gz = new Uint8Array(zlib.gzipSync(Buffer.alloc(n, 7)));
    LWDCodec.reiniciarRegistroInflado();
    const out = new Uint8Array(await LWDCodec.ungzip(gz));
    assert.equal(out.length, n, "tamaño " + n);
    const s = LWDCodec.estadisticasDeInflado();
    const base = Math.max(4096, n);
    assert.ok(s.pico <= base, n + ": un buffer por encima de la salida " + JSON.stringify(s));
    assert.ok(s.transitorio <= 2 * base, n + ": solape ≥ 2× la salida " + JSON.stringify(s));
    assert.ok(s.concurrente <= 2 * base + gz.length, n + ": concurrente fuera de presupuesto " + JSON.stringify(s));
  }
});

test("hostil: frontera por bloque — leerLimitado con solape < 2× la salida (AUD-017 H14-T12)", async () => {
  const casos = [[4096, 4096], [4096, 1], [1, 4096, 4096], [8192, 1], [8191, 2], [1048576, 1], [3, 3, 3]];
  for (const trozos of casos) {
    const total = trozos.reduce((a, b) => a + b, 0);
    const stream = new ReadableStream({
      start(c) { for (const t of trozos) c.enqueue(new Uint8Array(t)); c.close(); }
    });
    LWDCodec.reiniciarRegistroInflado();
    const out = await LWDCodec.leerLimitado(stream);
    assert.equal(out.byteLength, total, "tamaño " + JSON.stringify(trozos));
    const s = LWDCodec.estadisticasDeInflado();
    assert.equal(s.entrada, total, "entrada " + JSON.stringify(trozos) + " " + JSON.stringify(s));
    // El buffer inicial es de 4 KiB: por debajo de eso el «pico» es el inicial.
    const base = Math.max(4096, total);
    assert.ok(s.pico <= base, JSON.stringify(trozos) + ": pico " + JSON.stringify(s));
    assert.ok(s.transitorio <= 2 * base, JSON.stringify(trozos) + ": solape " + JSON.stringify(s));
    assert.ok(s.concurrente <= 2 * base + total, JSON.stringify(trozos) + ": concurrente " + JSON.stringify(s));
  }
});

test("hostil: la memoria externa real crece del orden de la salida (AUD-017 H14-T13)", async () => {
  if (typeof process === "undefined" || !process.memoryUsage) return; // navegador
  const zlib = require("node:zlib");
  const n = 1024 * 1024;
  const gz = new Uint8Array(zlib.gzipSync(Buffer.alloc(n, 7)));
  const antes = process.memoryUsage().external;
  const out = new Uint8Array(await LWDCodec.ungzip(gz));
  const despues = process.memoryUsage().external;
  assert.equal(out.length, n, "tamaño");
  // La salida son n bytes; el registro acota el solape < 2n. En RSS/«external»
  // caben además el runtime y el GC, así que se comprueba el **orden de
  // magnitud**: nada que ver con una pre-reserva de 256 MiB.
  assert.ok(despues - antes < 8 * n, "memoria externa " + (despues - antes) + " para " + n + " de salida");
});
