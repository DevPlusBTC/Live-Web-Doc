/* Corpus diferencial: el contrato del harness, caso por caso.
 *
 * Este archivo no es una suite de conformidad de LiveWebDoc: es la prueba de
 * que el **shim local** (`wpt/local-harness/testharness.js`) y el **harness real
 * de WPT** (`resources/testharness.js`) se comportan igual en los casos que
 * importan. `tools/wpt-diferencial.js` lo ejecuta con los dos y exige el mismo
 * veredicto en cada prueba y el mismo `status` de harness.
 *
 * Cada caso está deliberadamente en un extremo: acierta o falla, pero siempre
 * de la misma manera en los dos harnesses. Si el shim se ablanda o se endurece
 * respecto de WPT, este archivo lo delata.
 *
 * @author LiveWebDoc
 * @license MIT
 */

/* --- 1. `same_value`: NaN y -0 --- */

test(function () {
  assert_equals(NaN, NaN, "NaN es igual a NaN");
}, "same_value: NaN == NaN");

test(function () {
  assert_equals(0, -0, "+0 y -0 son el mismo valor");
}, "same_value: 0 == -0 (debe fallar)");

test(function () {
  assert_not_equals(NaN, NaN, "NaN no es distinto de NaN");
}, "same_value: NaN != NaN (debe fallar)");

test(function () {
  assert_array_equals([NaN, 1], [NaN, 1], "NaN en un array");
}, "same_value: array con NaN");

test(function () {
  assert_array_equals([0], [-0], "array con -0");
}, "same_value: array con -0 (debe fallar)");

/* --- 2. `assert_throws_js`: clase exacta y subtipo de Error --- */

test(function () {
  assert_throws_js(Error, function () { throw new Error("x"); }, "un Error");
}, "throws_js: Error exacto");

test(function () {
  assert_throws_js(Error, function () { throw new TypeError("x"); }, "un TypeError no es un Error");
}, "throws_js: TypeError no es Error (debe fallar)");

test(function () {
  function NoEsError() {}
  assert_throws_js(NoEsError, function () { throw new Error("x"); }, "constructor que no es Error");
}, "throws_js: constructor no subtipo de Error (debe fallar)");

test(function () {
  function MiError() {}
  MiError.prototype = Object.create(Error.prototype);
  MiError.prototype.constructor = MiError;
  assert_throws_js(MiError, function () { throw new MiError(); }, "subtipo artesanal");
}, "throws_js: subtipo artesanal, sin Error en la cadena (debe fallar)");

/* --- 3. `assert_throws_exactly`: identidad, no clase --- */

test(function () {
  var e = new Error("el mismo");
  assert_throws_exactly(e, function () { throw e; }, "la misma instancia");
}, "throws_exactly: la misma instancia");

test(function () {
  assert_throws_exactly(new Error("a"), function () { throw new Error("b"); }, "instancias distintas");
}, "throws_exactly: instancias distintas (debe fallar)");

/* --- 4. `promise_rejects_*`: firma y clase --- */

promise_test(function (t) {
  return promise_rejects_js(t, Error, Promise.reject(new Error("x")), "rechaza con Error");
}, "rejects_js: rechaza con la clase esperada");

promise_test(function (t) {
  return promise_rejects_js(t, Error, Promise.reject(new TypeError("x")), "rechaza con otra clase");
}, "rejects_js: rechaza con otra clase (debe fallar)");

promise_test(function (t) {
  return promise_rejects_js(t, Error, Promise.resolve(1), "no rechaza");
}, "rejects_js: no rechaza (debe fallar)");

promise_test(function (t) {
  var e = new Error("idéntico");
  return promise_rejects_exactly(t, e, Promise.reject(e), "la misma instancia");
}, "rejects_exactly: la misma instancia");

promise_test(function (t) {
  return promise_rejects_exactly(t, new Error("a"), Promise.reject(new Error("a")), "instancias distintas");
}, "rejects_exactly: instancias distintas (debe fallar)");

/* --- 5. Forma de los tests --- */

promise_test(function () {
  return Promise.resolve();
}, "promise_test: con thenable");

promise_test(function () {
  assert_true(true, "sin thenable");
}, "promise_test: sin thenable (debe fallar)");

test(function () {
  return 42;
}, "test: que devuelve un valor (harness ERROR)");

test(function () {
  return Promise.resolve();
}, "test: que devuelve una promesa (harness ERROR)");

test(function () {
  assert_true(true, "test síncrono correcto");
}, "test: síncrono correcto");

/* --- 6. Aserciones de uso general --- */

test(function () {
  assert_true(false, "falso");
}, "assert_true: falso (debe fallar)");

test(function () {
  assert_deep_equals({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }, "igualdad profunda");
}, "assert_deep_equals: iguales");

test(function () {
  assert_deep_equals({ a: [1] }, { a: [2] }, "igualdad profunda");
}, "assert_deep_equals: distintos (debe fallar)");
