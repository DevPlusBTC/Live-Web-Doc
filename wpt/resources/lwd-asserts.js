/* Aserción auxiliar de la suite LiveWebDoc (no es parte del harness).
 *
 * WPT no incluye una comparación profunda genérica: `assert_array_equals` y
 * `assert_object_equals` comparan cada elemento con `===`, y las vistas de
 * LiveWebDoc devuelven arrays de objetos. Este archivo define
 * `window.assert_deep_equals` apoyándose en el `assert_true` del propio
 * `testharness.js`, de modo que los fallos se registran como cualquier otra
 * aserción de WPT.
 *
 * En un checkout de WPT el contenido se inlinea al principio de cada
 * `.window.js` (el *wrapper* que genera WPT sólo carga `testharness.js` y el
 * archivo de prueba) o se sirve como fichero de apoyo desde `resources/`. El
 * `runner-upstream.html` local lo carga tal cual para comprobar la
 * portabilidad de la suite.
 *
 * @author LiveWebDoc
 * @license MIT
 */
(function () {
  "use strict";

  function igualdadProfunda(a, b) {
    if (a === b) return true;
    if (typeof a !== typeof b) return false;
    if (a === null || b === null) return false;
    if (typeof a !== "object") return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    var i, clavesA, clavesB;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (i = 0; i < a.length; i++) {
        if (!igualdadProfunda(a[i], b[i])) return false;
      }
      return true;
    }
    clavesA = Object.keys(a).sort();
    clavesB = Object.keys(b).sort();
    if (clavesA.length !== clavesB.length) return false;
    for (i = 0; i < clavesA.length; i++) {
      if (clavesA[i] !== clavesB[i]) return false;
      if (!igualdadProfunda(a[clavesA[i]], b[clavesB[i]])) return false;
    }
    return true;
  }

  function formato(valor) {
    try { return JSON.stringify(valor); } catch (e) { return String(valor); }
  }

  window.assert_deep_equals = function (actual, expected, descripcion) {
    if (igualdadProfunda(actual, expected)) return;
    window.assert_true(false,
      (descripcion ? descripcion + ": " : "") +
      "se esperaba " + formato(expected) + " pero se obtuvo " + formato(actual));
  };
})();
