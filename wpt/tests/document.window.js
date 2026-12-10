/* Conformidad del documento `.lwd` (spec §2 y §11): bloques, meta y payload.
 *
 * Usa DOMParser, igual que haría el runtime del navegador, y un vector dorado
 * del códec. Es la prueba de que el formato es autocontenido y de que los datos
 * no viajan como texto en el HTML.
 */
"use strict";

var PAYLOAD_DOS_COLUMNAS = "H4sIAAAAAAAAA/MJdzFyZmJkYGBgZEhmZmBgYGJgYshMYQLxQRwGBmawXBkTAxMXAwPD7////wMAbs1oFzQAAAA=";

function documentoHtml() {
  var schema = { collections: { c: { key: "id", fields: { id: "number", v: "integer" } } } };
  var vista = { from: "c", select: ["id", "v"] };
  return "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\">" +
    "<meta name=\"livewebdoc\" content=\"0.2\"><title>prueba</title></head><body>" +
    "<h1>prueba</h1>" +
    "<lwd-schema>" + JSON.stringify(schema) + "</lwd-schema>" +
    "<lwd-data format=\"columnar\" encoding=\"gzip\">" + PAYLOAD_DOS_COLUMNAS + "</lwd-data>" +
    "<lwd-view name=\"filas\">" + JSON.stringify(vista) + "</lwd-view>" +
    "</body></html>";
}

function parsear(html) {
  var dom = new DOMParser().parseFromString(html, "text/html");
  var meta = dom.querySelector("meta[name=livewebdoc]");
  var schemaEl = dom.querySelector("lwd-schema");
  var dataEl = dom.querySelector("lwd-data");
  var vistaEl = dom.querySelector("lwd-view");
  return {
    version: meta ? meta.getAttribute("content") : null,
    schema: JSON.parse(schemaEl.textContent),
    formato: dataEl.getAttribute("format"),
    encoding: dataEl.getAttribute("encoding"),
    payload: dataEl.textContent.trim(),
    vistaNombre: vistaEl.getAttribute("name"),
    vista: JSON.parse(vistaEl.textContent)
  };
}

promise_test(function () {
  var p = parsear(documentoHtml());
  assert_equals(p.version, "0.2", "meta name=livewebdoc");
  assert_equals(p.schema.collections.c.key, "id", "bloque lwd-schema");
  assert_equals(p.formato, "columnar", "format columnar");
  assert_equals(p.encoding, "gzip", "encoding gzip");
  assert_equals(p.vistaNombre, "filas", "bloque lwd-view con name");
  assert_deep_equals(p.vista.select, ["id", "v"], "definición de la vista");
  return window.LWDCodec.unpack(p.payload, { gzip: true }).then(function (datos) {
    assert_deep_equals(datos.c.map(function (f) { return f.v; }), [10, null, -5], "payload decodificado");
  });
}, "document: bloques, meta y decodificación del payload");

test(function () {
  var html = documentoHtml();
  assert_true(html.indexOf("H4sIAAAAAAAA") !== -1, "el payload está embebido en base64");
  assert_equals(html.indexOf("\"v\":10\""), -1, "los datos no viajan como texto");
  assert_equals(/10,\s*null,\s*-5/.test(html), false, "la secuencia de valores no aparece en el HTML");
}, "document: los datos no están hardcodeados en el HTML");

promise_test(function () {
  var p = parsear(documentoHtml());
  var d = new window.LiveWebDocCore.LiveWebDoc({
    version: p.version,
    schema: p.schema,
    views: [{ name: p.vistaNombre, from: p.vista.from, select: p.vista.select }]
  });
  return window.LWDCodec.unpack(p.payload, { gzip: true }).then(function (datos) {
    d.data = datos;
    var r = d.view("filas");
    assert_deep_equals(r.rows, [{ id: 1, v: 10 }, { id: 2, v: null }, { id: 3, v: -5 }],
      "la vista del documento decodificado");
  });
}, "document: vista sobre el payload decodificado");

promise_test(function () {
  var C = window.LWDCodec;
  return C.pack({ c: [{ id: 1, v: 1 }] }, { gzip: true }).then(function (b64) {
    assert_equals(typeof b64, "string", "pack devuelve base64");
    return C.unpack(b64, { gzip: true });
  }).then(function (datos) {
    assert_deep_equals(datos.c.map(function (f) { return f.id; }), [1], "pack/unpack con gzip");
    return C.pack({ c: [{ id: 1, v: 1 }] }, { gzip: false });
  }).then(function (b64plano) {
    assert_equals(b64plano.indexOf("H4sI") === 0, false, "sin gzip no lleva la cabecera de gzip");
  });
}, "document: pack y unpack");
