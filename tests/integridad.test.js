/*!
 * Integridad del documento: la firma cubre el bloque de datos.
 *
 * Un `.lwd` es autocontenido, así que su integridad no depende de ningún
 * servidor: `tools/integridad.js` firma el bloque `<lwd-data>` e incrusta la
 * huella, la clave pública y la firma en el `<head>`.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const I = require("../tools/integridad.js");
const { build } = require("../tools/build-lwd.js");

const INPUT = {
  meta: { name: "int", title: "Integridad", description: "d" },
  schema: { collections: { v: { key: "id", fields: { id: "number", n: "string" } } } },
  data: { v: [{ id: 1, n: "a" }, { id: 2, n: "b" }] },
  provenance: {},
  views: [{ name: "w", target: "#w", render: "table", definition: { from: "v", select: ["id", "n"] } }],
  body: "<div id=\"w\"></div>"
};

async function documento() {
  const entrada = path.join(os.tmpdir(), "lwd-int-in.json");
  const salida = path.join(os.tmpdir(), "lwd-int.lwd");
  fs.writeFileSync(entrada, JSON.stringify(INPUT), "utf8");
  await build(entrada, salida, true);
  return fs.readFileSync(salida, "utf8");
}

test("integridad: firmar y verificar un documento", async () => {
  const par = await I.generarClaves();
  const html = await I.firmar(await documento(), par.privateKey);
  const r = await I.verificar(html);
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.huella, I.huellaDatos(await documento()), "la huella no depende de la firma");
});

test("integridad: la clave pública va incrustada en el documento", async () => {
  const par = await I.generarClaves();
  const html = await I.firmar(await documento(), par.privateKey);
  assert.match(html, /<meta name="livewebdoc-key" content='[^']*"crv":"P-256"/);
  assert.match(html, /<meta name="livewebdoc-signature" content="[A-Za-z0-9+/=]+">/);
});

test("integridad: unos datos alterados no pasan la verificación", async () => {
  const par = await I.generarClaves();
  const html = await I.firmar(await documento(), par.privateKey);
  const alterado = html.replace(/(<lwd-data\b[^>]*>\n)([A-Za-z0-9+/=])/,
    (m, p1, p2) => p1 + (p2 === "A" ? "B" : "A"));
  assert.notEqual(alterado, html, "el documento de prueba debe ser alterable");
  const r = await I.verificar(alterado);
  assert.equal(r.ok, false, "la manipulación debe detectarse");
});

test("integridad: una clave pública ajena no verifica", async () => {
  const par = await I.generarClaves();
  const otra = await I.generarClaves();
  const html = await I.firmar(await documento(), par.privateKey);
  const r = await I.verificar(html, otra.publicKey);
  assert.equal(r.ok, false, "clave ajena");
});

test("integridad: verificar con la clave pública pasada por argumento", async () => {
  const par = await I.generarClaves();
  const html = await I.firmar(await documento(), par.privateKey);
  // Sin la meta de clave: sólo la que se pasa puede verificar.
  const sinMeta = html.replace(/<meta name="livewebdoc-key" content='[^']*'>\n/, "");
  assert.equal((await I.verificar(sinMeta)).ok, false, "sin clave no se puede verificar");
  assert.equal((await I.verificar(sinMeta, par.publicKey)).ok, true, "con la clave sí");
});

test("integridad: el modo document-manifest detecta una vista alterada", async () => {
  const par = await I.generarClaves();
  const html = await I.firmar(await documento(), par.privateKey, "document-manifest");
  assert.equal((await I.verificar(html)).ok, true);
  // La firma del manifiesto cubre las vistas: tocar una no pasa.
  const alterado = html.replace(/<lwd-view\b[^>]*>/, "<lwd-view style=\"display:none\">");
  assert.notEqual(alterado, html, "la vista debe ser alterable");
  const r = await I.verificar(alterado);
  assert.equal(r.ok, false, "una vista alterada debe detectarse");
});

test("integridad: el modo document-manifest detecta un runtime alterado", async () => {
  const par = await I.generarClaves();
  const html = await I.firmar(await documento(), par.privateKey, "document-manifest");
  const alterado = html.replace("<script>", "<script>/*inyectado*/");
  assert.notEqual(alterado, html, "el runtime debe ser alterable");
  const r = await I.verificar(alterado);
  assert.equal(r.ok, false, "inyectar en el runtime debe detectarse");
});

test("integridad: el manifiesto detecta una presentación alterada (AUD-011)", async () => {
  // H6: antes el manifiesto no cubría el `body` ni los `<style>`, de modo que
  // el texto y el estilo podían sustituirse manteniendo íntegro el dato firmado.
  const par = await I.generarClaves();
  const html = await I.firmar(await documento(), par.privateKey, "document-manifest");
  const m = I.manifiestoDeDocumento(html);
  assert.equal(m.v, 3, "versión de manifiesto con cobertura del body y los recursos");
  assert.ok(m.body, "el manifiesto incluye el body");
  assert.ok(m.estilos.length >= 1, "el manifiesto incluye los <style>");

  const texto = html.replace("<div id=\"w\"></div>", "<div id=\"w\">TEXTO FALSIFICADO</div>");
  assert.notEqual(texto, html, "el texto debe ser alterable");
  assert.equal((await I.verificar(texto)).ok, false, "un body alterado debe detectarse");

  const estilo = html.replace("<style>", "<style>/*inyectado*/");
  assert.notEqual(estilo, html);
  assert.equal((await I.verificar(estilo)).ok, false, "un <style> alterado debe detectarse");
});

test("integridad: el modo data-only no detecta un runtime alterado", async () => {
  const par = await I.generarClaves();
  const html = await I.firmar(await documento(), par.privateKey);
  const alterado = html.replace("<script>", "<script>/*inyectado*/");
  assert.notEqual(alterado, html, "el runtime debe ser alterable");
  // La firma cubre sólo los datos: el runtime alterado sigue pasando.
  assert.equal((await I.verificar(alterado)).ok, true);
});

test("integridad: un bloque duplicado es ambiguo y se rechaza", async () => {
  const html = await documento();
  const dup = html.replace("</head>", "<lwd-data>{}</lwd-data></head>");
  assert.throws(() => I.manifiestoDeDocumento(dup), /duplicado/);
});

test("integridad: un documento sin firma lo dice con claridad", async () => {
  const r = await I.verificar(await documento());
  assert.equal(r.ok, false);
  assert.match(r.motivo, /no lleva firma/);
});

test("integridad: integridad y publicador son comprobaciones distintas", async () => {
  const par = await I.generarClaves();
  const html = await I.firmar(await documento(), par.privateKey);
  // La huella se comprueba sin clave: es integridad, no identidad.
  const integra = await I.comprobarIntegridad(html);
  assert.equal(integra.ok, true, integra.motivo);
  // Sin firma no hay publicador que atribuir, aunque la huella esté.
  const sinFirma = html.replace(/<meta name="livewebdoc-signature" content="[^"]*">\n/, "");
  assert.equal((await I.comprobarIntegridad(sinFirma)).ok, true, "la huella no depende de la firma");
  assert.equal((await I.comprobarFirma(sinFirma)).ok, false, "sin firma no hay identidad");
  // Una clave ajena no verifica la firma, pero la huella sigue siendo válida.
  const otra = await I.generarClaves();
  assert.equal((await I.comprobarFirma(html, otra.publicKey)).ok, false, "clave ajena");
  assert.equal((await I.comprobarIntegridad(html)).ok, true, "la huella es independiente de la clave");
  // Un documento sin huella declarada no puede corroborarse.
  const sinHuella = html.replace(/<meta name="livewebdoc-data-sha256" content="[^"]*">\n/, "");
  assert.equal((await I.comprobarIntegridad(sinHuella)).ok, false, "sin huella no hay integridad");
});

test("integridad: el manifiesto registra los recursos que ejecuta el documento (AUD-012 H4)", () => {
  // H4: con regex sólo se cubría el `<script>` inline. Un `<script src>`, una
  // hoja externa, un manejador inline o un meta de seguridad podían sustituirse
  // sin romper la firma.
  const base = [
    "<!doctype html><html><head>",
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'">',
    "</head><body>",
    '<script src="runtime.js" defer></script>',
    '<link rel="stylesheet" href="tema.css">',
    '<div onclick="alert(1)">hola</div>',
    "</body></html>"
  ].join("\n");
  const m = I.manifiestoDeDocumento(base);
  assert.equal(m.recursos.scripts.length, 1, "registra el <script src>");
  assert.equal(m.recursos.hojas.length, 1, "registra la hoja externa");
  assert.equal(m.recursos.handlers.length, 1, "registra el manejador inline");
  assert.equal(m.recursos.metas.length, 1, "registra el meta de seguridad");

  // Cada sustitución cambia el manifiesto.
  const casos = [
    ['<script src="otro.js" defer></script>', "script src distinto"],
    ['<link rel="stylesheet" href="otro.css">', "hoja distinta"],
    ['<div onclick="alert(2)">hola</div>', "manejador distinto"],
    ['<meta http-equiv="Content-Security-Policy" content="default-src *">', "meta distinto"]
  ];
  for (const [cambio, que] of casos) {
    const alterado = base.replace(
      cambio.startsWith("<script") ? '<script src="runtime.js" defer></script>' :
      cambio.startsWith("<link") ? '<link rel="stylesheet" href="tema.css">' :
      cambio.startsWith("<div") ? '<div onclick="alert(1)">hola</div>' :
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'">',
      cambio);
    assert.notDeepEqual(I.manifiestoDeDocumento(alterado).recursos,
      m.recursos, "el manifiesto no detectó: " + que);
  }
});

test("integridad: el parser no se traga un `>` dentro de un atributo", () => {
  // Un `>` dentro de comillas no cierra la etiqueta: si el parser lo cortara,
  // el manejador inline pasaría desapercibido.
  const html = '<html><body><div data-x="a > b" onclick="f()">x</div></body></html>';
  const m = I.manifiestoDeDocumento(html);
  assert.equal(m.recursos.handlers.length, 1, "el manejador sigue viéndose");
});

test("integridad: los comentarios no ocultan recursos del manifiesto", () => {
  // Un `<script src>` dentro de un comentario no se ejecuta, pero el parser lo
  // tokeniza como comentario; lo importante es que el texto real quede cubierto
  // por la huella del body y no se cuente dos veces.
  const html = '<html><body><!-- <script src="fantasma.js"></script> --></body></html>';
  const m = I.manifiestoDeDocumento(html);
  assert.equal(m.recursos.scripts.length, 0, "un script comentado no es un recurso");
  assert.ok(m.body, "el body sigue en el manifiesto");
});

test("integridad: el manifiesto distingue recursos verificables de no controlados (AUD-013 H10)", () => {
  // Registrar la URL de un script externo no acredita que el contenido siga
  // siendo el firmado. El manifiesto tiene que decir si el documento es
  // verificable o depende de recursos externos sin SRI.
  const con = `<html><head><meta name="livewebdoc-data-sha256" content="x"></head><body>
    <script src="https://cdn.ejemplo/app.js" integrity="sha384-abc" crossorigin="anonymous"></script>
  </body></html>`;
  const sin = `<html><head><meta name="livewebdoc-data-sha256" content="x"></head><body>
    <script src="https://cdn.ejemplo/app.js"></script>
    <link rel="stylesheet" href="https://cdn.ejemplo/a.css">
  </body></html>`;
  const mCon = I.manifiestoDeDocumento(con);
  const mSin = I.manifiestoDeDocumento(sin);
  assert.equal(mCon.politica.verificables, true, "con SRI en todo, es verificable");
  assert.equal(mSin.politica.verificables, false, "sin SRI, no es verificable");
  assert.deepEqual(mSin.politica.sinIntegridad.scripts, ["https://cdn.ejemplo/app.js"],
    "señala el script sin SRI");
  assert.deepEqual(mSin.politica.sinIntegridad.hojas, ["https://cdn.ejemplo/a.css"],
    "señala la hoja sin SRI");
});

test("integridad: los atributos de carga y SRI quedan huellados (AUD-013 H10)", () => {
  const base = `<html><head><meta name="livewebdoc-data-sha256" content="x"></head><body>
    <script src="https://cdn.ejemplo/app.js" integrity="sha384-abc"></script>
  </body></html>`;
  const casos = {
    "cambiar el SRI": base.replace('integrity="sha384-abc"', 'integrity="sha384-otro"'),
    "quitar el SRI": base.replace(' integrity="sha384-abc"', ""),
    "cambiar crossorigin": base.replace("></script>", ' crossorigin="anonymous"></script>'),
    "cambiar referrerpolicy": base.replace("></script>", ' referrerpolicy="no-referrer"></script>'),
    "cambiar async": base.replace("></script>", " async></script>")
  };
  const m = I.manifiestoDeDocumento(base);
  for (const [que, html] of Object.entries(casos)) {
    assert.notDeepEqual(I.manifiestoDeDocumento(html).recursos, m.recursos,
      "el manifiesto no detectó: " + que);
  }
});

test("integridad: sriDe/sriCoincide calculan el resumen del cuerpo (AUD-013 H10)", () => {
  const cuerpo = Buffer.from("console.log('hola')");
  const sri = I.sriDe(cuerpo);
  assert.ok(/^sha384-/.test(sri), "es un SRI sha384");
  assert.ok(I.sriCoincide(sri, cuerpo), "el SRI coincide con su cuerpo");
  assert.ok(!I.sriCoincide(sri, Buffer.from("otro cuerpo")), "no coincide con otro cuerpo");
  assert.ok(!I.sriCoincide("sha384-abc", cuerpo), "un SRI arbitrario no valida");
  assert.ok(I.sriCoincide(I.sriDe(cuerpo, "sha256"), cuerpo), "admite sha256");
});

test("integridad: `<base>` y los preloads quedan cubiertos (AUD-014 H15)", () => {
  // `<base>` cambia la resolución de todas las URL relativas sin tocar el body:
  // si no se huella, el manifiesto verifica bien mientras el documento navega a
  // otro sitio.
  const base = `<html><head><meta name="livewebdoc-data-sha256" content="x"></head><body>hola</body></html>`;
  const con = base.replace("<head>", '<head><base href="https://docs.ejemplo/">');
  const m = I.manifiestoDeDocumento(base);
  assert.equal(m.recursos.bases.length, 0, "sin <base> no hay base que registrar");
  assert.notDeepEqual(I.manifiestoDeDocumento(con).recursos, m.recursos,
    "insertar <base> no cambió el manifiesto");
  assert.equal(I.manifiestoDeDocumento(con).recursos.bases.length, 1);

  const cambiada = con.replace('href="https://docs.ejemplo/"', 'href="https://otro.ejemplo/"');
  assert.notDeepEqual(I.manifiestoDeDocumento(cambiada).recursos, I.manifiestoDeDocumento(con).recursos,
    "cambiar la URL de <base> no cambió el manifiesto");

  // preload / modulepreload también son carga externa.
  const pre = base.replace("<head>",
    '<head><link rel="preload" href="https://cdn.ejemplo/fuente.woff2" as="font">');
  const mPre = I.manifiestoDeDocumento(pre);
  assert.equal(mPre.recursos.preloads.length, 1, "registra el preload");
  assert.notDeepEqual(mPre.recursos, m.recursos, "el preload no quedó huellado");
});

test("integridad: el SRI de un preload se registra y clasifica (AUD-015 H15)", () => {
  // `politicaDeRecursos()` lee `p.integrity`; si el preload no lo incorporaba,
  // un preload CON SRI se clasificaba como no verificable.
  const base = `<html><head><meta name="livewebdoc-data-sha256" content="x"></head><body></body></html>`;
  const con = base.replace("<head>",
    '<head><link rel="preload" href="https://cdn.ejemplo/a.js" as="script" integrity="sha384-abc">');
  const sin = base.replace("<head>",
    '<head><link rel="preload" href="https://cdn.ejemplo/a.js" as="script">');
  assert.equal(I.manifiestoDeDocumento(con).politica.verificables, true,
    "un preload con SRI es verificable");
  assert.equal(I.manifiestoDeDocumento(sin).politica.verificables, false,
    "un preload sin SRI no es verificable");
  assert.deepEqual(I.manifiestoDeDocumento(con).politica.sinIntegridad.preloads, [],
    "el preload con SRI no aparece como sin integridad");

  // Cambiar o quitar el SRI rompe el manifiesto.
  const m = I.manifiestoDeDocumento(con);
  assert.notDeepEqual(I.manifiestoDeDocumento(con.replace('integrity="sha384-abc"', "")).recursos, m.recursos,
    "quitar el SRI del preload no cambió el manifiesto");
  assert.notDeepEqual(I.manifiestoDeDocumento(con.replace('sha384-abc', "sha384-otro")).recursos, m.recursos,
    "cambiar el SRI del preload no cambió el manifiesto");
  assert.notDeepEqual(I.manifiestoDeDocumento(con.replace('integrity="sha384-abc">', 'integrity="sha384-abc" referrerpolicy="no-referrer">')).recursos, m.recursos,
    "cambiar referrerpolicy no cambió el manifiesto");
});
