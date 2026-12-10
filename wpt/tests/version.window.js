/* Conformidad del versionado (spec §2.2). */
"use strict";

test(function () {
  assert_equals(window.LiveWebDocCore.VERSION, "0.2", "la versión del runtime es 0.2");
  assert_equals(window.LiveWebDocCore.LiveWebDoc.VERSION, "0.2", "VERSION es estática");
}, "version: la versión del runtime");

test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({ version: "0.2", data: { c: [{ id: 1 }] } });
  assert_equals(d.version, "0.2", "un documento 0.2 se lee");
  var d1 = new window.LiveWebDocCore.LiveWebDoc({ version: "0.1", data: { c: [{ id: 1 }] } });
  assert_equals(d1.version, "0.1", "compatibilidad hacia atrás: un 0.1 se lee");
}, "version: 0.2 y 0.1");

test(function () {
  assert_throws_js(Error, function () {
    new window.LiveWebDocCore.LiveWebDoc({ version: "0.3", data: {} });
  }, "un documento con versión mayor se rechaza");
}, "version: rechazo de versión mayor");

test(function () {
  assert_throws_js(Error, function () {
    new window.LiveWebDocCore.LiveWebDoc({ version: "1.0.0", data: {} });
  }, "1.0.0 también se rechaza");
}, "version: rechazo de 1.0.0");

test(function () {
  assert_equals(window.LWDCodec.VERSION, 2, "la versión de códec es 2");
  assert_equals(window.LWDCodec.MAGIC, "LWD2C", "la cabecera del códec");
}, "version: códec 2");
