/* Conformidad del códec columnar v2 (spec-v0.md §11).
 *
 * Los vectores son fijas doradas: un implementador debe decodificarlos al mismo
 * valor aunque no use el mismo codificador. Se generaron una vez con la
 * implementación de referencia y quedan congelados aquí.
 *
 * En WPT real estos tests irían bajo /livewebdoc/ y cargarían la
 * implementación bajo prueba; en local `tools/run-wpt.js` sirve src/.
 */
"use strict";

var V = {
  "plain-int": "H4sIAAAAAAAAA/MJdzFyZmJkYGBgZEhmBlOMDGVMDExcDAwMv////w8ARrNmzSEAAAA=",
  "dict-str": "H4sIAAAAAAAAA/MJdzFyZmJkYGBgZEgWAVOMDMUsIAEWME7MSUtkYUhKLUlkZUhPzM1NZGVISc0pSWRgZGJGxwAvmjYETQAAAA==",
  "delta-int": "H4sIAAAAAAAAA/MJdzFyZmJkYGBgZEgWAVOMDGVMTAwMDCcY+TABAHXA06cwAAAA",
  "rle-bool": "H4sIAAAAAAAAA/MJdzFyZmJkYGBgZEiWAFOMDEmMzAwMDBwgHjMDMzIGAIsaO1EvAAAA",
  "float-plain": "H4sIAAAAAAAAA/MJdzFyZmJkYGBgZEhmBlOMDGkgBhj8sIfQF/YHvH907YmUtwsAB14Q7DEAAAA=",
  "json-mix": "H4sIAAAAAAAAA/MJdzFyZmJkYGBgZEhmAVOMDFmsDCzsDAwM1UqJSlaGtawMDAzRhjpGsSCGUklFiRIA75+cjTYAAAA=",
  "all-null": "H4sIAAAAAAAAA/MJdzFyZmJkYGBgZEhmAlOMDGVMDMwA6jRQQBkAAAA="
};

var ESPERADO = {
  "plain-int": [10, null, -5],
  "dict-str": ["alfa", "beta", "gamma", "delta", "alfa", "beta", "gamma", "delta",
               "alfa", "beta", "gamma", "delta", "alfa", "beta", "gamma", "delta",
               "alfa", "beta", "gamma", "delta"],
  "delta-int": [100, 107, 114, 121, 128, 135, 142, 149, 156, 163,
                170, 177, 184, 191, 198, 205, 212, 219, 226, 233],
  "rle-bool": [true, true, true, false, false, false, true, true, true,
               false, false, false, true, true, true, false, false, false,
               true, true, true, false, false, false],
  "float-plain": [1.5, -0.25, 1e21],
  "json-mix": [{ a: 1 }, [1, 2], null, "txt"],
  "all-null": [null, null]
};

function valores(decodificado, coleccion, campo) {
  return decodificado[coleccion].map(function (f) { return f[campo]; });
}

Object.keys(V).forEach(function (nombre) {
  var campo = { "rle-bool": "b", "dict-str": "s", "json-mix": "j", "float-plain": "f" }[nombre] || "v";
  promise_test(function () {
    return window.LWDCodec.unpack(V[nombre], { gzip: true }).then(function (datos) {
      assert_deep_equals(valores(datos, "c", campo), ESPERADO[nombre],
        nombre + ": el vector dorado debe decodificarse al mismo valor");
    });
  }, "codec: vector dorado " + nombre + " (gzip)");
});

promise_test(function () {
  return window.LWDCodec.pack({ c: [{ v: 10 }, { v: null }, { v: -5 }] }, { gzip: false })
    .then(function (b64) {
      assert_equals(b64.indexOf("H4sI") === 0, false, "sin gzip no lleva la cabecera de gzip");
      return window.LWDCodec.unpack(b64, { gzip: false });
    })
    .then(function (d) {
      assert_deep_equals(valores(d, "c", "v"), ESPERADO["plain-int"],
        "sin gzip: sólo base64 y columna");
    });
}, "codec: forma sin gzip");

/* --- rechazos: un implementador debe fallar con error claro, no silencio --- */

function bytes(arr) {
  return new Uint8Array(arr);
}
function u16(n) { return [n & 0xff, (n >> 8) & 0xff]; }
function u32(n) { return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff]; }
function ascii(s) {
  var out = [];
  for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff);
  return out;
}
function u16str(s) { return u16(s.length).concat(ascii(s)); }

promise_test(function () {
  var b = bytes(ascii("XXXXX").concat([2], u32(0)));
  return promise_rejects_exactly(window.LWDCodec.unpack(btoa(String.fromCharCode.apply(null, b)), { gzip: false }),
    Error, "codec: cabecera desconocida rechazada");
}, "codec: cabecera desconocida");

promise_test(function () {
  var b = bytes(ascii("LWD2C").concat([9], u32(0)));
  return promise_rejects_exactly(window.LWDCodec.unpack(btoa(String.fromCharCode.apply(null, b)), { gzip: false }),
    Error, "codec: versión mayor rechazada");
}, "codec: versión de códec mayor rechazada");

promise_test(function () {
  // colección "c", 1 fila, 1 columna "v" tipo string, codificación 9 (inexistente)
  var b = bytes(ascii("LWD2C").concat([2], u32(1))
    .concat(u16str("c"), u32(1), u16(1))
    .concat(u16str("v"), [4], [9], [0]));
  return promise_rejects_exactly(window.LWDCodec.unpack(btoa(String.fromCharCode.apply(null, b)), { gzip: false }),
    Error, "codec: codificación desconocida rechazada");
}, "codec: codificación desconocida rechazada");

promise_test(function () {
  // dict con 1 entrada pero índice 5
  var b = bytes(ascii("LWD2C").concat([2], u32(1))
    .concat(u16str("c"), u32(1), u16(1))
    .concat(u16str("v"), [4], [1], [0])
    .concat(u32(1), u16str("a"), [5]));
  return promise_rejects_exactly(window.LWDCodec.unpack(btoa(String.fromCharCode.apply(null, b)), { gzip: false }),
    Error, "codec: índice de diccionario fuera de rango rechazado");
}, "codec: índice de diccionario fuera de rango");

promise_test(function () {
  // rle con 0 tramos para 1 fila no nula
  var b = bytes(ascii("LWD2C").concat([2], u32(1))
    .concat(u16str("c"), u32(1), u16(1))
    .concat(u16str("b"), [1], [3], [0], u32(0)));
  return promise_rejects_exactly(window.LWDCodec.unpack(btoa(String.fromCharCode.apply(null, b)), { gzip: false }),
    Error, "codec: rle truncado rechazado");
}, "codec: rle truncado rechazado");

promise_test(function () {
  // dictionary sobre un tipo que no es string
  var b = bytes(ascii("LWD2C").concat([2], u32(1))
    .concat(u16str("c"), u32(1), u16(1))
    .concat(u16str("v"), [2], [1], [0], u32(1), u16str("a"), [0]));
  return promise_rejects_exactly(window.LWDCodec.unpack(btoa(String.fromCharCode.apply(null, b)), { gzip: false }),
    Error, "codec: dictionary sobre entero rechazado");
}, "codec: dictionary sobre un tipo que no es string");

/* --- ida y vuelta (coherencia interna del codificador) --- */

promise_test(function () {
  var datos = {};
  for (var i = 0; i < 40; i++) {
    datos["f" + i] = { id: i, s: "valor-" + (i % 3), b: i % 2 === 0, f: i / 8, n: i % 5 === 0 ? null : i };
  }
  var schema = { collections: { c: { fields: { id: "integer", s: "string", b: "boolean", f: "number" } } } };
  return window.LWDCodec.pack({ c: Object.keys(datos).map(function (k) { return datos[k]; }) }, { gzip: true, schema: schema })
    .then(function (b64) { return window.LWDCodec.unpack(b64, { gzip: true }); })
    .then(function (dec) {
      assert_equals(dec.c.length, 40, "roundtrip: 40 filas");
      assert_equals(dec.c[7].s, "valor-1", "roundtrip: dictionary de textos");
      assert_equals(dec.c[9].b, false, "roundtrip: booleanos");
      assert_equals(dec.c[8].n, 8, "roundtrip: valores conservados");
      assert_equals(dec.c[10].n, null, "roundtrip: el nulo del múltiplo de 5");
      assert_equals(dec.c[8].f, 1, "roundtrip: float64");
    });
}, "codec: ida y vuelta con las cuatro codificaciones");
