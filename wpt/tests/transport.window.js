/* Conformidad del transporte sin servidor (spec §13.1): bus inyectado. */
"use strict";

function busCompartido() {
  var oyentes = [];
  return {
    send: function (m) { oyentes.forEach(function (fn) { fn(m); }); },
    onMessage: function (fn) { oyentes.push(fn); }
  };
}

promise_test(function () {
  var bus = busCompartido();
  var a = new window.LiveWebDocCore.LiveWebDoc({ nodeId: "a", meta: { policies: { c: { crdt: true } } }, data: { c: [{ id: 1 }] } });
  var b = new window.LiveWebDocCore.LiveWebDoc({ nodeId: "b", meta: { policies: { c: { crdt: true } } }, data: { c: [{ id: 1 }] } });
  var ha = window.LWDTransport.busHub(a, { send: bus.send, onMessage: bus.onMessage });
  var hb = window.LWDTransport.busHub(b, { send: bus.send, onMessage: bus.onMessage });
  assert_equals(ha.soportado, true, "busHub.soportado");
  a.insert("c", { id: 2 });
  return new Promise(function (res) { setTimeout(res, 300); }).then(function () {
    assert_equals(b.rowCount(), 2, "la inserción cruza por el bus");
    assert_true(hb.mensajes >= 1, "el receptor contó mensajes");
    assert_true(ha.envios >= 1, "el emisor contó envíos");
    ha.stop(); hb.stop();
  });
}, "transport: busHub cruza dos réplicas");

promise_test(function () {
  var bus = busCompartido();
  var d = new window.LiveWebDocCore.LiveWebDoc({ nodeId: "yo", meta: { policies: { c: { crdt: true } } }, data: { c: [{ id: 1 }] } });
  var t = window.LWDTransport.busHub(d, { send: bus.send, onMessage: bus.onMessage });
  var entrantes = 0;
  d.onCollectionChange(function () { entrantes++; });
  d.insert("c", { id: 2 });
  return new Promise(function (res) { setTimeout(res, 400); }).then(function () {
    assert_equals(entrantes, 1, "una sola notificación: el eco del bus se filtra");
    t.stop();
  });
}, "transport: busHub no genera eco infinito");

promise_test(function () {
  var bus = busCompartido();
  var a = new window.LiveWebDocCore.LiveWebDoc({ nodeId: "a", meta: { policies: { c: { crdt: true } } }, data: { c: [{ id: 1 }] } });
  var b = new window.LiveWebDocCore.LiveWebDoc({ nodeId: "b", meta: { policies: { c: { crdt: true } } }, data: { c: [{ id: 1 }] } });
  var ha = window.LWDTransport.busHub(a, { send: bus.send, onMessage: bus.onMessage });
  var hb = window.LWDTransport.busHub(b, { send: bus.send, onMessage: bus.onMessage });
  a.insert("c", { id: 2 });
  b.insert("c", { id: 3 });
  var antes = 0;
  return new Promise(function (res) { setTimeout(res, 600); }).then(function () {
    assert_equals(a.rowCount(), 3, "A converge");
    assert_equals(b.rowCount(), 3, "B converge");
    antes = ha.envios + hb.envios;
    return new Promise(function (r) { setTimeout(r, 600); });
  }).then(function () {
    var despues = ha.envios + hb.envios;
    assert_true(despues - antes <= 2, "los envíos se estabilizan al converger (" + (despues - antes) + ")");
    ha.stop(); hb.stop();
  });
}, "transport: los envíos se estabilizan");

test(function () {
  assert_equals(typeof window.LWDTransport.busHub, "function", "busHub");
  assert_equals(typeof window.LWDTransport.httpHub, "function", "httpHub");
  assert_equals(typeof window.LWDTransport.fileHub, "function", "fileHub");
  assert_throws_js(Error, function () { window.LWDTransport.busHub({}, {}); }, "busHub exige send");
}, "transport: superficie y contrato");

// `promise_test` y no `test`: WPT marca como error de harness un `test()` al
// que su función devuelve una promesa ("passed a function to `test` that
// returned a value"), cosa que el shim local no exigía.
promise_test(function () {
  var bus = busCompartido();
  var d = new window.LiveWebDocCore.LiveWebDoc({ nodeId: "a", meta: { policies: { c: { crdt: true } } }, data: { c: [{ id: 1 }] } });
  var t = window.LWDTransport.busHub(d, { send: bus.send, onMessage: bus.onMessage });
  var yo = 0;
  bus.onMessage(function (m) { if (m.nodeId === "a") yo++; });
  d.insert("c", { id: 2 });
  return new Promise(function (res) { setTimeout(res, 200); }).then(function () {
    assert_true(yo >= 1, "el bus recibe los mensajes del nodo");
    t.stop();
  });
}, "transport: los mensajes llevan nodeId");
