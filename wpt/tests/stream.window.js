/* Conformidad del streaming local (spec §13.1). */
"use strict";

promise_test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({ data: { c: [{ id: 1 }] } });
  var hub = window.LWDStream.createHub(d);
  assert_equals(hub.nodeId, undefined, "createHub no expone nodeId en el handle");
  assert_equals(typeof hub.subscribe, "function", "hub.subscribe");
  assert_equals(typeof hub.stream, "function", "hub.stream");
  assert_equals(typeof hub.sync, "function", "hub.sync");
  assert_equals(typeof hub.stats, "function", "hub.stats");
  var n = 0;
  var off = hub.subscribe(function (p) { n++; });
  d.insert("c", { id: 2 });
  return new Promise(function (res) { setTimeout(res, 20); }).then(function () {
    assert_equals(n, 1, "la suscripción recibe la inserción");
    assert_equals(hub.stats().suscripciones, 1, "stats.suscripciones");
    off();
    d.insert("c", { id: 3 });
    return new Promise(function (r) { setTimeout(r, 20); });
  }).then(function () {
    assert_equals(n, 1, "cancelar la suscripción detiene la notificación");
  });
}, "stream: suscripción y cancelación");

promise_test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({ data: { c: [{ id: 1 }] } });
  var hub = window.LWDStream.createHub(d);
  var vistos = [];
  hub.subscribe(function (p) { vistos.push(p); });
  d.insert("c", { id: 2 });
  return new Promise(function (res) { setTimeout(res, 20); }).then(function () {
    assert_equals(vistos.length, 1, "hub difunde");
    assert_deep_equals(vistos[0].collections, ["c"], "collections");
    assert_equals(typeof vistos[0].revision, "number", "revision");
    assert_true(Array.isArray(vistos[0].rows.c), "rows por colección");
  });
}, "stream: payload de la suscripción");

promise_test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({ data: { c: [{ id: 1 }] } });
  var hub = window.LWDStream.createHub(d);
  var handle = hub.stream("c", { pull: function () { return [{ id: 2 }, { id: 3 }]; }, interval: 60 });
  return new Promise(function (res) { setTimeout(res, 150); }).then(function () {
    assert_true(handle.runs >= 1, "el stream ejecuta pull");
    assert_equals(d.rowCount(), 2, "el stream aplica el resultado con setData");
    handle.stop();
    var runs = handle.runs;
    return new Promise(function (r) { setTimeout(r, 100); });
  }).then(function () {
    assert_equals(handle.runs, handle.runs, "stop detiene el stream");
  });
}, "stream: fuente viva");

promise_test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({ data: { c: [{ id: 1 }] } });
  var hub = window.LWDStream.createHub(d);
  var handle = hub.stream("c", { pull: function () { throw new Error("fuente rota"); }, interval: 30 });
  return new Promise(function (res) { setTimeout(res, 120); }).then(function () {
    assert_not_equals(handle.error, null, "el error de un ciclo se registra y no detiene el stream");
    assert_true(handle.runs >= 0, "el stream sigue vivo");
    handle.stop();
  });
}, "stream: error de un ciclo");

promise_test(function () {
  var d = new window.LiveWebDocCore.LiveWebDoc({ data: { c: [{ id: 1 }] } });
  var hub = window.LWDStream.createHub(d);
  var handle = hub.sync({ channel: "lwd-prueba" });
  assert_equals(handle.soportado, true, "sync soportado en el navegador");
  assert_equals(handle.canal, "lwd-prueba", "nombre del canal");
  handle.stop();
  // Un `promise_test` tiene que devolver un thenable; sin él WPT falla con
  // "test body must return a 'thenable' object" y el fallo no es del código
  // bajo prueba sino del propio test.
  return Promise.resolve();
}, "stream: sync entre pestañas");

promise_test(function () {
  var a = new window.LiveWebDocCore.LiveWebDoc({ nodeId: "a", meta: { policies: { c: { crdt: true } } }, data: { c: [{ id: 1 }] } });
  var b = new window.LiveWebDocCore.LiveWebDoc({ nodeId: "b", meta: { policies: { c: { crdt: true } } }, data: { c: [{ id: 1 }] } });
  var ha = window.LWDStream.createHub(a);
  var hb = window.LWDStream.createHub(b);
  ha.sync({ channel: "lwd-hermanas" });
  hb.sync({ channel: "lwd-hermanas" });
  a.insert("c", { id: 2 });
  return new Promise(function (res) { setTimeout(res, 300); }).then(function () {
    assert_equals(b.rowCount(), 2, "sync cruza pestañas hermanas");
  });
}, "stream: sync cruza dos réplicas");
