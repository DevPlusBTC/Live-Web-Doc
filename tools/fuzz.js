#!/usr/bin/env node
"use strict";
/*
 * Fuzzing general y determinista del núcleo, el códec, la consulta, la
 * gobernanza, la persistencia y el transporte.
 *
 *   node tools/fuzz.js [--semilla=1] [--iteraciones=200] [--solo=nombre]
 *
 * La semilla es obligatoria para la reproductibilidad: el mismo `--semilla`
 * produce exactamente la misma secuencia de casos y el mismo veredicto. Ante
 * un fallo, la línea de comandos que lo reproduce es la del encabezado.
 *
 * No es parte de `npm test` (su coste es alto); CI lo ejecuta con una semilla
 * fija y una aleatoria por ejecución.
 */
const C = require("../src/codec.js");
const { LiveWebDoc } = require("../src/core.js");
const Stream = require("../src/stream.js");
const Transport = require("../src/transport.js");
const Persist = require("../src/persist.js");

/* ---------------- aleatoriedad con semilla (mulberry32) ---------------- */

function RNG(semilla) {
  let a = semilla >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function elegir(rnd, arr) { return arr[Math.floor(rnd() * arr.length)]; }
function entero(rnd, min, max) { return min + Math.floor(rnd() * (max - min + 1)); }
function booleano(rnd) { return rnd() < 0.5; }

/* Un array de **puntos de código**, no una cadena indexada por unidades de
 * UTF-16: indexar una cadena partía los pares de surrogate (emoji) y generaba
 * surreales solitarios, que no son Unicode válido (y el códec los rechaza). */
const ALFABETO = ["a", "b", "c", "X", "Y", "Z", " ", "0", "1", "9", ",", ";", ":",
  "á", "é", "í", "ó", "ú", "ñ", "ü", "日", "本", "語", "🎉", "\n", "\t", "-", "%", "_", "."];
function texto(rnd, max) {
  const n = entero(rnd, 0, max);
  let s = "";
  for (let i = 0; i < n; i++) s += elegir(rnd, ALFABETO);
  return s;
}
function jsonEstable(v) {
  if (Array.isArray(v)) return "[" + v.map(jsonEstable).join(",") + "]";
  if (v && typeof v === "object") {
    return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jsonEstable(v[k])).join(",") + "}";
  }
  return JSON.stringify(v);
}

/* ---------------- referencias ingenuas (independientes del núcleo) ---------------- */

const OPERADORES = {
  "==": (a, b) => a === b,
  "!=": (a, b) => a !== b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  in: (a, b) => Array.isArray(b) && b.indexOf(a) !== -1,
  notIn: (a, b) => Array.isArray(b) && b.indexOf(a) === -1,
  contains: (a, b) => typeof a === "string" && a.indexOf(b) !== -1,
  startsWith: (a, b) => typeof a === "string" && a.indexOf(b) === 0,
  endsWith: (a, b) => typeof a === "string" && a.length >= b.length && a.slice(a.length - b.length) === b,
  between: (a, b) => Array.isArray(b) && b.length === 2 && a >= b[0] && a <= b[1],
  like: (a, b) => typeof a === "string" && new RegExp("^" + String(b).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$").test(a),
  isNull: (a, b) => (b ? a == null : a != null),
  isNotNull: (a) => a != null,
  ieq: (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase()
};
function refWhere(fila, where) {
  if (!where) return true;
  if (Array.isArray(where.$and)) return where.$and.every((w) => refWhere(fila, w));
  if (Array.isArray(where.$or)) return where.$or.some((w) => refWhere(fila, w));
  if (Array.isArray(where.$nor)) return !where.$nor.some((w) => refWhere(fila, w));
  if (where.$not) return !refWhere(fila, where.$not);
  for (const campo of Object.keys(where)) {
    if (["$and", "$or", "$not", "$nor"].indexOf(campo) !== -1) continue;
    const esperado = where[campo];
    const real = fila[campo];
    if (esperado && typeof esperado === "object" && !Array.isArray(esperado)) {
      for (const op of Object.keys(esperado)) {
        if (!OPERADORES[op]) throw new Error("operador desconocido " + op);
        if (!OPERADORES[op](real, esperado[op])) return false;
      }
    } else if (real !== esperado) return false;
  }
  return true;
}
function refOrder(filas, orderBy) {
  const lista = orderBy.map((o) => (typeof o === "string" ? { field: o, dir: "asc" } : { field: o.field, dir: o.dir || "asc" }));
  return filas.slice().sort((a, b) => {
    for (const { field, dir } of lista) {
      const s = dir === "desc" ? -1 : 1;
      const av = a[field], bv = b[field];
      if (av === bv) continue;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      return av > bv ? s : -s;
    }
    return 0;
  });
}
function refQuery(filas, opts) {
  let r = filas.slice();
  if (opts.where) r = r.filter((f) => refWhere(f, opts.where));
  if (opts.orderBy) r = refOrder(r, opts.orderBy);
  if (opts.offset != null) r = r.slice(Math.max(0, opts.offset | 0));
  if (opts.limit != null) r = r.slice(0, Math.max(0, opts.limit | 0));
  if (opts.select) {
    r = r.map((f) => {
      const out = {};
      for (const it of opts.select) {
        if (typeof it === "string") out[it] = f[it];
        else { const alias = Object.keys(it)[0]; out[alias] = f[alias]; }
      }
      return out;
    });
  }
  if (opts.distinct) {
    const vistos = new Set();
    r = r.filter((f) => { const k = jsonEstable(f); if (vistos.has(k)) return false; vistos.add(k); return true; });
  }
  return r;
}

/* ---------------- contadores ---------------- */

let casos = 0, fallos = 0;
function ok(nombre, cond, detalle) {
  casos += 1;
  if (!cond) { fallos += 1; console.log("FALLO  " + nombre + "\n        " + (detalle || "")); }
}
async function caso(nombre, fn) {
  casos += 1;
  try { await fn(); } catch (e) { fallos += 1; console.log("FALLO  " + nombre + "\n        " + (e && e.message)); }
}

/* ---------------- generadores ---------------- */

function valorAleatorio(rnd, profundidad) {
  const tipo = elegir(rnd, profundidad > 1 ? ["string", "number", "integer", "boolean", "null"] : ["string", "number", "integer", "boolean", "null", "objeto", "array"]);
  switch (tipo) {
    case "string": return texto(rnd, 8);
    case "number": return Number((rnd() * 200 - 100).toFixed(3));
    case "integer": return entero(rnd, -50, 50);
    case "boolean": return booleano(rnd);
    case "null": return null;
    case "objeto": return { a: entero(rnd, 0, 9), b: texto(rnd, 4) };
    case "array": return [entero(rnd, 0, 9), booleano(rnd)];
  }
}
function tipoDe(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}
function filaAleatoria(rnd, campos, id) {
  const fila = { id };
  for (const c of campos) fila[c] = valorAleatorio(rnd, 0);
  return fila;
}
function documentoAleatorio(rnd) {
  const nombres = ["a", "b", "c"].slice(0, entero(rnd, 1, 3));
  const schema = { collections: {} };
  const data = {};
  for (const n of nombres) {
    const campos = ["id", "s", "n", "b"];
    schema.collections[n] = {
      key: "id",
      fields: { id: "integer", s: "string", n: "number", b: "boolean" }
    };
    const filas = [];
    for (let i = 0; i < entero(rnd, 1, 20); i++) {
      const f = { id: i + 1 };
      for (const c of ["s", "n", "b"]) f[c] = valorAleatorio(rnd, 0);
      filas.push(f);
    }
    data[n] = filas;
  }
  return { schema, data };
}

/* ---------------- 1. códec: roundtrip aleatorio ---------------- */

async function fuzzCodec(rnd, iteraciones) {
  for (let i = 0; i < iteraciones; i++) {
    const doc = documentoAleatorio(rnd);
    const gzip = booleano(rnd);
    await caso("códec roundtrip #" + i, async () => {
      const b64 = await C.pack(doc.data, { schema: doc.schema, gzip });
      const back = await C.unpack(b64, { gzip });
      for (const nombre of Object.keys(doc.data)) {
        ok("colección " + nombre + " conservada", jsonEstable(back[nombre]) === jsonEstable(doc.data[nombre]),
          jsonEstable(back[nombre]).slice(0, 160) + " != " + jsonEstable(doc.data[nombre]).slice(0, 160));
      }
    });
    await caso("códec: el binario es determinista #" + i, async () => {
      const x = await C.pack(doc.data, { schema: doc.schema, gzip });
      const y = await C.pack(doc.data, { schema: doc.schema, gzip });
      ok("mismos bytes con los mismos datos", x === y);
    });
    await caso("códec: rechaza un surrogate sin pareja #" + i, async () => {
      const schema = { collections: { c: { key: "id", fields: { id: "integer", s: "string" } } } };
      let rechazado = false;
      try { await C.pack({ c: [{ id: 1, s: texto(rnd, 3) + "\uD800" }] }, { schema }); } catch (e) { rechazado = true; }
      ok("el surrogate solitario se rechaza, no se sustituye en silencio", rechazado);
      // Un par de surrogates (emoji) sí es Unicode válido y debe roundtripear.
      const par = texto(rnd, 3) + "🎉";
      const b64 = await C.pack({ c: [{ id: 1, s: par }] }, { schema });
      const back = await C.unpack(b64);
      ok("un par de surrogates sobrevive", back.c[0].s === par, back.c[0].s);
    });
  }
}

/* ---------------- 2. CRDT: conmutativa, idempotente ---------------- */

function estadoCrdt(rnd, nodeId, claves) {
  const schema = { collections: { c: { key: "id", fields: { id: "integer", s: "string", n: "number" } } } };
  const doc = new LiveWebDoc({
    schema, meta: { name: "fuzz" }, policies: { c: { crdt: true } },
    data: { c: [] }, crdt: { c: { key: "id", rows: {} } }
  });
  doc.setNodeId(nodeId);
  claves.forEach((id) => doc.insert("c", { id, s: texto(rnd, 6), n: entero(rnd, -9, 9) }));
  return doc.snapshot();
}
function filasDe(st) { return (st.data.c || []).slice().sort((a, b) => a.id - b.id).map(jsonEstable).join("|"); }

function fuzzCrdt(rnd, iteraciones) {
  for (let i = 0; i < iteraciones; i++) {
    const comunes = [], soloA = [], soloB = [];
    for (let k = 0; k < entero(rnd, 1, 6); k++) {
      const id = entero(rnd, 1, 8);
      if (booleano(rnd)) comunes.push(id); else (booleano(rnd) ? soloA : soloB).push(id);
    }
    const A = estadoCrdt(rnd, "A", comunes.concat(soloA));
    const B = estadoCrdt(rnd, "B", comunes.concat(soloB));
    caso("crdt conmutativa #" + i, () => {
      const ab = new LiveWebDoc(A); ab.mergeState(B);
      const ba = new LiveWebDoc(B); ba.mergeState(A);
      ok("merge(A,B) == merge(B,A)", filasDe(ab.snapshot()) === filasDe(ba.snapshot()),
        filasDe(ab.snapshot()) + " != " + filasDe(ba.snapshot()));
    });
    caso("crdt idempotente #" + i, () => {
      const ab = new LiveWebDoc(A); ab.mergeState(B);
      const antes = filasDe(ab.snapshot());
      ab.mergeState(B);
      ok("merge(A,merge(A,B)) == merge(A,B)", filasDe(ab.snapshot()) === antes);
    });
    caso("crdt no toca colecciones sin crdt #" + i, () => {
      const schema = { collections: { c: { key: "id", fields: {} }, d: { key: "id", fields: {} } } };
      const local = new LiveWebDoc({ schema, data: { c: [], d: [{ id: 1, s: "mío" }] }, crdt: { c: { key: "id", rows: {} } }, policies: { c: { crdt: true } } });
      local.mergeState(B);
      ok("la colección sin crdt se conserva", jsonEstable(local.data.d) === jsonEstable([{ id: 1, s: "mío" }]), jsonEstable(local.data.d));
    });
    caso("crdt mergedWith no muta el original #" + i, () => {
      const original = new LiveWebDoc(A);
      const antes = filasDe(original.snapshot());
      const fusion = original.mergedWith(B);
      // Con la fusión deben concordar las dos direcciones (las tombstones
      // pueden hacer que el recuento sea menor que el máximo de los dos).
      const otro = new LiveWebDoc(B).mergedWith(A);
      ok("mergedWith es conmutativa", filasDe(fusion) === filasDe(otro),
        filasDe(fusion) + " != " + filasDe(otro));
      ok("el original no cambia", filasDe(original.snapshot()) === antes);
    });
  }
}

/* ---------------- 3. consulta contra referencia ingenua ---------------- */

function fuzzQuery(rnd, iteraciones) {
  for (let i = 0; i < iteraciones; i++) {
    const filas = [];
    for (let k = 0; k < entero(rnd, 1, 40); k++) {
      filas.push({ id: k + 1, s: texto(rnd, 6), n: entero(rnd, -20, 20), b: booleano(rnd) });
    }
    const doc = new LiveWebDoc({
      schema: { collections: { c: { key: "id", fields: { id: "integer", s: "string", n: "number", b: "boolean" } } } },
      data: { c: filas }
    });
    const campo = elegir(rnd, ["s", "n", "b"]);
    const op = elegir(rnd, ["==", "!=", ">", ">=", "<", "<=", "contains", "startsWith", "endsWith", "in", "between", "like", "isNull", "isNotNull", "ieq"]);
    let esperado;
    switch (op) {
      case "in": esperado = [elegir(rnd, ["a", "b", "X"]), elegir(rnd, ["a", "b", "X"])]; break;
      case "between": { const a = entero(rnd, -10, 5), b = entero(rnd, 6, 20); esperado = [a, b]; break; }
      case "like": esperado = elegir(rnd, ["a%", "%b%", "%X%"]); break;
      case "isNull": case "isNotNull": esperado = booleano(rnd); break;
      default: esperado = campo === "b" ? booleano(rnd) : campo === "n" ? entero(rnd, -20, 20) : elegir(rnd, ["a", "b", "X", "á"]);
    }
    const donde = { [campo]: { [op]: esperado } };
    const orderBy = booleano(rnd) ? [campo] : null;
    const offset = booleano(rnd) ? entero(rnd, 0, 5) : null;
    const limit = booleano(rnd) ? entero(rnd, 1, 8) : null;
    const select = booleano(rnd) ? ["id", campo] : null;
    const distinct = booleano(rnd);
    const opts = { where: donde };
    if (orderBy) opts.orderBy = orderBy;
    if (offset != null) opts.offset = offset;
    if (limit != null) opts.limit = limit;
    if (select) opts.select = select;
    if (distinct) opts.distinct = true;
    caso("consulta #" + i + " " + JSON.stringify(opts), () => {
      const real = doc.query("c", opts);
      const ref = refQuery(filas, opts);
      ok("conjunto y orden coinciden", jsonEstable(real) === jsonEstable(ref),
        "real=" + jsonEstable(real).slice(0, 200) + "\n        ref =" + jsonEstable(ref).slice(0, 200));
    });
  }
}

/* ---------------- 4. CSV: ida y vuelta ---------------- */

function fuzzCsv(rnd, iteraciones) {
  for (let i = 0; i < iteraciones; i++) {
    const schema = { collections: { c: { key: "id", fields: { id: "integer", s: "string", n: "number", b: "boolean" } } } };
    const filas = [];
    for (let k = 0; k < entero(rnd, 1, 12); k++) {
      // `s` nunca vacío: CSV no distingue el vacío de `null` (el vacío se lee
      // como `null`), así que la ida y vuelta no es identidad en ese caso.
      filas.push({ id: entero(rnd, 1, 999), s: texto(rnd, 9) + "x", n: entero(rnd, -99, 99), b: booleano(rnd) });
    }
    const doc = new LiveWebDoc({ schema, data: { c: filas } });
    caso("csv #" + i, () => {
      const texto = doc.toCSV("c");
      const vuelta = new LiveWebDoc({ schema, data: { c: [] } });
      vuelta.fromCSV("c", texto);
      ok("ida y vuelta conserva las filas", jsonEstable(vuelta.data.c) === jsonEstable(filas),
        jsonEstable(vuelta.data.c).slice(0, 200) + " != " + jsonEstable(filas).slice(0, 200));
      ok("la cabecera se conserva", texto.split("\n")[0] === "id,s,n,b", texto.split("\n")[0]);
    });
    caso("csv: el vacío se lee como null (documentado) #" + i, () => {
      const doc2 = new LiveWebDoc({ schema, data: { c: [{ id: 1, s: null }, { id: 2, s: "" }] } });
      const vuelta2 = new LiveWebDoc({ schema, data: { c: [] } });
      vuelta2.fromCSV("c", doc2.toCSV("c"));
      ok("null y vacío quedan como null", vuelta2.data.c[0].s === null && vuelta2.data.c[1].s === null,
        JSON.stringify(vuelta2.data.c));
    });
  }
}

/* ---------------- 5. batch atómico ---------------- */

function fuzzBatch(rnd, iteraciones) {
  for (let i = 0; i < iteraciones; i++) {
    caso("batch atómico #" + i, () => {
      const schema = { collections: { c: { key: "id", fields: { id: "integer", s: "string" } } } };
      const doc = new LiveWebDoc({ schema, data: { c: [{ id: 1, s: "uno" }] } });
      const antes = jsonEstable(doc.snapshot());
      const rev = doc._revision;
      let lanzo = false;
      try {
        doc.batch(() => {
          doc.insert("c", { id: 2, s: "dos" });
          throw new Error("fallo deliberado");
        });
      } catch (e) { lanzo = true; }
      ok("el batch propaga el error", lanzo);
      ok("el estado queda intacto", jsonEstable(doc.snapshot()) === antes, jsonEstable(doc.snapshot()));
      ok("la revisión no avanza", doc._revision === rev, doc._revision + " != " + rev);
    });
    caso("batch anidado #" + i, () => {
      const schema = { collections: { c: { key: "id", fields: { id: "integer", s: "string" } } } };
      const doc = new LiveWebDoc({ schema, data: { c: [] } });
      doc.batch(() => {
        doc.insert("c", { id: 1, s: "a" });
        doc.batch(() => { doc.insert("c", { id: 2, s: "b" }); });
        doc.insert("c", { id: 3, s: "c" });
      });
      ok("el lote anidado escribe todo", doc.data.c.length === 3, String(doc.data.c.length));
    });
  }
}

/* ---------------- 6. gobernanza ---------------- */

function fuzzPolicies(rnd, iteraciones) {
  for (let i = 0; i < iteraciones; i++) {
    caso("política readOnly #" + i, () => {
      const doc = new LiveWebDoc({
        schema: { collections: { c: { key: "id", fields: { id: "integer" } } } },
        policies: { c: { readOnly: true } }, data: { c: [{ id: 1 }] }
      });
      let lanzo = false;
      try { doc.insert("c", { id: 2 }); } catch (e) { lanzo = true; }
      ok("readOnly rechaza la escritura", lanzo);
      ok("readOnly conserva los datos", doc.data.c.length === 1, String(doc.data.c.length));
    });
    caso("política maxRows #" + i, () => {
      const max = entero(rnd, 1, 4);
      const doc = new LiveWebDoc({
        schema: { collections: { c: { key: "id", fields: { id: "integer" } } } },
        policies: { c: { maxRows: max } }, data: { c: [] }
      });
      let lanzo = false;
      try { doc.insert("c", Array.from({ length: max + 1 }, (_, k) => ({ id: k + 1 }))); } catch (e) { lanzo = true; }
      ok("un lote que desborda se descarta entero", lanzo && doc.data.c.length === 0, "filas=" + doc.data.c.length);
      doc.insert("c", Array.from({ length: max }, (_, k) => ({ id: k + 1 })));
      ok("un lote que cabe se acepta", doc.data.c.length === max, String(doc.data.c.length));
    });
    caso("política unique #" + i, () => {
      const doc = new LiveWebDoc({
        schema: { collections: { c: { key: "id", fields: { id: "integer", s: "string" } } } },
        policies: { c: { unique: ["s"] } }, data: { c: [{ id: 1, s: "a" }] }
      });
      let lanzo = false;
      try { doc.insert("c", { id: 2, s: "a" }); } catch (e) { lanzo = true; }
      ok("unique rechaza el duplicado", lanzo);
      doc.insert("c", { id: 3, s: "b" });
      ok("unique acepta el distinto", doc.data.c.length === 2, String(doc.data.c.length));
    });
    caso("política required y types #" + i, () => {
      const doc = new LiveWebDoc({
        schema: { collections: { c: { key: "id", fields: { id: "integer", n: "number" } } } },
        policies: { c: { required: ["n"], types: { n: "number" } } }, data: { c: [] }
      });
      let faltan = false;
      try { doc.insert("c", { id: 1 }); } catch (e) { faltan = true; }
      ok("required rechaza la fila incompleta", faltan);
      let tipo = false;
      try { doc.insert("c", { id: 2, n: "no es número" }); } catch (e) { tipo = true; }
      ok("types rechaza el tipo erróneo", tipo);
    });
  }
}

/* ---------------- 7. firma de estado ---------------- */

function fuzzFirma(rnd, iteraciones) {
  for (let i = 0; i < iteraciones; i++) {
    caso("firma de estado #" + i, () => {
      const filas = [];
      for (let k = 0; k < entero(rnd, 1, 10); k++) filas.push({ id: k + 1, s: texto(rnd, 5) });
      const schema = { collections: { c: { key: "id", fields: { id: "integer", s: "string" } } } };
      const a = new LiveWebDoc({ schema, data: { c: filas } });
      const b = new LiveWebDoc({ schema, data: { c: filas.slice().reverse() } });
      // La firma no debe depender del orden de inserción de las claves.
      ok("la firma es independiente del orden de filas", a.stateSignature() === b.stateSignature(),
        a.stateSignature().slice(0, 40) + " != " + b.stateSignature().slice(0, 40));
      a.insert("c", { id: 999, s: "nuevo" });
      ok("la firma cambia al cambiar el estado", a.stateSignature() !== b.stateSignature());
    });
    caso("firma excluye colecciones noExport #" + i, () => {
      const schema = { collections: { c: { key: "id", fields: {} }, d: { key: "id", fields: {} } } };
      const doc = new LiveWebDoc({ schema, policies: { d: { noExport: true } }, data: { c: [{ id: 1 }], d: [{ id: 2 }] } });
      const firma = doc.stateSignature();
      ok("la firma no filtra los datos excluidos", !/excluida":false/.test(firma) || /excluida":true/.test(firma), firma.slice(0, 80));
      ok("la firma declara la colección excluida", /"d":\{"excluida":true/.test(firma), firma.slice(0, 120));
    });
  }
}

/* ---------------- 8. stream ---------------- */

async function fuzzStream(rnd, iteraciones) {
  for (let i = 0; i < iteraciones; i++) {
    await caso("stream: cada pull reemplaza #" + i, async () => {
      const schema = { collections: { c: { key: "id", fields: { id: "integer", s: "string" } } } };
      const doc = new LiveWebDoc({ schema, data: { c: [] } });
      const hub = Stream.createHub(doc);
      let tirada = 0;
      const handle = hub.stream("c", {
        interval: 1, immediate: true,
        pull: () => [{ id: ++tirada, s: "t" + tirada }]
      });
      await new Promise((r) => setTimeout(r, 30));
      handle.stop();
      ok("la fuente corrió", handle.runs >= 1, String(handle.runs));
      ok("el último pull sustituye a los anteriores", doc.data.c.length === 1 && doc.data.c[0].id === tirada,
        JSON.stringify(doc.data.c));
    });
    await caso("stream: una pull que falla no rompe la fuente #" + i, async () => {
      const schema = { collections: { c: { key: "id", fields: { id: "integer" } } } };
      const doc = new LiveWebDoc({ schema, data: { c: [] } });
      const hub = Stream.createHub(doc);
      let tirada = 0;
      const handle = hub.stream("c", {
        interval: 1, immediate: true,
        pull: () => { tirada += 1; if (tirada === 1) throw new Error("fallo deliberado"); return [{ id: tirada }]; }
      });
      await new Promise((r) => setTimeout(r, 30));
      handle.stop();
      ok("el error se registra", /deliberado/.test(handle.error || ""), String(handle.error));
      ok("la fuente sigue viva y escribió", handle.runs >= 1 && doc.data.c.length === 1, "runs=" + handle.runs);
    });
    await caso("stream: subscribe recibe los cambios #" + i, async () => {
      const schema = { collections: { c: { key: "id", fields: { id: "integer" } } } };
      const doc = new LiveWebDoc({ schema, data: { c: [] } });
      const hub = Stream.createHub(doc);
      const vistos = [];
      const off = hub.subscribe("c", (p) => vistos.push(p));
      doc.insert("c", { id: 1 });
      doc.insert("c", { id: 2 });
      off();
      doc.insert("c", { id: 3 });
      ok("recibe dos cambios y no el tercero", vistos.length === 2, String(vistos.length));
      ok("el payload trae las filas", vistos.length === 2 && vistos[1].rows.c.length === 2, JSON.stringify(vistos[1] && vistos[1].rows));
    });
  }
}

/* ---------------- 9. transporte: convergencia de dos nodos ---------------- */

function espera(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function fuzzTransport(rnd, iteraciones) {
  for (let i = 0; i < iteraciones; i++) {
    await caso("bus: dos nodos convergen #" + i, async () => {
      const schema = { collections: { c: { key: "id", fields: { id: "integer", s: "string" } } } };
      const fabrica = () => new LiveWebDoc({
        schema, policies: { c: { crdt: true } }, data: { c: [] }, crdt: { c: { key: "id", rows: {} } }
      });
      const a = fabrica(); a.setNodeId("A");
      const b = fabrica(); b.setNodeId("B");
      // outA = mensajes que A envía (los recibe B) y viceversa.
      const outA = [], outB = [];
      let recvA, recvB;
      const ha = Transport.busHub(a, { send: (m) => outA.push(m), onMessage: (fn) => { recvA = fn; } });
      const hb = Transport.busHub(b, { send: (m) => outB.push(m), onMessage: (fn) => { recvB = fn; } });
      a.insert("c", { id: 1, s: "deA" });
      b.insert("c", { id: 2, s: "deB" });
      const repartir = () => {
        outA.splice(0).forEach((m) => recvB(m));
        outB.splice(0).forEach((m) => recvA(m));
      };
      // El envío va con un `debounce` de 100 ms: hay que dejarlo madurar.
      await espera(200); repartir();
      await espera(200); repartir();
      await espera(200); repartir();
      const fa = filasDe(a.snapshot()), fb = filasDe(b.snapshot());
      ok("ambos nodos convergen", fa === fb, fa + " != " + fb);
      ok("la unión conserva las dos filas", fa.split("|").length === 2, fa);
      ha.stop(); hb.stop();
    });
  }
}

/* ---------------- 10. persistencia ---------------- */

async function fuzzPersist(rnd, iteraciones) {
  if (Persist.backend() !== "memory" && Persist.backend() !== "indexeddb") {
    console.log("persistencia: backend desconocido, se omite");
    return;
  }
  for (let i = 0; i < iteraciones; i++) {
    await caso("persist: save/load #" + i, async () => {
      const schema = { collections: { c: { key: "id", fields: { id: "integer", s: "string" } } } };
      const doc = new LiveWebDoc({ schema, meta: { name: "fuzz" }, data: { c: [] } });
      for (let k = 0; k < entero(rnd, 1, 8); k++) doc.insert("c", { id: k + 1, s: texto(rnd, 5) });
      const id = "fuzz-" + i;
      await doc.saveState({ id });
      const otro = new LiveWebDoc({ schema, meta: { name: "fuzz" }, data: { c: [] } });
      const cargado = await otro.loadState({ id });
      ok("el estado cargado coincide", jsonEstable(cargado.data.c) === jsonEstable(doc.data.c),
        jsonEstable(cargado.data.c).slice(0, 160) + " != " + jsonEstable(doc.data.c).slice(0, 160));
      ok("hasState lo encuentra", await otro.hasState({ id }));
      await otro.clearState({ id });
      ok("clearState lo borra", !(await otro.hasState({ id })));
    });
  }
}

/* ---------------- arranque ---------------- */

function argumentos() {
  const out = { semilla: null, iteraciones: 60, solo: null };
  for (const a of process.argv.slice(2)) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (!m) continue;
    if (m[1] === "semilla") out.semilla = Number(m[2]) >>> 0;
    else if (m[1] === "iteraciones") out.iteraciones = Math.max(1, Number(m[2]) || 1);
    else if (m[1] === "solo") out.solo = m[2];
    else if (m[1] === "ayuda" || m[1] === "help" || m[1] === "h") {
      console.log("uso: node tools/fuzz.js [--semilla=N] [--iteraciones=N] [--solo=nombre]");
      process.exit(0);
    }
  }
  if (out.semilla == null) out.semilla = (Date.now() ^ (process.pid << 16)) >>> 0;
  return out;
}

const PRUEBAS = [
  ["codec", fuzzCodec],
  ["crdt", fuzzCrdt],
  ["query", fuzzQuery],
  ["csv", fuzzCsv],
  ["batch", fuzzBatch],
  ["policies", fuzzPolicies],
  ["firma", fuzzFirma],
  ["stream", fuzzStream],
  ["transport", fuzzTransport],
  ["persist", fuzzPersist]
];

(async () => {
  const args = argumentos();
  console.log("fuzz semilla=" + args.semilla + " iteraciones=" + args.iteraciones
    + (args.solo ? " solo=" + args.solo : ""));
  const rnd = RNG(args.semilla);
  for (const [nombre, fn] of PRUEBAS) {
    if (args.solo && args.solo !== nombre) continue;
    await fn(rnd, args.iteraciones);
  }
  console.log("\n" + casos + " casos, " + fallos + " fallos");
  if (args.solo) console.log("semilla para reproducir: --semilla=" + args.semilla + " --solo=" + args.solo);
  process.exit(fallos ? 1 : 0);
})();
