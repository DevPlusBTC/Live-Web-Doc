/* Guardián del contador de fallos del runner de web-platform-tests.
 *
 * Antecedente: `tools/run-wpt.js` contaba los fallos con
 * `filter(x => !x.estado)`. Como `estado` vale `"ok"`/`"error"`, `!"error"` es
 * `false`, así que el conteo **siempre** era 0 y la suite reportó «99/0 ×3»
 * durante todo el desarrollo mientras tenía 44 fallos reales.
 *
 * Este test falla si el conteo vuelve a ser ciego, y además comprueba el
 * extremo que lo destapó: un `"error"` debe contar como fallo.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { contarFallos } = require("../tools/run-wpt.js");

test("wpt-runner: contarFallos cuenta los errores y sólo los errores", () => {
  assert.equal(contarFallos([]), 0, "sin resultados no hay fallos");
  assert.equal(contarFallos([{ estado: "ok" }]), 0, "un ok no es fallo");
  assert.equal(
    contarFallos([{ estado: "ok" }, { estado: "ok" }]),
    0,
    "dos ok no son fallos"
  );
  assert.equal(contarFallos([{ estado: "error" }]), 1, "un error es un fallo");
  assert.equal(
    contarFallos([{ estado: "ok" }, { estado: "error" }, { estado: "ok" }]),
    1,
    "el fallo se cuenta entre los aciertos"
  );
  assert.equal(
    contarFallos([{ estado: "error" }, { estado: "error" }]),
    2,
    "dos errores son dos fallos"
  );
});

test("wpt-runner: un fallo real no puede pasar desapercibido", () => {
  // La forma exacta que rompió el conteo anterior: `!x.estado` con estado
  // `"error"`. Si alguien vuelve a escribir esa expresión, este assert lo
  // detecta de inmediato.
  const resultados = [{ estado: "ok" }, { estado: "error" }];
  const conteoViejo = resultados.filter((x) => !x.estado).length;
  assert.equal(conteoViejo, 0, "el conteo viejo era ciego (por eso existía el bug)");
  assert.equal(contarFallos(resultados), 1, "el conteo actual lo detecta");
  assert.notEqual(contarFallos(resultados), conteoViejo, "no puede converger con el conteo ciego");
});

test("wpt-runner: los resultados con otros estados también son fallos", () => {
  // Cualquier cosa que no sea "ok" debe contar: un `undefined` por un módulo
  // que no cargó no puede declararse en verde.
  assert.equal(contarFallos([{ estado: undefined }]), 1, "estado ausente = fallo");
  assert.equal(contarFallos([{ estado: "timeout" }]), 1, "timeout = fallo");
  assert.equal(contarFallos([{ estado: "" }]), 1, "estado vacío = fallo");
});
