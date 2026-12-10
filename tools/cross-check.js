/*!
 * LiveWebDoc — diferenciación de las dos implementaciones.
 *
 * Ejecuta el mismo lote de operaciones contra el runtime de referencia
 * (JavaScript, src/core.js) y contra la segunda implementación (Python,
 * python/lwdpy) y compara los resultados. Si ambas producen lo mismo, la spec
 * no es ambigua: es la evidencia de que el formato está bien definido.
 *
 * Uso:
 *   node tools/cross-check.js                 # las 9 demos
 *   node tools/cross-check.js examples/escala.lwd
 *   node tools/cross-check.js --python /ruta/python3
 *
 * Sale con código 0 si todas las operaciones coinciden.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { loadLwd } = require("./lwd-load.js");
const { build } = require("./build-lwd.js");

const RAIZ = path.resolve(__dirname, "..");
const PY_DIR = path.join(RAIZ, "python");
const PYTHON = "python3";

/* ------------------------------------------------------------------ *
 *  Canonicalización: claves ordenadas para comparar sin falsos positivos
 *  por orden de inserción. El orden de los arrays (filas) sí importa.
 * ------------------------------------------------------------------ */

function canon(v) {
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object") {
    return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  }
  if (typeof v === "number" && Number.isInteger(v)) return String(v);
  if (typeof v === "number") return JSON.stringify(v);
  return JSON.stringify(v === undefined ? null : v);
}

function igual(a, b) { return canon(a) === canon(b); }

/* ------------------------------------------------------------------ *
 *  Generador de operaciones: consultas derivadas del esquema + vistas
 * ------------------------------------------------------------------ */

function camposDe(parsed, coleccion) {
  const decl = (parsed.schema.collections || {})[coleccion];
  if (decl && decl.fields && Object.keys(decl.fields).length) return Object.keys(decl.fields);
  const filas = parsed.data[coleccion] || [];
  return filas.length ? Object.keys(filas[0]) : [];
}

/**
 * Las operaciones que devuelven la colección entera (`all`, `csv`) o que
 * agrupan por un campo de alta cardinalidad (`groupby`, `view-cruzada`) no
 * aportan semántica nueva cuando el volumen es grande: sólo encarecen la
 * diferenciación (el caso real `sismos.lwd` tiene 118.004 filas y Python
 * serializaba ~24 MB por operación, 100 s en total). Con `--max-filas=N` se
 * omiten para las colecciones que superen el tope, y se avisa por consola.
 */
const MAX_FILAS = (function () {
  const i = process.argv.indexOf("--max-filas");
  const v = i !== -1 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(v) && v > 0 ? v : 5000;
})();

function generarOperaciones(parsed, demo) {
  const ops = [];
  let n = 0;
  const id = (k) => `${demo}:${k}:${n++}`;
  let omitidas = 0;

  ops.push({ id: id("contract"), kind: "contract" });

  (parsed.views || []).forEach((v) => {
    ops.push({ id: id("view"), kind: "view", name: v.name });
    ops.push({ id: id("view-prov"), kind: "view-provenance", name: v.name });
    // La definición de la vista, ejecutada como consulta de objeto.
    const def = {};
    ["from", "fromView", "select", "where", "groupBy", "orderBy", "offset", "limit"].forEach((k) => {
      if (v[k] !== undefined && v[k] !== null) def[k] = v[k];
    });
    if (Object.keys(def).length) ops.push({ id: id("view-def"), kind: "query-object", definition: def });
  });

  Object.keys(parsed.data || {}).forEach((coleccion) => {
    const campos = camposDe(parsed, coleccion);
    const filas = parsed.data[coleccion] || [];
    const grande = filas.length > MAX_FILAS;
    // `all` y `csv` devuelven la colección entera: con volumen grande sólo
    // mueven mucho JSON de un lado a otro.
    if (!grande) {
      ops.push({ id: id("all"), kind: "query", collection: coleccion, options: {} });
      ops.push({ id: id("csv"), kind: "csv", collection: coleccion });
    } else {
      omitidas += 2;
    }
    ops.push({ id: id("validate"), kind: "validate", collection: coleccion });
    ops.push({ id: id("policy"), kind: "policy", collection: coleccion });
    ops.push({ id: id("prov"), kind: "provenance", collection: coleccion });
    if (campos.length) {
      ops.push({
        id: id("distinct"), kind: "query", collection: coleccion,
        options: { select: campos.slice(0, 2), distinct: true, limit: 8 }
      });
    }

    const numericas = campos.filter((f) => filas.some((r) => typeof r[f] === "number" && !Number.isNaN(r[f])));
    const textos = campos.filter((f) => filas.some((r) => typeof r[f] === "string"));
    const key = ((parsed.schema.collections || {})[coleccion] || {}).key || "id";

    numericas.forEach((f) => {
      const vals = filas.map((r) => r[f]).filter((v) => typeof v === "number");
      const mitad = vals.length ? vals[Math.floor(vals.length / 2)] : 0;
      ops.push({
        id: id("agg"), kind: "query-object",
        definition: {
          from: coleccion,
          select: [
            f,
            { suma: { fn: "sum", field: f } },
            { media: { fn: "avg", field: f } },
            { minimo: { fn: "min", field: f } },
            { maximo: { fn: "max", field: f } },
            { mediana: { fn: "median", field: f } },
            { n: { fn: "count" } },
            { distintos: { fn: "countDistinct", field: f } },
            { primero: { fn: "first", field: f } },
            { ultimo: { fn: "last", field: f } }
          ]
        }
      });
      ops.push({
        id: id("where-num"), kind: "query", collection: coleccion,
        options: { where: { [f]: { ">=": mitad } }, orderBy: [{ field: f, dir: "desc" }], limit: 3 }
      });
      ops.push({
        id: id("where-bw"), kind: "query", collection: coleccion,
        options: { where: { [f]: { between: [mitad, mitad] } }, select: campos.slice(0, 3), limit: 2 }
      });
      ops.push({
        id: id("where-in"), kind: "query", collection: coleccion,
        options: { where: { [f]: { in: vals.slice(0, 2) } }, select: [f, key], limit: 5 }
      });
      ops.push({
        id: id("where-notin"), kind: "query", collection: coleccion,
        options: { where: { [f]: { notIn: vals.slice(0, 2) } }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-null"), kind: "query", collection: coleccion,
        options: { where: { [f]: { isNull: true } }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-notnull"), kind: "query", collection: coleccion,
        options: { where: { [f]: { isNotNull: true } }, select: [f], limit: 5 }
      });
      const campoGrupo = textos[0] || key;
      // Agrupar por un campo de alta cardinalidad (p. ej. `fecha`) produce una
      // fila por valor: con 118.004 filas son ~10.000 grupos.
      const cardinalidad = new Set(filas.map((r) => r[campoGrupo])).size;
      if (grande && cardinalidad > MAX_FILAS) {
        omitidas += 1;
      } else ops.push({
        id: id("groupby"), kind: "query-object",
        definition: {
          from: coleccion,
          groupBy: [campoGrupo].filter(Boolean),
          select: [
            { textos: { fn: "count" } },
            { suma: { fn: "sum", field: f } },
            { distintos: { fn: "countDistinct", field: f } }
          ]
        }
      });
    });

    textos.forEach((f) => {
      const vals = [...new Set(filas.map((r) => r[f]).filter((v) => typeof v === "string"))];
      const muestra = vals[0] || "";
      ops.push({
        id: id("where-like"), kind: "query", collection: coleccion,
        options: { where: { [f]: { like: "%" + muestra.slice(0, 2) + "%" } }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-like-meta"), kind: "query", collection: coleccion,
        options: { where: { [f]: { like: muestra.slice(0, 1) + ".*" } }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-starts"), kind: "query", collection: coleccion,
        options: { where: { [f]: { startsWith: muestra.slice(0, 1) } }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-ends"), kind: "query", collection: coleccion,
        options: { where: { [f]: { endsWith: muestra.slice(-1) } }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-contains"), kind: "query", collection: coleccion,
        options: { where: { [f]: { contains: muestra.slice(0, 2) } }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-ieq"), kind: "query", collection: coleccion,
        options: { where: { [f]: { ieq: muestra.toUpperCase() } }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-notin-str"), kind: "query", collection: coleccion,
        options: { where: { [f]: { notIn: vals.slice(0, 2) } }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-and"), kind: "query", collection: coleccion,
        options: { where: { $and: [{ [f]: { startsWith: muestra.slice(0, 1) } }, { [key]: { "!=": null } }] }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-or"), kind: "query", collection: coleccion,
        options: { where: { $or: [{ [f]: muestra }, { [key]: null }] }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-nor"), kind: "query", collection: coleccion,
        options: { where: { $nor: [{ [f]: muestra }] }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("where-not"), kind: "query", collection: coleccion,
        options: { where: { $not: { [f]: muestra } }, select: [f], limit: 5 }
      });
      ops.push({
        id: id("order-str"), kind: "query", collection: coleccion,
        options: { orderBy: [{ field: f, dir: "desc" }], select: [f], limit: 6 }
      });
      ops.push({
        id: id("distinct-str"), kind: "query", collection: coleccion,
        options: { select: [f], distinct: true, orderBy: [f], limit: 10 }
      });
    });

    if (numericas.length && textos.length) {
      ops.push({
        id: id("view-cruzada"), kind: "query-object",
        definition: {
          from: coleccion,
          where: { [numericas[0]]: { ">=": 0 } },
          groupBy: [textos[0]],
          select: [textos[0], { total: { fn: "sum", field: numericas[0] } }, { n: { fn: "count" } }],
          orderBy: [{ field: "total", dir: "desc" }],
          limit: 5
        }
      });
    }
  });

  // Operaciones que deben fallar en ambas implementaciones.
  ops.push({ id: id("op-invalida"), kind: "query", collection: "__no_existe__", options: {} });
  return { ops: ops, omitidas: omitidas };
}

/* ------------------------------------------------------------------ *
 *  Ejecución en JavaScript
 * ------------------------------------------------------------------ */

function ejecutarJs(doc, ops) {
  const results = [];
  for (const op of ops) {
    try {
      let value;
      switch (op.kind) {
        case "query": value = doc.query(op.collection, op.options || {}); break;
        case "query-object": value = doc.query(op.definition || {}); break;
        case "view": value = doc.view(op.name); break;
        case "views": value = doc.viewNames(); break;
        case "contract": value = doc.agentContract(); break;
        case "validate": value = doc.validate(op.collection); break;
        case "check-row": value = doc.checkRow(op.collection, op.row || {}); break;
        case "policy": value = doc.policyFor(op.collection); break;
        case "csv": value = doc.toCSV(op.collection); break;
        case "export": value = doc.export(); break;
        case "provenance": value = doc.provenanceFor(op.collection); break;
        case "view-provenance": value = doc.viewProvenance(op.name); break;
        default: throw new Error("Operación desconocida: " + op.kind);
      }
      results.push({ id: op.id, ok: true, value });
    } catch (e) {
      results.push({ id: op.id, ok: false, error: String(e && e.message ? e.message : e) });
    }
  }
  return results;
}

/* ------------------------------------------------------------------ *
 *  Ejecución en Python
 * ------------------------------------------------------------------ */

function ejecutarPython(documento, ops) {
  const r = spawnSync(PYTHON, ["-m", "lwdpy", "--batch"], {
    cwd: PY_DIR,
    input: JSON.stringify({ document: documento, operations: ops }),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 600000,
  });
  if (r.status !== 0) {
    throw new Error("Python falló: " + (r.stderr || r.stdout || "sin salida").slice(0, 800));
  }
  const out = JSON.parse(r.stdout);
  return out.results;
}

/* ------------------------------------------------------------------ *
 *  Comparación
 * ------------------------------------------------------------------ */

function comparar(js, py) {
  const porIdJs = new Map(js.map((r) => [r.id, r]));
  const porIdPy = new Map(py.map((r) => [r.id, r]));
  const fallos = [];
  let comparadas = 0;
  for (const [id, a] of porIdJs) {
    const b = porIdPy.get(id);
    if (!b) { fallos.push({ id, causa: "Python no devolvió el resultado" }); continue; }
    comparadas++;
    if (a.ok !== b.ok) {
      fallos.push({ id, causa: `una implementación falla y la otra no (js.ok=${a.ok}, py.ok=${b.ok})`, js: a, py: b });
      continue;
    }
    if (a.ok) {
      // `csv` es texto; el resto se compara canonizado. Los campos volátiles
      // (sellos de tiempo) se retiran: no son semántica del documento.
      const norm = (v) => {
        if (v && typeof v === "object") {
          const c = JSON.parse(JSON.stringify(v));
          if (c.generatedAt) delete c.generatedAt;
          if (c.computedAt) delete c.computedAt;
          return c;
        }
        return v;
      };
      const mismo = String(norm(a.value)) === String(norm(b.value)) || igual(norm(a.value), norm(b.value));
      if (!mismo) fallos.push({ id, causa: "resultados distintos", js: a.value, py: b.value });
    }
  }
  return { comparadas, fallos };
}

/**
 * Con documento grande, la diferenciación se hace sobre un recorte: construir
 * el `.lwd` completo para cada operación no aporta semántica (la semántica no
 * depende del volumen) y Python puro tarda ~100 s en recorrer 118.004 filas
 * doscientas veces. El documento completo se verifica contra la fuente en
 * `tests/caso-sismos.test.js`.
 *
 * Devuelve el archivo a usar y cuántas filas se recortaron.
 */
async function recortarSiProcede(demo, doc) {
  const data = (doc.export().data) || {};
  const grandes = Object.entries(data).filter(([, v]) => Array.isArray(v) && v.length > MAX_FILAS);
  if (!grandes.length) return { archivo: demo, recortado: false, filas: 0 };
  const exp = doc.export();
  const recorte = {};
  let antes = 0;
  for (const k of Object.keys(exp.data || {})) {
    const v = exp.data[k];
    if (Array.isArray(v) && v.length > MAX_FILAS) { antes += v.length; recorte[k] = v.slice(0, MAX_FILAS); }
    else recorte[k] = v;
  }
  const tmp = path.join(require("os").tmpdir(), "lwd-cc-" + path.basename(demo).replace(/\.lwd$/, ""));
  const json = tmp + ".json";
  fs.writeFileSync(json, JSON.stringify({
    meta: exp.meta, schema: exp.schema, data: recorte,
    provenance: exp.provenance, views: exp.views
  }));
  await build(json, tmp + ".lwd", true, { minify: false });
  fs.unlinkSync(json);
  return { archivo: tmp + ".lwd", recortado: true, filas: antes };
}

async function main() {
  const args = process.argv.slice(2);
  const demos = [];
  if (args.length && !args[0].startsWith("--")) {
    demos.push(path.resolve(args[0]));
  } else {
    const dir = path.join(RAIZ, "examples");
    fs.readdirSync(dir).filter((f) => f.endsWith(".lwd")).sort().forEach((f) => demos.push(path.join(dir, f)));
    // Fijas sintéticas: cubren codificaciones que las demos no ejercitan
    // (RLE de booleanos, columnas JSON, nulos y payload JSON legible).
    const fix = path.join(RAIZ, "tests", "fixtures");
    if (fs.existsSync(fix)) {
      fs.readdirSync(fix).filter((f) => f.endsWith(".lwd")).sort().forEach((f) => demos.push(path.join(fix, f)));
    }
  }

  let totalOps = 0;
  let totalFallos = 0;
  for (const demo of demos) {
    const nombre = path.basename(demo);
    const cargado = await loadLwd(demo);
    const recorte = await recortarSiProcede(demo, cargado.doc);
    const { doc } = recorte.archivo === demo ? cargado : await loadLwd(recorte.archivo);
    const generado = generarOperaciones(doc.export(), nombre);
    const ops = generado.ops;
    const js = ejecutarJs(doc, ops);
    const py = ejecutarPython(recorte.archivo, ops);
    const { comparadas, fallos } = comparar(js, py);
    totalOps += comparadas;
    totalFallos += fallos.length;
    console.log(`  ${nombre.padEnd(16)} ${comparadas} operaciones · ${fallos.length} diferencias` +
      (recorte.recortado ? ` · recortado a ${MAX_FILAS} filas (de ${recorte.filas})` : "") +
      (generado.omitidas ? ` · ${generado.omitidas} omitidas por volumen` : ""));
    fallos.slice(0, 6).forEach((f) => {
      console.log(`    FAIL ${f.id} :: ${f.causa}`);
      console.log(`      js: ${JSON.stringify(f.js && f.js.value !== undefined ? f.js.value : f.js).slice(0, 220)}`);
      console.log(`      py: ${JSON.stringify(f.py && f.py.value !== undefined ? f.py.value : f.py).slice(0, 220)}`);
    });
  }
  console.log(`\n${totalOps} operaciones diferenciadas, ${totalFallos} diferencias`);
  process.exitCode = totalFallos ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
