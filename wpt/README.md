# LiveWebDoc · web-platform-tests

Suite de conformidad del formato y del runtime, redactada al estilo de
[web-platform-tests](https://web-platform-tests.org) (WPT): `*.window.js`,
`test()`/`promise_test()`, `assert_*`.

Es el **criterio 2 de la carta WICG** (`docs/wicg-charter.md`): una propuesta que
se presenta a un Community Group lleva tests de conformidad, y el formato de WPT
es el que los grupos de trabajo ya conocen.

## Dos harnesses, una sola verdad

La suite corre sobre **dos** harnesses, y la diferencia entre ellos es la razón
de existir de este diseño:

| | `wpt/local-harness/` | `wpt/upstream/` (descargado) |
|---|---|---|
| Qué es | Shim propio (MIT) | `resources/testharness.js` de WPT, tal cual (BSD-3-Clause) |
| Tamaño | 309 → ~420 líneas, 13–18 KB | 5.209 líneas, 198 KB |
| Para qué | Ejecutar la suite sin red, en ~20 ms por archivo | El árbitro: demuestra que la suite es portable |
| Cuándo | A diario, en local | En CI (`npm run wpt:upstream:all`) |

El shim **es estricto a propósito**. Un shim permisivo deja pasar tests que el
harness real rechaza: la primera versión de este shim reportó «99/0» con 44
fallos reales, y más tarde ocultó las seis incompatibilidades que sólo salieron
al ejecutar la suite contra `resources/testharness.js`. Las reglas que aplica el
shim son las de WPT, reescritas:

1. `test(fn)` no puede devolver un valor → error de **harness** (el test puede
   aprobar, pero el `status` del harness es ERROR y el runner lo cuenta).
2. `promise_test(fn)` debe devolver un thenable → si no, falla el test.
3. `assert_throws_js` exige que el constructor sea un subtipo real de `Error`
   (recorriendo la cadena de prototipos en busca del constructor `Error`) y que
   el rechazo sea de esa clase exacta.
4. `assert_equals`/`assert_not_equals`/`assert_array_equals` usan `same_value`:
   `NaN == NaN` y `-0 != +0`.
5. `promise_rejects_*` con la firma de WPT `(test, ctor, promise, msg)`.
6. Timeout de harness de 10 s (como `harness_timeout.normal` de WPT).

### El harness real no se versiona

`wpt/upstream/` está en `.gitignore`: es código de W3C, no nuestro. Se descarga
bajo demanda y se **verifica por huella SHA-256**:

```bash
node tools/wpt-harness.js --fetch   # descarga y verifica
node tools/wpt-harness.js           # sólo verifica
```

```
7a108d7cfa98ac413ddb38f82fd509fb2037dfcc25ccf466567520cbb6bdf1fa  testharness.js
```

Si WPT publica una versión nueva, la descarga deja de coincidir con la huella y
el fallo es explícito. `tools/run-wpt.js --upstream` descarga el harness solo,
así que correr la suite contra WPT no requiere ningún paso manual. Por eso el
paquete npm no contiene código de terceros.

### El diferencial: la prueba de que el shim no miente

Un shim, por muy estricto que sea, es un **proxy**. Si sólo corre contra él,
«portable a WPT» vuelve a ser infalsable. Por eso `wpt/diferencial/` es un
corpus de casos en los extremos (aciertos y fallos deliberados) y
`tools/wpt-diferencial.js` lo ejecuta con los **dos** harnesses y exige el mismo
veredicto en cada prueba y el mismo `status` de harness:

```bash
npm run wpt:diferencial          # o --firefox / --webkit
```

```
=== diferencial shim ↔ harness real de WPT · chromium ===

  casos comparados: 25 (wpt/diferencial)
  shim:  24 pruebas, 14 fallos
  WPT:   24 pruebas, 14 fallos

  acuerdo: el shim y el harness real de WPT dictan lo mismo.
```

Si el shim se ablanda o se endurece respecto de WPT, este paso lo delata con los
casos exactos que difieren.

## Qué cubre

| Archivo | Contenido |
|---|---|
| `tests/version.window.js` | Versionado del runtime y del códec (spec §2.2) |
| `tests/codec.window.js` | Vectores dorados congelados de las cuatro codificaciones, rechazos y roundtrip |
| `tests/document.window.js` | Bloques `<lwd-schema>`/`<lwd-data>`/`<lwd-view>`, meta y payload autocontenido |
| `tests/query.window.js` | Operadores, nulidad, `orderBy`, `offset`/`limit`, `select`, `distinct` |
| `tests/aggregate.window.js` | Agregados, `groupBy` y la forma de objeto de `query` |
| `tests/views.window.js` | Vistas declarativas, encadenadas y linaje |
| `tests/governance.window.js` | `required`, `types`, `unique`, `maxRows`, `readOnly`, `immutable`, `retention`, `noExport`, evento `policy` |
| `tests/provenance.window.js` | Procedencia y su propagación al linaje |
| `tests/crdt.window.js` | Estampas LWW, convergencia, tumbas, revivificación, idempotencia |
| `tests/stream.window.js` | Suscripción, fuente viva, `sync` entre pestañas |
| `tests/transport.window.js` | Bus inyectado, anti-eco y convergencia |
| `tests/export.window.js` | `export`/`snapshot`/`serialize`, CSV y roundtrip |
| `tests/api.window.js` | Superficie del núcleo, notificaciones y lotes |

## Ejecución

```bash
node tools/run-wpt.js              # Chromium, shim local
node tools/run-wpt.js --firefox
node tools/run-wpt.js --webkit
node tools/run-wpt.js --test=codec # un solo archivo
node tools/run-wpt.js --upstream   # harness **real** de WPT
npm run wpt:upstream:all           # el real, en los tres motores
npm run wpt:diferencial            # shim ↔ WPT, en Chromium
npm run wpt:diferencial:all        # shim ↔ WPT, en los tres motores
LWD_WPT_DEBUG=1 node tools/run-wpt.js --upstream
```

`--json` imprime el resultado en JSON (lo usa el comparador diferencial).
`--dir=<ruta>` elige el directorio de pruebas (por defecto `wpt/tests`).

El runner sirve la raíz del repositorio sobre HTTP (los módulos, `fetch` y
`crypto.subtle` lo exigen), prepara un contexto de ejecución por archivo y
recoge los resultados. Antepone las rutas de bibliotecas locales cuando Firefox
o WebKit las necesitan.

## Resultado verificado

**2026-12-12.** `99 pruebas, 0 fallos` con **los dos harnesses** y en Chromium
159, Firefox 159 y WebKit 2.48 (9 combinaciones), con el `status` de harness en
0 y ~20 ms por archivo. El diferencial shim ↔ WPT acuerda en los 25 casos en los
tres motores.

La suite se ejecutó **externamente**, contra el harness que sirve el propio
repositorio `w3c/web-platform-tests`, no contra una copia conveniente: el
descargador fija la huella del archivo y la CI la verifica en cada ejecución.

## Estructura

```
wpt/
  runner.html                 contexto de ejecución con el shim local
  runner-upstream.html        contexto de ejecución con el harness real
  local-harness/
    testharness.js            shim estricto del API de testharness.js (MIT)
    testharnessreport.js      publica __WPT_RESULTS__ y el estado del harness
  resources/
    lwd-asserts.js            assert_deep_equals (WPT no trae comparación profunda)
  diferencial/
    api.window.js             corpus: el contrato del harness caso por caso
  tests/*.window.js           las pruebas de conformidad
  upstream/                   (gitignored) harness real descargado
```

## Relación con WPT real

Estos archivos siguen la convención de nombres (`.window.js`) y el API público
de `testharness.js`, de modo que pueden servirse desde un checkout de
`web-platform-tests` bajo `/livewebdoc/`. Lo que **no** es portable tal cual es
el harness local: WPT ya proporciona `/resources/testharness.js`, así que en un
checkout real sólo haría falta copiar `tests/` (y, si se quiere comparación
profunda, `resources/lwd-asserts.js`) y ajustar las rutas de carga del runtime.

Los vectores de `tests/codec.window.js` son la parte con valor portable
directo: son fijas doradas de bytes, así que cualquier implementación que
pretenda conformidad con el códec v2 puede decodificarlos sin depender del
codificador de referencia.
