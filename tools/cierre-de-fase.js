#!/usr/bin/env node
"use strict";
/*
 * Gate de cierre de fase (validación experta, sin sesgo de autor).
 *
 *   node tools/cierre-de-fase.js            # evalúa la fase actual
 *   node tools/cierre-de-fase.js --solo=identidad,suites
 *
 * No es parte de `npm test`. Responde a una pregunta concreta: **¿puedo firmar
 * esta fase como terminada?** Y la responde atando el veredicto a un contenido
 * (commit + hash de árbol), no a la impresión del momento.
 *
 * Cinco barridas, en este orden:
 *   1. identidad      — árbol limpio, commit, hash, versionado coherente.
 *   2. suites        — las suites canónicas, con sus cifras.
 *   3. falsabilidad  — cada mutación inyectada DEBE volver rojo un test. Un
 *                      test que no puede fallar no es cobertura: es ruido.
 *   4. lectura adversaria — recorrido del código por clases de fallo, con las
 *                      ocurrencias que un autor no ve porque ya "sabe" que
 *                      están bien.
 *   5. veredicto     — APROBADA solo si todo lo anterior sostiene la firma;
 *                      si no, NO APROBADA con la lista de lo que la rompe.
 *
 * El informe se escribe FUERA del repositorio (no ensucia el árbol que
 * acaba de limpiarse) en `privado/cierres/`.
 */
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const os = require("os");

const RAIZ = path.join(__dirname, "..");
const SALIDA = path.join(os.homedir(), "privado", "cierres");

/* ---------------------------------------------------------------- utilidades */

function ejecutar(cmd, opts) {
  opts = opts || {};
  const cwd = opts.cwd || RAIZ;
  const entorno = Object.assign({}, process.env, opts.env || {});
  const timeout = opts.timeout || 1200000;
  /* spawnSync con shell: los chequeos usan `&&`, `|` y bucles, y el resultado
   * de las suites (p. ej. `unittest`) llega por **stderr**: hay que leerlo. */
  const r = cp.spawnSync(cmd, {
    cwd: cwd, encoding: "utf8", timeout: timeout, env: entorno, shell: true,
    stdio: ["ignore", "pipe", "pipe"]
  });
  return { code: r.status == null ? 1 : r.status, out: String(r.stdout || "") + String(r.stderr || "") };
}
function leer(p) { return fs.readFileSync(path.join(RAIZ, p), "utf8"); }
function sha(p) {
  try { return cp.execSync("sha256sum " + JSON.stringify(p), { encoding: "utf8" }).split(" ")[0]; }
  catch (e) { return null; }
}
function contar(cadena, patron) {
  const m = String(cadena).match(patron);
  return m ? m.length : 0;
}

/* ------------------------------------------------- clases de fallo y mutaciones
 * Cada clase de fallo tiene que nombrar el test que la cubre. Si además tiene
 * mutación, el gate la inyecta y exige que el test se vuelva rojo: si no lo
 * hace, la cobertura es falsa y el gate cae. */

const CLASES = [
  { id: "CF-01", nombre: "Confinamiento por enlace (symlink/TOCTOU)", test: "tests/aud019.test.js", mutacion: "symlink-filehub",
    nota: "`writeFileSync` sigue el enlace; confinar por texto no basta." },
  { id: "CF-02", nombre: "Claves especiales de objeto (`__proto__`)", test: "tests/aud019.test.js", mutacion: "proto-crdt",
    nota: "Asignar `obj[clave]` no crea una clave llamada `__proto__`." },
  { id: "CF-03", nombre: "Cero versus ausencia", test: "tests/aud019.test.js", mutacion: "offset-nulo",
    nota: "`||` y `or` convierten el 0 válido en ausencia." },
  { id: "CF-04", nombre: "Cota de descompresión", test: "tests/codec.test.js", mutacion: "gzip-sin-cota",
    nota: "Un gzip bomb no debe inflar más de `GZIP_MAX`." },
  { id: "CF-05", nombre: "Entrada no array en `stream()`", test: "tests/stream.test.js", mutacion: "stream-no-array",
    nota: "Una entrada no array debe rechazarse sin tocar `data`." },
  { id: "CF-06", nombre: "Escritura no atómica", test: "tests/aud019.test.js", mutacion: "no-atomica",
    nota: "Un corte a mitad deja el estado corrupto." },
  { id: "CF-07", nombre: "Anti-replay del sobre cifrado", test: "tests/transport.test.js", mutacion: null,
    nota: "Cobertura declarada; sin mutación automatizada en este gate." },
  { id: "CF-08", nombre: "Límites numéricos (profundidad/magnitud)", test: "tests/gen-sismos.test.js", mutacion: null,
    nota: "Cobertura declarada; sin mutación automatizada en este gate." },
  { id: "CF-09", nombre: "Diferencias JS ↔ Python", test: "tests/parser-diferencial.test.js", mutacion: "parser-python-cero",
    nota: "El mismo documento debe parsear igual en las dos implementaciones." },
  { id: "CF-10", nombre: "Escape de salida en el visor", test: "tests/browser.test.js", mutacion: null,
    nota: "Cobertura declarada; requiere navegador." }
];

/* Mutaciones: [buscar, reemplazar] sobre un fichero. Si el patrón no aparece,
 * el gate lo declara (el código cambió y la tabla quedó vieja). */
const MUTACIONES = {
  "symlink-filehub": {
    fichero: "src/transport.js",
    cambios: [["if (esEnlace(ruta)) {", "if (false && esEnlace(ruta)) {"]]
  },
  "no-atomica": {
    fichero: "src/transport.js",
    cambios: [["escribirAtomico(ficheroDe(doc.nodeId), JSON.stringify(st));",
                "fs.writeFileSync(ficheroDe(doc.nodeId), JSON.stringify(st), \"utf8\");"]]
  },
  "proto-crdt": {
    fichero: "src/core.js",
    cambios: [
      ["if (c >= 0 && rowA && rowA[f] !== undefined) { ponerCampo(row, f, rowA[f]); ponerCampo(stamps, f, sa); }",
       "if (c >= 0 && rowA && rowA[f] !== undefined) { row[f] = rowA[f]; stamps[f] = sa; }"],
      ["else if (rowB && rowB[f] !== undefined) { ponerCampo(row, f, rowB[f]); ponerCampo(stamps, f, sb); }",
       "else if (rowB && rowB[f] !== undefined) { row[f] = rowB[f]; stamps[f] = sb; }"]
    ]
  },
  "offset-nulo": {
    fichero: "src/lwd.js",
    cambios: [["offset: def.offset != null ? def.offset : null,", "offset: def.offset || null,"]]
  },
  "parser-python-cero": {
    fichero: "python/lwdpy/parser.py",
    cambios: [["\"offset\": d.get(\"offset\") if d.get(\"offset\") is not None else None,",
                "\"offset\": d.get(\"offset\") or None,"]]
  },
  "gzip-sin-cota": {
    fichero: "src/codec.js",
    cambios: [["var GZIP_MAX = 256 * 1024 * 1024;", "var GZIP_MAX = 256 * 1024 * 1024 * 1024;"]]
  },
  "stream-no-array": {
    fichero: "src/stream.js",
    cambios: [["if (!Array.isArray(filas)) {", "if (false && !Array.isArray(filas)) {"]]
  }
};


/* Heurísticas de la lectura adversaria: construcciones donde un autor suele
 * no ver el fallo porque ya cree que está bien. */
const HEURISTICAS = [
  { id: "H-||null", patron: /\|\|\s*(null|undefined)\b/g, porque: "puede tragarse el 0, la cadena vacía o el false" },
  { id: "H-obj[", patron: /[A-Za-z_$][\w$.]*\s*\[\s*[^\]]+\]\s*=/g, porque: "asignación por clave: vulnerable a `__proto__`/`constructor`" },
  { id: "H-writeFileSync", patron: /writeFileSync\s*\(/g, porque: "escritura directa: sin atomicidad ni confinamiento por inode" },
  { id: "H-renameSync", patron: /renameSync\s*\(/g, porque: "atómica, pero comprueba el destino" },
  { id: "H-JSON.parse", patron: /JSON\.parse\s*\(/g, porque: "frontera: hay que validar la forma" },
  { id: "H-Buffer.concat", patron: /Buffer\.concat\s*\(/g, porque: "crece sin cota si la entrada miente" },
  { id: "H-Math.random", patron: /Math\.random\s*\(/g, porque: "aleatorio en crypto o en IDS" },
  { id: "H-Number(", patron: /Number\s*\(/g, porque: "conversión sin validar NaN e Infinity" },
  { id: "H-parseInt", patron: /parseInt\s*\(/g, porque: "conversión sin base ni rango" }
];
const FUENTES = ["src/codec.js", "src/core.js", "src/transport.js", "src/lwd.js", "src/stream.js"];

/* ------------------------------------------------------------------- barridas */

const solo = (process.argv.find(function (a) { return a.startsWith("--solo="); }) || "").replace("--solo=", "");
const queridas = solo ? solo.split(",") : ["identidad", "suites", "falsabilidad", "lectura", "veredicto"];
const resultados = { identidad: {}, suites: {}, falsabilidad: [], lectura: {}, veredicto: {} };
let fallos = 0;

function falla(seccion, mensaje) { fallos += 1; resultados[seccion].fallos = (resultados[seccion].fallos || []); resultados[seccion].fallos.push(mensaje); console.log("FALLO  " + mensaje); }

/* 1 — identidad: el veredicto queda atado a un commit y a un hash de árbol. */
function barridaIdentidad() {
  console.log("\n=== 1. Identidad (el veredicto se ata a un contenido) ===");
  const estado = ejecutar("git status --porcelain").out.trim();
  if (estado) falla("identidad", "el árbol no está limpio:\n" + estado.split("\n").slice(0, 12).join("\n"));
  else console.log("ok     árbol limpio");
  const commit = ejecutar("git rev-parse HEAD").out.trim();
  const rama = ejecutar("git rev-parse --abbrev-ref HEAD").out.trim();
  const arbol = ejecutar("git rev-parse HEAD^{tree}").out.trim();
  console.log("       commit " + commit + " · rama " + rama + " · árbol " + arbol);
  resultados.identidad = { commit: commit, rama: rama, arbol: arbol, limpio: !estado };

  const versionJS = (leer("package.json").match(/"version":\s*"([^"]+)"/) || [])[1];
  const versionPY = (leer("python/pyproject.toml").match(/version\s*=\s*"([^"]+)"/) || [])[1];
  const versionIni = (leer("python/lwdpy/__init__.py").match(/__version__\s*=\s*"([^"]+)"/) || [])[1];
  const coherente = versionJS && versionJS === versionPY && versionJS === versionIni;
  console.log("       versión JS " + versionJS + " · pyproject " + versionPY + " · __init__ " + versionIni);
  if (!coherente) falla("identidad", "las versiones no coinciden: " + [versionJS, versionPY, versionIni].join(" / "));
  else console.log("ok     versionado coherente");
  resultados.identidad.version = versionJS;
}

/* 2 — suites canónicas. */
function barridaSuites() {
  console.log("\n=== 2. Suites canónicas ===");
  let srv = null;
  try {
    srv = cp.spawn("node", ["tools/serve.js", "examples", "8080"], { cwd: RAIZ, stdio: "ignore" });
    ejecutar("for i in 1 2 3 4 5 6 7 8 9 10; do curl -sf -o /dev/null http://127.0.0.1:8080/visor.html && exit 0; sleep 1; done; exit 1", { timeout: 40000 });
  } catch (e) { srv = null; }
  const chequeos = [
    ["npm test", "npm test", function (s) { const m = s.match(/# fail\s+(\d+)/); return m && Number(m[1]) === 0; }, "# fail 0"],
    ["validate", "npm run validate", function (s) { return /, 0 fallos/.test(s) && !/^FALLO/m.test(s); }, "0 fallos"],
    ["python:test", "npm run python:test", function (s) { return /^OK\b/m.test(s); }, "OK"],
    ["cross:check", "npm run cross:check", function (s) { return /0 diferencias/.test(s); }, "0 diferencias"],
    ["audit", "npm run audit", function (s) { return !/fallos? [^0]/.test(s.replace(/0 fallos/g, "")); }, "0 fallos"],
    ["fuzz", "node tools/fuzz.js --semilla=20261216", function (s) { return /0 fallos/.test(s); }, "0 fallos"],
    ["size-budget", "node tools/size-budget.js", function (s) { return /Dentro del presupuesto/.test(s); }, "dentro"],
    ["build:examples (idempotente)", "npm run build:examples", function () { return ejecutar("git status --porcelain examples").out.trim() === ""; }, "byte-idéntico"],
    ["agent:check --strict", "npm run agent:check -- --strict", function (s) { return /11\/11/.test(s); }, "11/11"],
    ["pentest", "npm run pentest", function (s) { return !/FALLO/.test(s); }, "sin FALLO"]
  ];
  const cifras = {};
  for (const [nombre, cmd, validar, etiqueta] of chequeos) {
    const r = ejecutar(cmd);
    let vale;
    try { vale = r.code === 0 && validar(r.out); } catch (e) { vale = false; }
    if (!vale) falla("suites", nombre + " no cumple (" + etiqueta + ") · rc=" + r.code + "\n" + r.out.split("\n").slice(-8).join("\n"));
    else console.log("ok     " + nombre + " → " + etiqueta);
    cifras[nombre] = r.code === 0;
  }
  resultados.suites = cifras;
  srv.kill("SIGKILL");
}

/* 3 — falsabilidad: inyecta cada mutación y exige que un test se vuelva rojo.
 * Se trabaja sobre una copia del árbol (el original no se toca). */
function barridaFalsabilidad() {
  console.log("\n=== 3. Falsabilidad (¿cada test puede fallar?) ===");
  const copia = path.join(os.homedir(), ".cierre-de-fase");
  ejecutar("rm -rf " + JSON.stringify(copia));
  fs.mkdirSync(copia, { recursive: true });
  ejecutar("git archive HEAD | tar -x -C " + JSON.stringify(copia));
  fs.symlinkSync(path.join(RAIZ, "node_modules"), path.join(copia, "node_modules"));

  for (const clase of CLASES) {
    if (!clase.mutacion) { continue; }
    const mut = MUTACIONES[clase.mutacion];
    const ruta = path.join(copia, mut.fichero);
    if (!fs.existsSync(ruta)) { falla("falsabilidad", clase.id + ": el fichero " + mut.fichero + " no existe en la copia"); continue; }
    const original = fs.readFileSync(ruta, "utf8");
    let mutado = original;
    let falta = null;
    for (const [antes, despues] of mut.cambios) {
      if (mutado.indexOf(antes) < 0) { falta = antes.slice(0, 60); break; }
      mutado = mutado.replace(antes, despues);
    }
    if (falta) {
      falla("falsabilidad", clase.id + " (" + clase.mutacion + "): el patrón ya no está en " + mut.fichero + " (\"" + falta + "…) — la tabla de mutaciones quedó vieja");
      continue;
    }
    fs.writeFileSync(ruta, mutado);
    const esPython = clase.test.indexOf(".py") >= 0 || mut.fichero.indexOf(".py") >= 0;
    const cmd = esPython
      ? "cd python && python3 -m unittest tests.test_parser"
      : "node --test " + clase.test;
    const r = ejecutar(cmd, { cwd: copia, timeout: 300000 });
    const detectada = r.code !== 0;
    console.log((detectada ? "ok     " : "FALLO  ") + clase.id + " " + clase.mutacion + " → " + (detectada ? "el test se vuelve rojo" : "EL TEST SIGUE VERDE"));
    resultados.falsabilidad.push({ id: clase.id, mutacion: clase.mutacion, detectada: detectada });
    if (!detectada) falla("falsabilidad", clase.id + " (" + clase.mutacion + "): la cobertura NO detecta el fallo");
    fs.writeFileSync(ruta, original);
  }
  ejecutar("rm -rf " + JSON.stringify(copia));
  for (const clase of CLASES) {
    if (clase.mutacion || !clase.test) continue;
    console.log("·      " + clase.id + " " + clase.nombre + " — " + clase.nota);
  }
}

/* 4 — lectura adversaria del código. */
function barridaLectura() {
  console.log("\n=== 4. Lectura adversaria (ocurrencias para revisar, no para temer) ===");
  const hallazgos = [];
  for (const fichero of FUENTES) {
    if (!fs.existsSync(path.join(RAIZ, fichero))) continue;
    const texto = leer(fichero);
    for (const h of HEURISTICAS) {
      const n = contar(texto, h.patron);
      if (n > 0) hallazgos.push({ fichero: fichero, id: h.id, n: n, porque: h.porque });
    }
  }
  hallazgos.sort(function (a, b) { return b.n - a.n; });
  for (const h of hallazgos) console.log("       " + h.fichero + "  " + h.id + " ×" + h.n + " — " + h.porque);
  resultados.lectura = hallazgos;
  if (!hallazgos.length) console.log("       ninguna ocurrencia");
}

/* 5 — veredicto. */
function barridaVeredicto() {
  console.log("\n=== 5. Veredicto ===");
  const reservas = [
    "La evaluación humana de accesibilidad y UX no está ejecutada (requiere persona).",
    "Firefox se omite en el pentest cuando el sandbox no puede arrancarlo.",
    "PyPI no está publicado (requiere credencial); los artefactos están generados y validados con `twine check`.",
    "El registro MIME en IANA es un formulario web; la documentación está commiteada."
  ];
  const aprobada = fallos === 0;
  console.log((aprobada ? "APROBADA" : "NO APROBADA") + " — " + fallos + " fallos de gate");
  for (const r of reservas) console.log("·      reserva declarada: " + r);

  const fecha = new Date().toISOString().slice(0, 10);
  const lineas = [];
  lineas.push("# Cierre de fase — " + fecha + "\n");
  lineas.push("**Fase:** " + (resultados.identidad.rama || "?") + "  ");
  lineas.push("**Commit:** `" + resultados.identidad.commit + "`  ");
  lineas.push("**Árbol:** `" + resultados.identidad.arbol + "`  ");
  lineas.push("**Versión:** " + resultados.identidad.version + "\n");
  lineas.push("**Veredicto del gate:** **" + (aprobada ? "APROBADA" : "NO APROBADA") + "** (" + fallos + " fallos)\n");
  lineas.push("## Suites\n");
  for (const [nombre, ok] of Object.entries(resultados.suites)) lineas.push("- " + (ok ? "✅" : "❌") + " " + nombre);
  lineas.push("\n## Falsabilidad (cada mutación debe volver rojo un test)\n");
  for (const f of resultados.falsabilidad) lineas.push("- " + (f.detectada ? "✅" : "❌") + " " + f.id + " `" + f.mutacion + "` → " + (f.detectada ? "detectada" : "NO detectada"));
  lineas.push("\n## Clases de fallo sin mutación automatizada\n");
  for (const c of CLASES) if (!c.mutacion) lineas.push("- " + c.id + " " + c.nombre + " — " + c.nota);
  lineas.push("\n## Lectura adversaria (ocurrencias)\n");
  for (const h of resultados.lectura) lineas.push("- `" + h.fichero + "` " + h.id + " ×" + h.n + " — " + h.porque);
  lineas.push("\n## Reservas declaradas\n");
  for (const r of reservas) lineas.push("- " + r);
  lineas.push("\n## Fallos del gate\n");
  if (!fallos) lineas.push("- Ninguno.");
  else for (const [seccion, dato] of Object.entries(resultados)) for (const f of (dato.fallos || [])) lineas.push("- [" + seccion + "] " + f);
  fs.mkdirSync(SALIDA, { recursive: true });
  const fichero = path.join(SALIDA, "cierre-" + fecha + ".md");
  fs.writeFileSync(fichero, lineas.join("\n"));
  console.log("\nInforme: " + fichero);
}

if (queridas.includes("identidad")) barridaIdentidad();
if (queridas.includes("suites")) barridaSuites();
if (queridas.includes("falsabilidad")) barridaFalsabilidad();
if (queridas.includes("lectura")) barridaLectura();
if (queridas.includes("veredicto")) barridaVeredicto();

process.exit(fallos === 0 ? 0 : 1);
