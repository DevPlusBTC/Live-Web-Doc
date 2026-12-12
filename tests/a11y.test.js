"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ej = path.join(__dirname, "..", "examples");
const css = fs.readFileSync(path.join(ej, "informe.lwd"), "utf8").match(/<style>([\s\S]*?)<\/style>/)[1];

// jsdom (opcional) para comprobar la semántica que emite el runtime.
let JSDOM;
try { JSDOM = require("jsdom").JSDOM; } catch (e) { JSDOM = null; }

async function cargar(nombre) {
  const os = require("node:os");
  const { build } = require("../tools/build-lwd.js");
  const entrada = path.join(ej, "src", nombre + ".json");
  const salida = path.join(os.tmpdir(), "lwd-a11y-" + nombre + ".lwd");
  await build(entrada, salida, true, { json: true });
  const dom = await JSDOM.fromFile(salida, {
    runScripts: "dangerously", resources: "usable", pretendToBeVisual: true
  });
  await new Promise((res) => {
    if (dom.window.document.lwd) return res();
    dom.window.document.addEventListener("lwd:ready", () => res(), { once: true });
    setTimeout(res, 2000);
  });
  return dom.window.document;
}

function luminancia(rgb) {
  const c = rgb.map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function ratio(fondo, texto) {
  const a = luminancia(fondo);
  const b = luminancia(texto);
  const mayor = Math.max(a, b);
  const menor = Math.min(a, b);
  return (mayor + 0.05) / (menor + 0.05);
}

// Extrae las opacidades de las reglas que atenúan texto.
function opacidades() {
  const out = {};
  for (const m of css.matchAll(/\.([a-z-]+)\s*\{[^}]*opacity:\s*\.([0-9]+)[^}]*\}/g)) {
    out[m[1]] = parseFloat("0." + m[2]);
  }
  return out;
}

test("a11y: el texto atenuado supera 4.5:1 en modo claro y oscuro (WCAG AA)", () => {
  const ops = opacidades();
  assert.ok(Object.keys(ops).length >= 3, "no se encontraron opacidades: " + JSON.stringify(ops));
  for (const [clase, alpha] of Object.entries(ops)) {
    // Modo claro: texto oscuro (0,0,0) atenuado sobre fondo blanco.
    const claro = ratio([255, 255, 255], [255 * (1 - alpha), 255 * (1 - alpha), 255 * (1 - alpha)]);
    // Modo oscuro (color-scheme: light dark): texto claro atenuado sobre fondo negro.
    const oscuro = ratio([0, 0, 0], [255 * alpha, 255 * alpha, 255 * alpha]);
    assert.ok(claro >= 4.5, clase + " claro " + claro.toFixed(2));
    assert.ok(oscuro >= 4.5, clase + " oscuro " + oscuro.toFixed(2));
  }
});

test("a11y: el documento declara lang, título, viewport y soporta modo oscuro", () => {
  for (const f of fs.readdirSync(ej).filter((x) => x.endsWith(".lwd"))) {
    const html = fs.readFileSync(path.join(ej, f), "utf8");
    assert.match(html, /<html lang="[a-z-]+">/, f + " sin lang");
    assert.match(html, /<title>[^<]+<\/title>/, f + " sin title");
    assert.match(html, /name="viewport"/, f + " sin viewport");
    assert.match(html, /color-scheme:\s*light dark/, f + " sin color-scheme");
  }
});

test("a11y: las demos tienen salto al contenido y landmark principal", () => {
  for (const f of fs.readdirSync(ej).filter((x) => x.endsWith(".html"))) {
    const html = fs.readFileSync(path.join(ej, f), "utf8");
    assert.match(html, /class="lwd-skip" href="#contenido"/, f + " sin enlace de salto");
    assert.match(html, /<main id="contenido" tabindex="-1">/, f + " sin <main> principal");
    // El salto debe ir antes que el landmark al que apunta.
    assert.ok(html.indexOf("lwd-skip") < html.indexOf("<main"), f + " salto mal situado");
  }
});

test("a11y: las demos declaran foco visible y respetan reducir movimiento", () => {
  for (const f of fs.readdirSync(ej).filter((x) => x.endsWith(".html"))) {
    const html = fs.readFileSync(path.join(ej, f), "utf8");
    assert.match(html, /:focus-visible\s*\{[^}]*outline/, f + " sin foco visible");
    assert.match(html, /@media \(prefers-reduced-motion: reduce\)/, f + " sin prefers-reduced-motion");
    // El índice de demos no renderiza vistas: no necesita la utilidad oculta.
    if (f !== "index.html") assert.match(html, /\.lwd-visually-hidden\s*\{/, f + " sin utilidad visualmente oculta");
  }
});

test("a11y: las regiones vivas de estado y error están marcadas", () => {
  const casos = {
    "informe.html": /id="hint" role="status"|role="status" id="hint"/,
    "consultas.html": /role="status" id="resultado"/,
    "agente.html": /role="status" id="respuesta"/,
    "gobernanza.html": /role="alert" id="policy-warnings"/,
    "persistido.html": /role="status" id="st"/,
    "red.html": /role="status" id="estado"/,
    "sismos.html": /role="status" id="vivos-estado"/
  };
  for (const [f, re] of Object.entries(casos)) {
    const html = fs.readFileSync(path.join(ej, f), "utf8");
    assert.ok(re.test(html), f + " sin región viva");
  }
});

test("a11y: la tabla renderizada se nombra y usa ámbito de columna", { skip: !JSDOM }, async () => {
  const d = await cargar("informe");
  const tabla = d.querySelector("#tabla-region table");
  assert.ok(tabla, "la vista por región no generó tabla");
  assert.ok(tabla.querySelector("caption.lwd-visually-hidden"), "sin caption accesible");
  assert.ok(tabla.querySelectorAll("th[scope='col']").length >= 2, "columnas sin scope");
  assert.equal(d.querySelector("#tabla-region").getAttribute("role"), "region");
  assert.equal(d.querySelector("#tabla-region").getAttribute("aria-label"), "Ingresos agregados por región");
});

test("a11y: el KPI se nombra como región y su valor es una región viva", { skip: !JSDOM }, async () => {
  const d = await cargar("informe");
  const caja = d.querySelector("#kpi-ingresos");
  assert.equal(caja.getAttribute("role"), "region");
  assert.equal(caja.getAttribute("aria-label"), "Ingresos totales");
  const valor = caja.querySelector(".lwd-kpi-value");
  assert.equal(valor.getAttribute("aria-live"), "polite");
  assert.equal(valor.getAttribute("aria-atomic"), "true");
});

test("a11y: el bloque JSON renderizado es enfocable", { skip: !JSDOM }, async () => {
  const os = require("node:os");
  const { build } = require("../tools/build-lwd.js");
  const tmp = path.join(os.tmpdir(), "lwd-a11y-json.json");
  fs.writeFileSync(tmp, JSON.stringify({
    meta: { name: "a11y-json", title: "a11y json", lang: "es" },
    schema: { collections: { v: { key: "id", fields: { id: "number", n: "string" } } } },
    data: { v: [{ id: 1, n: "a" }] },
    provenance: {},
    views: [{ name: "crudo", target: "#crudo", render: "json", definition: { from: "v", select: ["id", "n"] } }],
    body: "<h1>a11y</h1><div id=\"crudo\"></div>"
  }), "utf8");
  const salida = path.join(os.tmpdir(), "lwd-a11y-json.lwd");
  await build(tmp, salida, true, { json: true });
  const dom = await JSDOM.fromFile(salida, {
    runScripts: "dangerously", resources: "usable", pretendToBeVisual: true
  });
  await new Promise((res) => {
    if (dom.window.document.lwd) return res();
    dom.window.document.addEventListener("lwd:ready", () => res(), { once: true });
    setTimeout(res, 2000);
  });
  const pre = dom.window.document.querySelector("#crudo pre");
  assert.ok(pre, "la vista json no generó <pre>");
  assert.equal(pre.getAttribute("tabindex"), "0", "bloque no enfocable");
  assert.equal(pre.getAttribute("aria-label"), "crudo", "sin nombre accesible");
});

test("a11y: la vista declarativa genera columnas y filas legibles", () => {
  const Core = require("../src/core.js");
  const doc = new Core.LiveWebDoc({
    schema: { collections: { v: { key: "id", fields: { id: "number", n: "string" } } } },
    data: { v: [{ id: 1, n: "a" }] },
    provenance: {},
    views: [{ name: "tabla", from: "v", select: ["id", "n"], target: "#t" }],
    meta: {}
  });
  const r = doc.view("tabla");
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.columns, ["id", "n"]);
});
