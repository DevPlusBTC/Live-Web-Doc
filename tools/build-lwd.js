#!/usr/bin/env node
/*!
 * LiveWebDoc — empaquetador de documentos .lwd (v0.2).
 *
 * Uso:
 *   node tools/build-lwd.js <input.json> -o <output.lwd>
 *     [--no-inline] [--json] [--no-gzip] [--no-minify]
 *
 * Por defecto los datos se empaquetan en forma columnar comprimida (binario,
 * cabecera LWD2C: dictionary/delta/RLE por columna + gzip), de modo que el HTML
 * no contiene los valores en texto. `--json` genera el modo legible, pensado
 * para depuración.
 *
 * El runtime inline se **minifica** cuando `terser` está instalado (dependencia
 * de desarrollo, sólo para el build): los 6 módulos pasan de ~141,9 KB a
 * ~63,8 KB.
 * Sin terser, el build sigue funcionando con el runtime sin minificar (avisa por
 * consola). `--no-minify` lo fuerza. El documento generado no depende de nada.
 *
 * El JSON de entrada tiene la forma:
 * {
 *   "meta":     { name, description, author, license, policies, interaction },
 *   "schema":   { collections: { ... } },
 *   "data":     { coleccion: [ ...filas... ] },
 *   "provenance": { coleccion: { source, query, retrievedAt, transform } },
 *   "views":    [ { name, target, render, label, definition: { from, select, ... } } ],
 *   "body":     "<h1>...</h1><div id='tabla'></div>"   // HTML opcional antes de las vistas
 * }
 *
 * Genera un HTML autocontenido con el runtime (src/core.js + src/lwd.js) inline,
 * listo para abrir con doble clic (file://) sin servidor.
 *
 * SEGURIDAD (LWD-AUD-009): `body` es **HTML ejecutable de confianza** y se
 * incorpora tal cual, sin sanitizar, igual que el resto del documento. No uses
 * `body` para contenido de terceros. Para contenido no confiable, ponlo en
 * `data` y deja que el render lo pinte con `createElement` + `textContent`
 * (las vistas nunca generan HTML desde los valores).
 */
"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const LWDCodec = require("../src/codec");

/* CSP embebida. Es la misma política que envía `tools/serve.js`, con dos
 * salvedades: en un `<meta http-equiv>` no se admiten `frame-ancestors` ni
 * `report-uri` (el navegador los ignora), y `img-src` admite `data:` para que
 * una vista pueda incrustar un gráfico generado. Así un `.lwd` abierto con
 * doble clic (`file://`) queda protegido igual que servido. */
const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join("; ");

const ROOT = path.resolve(__dirname, "..");
const SOURCES = [
  ["codec", path.join(ROOT, "src/codec.js")],
  ["persist", path.join(ROOT, "src/persist.js")],
  ["core", path.join(ROOT, "src/core.js")],
  ["stream", path.join(ROOT, "src/stream.js")],
  ["transport", path.join(ROOT, "src/transport.js")],
  ["runtime", path.join(ROOT, "src/lwd.js")]
];

let terserWarned = false;
/* ¿terser está realmente disponible? El resumen debe decir «sin minificar»
 * cuando no lo está: etiquetar como minificado un runtime que no lo está
 * mentiría sobre el peso del documento. */
let terserDisponible = null;

/** Minifica si hay terser; si no, devuelve el código original. */
async function minifyScript(code, label) {
  try {
    const terser = require("terser");
    if (terser && typeof terser.minify === "function") {
      terserDisponible = true;
      const out = await terser.minify(code, {
        compress: true,
        mangle: true,
        format: { comments: false }
      });
      if (out && out.code) return out.code;
    }
  } catch (e) { /* terser no disponible */ }
  terserDisponible = false;
  if (!terserWarned) {
    terserWarned = true;
    console.log("LiveWebDoc: terser no disponible; runtime inline sin minificar (npm i para minificar).");
  }
  return code;
}

/** Carga y (opcionalmente) minifica el runtime inline. */
async function loadRuntime(minify) {
  const partes = [];
  for (const [nombre, ruta] of SOURCES) {
    let code = fs.readFileSync(ruta, "utf8");
    if (minify) code = await minifyScript(code, nombre);
    partes.push({ nombre: nombre, code: code });
  }
  return partes;
}

const CSS = `
  :root { color-scheme: light dark; }
  body { font: 15px/1.5 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 0; padding: 2rem; max-width: 60rem; }
  h1, h2, h3 { line-height: 1.2; }
  .lwd-table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
  .lwd-table th, .lwd-table td { border: 1px solid rgba(127,127,127,.35); padding: .4rem .6rem; text-align: left; }
  .lwd-table th { background: rgba(127,127,127,.12); }
  .lwd-list { padding-left: 1.2rem; }
  /* opacidad >= .6: en modo claro el separador sigue por encima de 4.5:1 (WCAG AA) */
  .lwd-sep { opacity: .6; }
  .lwd-kpi { padding: 1rem 1.2rem; border: 1px solid rgba(127,127,127,.35); border-radius: .5rem; display: inline-block; margin: .25rem; }
  .lwd-kpi-label { font-size: .8rem; opacity: .7; text-transform: uppercase; letter-spacing: .03em; }
  .lwd-kpi-value { font-size: 1.8rem; font-weight: 600; }
  .lwd-json { background: rgba(127,127,127,.1); padding: .8rem; overflow: auto; border-radius: .4rem; }
  .lwd-provenance { font-size: .8rem; opacity: .75; }
  button, select, input { font: inherit; }
  /* Accesibilidad: texto solo para lectores de pantalla, salto al contenido,
   * indicador de foco visible y respeto por «reducir movimiento». */
  .lwd-visually-hidden { position: absolute !important; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
  .lwd-skip { position: absolute; left: -9999px; top: .5rem; z-index: 10; }
  .lwd-skip:focus { position: static; display: inline-block; padding: .4rem .8rem; margin-bottom: .5rem; }
  a:focus-visible, button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; } }
`;

function parseArgs(argv) {
  // Por defecto el documento es autocontenido con los datos en forma columnar
  // comprimida (no "hardcodeados" como texto en el HTML). `--json` genera el
  // modo legible, pensado para depuración y documentos diminutos.
  const args = { input: null, output: null, inline: true, json: false, gzip: true, minify: true };
  const rest = argv.slice(2);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "-o" || a === "--output") { args.output = rest[++i]; }
    else if (a === "--no-inline") { args.inline = false; }
    else if (a === "--json") { args.json = true; }
    else if (a === "--no-gzip") { args.gzip = false; }
    else if (a === "--no-minify") { args.minify = false; }
    else if (!a.startsWith("-")) { args.input = a; }
  }
  if (!args.input) {
    console.error("Uso: node tools/build-lwd.js <input.json> -o <output.lwd> [--no-inline] [--json] [--no-gzip] [--no-minify]");
    process.exit(1);
  }
  if (!args.output) args.output = args.input.replace(/\.json$/, "") + ".lwd";
  return args;
}

function jsonBlock(tag, obj) {
  if (obj == null) return "";
  // `</` se escapa como `<\/` (escape JSON legal) para que un valor como
  // "</script>" no pueda cerrar el bloque antes de tiempo. Sin esto, un
  // `meta.description` con esa secuencia dejaba el contrato truncado.
  const body = JSON.stringify(obj, null, 2).replace(/<\//g, "<\\/");
  return `\n<${tag}>\n${body}\n</${tag}>`;
}

/* Definición de una vista. Acepta la forma histórica (view.definition) y la
 * forma plana, necesaria para vistas encadenadas: { name, fromView, where, ... }. */
function viewDefinition(view) {
  if (view.definition) return view.definition;
  const def = {};
  ["from", "fromView", "sources", "select", "where", "groupBy", "orderBy", "offset", "limit", "parameters", "returns"]
    .forEach((k) => { if (view[k] !== undefined) def[k] = view[k]; });
  return def;
}

function viewBlock(view) {
  const def = viewDefinition(view);
  const attrs = [
    `name="${escapeAttr(view.name)}"`,
    view.target ? `target="${escapeAttr(view.target)}"` : "",
    view.render ? `render="${escapeAttr(view.render)}"` : "",
    view.label ? `label="${escapeAttr(view.label)}"` : "",
    view.description ? `description="${escapeAttr(view.description)}"` : ""
  ].filter(Boolean).join(" ");
  return `\n<lwd-view ${attrs}>\n${JSON.stringify(def, null, 2)}\n</lwd-view>`;
}

function escapeAttr(s) {
  return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Metadatos para buscadores (Ola 4): JSON-LD de schema.org que describe el
 * documento **sin volcar valores** (recuentos, campos y procedencia).
 */
function jsonldBlock(input, meta) {
  const schema = input.schema || { collections: {} };
  const views = input.views || [];
  const agent = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    "name": meta.title || meta.name || "LiveWebDoc",
    "description": meta.description || "",
    "inLanguage": meta.lang || "es",
    "license": meta.license || null,
    "encodingFormat": "application/vnd.livewebdoc",
    "isAccessibleForFree": true
  };
  if (meta.author) {
    agent.author = { "@type": "Organization", "name": meta.author };
  }
  const cols = Object.keys(schema.collections || {}).map((name) => {
    const c = schema.collections[name] || {};
    const rows = (input.data || {})[name] || [];
    const out = {
      "@type": "Dataset",
      "name": name,
      "key": c.key || "id",
      "count": rows.length,
      "variableMeasured": Object.keys(c.fields || {})
    };
    const prov = (input.provenance || {})[name];
    if (prov && prov.source) out["isBasedOn"] = { "@type": "CreativeWork", "name": prov.source };
    return out;
  });
  if (cols.length) agent.dataset = cols;
  if (views.length) {
    agent.subjectOf = views.map((v) => ({
      "@type": "DataTable",
      "name": v.label || v.name,
      "description": v.description || ""
    }));
  }
  const interaction = meta.interaction || {};
  if (interaction.cite) agent.citation = interaction.cite;
  const texto = JSON.stringify(agent);
  // Un JSON-LD nunca debe poder cerrar su propia etiqueta.
  return `\n<script type="application/ld+json">\n${texto.replace(/<\//g, "<\\/")}\n</script>`;
}

/** Metadatos en <head>: descripción, autor y tarjetas sociales. */
function metaHead(meta) {
  const out = [];
  if (meta.description) {
    out.push(`<meta name="description" content="${escapeAttr(meta.description)}">`);
  }
  if (meta.author) {
    out.push(`<meta name="author" content="${escapeAttr(meta.author)}">`);
    out.push(`<meta property="og:site_name" content="LiveWebDoc">`);
    out.push(`<meta property="article:author" content="${escapeAttr(meta.author)}">`);
  }
  out.push(`<meta property="og:type" content="dataset">`);
  out.push(`<meta property="og:title" content="${escapeAttr(meta.title || meta.name || "LiveWebDoc")}">`);
  if (meta.description) {
    out.push(`<meta property="og:description" content="${escapeAttr(meta.description)}">`);
  }
  out.push(`<meta name="twitter:card" content="summary">`);
  return out.length ? "\n" + out.join("\n") : "";
}

function dataBlock(input, options) {
  if (options && options.json) return jsonBlock("lwd-data", input.data || {});
  const buf = LWDCodec.encodeColumnar(input.data || {}, input.schema);
  const useGzip = options.gzip !== false;
  const bytes = useGzip ? zlib.gzipSync(Buffer.from(new Uint8Array(buf))) : new Uint8Array(buf);
  const b64 = LWDCodec.bytesToBase64(bytes);
  const attrs = 'format="columnar"' + (useGzip ? ' encoding="gzip"' : "");
  const kb = (Buffer.byteLength(b64, "utf8") / 1024).toFixed(1);
  const jsonBytes = Buffer.byteLength(JSON.stringify(input.data || {}), "utf8");
  console.log(`LiveWebDoc: datos columnares ${kb} KB en base64 (JSON: ${(jsonBytes / 1024).toFixed(1)} KB)`);
  return `\n<lwd-data ${attrs}>\n${b64}\n</lwd-data>`;
}

async function build(inputPath, outputPath, inline, options) {
  options = options || {};
  const input = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  const meta = input.meta || {};
  const agent = {
    name: meta.name || path.basename(inputPath, ".json"),
    description: meta.description || "",
    author: meta.author || null,
    license: meta.license || null,
    policies: meta.policies || {},
    interaction: meta.interaction || {
      queryable: true,
      cite: "Cita el documento completo y su procedencia.",
      avoid: ["No infieras datos que no estén explícitos en las vistas."]
    }
  };

  const body = input.body || "";
  const views = (input.views || []).map(viewBlock).join("");
  const schema = jsonBlock("lwd-schema", input.schema || { collections: {} });
  const data = dataBlock(input, options);
  const provenance = jsonBlock("lwd-provenance", input.provenance || {});
  const agentBlock = jsonBlock("lwd-agent", agent);
  const bloques = schema + data + provenance + agentBlock + views;
  // Si el autor abrió un <main>, los bloques del documento quedan dentro del
  // contenido principal: las vistas pasan a formar parte del landmark principal.
  const cuerpo = /<\/main>/i.test(body)
    ? body.replace(/<\/main>/i, bloques + "\n</main>")
    : body + bloques;

  let scripts;
  let runtimeNota = "externo";
  if (inline) {
    const partes = await loadRuntime(options.minify !== false);
    const kb = (partes.reduce((n, p) => n + Buffer.byteLength(p.code, "utf8"), 0) / 1024).toFixed(1);
    scripts = partes.map((p) => `<script>\n${p.code}\n</script>`).join("\n");
    const etiqueta = options.minify === false ? "" : (terserDisponible ? " (minificado)" : " (sin minificar)");
    runtimeNota = `inline ${kb} KB${etiqueta}`;
  } else {
    scripts = `<script src="src/codec.js"></script>\n<script src="src/persist.js"></script>\n<script src="src/core.js"></script>\n<script src="src/stream.js"></script>\n<script src="src/transport.js"></script>\n<script src="src/lwd.js"></script>`;
  }

  let html = `<!doctype html>
<html lang="${meta.lang || "es"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="livewebdoc" content="0.2">
<meta http-equiv="Content-Security-Policy" content="${escapeAttr(CSP)}">
<title>${escapeAttr(meta.title || meta.name || "LiveWebDoc")}</title>${metaHead(input.meta || {})}${jsonldBlock(input, input.meta || {})}
<style>${CSS}</style>
</head>
<body>
${cuerpo}
${scripts}
</body>
</html>
`;

  // Mapa de rangos sobre el HTML ya montado.
  const rangosFinal = (html.match(/<lwd-(schema|data|provenance|agent)\b[^>]*>[\s\S]*?<\/lwd-\1>/g) || [])
    .map((b) => {
      const etiqueta = /^(<lwd-[a-z]+)/.exec(b)[1].slice(1);
      return {
        tag: etiqueta,
        inicio: html.indexOf(b),
        fin: html.indexOf(b) + b.length,
        bytes: Buffer.byteLength(b, "utf8")
      };
    });
  html += `\n<script type="application/json" id="lwd-rangos">\n${JSON.stringify(rangosFinal)}\n</script>\n`;

  fs.writeFileSync(outputPath, html, "utf8");
  const bytes = Buffer.byteLength(html, "utf8");
  console.log(`LiveWebDoc: ${outputPath} (${(bytes / 1024).toFixed(1)} KB, runtime ${runtimeNota})`);

  // Un navegador local no reconoce la extensión .lwd y muestra el código fuente.
  // Por eso se emite también una copia .html (mismo contenido) para apertura local.
  if (outputPath.endsWith(".lwd")) {
    const htmlPath = outputPath.slice(0, -4) + ".html";
    fs.writeFileSync(htmlPath, html, "utf8");
    console.log(`LiveWebDoc: ${htmlPath} (copia para apertura local)`);
  }
}

module.exports = { build, parseArgs, minifyScript };

if (require.main === module) {
  (async function () {
    const args = parseArgs(process.argv);
    await build(args.input, args.output, args.inline, { json: args.json, gzip: args.gzip, minify: args.minify });
  })().catch(function (e) {
    console.error("LiveWebDoc: " + (e && e.message ? e.message : e));
    process.exit(1);
  });
}
