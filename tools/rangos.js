#!/usr/bin/env node
/**
 * Descarga parcial de un `.lwd`: piezas y rehidratación.
 *
 * Un documento es autocontenido, pero no tiene por qué descargarse entero de una
 * vez. El generador incrusta un mapa de rangos (`<script id="lwd-rangos">`) con
 * los límites de cada bloque, así que se puede:
 *
 *   node tools/rangos.js --mapa doc.lwd                 # mapa de rangos
 *   node tools/rangos.js --piezas doc.lwd               # esqueleto + piezas
 *   node tools/rangos.js --solo doc.lwd --pieza data    # rango de los datos
 *   node tools/rangos.js --completar doc.lwd --pieza data --base https://…
 *
 * `--completar` rehidrata un esqueleto descargado parcialmente: monta el
 * documento al completo bajando **sólo las piezas que faltan**. Es lo que haría
 * un visor que quisiera leer un documento grande sin mover todo el archivo.
 *
 * @author LiveWebDoc
 * @license MIT
 */
"use strict";

const fs = require("node:fs");

const PIEZAS = ["schema", "data", "provenance", "agent"];

function leer(html, id) {
  const m = new RegExp('<script type="application/json" id="' + id + '">\\n([\\s\\S]*?)\\n</script>').exec(html);
  return m ? m[1] : null;
}

/** Mapa de rangos incrustado, o null si el documento no lo lleva. */
function mapaDe(html) {
  const crudo = leer(html, "lwd-rangos");
  return crudo ? JSON.parse(crudo) : null;
}

/**
 * Rango de bytes de una pieza. Sin mapa incrustado se deduce del HTML.
 * @returns {{inicio:number, fin:number, bytes:number}|null}
 */
function rangoDe(html, pieza) {
  const mapa = mapaDe(html);
  if (mapa) {
    const r = mapa.find((x) => x.tag === "lwd-" + pieza);
    return r || null;
  }
  const m = new RegExp("<lwd-" + pieza + "\\b[^>]*>[\\s\\S]*?</lwd-" + pieza + ">").exec(html);
  if (!m) return null;
  return { tag: "lwd-" + pieza, inicio: m.index, fin: m.index + m[0].length, bytes: Buffer.byteLength(m[0], "utf8") };
}

/** Extrae una pieza del HTML (sin descargar nada: ya está en el documento). */
function piezaDe(html, pieza) {
  const r = rangoDe(html, pieza);
  return r ? html.slice(r.inicio, r.fin) : null;
}

/** Esqueleto: el documento sin los bloques de datos/procedencia/agente. */
function esqueleto(html, mapa) {
  let out = html;
  (mapa || []).slice().sort((a, b) => b.inicio - a.inicio).forEach((r) => {
    out = out.slice(0, r.inicio) + out.slice(r.fin);
  });
  return out;
}

/** Rehidrata un esqueleto con piezas ya descargadas. */
function montar(esqueleto, piezas) {
  let out = esqueleto;
  Object.keys(piezas).forEach((tag) => {
    const bloque = piezas[tag];
    if (!bloque) return;
    out = out.replace(/(<body[^>]*>)/, (m) => m + "\n" + bloque);
  });
  return out;
}

module.exports = {
  mapaDe: mapaDe, rangoDe: rangoDe, piezaDe: piezaDe, esqueleto: esqueleto,
  montar: montar, PIEZAS: PIEZAS
};

/* ---------------- CLI ---------------- */

if (require.main === module) {
  const args = process.argv.slice(2);
  const ruta = args.find((a) => !a.startsWith("--"));
  if (!ruta) {
    console.log("uso: node tools/rangos.js [--mapa|--piezas|--solo|--completar] <doc.lwd> [--pieza data] [--base URL]");
    process.exit(0);
  }
  const html = fs.readFileSync(ruta, "utf8");
  const mapa = mapaDe(html);
  const modo = (args.find((a) => ["--mapa", "--piezas", "--solo", "--completar"].includes(a)) || "--mapa");
  const pieza = (() => { const i = args.indexOf("--pieza"); return i !== -1 ? args[i + 1] : null; })();
  const base = (() => { const i = args.indexOf("--base"); return i !== -1 ? args[i + 1] : null; })();

  (async function () {
    if (modo === "--mapa") {
      if (!mapa) { console.log("el documento no lleva mapa de rangos."); return; }
      console.log(JSON.stringify(mapa, null, 2));
      console.log("total: " + mapa.reduce((n, r) => n + r.bytes, 0) + " B de piezas");
      return;
    }
    if (modo === "--piezas") {
      console.log(esqueleto(html, mapa).length + " B de esqueleto");
      mapa.forEach((r) => console.log("  " + r.tag + ": " + r.bytes + " B"));
      return;
    }
    if (modo === "--solo") {
      if (!pieza) throw new Error("--solo necesita --pieza <schema|data|provenance|agent>");
      const r = rangoDe(html, pieza);
      if (!r) throw new Error("no está la pieza " + pieza);
      console.log(html.slice(r.inicio, r.fin).slice(0, 200) + "\n… (" + r.bytes + " B)");
      return;
    }
    if (modo === "--completar") {
      if (!base) throw new Error("--completar necesita --base <URL>");
      const esqueletoHtml = esqueleto(html, mapa);
      const faltan = (mapa || []).filter((r) => !piezaDe(esqueletoHtml, r.tag));
      const bajadas = await Promise.all(faltan.map(async (r) => {
        const res = await fetch(base + "/" + r.tag + ".lwd.part");
        if (!res.ok) throw new Error("HTTP " + res.status + " en " + r.tag);
        return { tag: r.tag, html: await res.text() };
      }));
      const montado = montar(esqueletoHtml, Object.fromEntries(bajadas.map((b) => [b.tag, b.html])));
      fs.writeFileSync(ruta + ".completo.lwd", montado, "utf8");
      console.log("rehidratado: " + bajadas.length + " piezas bajadas, " +
        (montado.length - esqueletoHtml.length) + " B de datos");
      return;
    }
  })().catch((e) => { console.error("error: " + e.message); process.exit(1); });
}
