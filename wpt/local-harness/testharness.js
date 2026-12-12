/* Shim local del API de `testharness.js` de web-platform-tests.
 *
 * Sólo existe para poder ejecutar la suite fuera de WPT (con
 * `tools/run-wpt.js`). En WPT real el servidor sirve su propio
 * `/resources/testharness.js` y este archivo no se usa.
 *
 * Implementa el subconjunto que usa esta suite: `test`, `promise_test`,
 * `async_test`, `promise_rejects_*`, `assert_*`, `assert_throws_*`,
 * `add_cleanup`, `step_func`, `step_func_done`.
 *
 * Se carga como **módulo** (`import`) porque los `*.window.js` también son
 * módulos y, en un módulo, una función global no es visible para ellos. El
 * harness publica el API en `window` y, además, en el espacio de nombres del
 * módulo (`globalThis`), que es donde los `*.window.js` lo encuentran.
 */
(function () {
  "use strict";

  var tests = [];
  var results = [];
  var indice = 0;
  var terminado = false;

  function registro(estado, nombre, mensaje, pila) {
    results.push({ estado: estado, nombre: nombre, mensaje: mensaje, pila: pila || "" });
  }

  function AssertionError(msg) {
    var e = new Error(msg);
    e.name = "AssertionError";
    return e;
  }

  function formato(v) {
    if (v === undefined) return "undefined";
    if (v === null) return "null";
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }

  function deepEq(a, b) {
    if (a === b) return true;
    if (typeof a === "number" && typeof b === "number") {
      if (isNaN(a) && isNaN(b)) return true;
      return a === b;
    }
    if (a === null || b === null || a === undefined || b === undefined) return false;
    if (typeof a !== typeof b) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) if (!deepEq(a[i], b[i])) return false;
      return true;
    }
    if (typeof a === "object") {
      var ka = Object.keys(a), kb = Object.keys(b);
      if (ka.length !== kb.length) return false;
      for (var j = 0; j < ka.length; j++) {
        if (!Object.prototype.hasOwnProperty.call(b, ka[j])) return false;
        if (!deepEq(a[ka[j]], b[ka[j]])) return false;
      }
      return true;
    }
    return false;
  }

  var asserts = {
    assert_true: function (actual, msg) {
      if (actual !== true) throw AssertionError((msg ? msg + ": " : "") + "esperaba true, obtuvo " + formato(actual));
    },
    assert_false: function (actual, msg) {
      if (actual !== false) throw AssertionError((msg ? msg + ": " : "") + "esperaba false, obtuvo " + formato(actual));
    },
    assert_equals: function (actual, expected, msg) {
      if (actual !== expected) {
        throw AssertionError((msg ? msg + ": " : "") + "esperaba " + formato(expected) + ", obtuvo " + formato(actual));
      }
    },
    assert_not_equals: function (actual, expected, msg) {
      if (actual === expected) throw AssertionError((msg ? msg + ": " : "") + "no debía ser " + formato(expected));
    },
    assert_deep_equals: function (actual, expected, msg) {
      if (!deepEq(actual, expected)) {
        throw AssertionError((msg ? msg + ": " : "") + "esperaba " + formato(expected) + ", obtuvo " + formato(actual));
      }
    },
    assert_array_equals: function (actual, expected, msg) {
      if (!Array.isArray(actual)) throw AssertionError((msg ? msg + ": " : "") + "no es un array");
      if (actual.length !== expected.length) {
        throw AssertionError((msg ? msg + ": " : "") + "longitud " + actual.length + " ≠ " + expected.length);
      }
      for (var i = 0; i < actual.length; i++) {
        if (actual[i] !== expected[i]) {
          throw AssertionError((msg ? msg + ": " : "") + "elemento " + i + ": " + formato(actual[i]) + " ≠ " + formato(expected[i]));
        }
      }
    },
    assert_in_array: function (actual, array, msg) {
      if (array.indexOf(actual) === -1) throw AssertionError((msg ? msg + ": " : "") + formato(actual) + " no está en " + formato(array));
    },
    assert_own_property: function (object, property, msg) {
      if (!object || !Object.prototype.hasOwnProperty.call(object, property)) {
        throw AssertionError((msg ? msg + ": " : "") + "falta la propiedad '" + property + "'");
      }
    },
    assert_not_own_property: function (object, property, msg) {
      if (object && Object.prototype.hasOwnProperty.call(object, property)) {
        throw AssertionError((msg ? msg + ": " : "") + "no debía tener '" + property + "'");
      }
    },
    assert_null: function (actual, msg) {
      if (actual !== null) throw AssertionError((msg ? msg + ": " : "") + "esperaba null, obtuvo " + formato(actual));
    },
    assert_not_null: function (actual, msg) {
      if (actual === null) throw AssertionError((msg ? msg + ": " : "") + "no debía ser null");
    },
    assert_undefined: function (actual, msg) {
      if (actual !== undefined) throw AssertionError((msg ? msg + ": " : "") + "esperaba undefined, obtuvo " + formato(actual));
    },
    assert_not_undefined: function (actual, msg) {
      if (actual === undefined) throw AssertionError((msg ? msg + ": " : "") + "no debía ser undefined");
    },
    assert_regexp_match: function (actual, expected, msg) {
      if (!expected.test(actual)) throw AssertionError((msg ? msg + ": " : "") + formato(actual) + " no casa con " + expected);
    },
    assert_class_string: function (object, expected, msg) {
      if (Object.prototype.toString.call(object) !== expected) {
        throw AssertionError((msg ? msg + ": " : "") + "clase " + Object.prototype.toString.call(object) + " ≠ " + expected);
      }
    },
    assert_object_equals: function (actual, expected, msg) {
      if (!deepEq(actual, expected)) {
        throw AssertionError((msg ? msg + ": " : "") + "objetos distintos: " + formato(actual) + " vs " + formato(expected));
      }
    },
    assert_less_than: function (actual, expected, msg) {
      if (!(actual < expected)) throw AssertionError((msg ? msg + ": " : "") + actual + " no es < " + expected);
    },
    assert_greater_than: function (actual, expected, msg) {
      if (!(actual > expected)) throw AssertionError((msg ? msg + ": " : "") + actual + " no es > " + expected);
    },
    assert_less_than_equal: function (actual, expected, msg) {
      if (!(actual <= expected)) throw AssertionError((msg ? msg + ": " : "") + actual + " no es <= " + expected);
    },
    assert_greater_than_equal: function (actual, expected, msg) {
      if (!(actual >= expected)) throw AssertionError((msg ? msg + ": " : "") + actual + " no es >= " + expected);
    }
  };

  function assert_throws(constructor, fn, msg) {
    var lanzado = null;
    try { fn(); } catch (e) { lanzado = e; }
    if (!lanzado) throw AssertionError((msg ? msg + ": " : "") + "no lanzó");
    if (!(lanzado instanceof constructor)) {
      throw AssertionError((msg ? msg + ": " : "") + "lanzó " + (lanzado && lanzado.name) + ", no " + (constructor && constructor.name));
    }
  }

  function contexto(nombre) {
    var limpiezas = [];
    var ctx = {
      add_cleanup: function (fn) { limpiezas.push(fn); },
      step_func: function (fn, this_arg) {
        var self = this;
        return function () {
          var args = arguments;
          return new Promise(function (resolve, reject) {
            try { resolve(fn.apply(this_arg || self, args)); }
            catch (e) { reject(e); }
          });
        };
      },
      step_func_done: function (fn, this_arg) {
        var self = this;
        return function () {
          var args = arguments;
          return new Promise(function (resolve, reject) {
            var hecho = false;
            self.done = function () { if (!hecho) { hecho = true; resolve(); } };
            try { fn.apply(this_arg || self, args); }
            catch (e) { hecho = true; reject(e); }
          });
        };
      }
    };
    ctx.__limpiezas = limpiezas;
    return ctx;
  }

  function ejecutar(testcase) {
    var ctx = contexto(testcase.nombre);
    var promesa;
    if (testcase.tipo === "test" || testcase.tipo === "promise") {
      promesa = Promise.resolve().then(function () { return testcase.fn.call(ctx); });
    } else {
      promesa = new Promise(function (resolve, reject) {
        var hecho = false;
        ctx.done = function () { if (!hecho) { hecho = true; resolve(); } };
        ctx.add_cleanup(function () { if (!hecho) { hecho = true; reject(Error("async_test no llamó a done()")); } });
        Promise.resolve().then(function () { return testcase.fn.call(ctx); }).catch(reject);
      });
    }
    return promesa.then(function () {
      return Promise.all(ctx.__limpiezas.map(function (fn) { return fn(); }));
    });
  }

  /** Lanza la cola. Lo llama `testharnessreport.js` tras cargar el módulo. */
  function run() {
    if (terminado) return Promise.resolve(window.__WPT_PROMESA__);
    terminado = true;
    window.__WPT_PROMESA__ = Promise.resolve().then(function siguiente() {
      if (indice >= tests.length) {
        window.__WPT_RESULTS__ = results;
        window.__WPT_DONE__ = true;
        return results;
      }
      var t = tests[indice++];
      return ejecutar(t).then(function () {
        registro("ok", t.nombre, "", "");
        return siguiente();
      }, function (e) {
        registro("error", t.nombre, (e && e.message) || String(e), (e && e.stack) || "");
        return siguiente();
      });
    }).catch(function (e) {
      registro("error", "harness", String(e), (e && e.stack) || "");
      window.__WPT_RESULTS__ = results;
      window.__WPT_DONE__ = true;
      return results;
    });
    return window.__WPT_PROMESA__;
  }

  var api = {
    test: function (fn, nombre, props) {
      tests.push({ fn: fn, nombre: nombre || fn.name || "(sin nombre)", tipo: "test" });
    },
    promise_test: function (fn, nombre) {
      tests.push({ fn: fn, nombre: nombre || fn.name || "(sin nombre)", tipo: "promise" });
    },
    async_test: function (fn, nombre) {
      tests.push({ fn: fn, nombre: nombre || fn.name || "(sin nombre)", tipo: "async" });
    },
    /* Firma de WPT: `promise_rejects_js(test, ctor, promise, nombre)`. El
     * primer argumento es el objeto de test; el shim lo ignora y sólo usa la
     * promesa, el constructor esperado y el mensaje. */
    promise_rejects_js: function (test, ctor, p, nombre) {
      return Promise.resolve(p).then(function () {
        throw AssertionError((nombre ? nombre + ": " : "") + "la promesa no rechazó");
      }, function (e) {
        if (e instanceof ctor) return;
        var detalle = e instanceof Error
          ? (e.name + (e.message ? ": " + e.message : ""))
          : String(e);
        throw AssertionError((nombre ? nombre + ": " : "") + "rechazó con " +
          detalle + ", no " + (ctor && ctor.name));
      });
    },
    promise_rejects_exactly: null,
    promise_rejects_dom: function (p, code, nombre) {
      return Promise.resolve(p).then(function () {
        throw AssertionError((nombre ? nombre + ": " : "") + "la promesa no rechazó");
      }, function (e) {
        asserts.assert_equals(e.code, code, nombre);
      });
    },
    assert_throws_js: function (ctor, fn, msg) { assert_throws(ctor, fn, msg); },
    assert_throws_exactly: null,
    assert_throws_dom: function (code, fn, msg) {
      var e = null;
      try { fn(); } catch (x) { e = x; }
      if (!e) throw AssertionError((msg || "") + ": no lanzó");
      asserts.assert_equals(e.code, code, msg);
    },
    assert_equals_real: asserts.assert_equals,
    add_cleanup: function (fn) { /* en WPT se registra en el contexto actual */ },
    run: run,
    asserts: asserts
  };
  api.assert_throws_exactly = api.assert_throws_js;
  Object.keys(asserts).forEach(function (k) { api[k] = asserts[k]; });
  /* `promise_rejects_exactly` NO es lo mismo que `promise_rejects_js`: WPT lo
   * distingue por firma. `promise_rejects_js(p, ctor, msg)`; `promise_rejects_exactly(p, ctor, msg)`
   * también, pero el nombre `exactly` debe reconocerse para que los tests que
   * lo usan resuelvan el correcto. */
  /* `promise_rejects_exactly(p, ctor, msg)` comprueba la *clase exacta* del
   * error, no sólo que sea una instancia. WPT lo usa para errores que no se
   * cruzan entre realms. */
  api.promise_rejects_exactly = function (p, ctor, nombre) {
    return Promise.resolve(p).then(function () {
      throw AssertionError((nombre ? nombre + ": " : "") + "la promesa no rechazó");
    }, function (e) {
      var nombreE = (e && e.constructor) ? e.constructor.name : String(e);
      if (nombreE !== (ctor && ctor.name)) {
        throw AssertionError((nombre ? nombre + ": " : "") + "rechazó con " + nombreE +
          ", no " + (ctor && ctor.name));
      }
    });
  };
  /* Publicación: en `window` y en `globalThis` (los módulos resuelven las
   * funciones contra el objeto global, no contra `window`, en este contexto). */
  Object.keys(api).forEach(function (k) {
    window[k] = api[k];
    globalThis[k] = api[k];
  });
  window.__WPT_QUEUE__ = Promise.resolve();
  window.__WPT_HARNESS_RUN__ = run;
  window.__WPT_HARNESS__ = api;
})();
