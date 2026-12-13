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
  signature: "livewebdoc-signature"
};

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

async function firmar(html, clavePrivada) {
  const bloque = extraerBloqueDatos(html);
  const huella = sha256Hex(bloque);
  const clave = await importarPrivada(clavePrivada);
  const firma = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, clave, Buffer.from(bloque, "utf8"));
  const metas = [
    `<meta name="${NAMES.sha}" content="${huella}">`,
    `<meta name="${NAMES.key}" content='${JSON.stringify(publicaDePrivada(clavePrivada))}'>`,
    `<meta name="${NAMES.signature}" content="${aBase64(firma)}">`
  ];
  return insertarMetas(html, metas);
}

/**
 * Verifica la firma del documento.
 * @returns {Promise<{ok: boolean, motivo: string, huella: string}>}
 */
async function verificar(html, clavePublica) {
  const bloque = extraerBloqueDatos(html);
  const huella = sha256Hex(bloque);
  const mSha = meta(html, NAMES.sha);
  const mFirma = meta(html, NAMES.signature);
  const mClave = meta(html, NAMES.key);
  if (!mFirma) return { ok: false, motivo: "el documento no lleva firma.", huella: huella };
  const claveJwk = clavePublica || (mClave ? JSON.parse(mClave) : null);
  if (!claveJwk) {
    return { ok: false, motivo: "el documento no lleva clave pública y no se ha pasado una.", huella: huella };
  }
  if (mSha && mSha !== huella) {
    return { ok: false, motivo: "la huella incrustada no coincide con los datos.", huella: huella };
  }
  const clave = await importarPublica(claveJwk);
  const ok = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, clave,
    deBase64(mFirma), Buffer.from(bloque, "utf8"));
  return { ok: ok, motivo: ok ? "los datos coinciden con la firma." : "la firma no es válida para estos datos.", huella: huella };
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
  generarClaves: generarClaves, firmar: firmar, verificar: verificar,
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
      const firmado = await firmar(html, clave);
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
    console.log("uso: node tools/integridad.js --generar | --firmar --doc <doc> --clave <priv.json> | --verificar --doc <doc> [--clave <pub.json>]");
    process.exit(modo ? 1 : 0);
  })().catch((e) => { console.error("error: " + e.message); process.exit(1); });
}
