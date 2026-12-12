/* Shim local del API de `testharness.js` de web-platform-tests.
 *
 * Sólo existe para poder ejecutar la suite fuera de WPT (con
 * `tools/run-wpt.js`), sin red ni infraestructura de WPT.
 *
 * **Es estricto a propósito.** Un shim permisivo deja pasar tests que el
 * harness real rechaza: la versión original de este archivo reportó «99/0»
 * con 44 fallos reales y ocultó las seis incompatibilidades que sólo salieron
 * al ejecutar la suite contra `resources/testharness.js`. Las reglas aplicadas
 * aquí son las del harness real, reescritas:
 *
 *   1. `test(fn)` no puede devolver un valor → error de **harness** (el test
 *      puede aprobar, pero el estado del harness es ERROR).
 *   2. `promise_test(fn)` debe devolver un thenable → si no, falla el test.
 *   3. `assert_throws_js` exige que el constructor sea un subtipo real de
 *      `Error` (recorriendo la cadena de prototipos) y que el rechazo sea de
 *      esa clase exacta.
 *   4. `assert_equals`/`assert_not_equals`/`assert_array_equals` usan
 *      `same_value`: `NaN == NaN` y `-0 != +0`.
 *   5. `promise_rejects_*` con la firma de WPT `(test, ctor, promise, msg)`.
 *   6. Timeout de harness de 10 s (como `harness_timeout.normal` de WPT).
 *
 * `tools/wpt-diferencial.js` ejecuta un corpus de casos contra este shim y
 * contra el harness real y exige el mismo veredicto: es lo que demuestra que el
 * shim es un proxy válido y no una segunda fuente de verdad.
 *
 * Se carga como **módulo** (`import`) porque los `*.window.js` también son
 * módulos y, en un módulo, una función global no es visible para ellos. El
 * harness publica el API en `window` y, además, en `globalThis`.
 *
 * @author LiveWebDoc
 * @license MIT
 */
(function () {
  "use strict";

  var tests = [];
  var results = [];
  var indice = 0;
  var terminado = false;
  var detenido = false;

  /* Estado del harness: 0 = OK, 1 = ERROR, 2 = TIMEOUT, 3 = PRECONDITION_FAILED
   * (la misma numeración que `TestsStatus` de WPT). */
  var TIEMPO_HARNESS = 10000; /* ms, `harness_timeout.normal` */
  var estadoHarness = { status: 0, message: "" };

  /* Como WPT: el último error de harness gana (por eso el mensaje que se
   * reporta es el del último test que devolvió un valor). */
  function errorHarness(mensaje) {
    estadoHarness.status = 1;
    estadoHarness.message = mensaje;
  }
  function timeoutHarness(mensaje) {
    if (estadoHarness.status === 0) estadoHarness.message = mensaje;
    estadoHarness.status = 2;
  }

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
    if (typeof v === "number" && isNaN(v)) return "NaN";
    if (typeof v === "number" && Object.is(v, -0)) return "-0";
    if (v instanceof Error) return v.name + (v.message ? ": " + v.message : "");
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }

  /* Igual que `same_value` de WPT: NaN es igual a NaN, y +0 y -0 son distintos. */
  function same_value(x, y) {
    if (y !== y) return x !== x;
    if (x === 0 && y === 0) return 1 / x === 1 / y;
    return x === y;
  }

  /* WPT comprueba que el constructor sea un subtipo de `Error` recorriendo la
   * cadena de prototipos en busca del constructor `Error`. Un
   * `function MiError() {}` con `MiError.prototype = Object.create(Error.prototype)`
   * **no** lo pasa, porque `Error` nunca aparece en la cadena. */
  function esSubtipoDeError(ctor) {
    var obj = ctor;
    while (obj) {
      if (typeof obj === "function" && obj.name === "Error") return true;
      obj = Object.getPrototypeOf(obj);
    }
    return false;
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
      if (!same_value(actual, expected)) {
        throw AssertionError((msg ? msg + ": " : "") + "esperaba " + formato(expected) + ", obtuvo " + formato(actual));
      }
    },
    assert_not_equals: function (actual, expected, msg) {
      if (same_value(actual, expected)) throw AssertionError((msg ? msg + ": " : "") + "no debía ser " + formato(expected));
    },
    assert_deep_equals: function (actual, expected, msg) {
      if (!deepEq(actual, expected)) {
        throw AssertionError((msg ? msg + ": " : "") + "esperaba " + formato(expected) + ", obtuvo " + formato(actual));
      }
    },
    assert_array_equals: function (actual, expected, msg) {
      var prefijo = msg ? msg + ": " : "";
      if (!Array.isArray(actual)) throw AssertionError(prefijo + "no es un array");
      if (actual.length !== expected.length) {
        throw AssertionError(prefijo + "longitud " + actual.length + " ≠ " + expected.length);
      }
      for (var i = 0; i < actual.length; i++) {
        if (!same_value(actual[i], expected[i])) {
          throw AssertionError(prefijo + "elemento " + i + ": " + formato(actual[i]) + " ≠ " + formato(expected[i]));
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

  /* `assert_throws_js(constructor, func, description)`: igual que WPT. */
  function assert_throws_js(ctor, fn, msg) {
    var lanzado;
    var lanzó = false;
    try { fn(); } catch (e) { lanzado = e; lanzó = true; }
    var prefijo = msg ? msg + ": " : "";
    if (!lanzó) throw AssertionError(prefijo + "no lanzó");
    if (typeof lanzado !== "object") {
      throw AssertionError(prefijo + "lanzó " + formato(lanzado) + " con tipo " + typeof lanzado + ", no un objeto");
    }
    if (lanzado === null) throw AssertionError(prefijo + "lanzó null, no un objeto");
    if (typeof ctor !== "function") throw AssertionError(prefijo + formato(ctor) + " no es un constructor");
    if (!esSubtipoDeError(ctor)) throw AssertionError(prefijo + (ctor && ctor.name) + " no es un subtipo de Error");
    if (!(lanzado.constructor === ctor && lanzado.name === ctor.name)) {
      throw AssertionError(prefijo + "lanzó " + (lanzado.constructor && lanzado.constructor.name) +
        " (" + lanzado.name + ") y se esperaba " + (ctor && ctor.name));
    }
  }

  /* `assert_throws_exactly(exception, func, description)`: compara por identidad. */
  function assert_throws_exactly(excepcion, fn, msg) {
    var lanzado;
    var lanzó = false;
    try { fn(); } catch (e) { lanzado = e; lanzó = true; }
    var prefijo = msg ? msg + ": " : "";
    if (!lanzó) throw AssertionError(prefijo + "no lanzó");
    if (!same_value(lanzado, excepcion)) {
      throw AssertionError(prefijo + "lanzó " + formato(lanzado) + " y se esperaba " + formato(excepcion));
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
    window.__WPT_PROMESA__ = new Promise(function (resolver) {
      var temporizador = setTimeout(function () {
        detenido = true;
        timeoutHarness("la suite no terminó en " + (TIEMPO_HARNESS / 1000) + " s");
        registro("error", "harness", estadoHarness.message, "");
        window.__WPT_RESULTS__ = results;
        window.__WPT_DONE__ = true;
        resolver(results);
      }, TIEMPO_HARNESS);
      function terminar() {
        clearTimeout(temporizador);
        window.__WPT_RESULTS__ = results;
        window.__WPT_DONE__ = true;
        resolver(results);
      }
      Promise.resolve().then(function siguiente() {
        if (detenido) return;
        if (indice >= tests.length) { terminar(); return; }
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
        terminar();
      });
    });
    return window.__WPT_PROMESA__;
  }

  var api = {
    /* Regla 1: un `test()` que devuelve un valor es un error de *harness*,
     * como en WPT. El test puede aprobar, pero el estado del harness es ERROR
     * y el runner lo cuenta como fallo. */
    test: function (fn, nombre) {
      var nombreReal = nombre || fn.name || "(sin nombre)";
      tests.push({
        fn: function () {
          var valor = fn.apply(this, arguments);
          if (valor !== undefined) {
            errorHarness('Test named "' + nombreReal +
              '" passed a function to `test` that returned a value.');
          }
          return valor;
        },
        nombre: nombreReal,
        tipo: "test"
      });
    },
    /* Regla 2: el cuerpo de un `promise_test` tiene que devolver un thenable. */
    promise_test: function (fn, nombre) {
      var nombreReal = nombre || fn.name || "(sin nombre)";
      tests.push({
        fn: function () {
          var valor = fn.apply(this, arguments);
          if (!valor || typeof valor.then !== "function") {
            throw AssertionError("promise_test: test body must return a 'thenable' object (received " +
              formato(valor) + ")");
          }
          return valor;
        },
        nombre: nombreReal,
        tipo: "promise"
      });
    },
    async_test: function (fn, nombre) {
      tests.push({ fn: fn, nombre: nombre || fn.name || "(sin nombre)", tipo: "async" });
    },
    /* Regla 5: firma de WPT. `promise_rejects_js` delega en `assert_throws_js`
     * igual que hace el harness real. */
    promise_rejects_js: function (test, ctor, p, nombre) {
      return Promise.resolve(p).then(function () {
        throw AssertionError((nombre ? nombre + ": " : "") + "la promesa no rechazó");
      }, function (e) {
        assert_throws_js(ctor, function () { throw e; }, nombre);
      });
    },
    promise_rejects_exactly: function (test, excepcion, p, nombre) {
      return Promise.resolve(p).then(function () {
        throw AssertionError((nombre ? nombre + ": " : "") + "la promesa no rechazó");
      }, function (e) {
        if (!same_value(e, excepcion)) {
          throw AssertionError((nombre ? nombre + ": " : "") + "rechazó con " + formato(e) +
            " y se esperaba " + formato(excepcion));
        }
      });
    },
    promise_rejects_dom: function (test, tipo, p, nombre) {
      return Promise.resolve(p).then(function () {
        throw AssertionError((nombre ? nombre + ": " : "") + "la promesa no rechazó");
      }, function (e) {
        if (!same_value(e.code, tipo)) {
          throw AssertionError((nombre ? nombre + ": " : "") + "rechazó con el código " +
            formato(e.code) + " y se esperaba " + formato(tipo));
        }
      });
    },
    assert_throws_js: assert_throws_js,
    assert_throws_exactly: assert_throws_exactly,
    assert_throws_dom: function (tipo, fn, msg) {
      var e = null;
      try { fn(); } catch (x) { e = x; }
      var prefijo = msg ? msg + ": " : "";
      if (!e) throw AssertionError(prefijo + "no lanzó");
      if (!same_value(e.code, tipo)) {
        throw AssertionError(prefijo + "lanzó el código " + formato(e.code) + " y se esperaba " + formato(tipo));
      }
    },
    assert_equals_real: asserts.assert_equals,
    add_cleanup: function (fn) { /* en WPT se registra en el contexto actual */ },
    run: run,
    asserts: asserts
  };
  Object.keys(asserts).forEach(function (k) { api[k] = asserts[k]; });
  /* Publicación: en `window` y en `globalThis` (los módulos resuelven las
   * funciones contra el objeto global, no contra `window`, en este contexto). */
  Object.keys(api).forEach(function (k) {
    window[k] = api[k];
    globalThis[k] = api[k];
  });
  window.__WPT_QUEUE__ = Promise.resolve();
  window.__WPT_HARNESS_RUN__ = run;
  window.__WPT_HARNESS__ = api;
  /* Estado del harness, público para que el informe lo publique y el runner lo
   * cuente como fallo cuando no sea 0. */
  window.__WPT_STATUS__ = estadoHarness;
})();
