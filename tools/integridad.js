#!/usr/bin/env node
/**
 * Integridad del documento: huella y firma del bloque de datos.
 *
 * Un `.lwd` es autocontenido, así que su integridad no depende de ningún
 * servidor: se firma el bloque `<lwd-data>` (los datos, y sólo los datos) y se
 * incrusta en el `<head>` del propio documento:
 *
 *   <meta name="livewebdoc-data-sha256" content="…">
 *   <meta name="livewebdoc-key"         content='…JWK público…'>
 *   <meta name="livewebdoc-signature"   content="…base64…">
 *
 * Como la firma cubre el bloque de datos y las meta van en el `<head>`, incrustar
 * la firma no la invalida. Quien tenga la clave pública —y cualquiera la tiene,
 * porque va en el documento— puede comprobar que los datos no se han alterado.
 *
 *   node tools/integridad.js --generar                       # par de claves JWK
 *   node tools/integridad.js --firmar doc.lwd --clave priv.json
 *   node tools/integridad.js --verificar doc.lwd
 *
 * @author LiveWebDoc
 * @license MIT
 */
"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto");

const webcrypto = crypto.webcrypto;
const subtle = webcrypto.subtle;

const NAMES = {
  sha: "livewebdoc-data-sha256",
  key: "livewebdoc-key",
  signature: "livewebdoc-signature",
  manifest: "livewebdoc-manifest",
  manifestSha: "livewebdoc-manifest-sha256"
};

/* Bloques que deben aparecer como mucho una vez: duplicarlos es ambiguo. */
const BLOQUES_UNICOS = ["lwd-schema", "lwd-data", "lwd-provenance", "lwd-agent"];

/* ---------------- bloque de datos ---------------- */

/** El bloque `<lwd-data …>…</lwd-data>` tal cual: es lo que se firma. */
function extraerBloqueDatos(html) {
  const m = /<lwd-data\b[^>]*>[\s\S]*?<\/lwd-data>/.exec(html);
  if (!m) throw new Error("el documento no tiene bloque <lwd-data>.");
  return m[0];
}

function sha256Hex(texto) {
  return crypto.createHash("sha256").update(Buffer.from(texto, "utf8")).digest("hex");
}

/* ---------------- manifiesto del documento completo ---------------- */

/** Coincidencias de cada bloque, en orden. `<lwd-view>` puede repetirse. */
function bloquesDe(html) {
  const out = {};
  BLOQUES_UNICOS.forEach((nombre) => {
    const re = new RegExp("<" + nombre + "\\b[^>]*>[\\s\\S]*?<\\/" + nombre + ">", "g");
    out[nombre] = html.match(re) || [];
  });
  out["lwd-view"] = html.match(/<lwd-view\b[^>]*>[\s\S]*?<\/lwd-view>/g) || [];
  return out;
}

/** El runtime inline: los `<script>` sin `src`, que es lo que ejecuta el documento. */
function runtimeDe(html) {
  const scripts = html.match(/<script\b(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/g) || [];
  return scripts
    .map((s) => s.replace(/^<script\b[^>]*>/, "").replace(/<\/script>$/, ""))
    .join("\n");
}

/** Bloques `<style>` inline: también se ejecutan (inyección CSS). */
function estilosDe(html) {
  return html.match(/<style\b[^>]*>[\s\S]*?<\/style>/g) || [];
}

/** Serialización canónica: claves ordenadas, sin espacios. */
function canonico(valor) {
  if (Array.isArray(valor)) return "[" + valor.map(canonico).join(",") + "]";
  if (valor && typeof valor === "object") {
    return "{" + Object.keys(valor).sort()
      .map((k) => JSON.stringify(k) + ":" + canonico(valor[k])).join(",") + "}";
  }
  return JSON.stringify(valor);
}

/**
 * Manifiesto del documento: huellas de cada bloque, de las vistas y del runtime.
 * Es lo que se firma en el modo `document-manifest`.
 */
function manifiestoDeDocumento(html) {
  const bloques = bloquesDe(html);
  BLOQUES_UNICOS.forEach((nombre) => {
    if (bloques[nombre].length > 1) {
      throw new Error("el documento tiene el bloque <" + nombre + "> duplicado: es ambiguo.");
    }
  });
  /* AUD-011 (H6): el manifiesto no cubría el `body` — un atacante podía
   * sustituir la presentación (texto, estilo, markup) dejando intacto el
   * `<lwd-data>` firmado. Ahora se cubren también los `<style>` inline y el
   * `body` entero. Los `<meta>` van en el `<head>` y se excluyen: la huella,
   * la clave y la propia firma viven ahí y la firmarían. */
  const estilos = estilosDe(html);
  const mBody = /<body\b[^>]*>[\s\S]*<\/body>/i.exec(html);
  const out = { v: 2, formato: "livewebdoc", bloques: {}, vistas: [], runtime: null, estilos: [], body: null };
  BLOQUES_UNICOS.forEach((nombre) => {
    if (bloques[nombre].length) out.bloques[nombre] = sha256Hex(bloques[nombre][0]);
  });
  out.vistas = bloques["lwd-view"].map(sha256Hex);
  out.runtime = sha256Hex(runtimeDe(html));
  out.estilos = estilos.map(sha256Hex);
  if (mBody) out.body = sha256Hex(mBody[0]);
  return out;
}

/* ---------------- claves y firma (ECDSA P-256) ---------------- */

async function generarClaves() {
  const par = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return {
    publicKey: await subtle.exportKey("jwk", par.publicKey),
    privateKey: await subtle.exportKey("jwk", par.privateKey)
  };
}

async function importarPrivada(jwk) {
  return subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

async function importarPublica(jwk) {
  return subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
}

function aBase64(buf) { return Buffer.from(new Uint8Array(buf)).toString("base64"); }
function deBase64(s) { return new Uint8Array(Buffer.from(s, "base64")); }

/* ---------------- operaciones sobre el documento ---------------- */

/** Hash del bloque de datos, que es lo que firma el publicador. */
function huellaDatos(html) {
  return sha256Hex(extraerBloqueDatos(html));
}

/**
 * Incrusta la huella, la clave pública y la firma en el `<head>`.
 * @param {string} html
 * @param {object} clavePrivada JWK private key.
 * @returns {Promise<string>} el HTML firmado.
 */
/** La parte pública de una clave privada JWK (ECDSA la lleva incorporada). */
function publicaDePrivada(priv) {
  if (!priv || !priv.x || !priv.y) throw new Error("la clave privada no es una JWK de ECDSA con coordenadas.");
  return { kty: priv.kty || "EC", crv: priv.crv, x: priv.x, y: priv.y };
}

async function firmar(html, clavePrivada, modo) {
  const modoFinal = modo || "data-only";
  if (modoFinal !== "data-only" && modoFinal !== "document-manifest") {
    throw new Error("modo de firma desconocido: " + modoFinal + " (data-only | document-manifest).");
  }
  const bloque = extraerBloqueDatos(html);
  const huella = sha256Hex(bloque);
  const clave = await importarPrivada(clavePrivada);
  const metas = [
    `<meta name="${NAMES.sha}" content="${huella}">`,
    `<meta name="${NAMES.key}" content='${JSON.stringify(publicaDePrivada(clavePrivada))}'>`
  ];
  if (modoFinal === "data-only") {
    const firma = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, clave, Buffer.from(bloque, "utf8"));
    metas.push(`<meta name="${NAMES.signature}" content="${aBase64(firma)}">`);
  } else {
    const manifiesto = JSON.stringify(manifiestoDeDocumento(html));
    const firma = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, clave, Buffer.from(manifiesto, "utf8"));
    metas.push(`<meta name="${NAMES.manifest}" content='${manifiesto}'>`);
    metas.push(`<meta name="${NAMES.manifestSha}" content="${sha256Hex(manifiesto)}">`);
    metas.push(`<meta name="${NAMES.signature}" content="${aBase64(firma)}">`);
  }
  return insertarMetas(html, metas);
}

/**
 * Verifica la firma del documento.
 * @returns {Promise<{ok: boolean, motivo: string, huella: string}>}
 */
/* Integridad: los datos no han cambiado respecto de la huella incrustada.
 * No dice **quién** los publicó; eso es `comprobarFirma`. Quien firma no
 * necesita clave ninguna: la huella va en el propio documento. */
async function comprobarIntegridad(html) {
  const bloque = extraerBloqueDatos(html);
  const huella = sha256Hex(bloque);
  const mSha = meta(html, NAMES.sha);
  if (!mSha) {
    return { ok: false, motivo: "el documento no declara huella de datos.", huella: huella };
  }
  if (mSha !== huella) {
    return { ok: false, motivo: "la huella incrustada no coincide con los datos.", huella: huella };
  }
  return { ok: true, motivo: "la huella coincide con los datos.", huella: huella };
}

/* Identidad de publicador: la firma prueba que quien posee la clave privada
 * firmó este documento. Que esa clave pertenezca a quien dice ser el
 * publicador es una **decisión de confianza** que toma quien llama (por eso la
 * clave pública puede pasarse por argumento). Una firma válida no es una
 * identidad verificada. */
async function comprobarFirma(html, clavePublica) {
  const bloque = extraerBloqueDatos(html);
  const huella = sha256Hex(bloque);
  const mFirma = meta(html, NAMES.signature);
  if (!mFirma) return { ok: false, motivo: "el documento no lleva firma.", huella: huella };
  const claveJwk = clavePublica || (meta(html, NAMES.key) ? JSON.parse(meta(html, NAMES.key)) : null);
  if (!claveJwk) {
    return { ok: false, motivo: "el documento no lleva clave pública y no se ha pasado una.", huella: huella };
  }
  const clave = await importarPublica(claveJwk);
  const verificarSobre = (bytes) => subtle.verify({ name: "ECDSA", hash: "SHA-256" }, clave,
    deBase64(mFirma), bytes);
  /* Modo manifiesto: la firma cubre el documento completo (bloques, vistas y
   * runtime inline). Los meta van en el <head> y no entran en el manifiesto. */
  if (meta(html, NAMES.manifest)) {
    const manifiesto = JSON.stringify(manifiestoDeDocumento(html));
    const ok = await verificarSobre(Buffer.from(manifiesto, "utf8"));
    return {
      ok: ok,
      motivo: ok ? "el documento completo coincide con la firma." : "la firma no es válida para este documento.",
      huella: huella,
      manifiesto: manifiesto
    };
  }
  const ok = await verificarSobre(Buffer.from(bloque, "utf8"));
  return { ok: ok, motivo: ok ? "los datos coinciden con la firma." : "la firma no es válida para estos datos.", huella: huella };
}

/* Ambas comprobaciones. Se evalúan las dos y se prioriza el mensaje de la
 * firma (sin firma no hay publicador que atribuir), preservando el motivo
 * concreto de la huella cuando la firma sí existe. */
async function verificar(html, clavePublica) {
  const firma = await comprobarFirma(html, clavePublica);
  if (!firma.ok) return firma;
  const integridad = await comprobarIntegridad(html);
  if (!integridad.ok) {
    return Object.assign({}, firma, { ok: false, motivo: integridad.motivo });
  }
  return firma;
}

function meta(html, name) {
  const re = new RegExp('<meta name="' + name + '" content=("([^"]*)"|\'([^\']*)\')>');
  const m = re.exec(html);
  return m ? (m[2] !== undefined ? m[2] : m[3]) : null;
}

/** Inserta metas al final del `<head>`, antes de `</head>`. */
function insertarMetas(html, metas) {
  if (html.indexOf("</head>") === -1) throw new Error("el documento no tiene </head>.");
  return html.replace("</head>", metas.join("\n") + "\n</head>");
}

module.exports = {
  extraerBloqueDatos: extraerBloqueDatos, huellaDatos: huellaDatos,
  manifiestoDeDocumento: manifiestoDeDocumento,
  generarClaves: generarClaves, firmar: firmar, verificar: verificar,
  comprobarIntegridad: comprobarIntegridad, comprobarFirma: comprobarFirma,
  sha256Hex: sha256Hex
};

/* ---------------- CLI ---------------- */

if (require.main === module) {
  const args = process.argv.slice(2);
  const modo = args.find((a) => a.startsWith("--"));
  const valor = (nombre) => {
    const i = args.indexOf(nombre);
    return i !== -1 ? args[i + 1] : null;
  };
  const leerJson = (ruta) => JSON.parse(fs.readFileSync(ruta, "utf8"));

  (async function () {
    if (modo === "--generar") {
      const par = await generarClaves();
      console.log(JSON.stringify(par, null, 2));
      return;
    }
    if (modo === "--firmar") {
      const doc = valor("--doc");
      const clave = leerJson(valor("--clave"));
      if (!doc || !clave) throw new Error("uso: --firmar --doc <doc.lwd> --clave <priv.json>");
      const html = fs.readFileSync(doc, "utf8");
      const modo = args.includes("--document-manifest") ? "document-manifest" : "data-only";
      const firmado = await firmar(html, clave, modo);
      fs.writeFileSync(doc, firmado, "utf8");
      console.log("firmado: " + doc + " (huella " + huellaDatos(html) + ")");
      return;
    }
    if (modo === "--verificar") {
      const doc = valor("--doc");
      if (!doc) throw new Error("uso: --verificar --doc <doc.lwd> [--clave <pub.json>]");
      const html = fs.readFileSync(doc, "utf8");
      const clave = valor("--clave") ? leerJson(valor("--clave")) : null;
      const r = await verificar(html, clave);
      console.log((r.ok ? "íntegro" : "COMPROMETIDO") + " · " + r.motivo + " · huella " + r.huella);
      process.exit(r.ok ? 0 : 1);
    }
    console.log("uso: node tools/integridad.js --generar | --firmar --doc <doc> --clave <priv.json> [--document-manifest] | --verificar --doc <doc> [--clave <pub.json>]");
    process.exit(modo ? 1 : 0);
  })().catch((e) => { console.error("error: " + e.message); process.exit(1); });
}
