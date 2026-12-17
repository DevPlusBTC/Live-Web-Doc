"use strict";
/* Regresión: la regeneración del caso real en un clon limpio.
 *
 * El caso real debe poder regenerarse desde la fuente (Zenodo) sin la caché
 * local. Ese camino estaba roto dos veces y la CI lo paga:
 *   1. `unzip -p /dev/stdin` con `execFileSync({ input })` falla (pipe no
 *      seekable): hay que extraer de un fichero.
 *   2. El zip lleva un DIRECTORIO RAÍZ con fecha, así que el miembro no es
 *      `CHILE_SEISMICITY_RELOCATED.csv` sino
 *      `<dir>/CHILE_SEISMICITY_RELOCATED.csv`: hay que localizarlo por sufijo.
 * Este test construye un zip con el mismo forma y verifica la extracción.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("child_process");
const { extraerCSVZip, parsearPortada, metadatosDeRecuperacion } = require("../tools/gen-sismos.js");
const RAIZ = path.join(__dirname, "..");

/* --- ZIP «store» (sin compresión) en Node puro, para no depender de `zip` --- */
const CRCT = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRCT[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function zipStore(miembros) {
  const partes = [];
  const central = [];
  let offset = 0;
  for (const [nombre, datos] of miembros) {
    const nb = Buffer.from(nombre, "utf8");
    const b = Buffer.from(datos, "utf8");
    const crc = crc32(b);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(b.length, 18);
    local.writeUInt32LE(b.length, 22);
    local.writeUInt16LE(nb.length, 26);
    local.writeUInt16LE(0, 28);
    partes.push(local, nb, b);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0, 8);
    cen.writeUInt16LE(0, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(b.length, 20);
    cen.writeUInt32LE(b.length, 24);
    cen.writeUInt16LE(nb.length, 28);
    cen.writeUInt16LE(0, 30);
    cen.writeUInt16LE(0, 32);
    cen.writeUInt16LE(0, 34);
    cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE(0, 38);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nb);

    offset += local.length + nb.length + b.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(miembros.length, 8);
  eocd.writeUInt16LE(miembros.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...partes, cd, eocd]);
}

test("gen-sismos: extrae el CSV aunque el zip lleve un directorio raíz", () => {
  assert.ok(typeof extraerCSVZip === "function", "extraerCSVZip exportado");
  const csv = "#,year,month\n0,1982,1\n1,1982,2\n";
  const zip = zipStore([["chilean_seismic_catalogue-1982-2020-publication_release/CHILE_SEISMICITY_RELOCATED.csv", csv]]);
  const temporal = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lwd-zip-")), "descarga.zip");
  fs.writeFileSync(temporal, zip);
  const sacado = extraerCSVZip(temporal).toString("utf8");
  assert.equal(sacado, csv, "saca el CSV del miembro anidado");
  fs.rmSync(path.dirname(temporal), { recursive: true, force: true });
});

test("gen-sismos: la procedencia de cada colección es la suya (AUD-013 H12)", () => {
  // Antes la fecha de recuperación era la de la caché más reciente de las dos,
  // estampada en ambas: actualizar los vivos cambiaba la fecha del catálogo sin
  // que este se hubiera vuelto a descargar.
  assert.equal(typeof metadatosDeRecuperacion, "function", "metadatosDeRecuperacion exportada");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lwd-prov-"));
  const csv = path.join(dir, "csv.txt");
  const vivos = path.join(dir, "vivos.json");
  const antes = new Date("2020-01-01T00:00:00Z").getTime() / 1000;
  const despues = new Date("2026-01-01T00:00:00Z").getTime() / 1000;
  fs.writeFileSync(csv, "x");
  fs.writeFileSync(vivos, "{}");
  fs.utimesSync(csv, antes, antes);
  fs.utimesSync(vivos, despues, despues);

  const r = metadatosDeRecuperacion({ catalogo: csv, vivos });
  assert.equal(r.catalogo.retrievedAt, "2020-01-01T00:00:00.000Z", "el catálogo conserva su fecha");
  assert.equal(r.vivos.retrievedAt, "2026-01-01T00:00:00.000Z", "los vivos conservan la suya");
  assert.equal(r.catalogo.recovered, true);
  assert.equal(r.vivos.recovered, true);
  assert.match(r.catalogo.sha256, /^[0-9a-f]{64}$/, "la huella del contenido viaja con la procedencia");
  assert.match(r.vivos.sha256, /^[0-9a-f]{64}$/);
  assert.ok(r.catalogo.source && r.vivos.source, "cada colección declara su fuente");
  assert.ok(!Number.isNaN(Date.parse(r.buildAt)), "la fecha de build va aparte");

  // Sin caché: no se «recuperó» nada, y no se disfraza con la fecha de build.
  const sin = metadatosDeRecuperacion({ catalogo: path.join(dir, "no.csv"), vivos: path.join(dir, "no.json") });
  assert.equal(sin.catalogo.recovered, false);
  assert.equal(sin.vivos.recovered, false);
  assert.equal(sin.catalogo.retrievedAt, null, "sin recuperación no hay fecha de recuperación");
  assert.equal(sin.vivos.sha256, null, "sin contenido no hay huella");

  fs.rmSync(dir, { recursive: true, force: true });
});

test("gen-sismos: el parser de la portada contra la respuesta real (AUD-013 H11)", () => {
  // Fixture capturada de https://www.sismologia.cl/ (2026-12-16). Sin ella, un
  // cambio de estructura en la fuente pasaba desapercibido.
  const ruta = path.join(RAIZ, "tests", "fixtures", "csn-portada-real.html");
  /* AUD-014 (H16): antes el `if (!fs.existsSync(ruta)) return;` hacía que la
   * prueba pasara sin comprobar nada si la fixture faltaba: cobertura
   * aparente, regresiones sin detectar. Ahora la fixture es un requisito y su
   * huella también. */
  assert.ok(fs.existsSync(ruta), "falta la fixture tests/fixtures/csn-portada-real.html");
  const bytes = fs.readFileSync(ruta);
  const huella = require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  assert.equal(huella, "71320f296c774ed559f4ee1c45f87840ca68eae77c0023b9d3d76357511271f3",
    "la fixture cambió sin que nadie lo revisara: " + huella);
  const html = bytes.toString("utf8");
  const avisos = [];
  const filas = parsearPortada(html, { avisos });
  assert.ok(filas.length > 0, "la portada real produce filas");
  assert.ok(filas.length <= 200, "respeta el tope de la colección viva");
  for (const f of filas) {
    assert.equal(typeof f.id, "number");
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(f.fechaLocal), "fecha local con forma: " + f.fechaLocal);
    assert.ok(f.lugar && f.lugar.length > 0, "la plaza se interpreta");
  }
  assert.deepEqual(avisos, [], "la portada real no produce avisos: " + avisos.join(", "));
});

test("gen-sismos: una portada vacía o cambiada no se vuelve datos válidos (AUD-013 H11)", () => {
  const vacia = [];
  assert.deepEqual(parsearPortada("", { avisos: vacia }), [], "vacía: sin filas");
  assert.deepEqual(vacia, [], "vacía: sin aviso (no hay respuesta que interpretar)");

  const cambiada = [];
  const html = "<html><body><table><tr><td>sin enlace de informe</td></tr></table></body></html>";
  assert.deepEqual(parsearPortada(html, { avisos: cambiada }), [], "estructura cambiada: sin filas");
  assert.ok(cambiada.some((a) => /no produjo ninguna fila/.test(a)),
    "el cambio de estructura se registra: " + cambiada.join(", "));

  const rota = [];
  const conCamposAusentes = "<html><body><table><tr>" +
    '<td><a href="/sismicidad/informes/2026/12/1.html">2026-12-09 07:47:00</a><br></td>' +
    "<td></td><td class=\"magnitud\"></td></tr></table></body></html>";
  const filas = parsearPortada(conCamposAusentes, { avisos: rota });
  assert.equal(filas.length, 1, "la fila existe");
  assert.ok(rota.some((a) => /sin magnitud/.test(a)), "el campo ausente se avisa");
  assert.ok(rota.some((a) => /sin lugar/.test(a)), "la plaza ausente se avisa");
});

test("gen-sismos: la actualización en vivo no puede vaciar una colección válida (AUD-015 H18)", () => {
  const { filasDePortada, validarFilas, script } = require("../tools/gen-sismos.js");
  const fixture = path.join(RAIZ, "tests", "fixtures", "csn-portada-real.html");
  const buenas = filasDePortada(fs.readFileSync(fixture, "utf8"));
  assert.ok(buenas.length > 0, "la fixture produce filas");

  // Respuesta vacía o con estructura cambiada: se rechaza, no se sustituyen los datos.
  assert.throws(() => validarFilas(filasDePortada("<html><body>sin tabla</body></html>")), /no produjo filas/);
  assert.throws(() => validarFilas(filasDePortada("<tr><td>nada que reconocer</td></tr>")), /no produjo filas/);
  assert.throws(() => validarFilas([]), /no produjo filas/);

  // Respuesta no vacía pero incompatible: tampoco reemplaza la colección.
  assert.throws(() => validarFilas([{ id: 1, fechaLocal: "fecha rara" }]), /fecha local incompatible/);
  assert.throws(() => validarFilas([{ id: "396824", fechaLocal: "2026-12-09" }]), /identificador/);
  assert.throws(() => validarFilas([{ id: 1 }]), /fecha local incompatible/);

  // Una colección válida atraviesa intacta.
  assert.equal(validarFilas(buenas), buenas);

  // El script embebido usa el **mismo** parser, inyectado (no duplicado).
  assert.ok(script.includes("var filasDePortada = function filasDePortada"), "el parser no se inyectó");
  assert.ok(script.includes("validarFilas(filasDePortada(html))"), "la validación no se invoca");
  assert.ok(!script.includes("var filas = [];\n      var bloques"), "el parser sigue duplicado en el script");
});

test("gen-sismos: la fecha de recuperación es inequívoca (AUD-015 H17)", () => {
  const fixture = path.join(RAIZ, "tests", "fixtures", "csn-portada-real.html");
  const m = metadatosDeRecuperacion({ catalogo: fixture, vivos: fixture });
  assert.equal(m.catalogo.recovered, true);
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(m.catalogo.retrievedAt), "retrievedAt es ISO");
  assert.ok(/mtime/i.test(m.catalogo.retrievedAtBasis),
    "la base de la fecha se documenta: " + m.catalogo.retrievedAtBasis);
  assert.ok(m.buildAt && /^\d{4}-\d{2}-\d{2}T/.test(m.buildAt), "buildAt es ISO");
  // La ausencia también se explica, en silencio.
  const ausente = metadatosDeRecuperacion({ catalogo: "/no/existe.csv", vivos: "/no/existe.json" });
  assert.equal(ausente.catalogo.recovered, false);
  assert.equal(ausente.catalogo.retrievedAt, null);
  assert.ok(/ausente/.test(ausente.catalogo.retrievedAtBasis), "la ausencia se documenta");
});

test("gen-sismos: validarFilas rechaza datos semánticamente inválidos (AUD-016 H18)", () => {
  const { validarFilas, script } = require("../tools/gen-sismos.js");
  const buena = {
    id: 1, fechaLocal: "2026-12-09", horaLocal: "07:47:00",
    lugar: "22 km al O de Mina Collahuasi", profundidadKm: 107, magnitud: 2.8
  };
  assert.deepEqual(validarFilas([buena]), [buena], "una fila válida se rechazó");

  const casos = [
    ["fecha imposible", { ...buena, fechaLocal: "2026-02-30" }, /fecha local incompatible/],
    ["fecha fuera de rango", { ...buena, fechaLocal: "1800-01-01" }, /fecha local incompatible/],
    ["fecha mal formada", { ...buena, fechaLocal: "09-12-2026" }, /fecha local incompatible/],
    ["hora imposible", { ...buena, horaLocal: "25:00" }, /hora local incompatible/],
    ["hora mal formada", { ...buena, horaLocal: "7:47" }, /hora local incompatible/],
    ["id negativo", { ...buena, id: -1 }, /identificador/],
    ["id decimal", { ...buena, id: 1.5 }, /identificador/],
    ["id texto", { ...buena, id: "396824" }, /identificador/],
    ["lugar vacío", { ...buena, lugar: "   " }, /sin lugar/],
    ["profundidad negativa", { ...buena, profundidadKm: -3 }, /profundidad/],
    ["magnitud texto", { ...buena, magnitud: "2.8" }, /magnitud/]
  ];
  for (const [nombre, fila, esperado] of casos) {
    assert.throws(() => validarFilas([fila]), esperado, nombre + " no se rechazó");
  }

  // La hora sin segundos es válida (la portada a veces la omite).
  assert.equal(validarFilas([{ ...buena, horaLocal: "07:47" }]).length, 1, "hora sin segundos");

  // Identificadores duplicados dentro de la misma respuesta.
  assert.throws(() => validarFilas([buena, { ...buena }]), /repite el identificador/);

  // Tope de la colección viva.
  const muchas = [];
  for (let i = 1; i <= 201; i++) muchas.push({ ...buena, id: i });
  assert.throws(() => validarFilas(muchas), /tope de 200/);

  // El script embebido lleva los helpers de validación (si no, `validarFilas`
  // fallaría en el navegador por referencias sin definir).
  assert.ok(script.includes("var fechaReal = function fechaReal"), "fechaReal no se inyectó");
  assert.ok(script.includes("var horaReal = function horaReal"), "horaReal no se inyectó");
});

test("gen-sismos: una respuesta parcialmente corrupta no sustituye la colección (AUD-016 H18)", () => {
  const { filasDePortada, validarFilas } = require("../tools/gen-sismos.js");
  const fixture = path.join(RAIZ, "tests", "fixtures", "csn-portada-real.html");
  const html = fs.readFileSync(fixture, "utf8");
  const filas = filasDePortada(html);
  assert.ok(filas.length > 0, "la fixture produce filas");
  assert.deepEqual(validarFilas(filas), filas, "la fixture real es válida");

  // Corromper UNA fila de una respuesta en otro aspecto correcta debe bastar.
  const corrupta = filas.map((f, i) => i === 2 ? { ...f, fechaLocal: "2026-13-40" } : f);
  assert.throws(() => validarFilas(corrupta), /fecha local incompatible/);

  // Corromper el identificador de una fila intermedia.
  const sinId = filas.map((f, i) => i === 1 ? { ...f, id: -7 } : f);
  assert.throws(() => validarFilas(sinId), /identificador/);

  // Una fila sin lugar en medio de la respuesta.
  const sinLugar = filas.map((f, i) => i === 0 ? { ...f, lugar: "" } : f);
  assert.throws(() => validarFilas(sinLugar), /sin lugar/);
});

/* AUD-017 (H18): el validador se alinea con la política documental de la
 * colección `vivos`, que declara obligatorios `id`, `fechaLocal`, `lugar`,
 * `profundidadKm` y `magnitud`. Un campo ausente o nulo no es un valor
 * aceptable: la fila no cumple la colección y no puede sustituirla. */
const BASE = { id: 1, fechaLocal: "2026-12-09", horaLocal: "07:47:00", lugar: "22 km al O de Mina Collahuasi", profundidadKm: 107, magnitud: 2.8 };

test("gen-sismos H18-T01: la fixture real sigue aceptándose con la policy estricta (AUD-017 H18)", () => {
  const { filasDePortada, validarFilas } = require("../tools/gen-sismos.js");
  const html = fs.readFileSync(path.join(RAIZ, "tests", "fixtures", "csn-portada-real.html"), "utf8");
  const filas = filasDePortada(html);
  assert.deepEqual(validarFilas(filas), filas, "la fixture real es válida");
});

test("gen-sismos H18-T02: profundidad ausente o nula se rechaza (AUD-017 H18)", () => {
  const { validarFilas } = require("../tools/gen-sismos.js");
  for (const valor of [undefined, null]) {
    const fila = { ...BASE, profundidadKm: valor };
    assert.throws(() => validarFilas([fila]), /profundidad fuera de dominio/,
      "profundidadKm=" + String(valor) + " no se rechazó");
  }
  assert.throws(() => validarFilas([{ id: BASE.id, fechaLocal: BASE.fechaLocal, lugar: BASE.lugar, magnitud: 2.8 }]),
    /profundidad fuera de dominio/, "sin la clave no se rechazó");
});

test("gen-sismos H18-T03: magnitud ausente o nula se rechaza (AUD-017 H18)", () => {
  const { validarFilas } = require("../tools/gen-sismos.js");
  for (const valor of [undefined, null]) {
    const fila = { ...BASE, magnitud: valor };
    assert.throws(() => validarFilas([fila]), /magnitud fuera de dominio/,
      "magnitud=" + String(valor) + " no se rechazó");
  }
  assert.throws(() => validarFilas([{ id: BASE.id, fechaLocal: BASE.fechaLocal, lugar: BASE.lugar, profundidadKm: 57 }]),
    /magnitud fuera de dominio/, "sin la clave no se rechazó");
});

test("gen-sismos H18-T04: id no entero, no seguro o no positivo se rechaza (AUD-017 H18)", () => {
  const { validarFilas } = require("../tools/gen-sismos.js");
  for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, "1", null]) {
    assert.throws(() => validarFilas([{ ...BASE, id }]), /identificador/,
      "id=" + String(id) + " no se rechazó");
  }
  assert.equal(validarFilas([{ ...BASE, id: Number.MAX_SAFE_INTEGER }]).length, 1, "MAX_SAFE_INTEGER es válido");
});

test("gen-sismos H18-T05: límites de dominio de profundidad y magnitud (AUD-017 H18)", () => {
  const { validarFilas } = require("../tools/gen-sismos.js");
  // La zona de subducción de Chile: ~700 km (tope 750) y magnitud ≤ 10.
  assert.throws(() => validarFilas([{ ...BASE, profundidadKm: 800 }]), /profundidad fuera de dominio/);
  assert.throws(() => validarFilas([{ ...BASE, profundidadKm: -1 }]), /profundidad fuera de dominio/);
  assert.throws(() => validarFilas([{ ...BASE, magnitud: 11 }]), /magnitud fuera de dominio/);
  assert.throws(() => validarFilas([{ ...BASE, magnitud: -0.1 }]), /magnitud fuera de dominio/);
  assert.equal(validarFilas([{ ...BASE, profundidadKm: 750, magnitud: 10 }]).length, 1, "los extremos del dominio son válidos");
});

test("gen-sismos H18-T06: una fila sin fecha se rechaza (AUD-017 H18)", () => {
  const { validarFilas } = require("../tools/gen-sismos.js");
  assert.throws(() => validarFilas([{ id: BASE.id, lugar: BASE.lugar, profundidadKm: 57, magnitud: 2.8 }]),
    /fecha local incompatible/, "sin fecha no se rechazó");
  assert.throws(() => validarFilas([{ ...BASE, fechaLocal: null }]), /fecha local incompatible/);
});

test("gen-sismos H18-T07: la respuesta no vacía sigue siendo obligatoria (AUD-016 H18)", () => {
  const { validarFilas } = require("../tools/gen-sismos.js");
  assert.throws(() => validarFilas([]), /no produjo filas/);
  assert.throws(() => validarFilas(null), /no produjo filas/);
});

test("gen-sismos H18-T08: ids repetidos siguen rechazándose (AUD-016 H18)", () => {
  const { validarFilas } = require("../tools/gen-sismos.js");
  assert.throws(() => validarFilas([BASE, { ...BASE, fechaLocal: "2026-12-10" }]), /repite/);
  assert.equal(validarFilas([BASE, { ...BASE, id: 2, fechaLocal: "2026-12-10" }]).length, 2, "ids distintos conviven");
});

test("gen-sismos H18-T09: profundidad y magnitud no numéricas se rechazan (AUD-017 H18)", () => {
  const { validarFilas } = require("../tools/gen-sismos.js");
  for (const profundidadKm of ["57", true, NaN, Infinity, {}, []]) {
    assert.throws(() => validarFilas([{ ...BASE, profundidadKm }]), /profundidad fuera de dominio/,
      "profundidadKm=" + JSON.stringify(profundidadKm) + " no se rechazó");
  }
  for (const magnitud of ["4.6", false, NaN, -Infinity, {}, []]) {
    assert.throws(() => validarFilas([{ ...BASE, magnitud }]), /magnitud fuera de dominio/,
      "magnitud=" + JSON.stringify(magnitud) + " no se rechazó");
  }
});

test("gen-sismos H18-T10: los extremos del dominio se aceptan; lugar en blanco no (AUD-017 H18)", () => {
  const { validarFilas } = require("../tools/gen-sismos.js");
  assert.equal(validarFilas([{ ...BASE, profundidadKm: 0, magnitud: 0 }]).length, 1,
    "el origen del dominio es válido");
  assert.equal(validarFilas([{ ...BASE, profundidadKm: 750, magnitud: 10 }]).length, 1,
    "el extremo superior del dominio es válido");
  assert.throws(() => validarFilas([{ ...BASE, lugar: "   " }]), /sin lugar/,
    "un lugar de solo espacios no es un lugar");
  assert.throws(() => validarFilas([{ ...BASE, lugar: null }]), /sin lugar/);
});
