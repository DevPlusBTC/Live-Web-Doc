# LiveWebDoc · web-platform-tests

Suite de conformidad del formato y del runtime, redactada al estilo de
[web-platform-tests](https://web-platform-tests.org) (WPT): `*.window.js`,
`test()`/`promise_test()`, `assert_*` y un harness local.

Es el **criterio 2 de la carta WICG** (`docs/wicg-charter.md`): una propuesta que
se presenta a un Community Group lleva tests de conformidad, y el formato de WPT
es el que los grupos de trabajo ya conocen.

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
node tools/run-wpt.js              # Chromium, harness local
node tools/run-wpt.js --firefox
node tools/run-wpt.js --webkit
node tools/run-wpt.js --test=codec # un solo archivo
node tools/run-wpt.js --upstream   # harness **real** de WPT
node tools/run-wpt.js --upstream --test=codec --webkit
LWD_WPT_DEBUG=1 node tools/run-wpt.js --upstream
```

El runner sirve la raíz del repositorio sobre HTTP (los módulos, `fetch` y
`crypto.subtle` lo exigen), prepara un contexto de ejecución por archivo y
recoge los resultados. Antepone las rutas de bibliotecas locales cuando Firefox
o WebKit las necesitan.

Hay dos modos:

- **shim local** (por defecto): `wpt/local-harness/testharness.js` reimplmenta
  el API de `testharness.js` y publica `__WPT_RESULTS__`. Sirve para correr la
  suite sin infraestructura de WPT.
- **`--upstream`**: carga `wpt/upstream/testharness.js`, que es **el archivo
  real de WPT** (`resources/testharness.js` del repositorio `w3c/web-platform-tests`).
  Es la prueba de portabilidad: los `*.window.js` corren sin modificación sobre
  el harness que usan los grupos de trabajo. Requiere `wpt/runner-upstream.html`.

Resultado verificado (2026-12-12): **99 pruebas, 0 fallos** con el harness real
de WPT en Chromium 159, Firefox 159 y WebKit 2.48, con el `status` de harness
en 0 (OK) y ~20 ms por archivo.

## Procedencia del harness

`upstream/testharness.js` es el archivo `resources/testharness.js` del
repositorio [`w3c/web-platform-tests`](https://github.com/web-platform-tests/wpt),
descargado tal cual (sin modificaciones) para poder ejecutar la suite sobre el
harness que usan los grupos de trabajo. Su licencia es **BSD-3-Clause** (W3C
software license); por eso `wpt/upstream/` queda **fuera de la cobertura MIT**
del resto del repositorio (ver [`docs/licencias.md`](../docs/licencias.md)). La
prueba de que no se ha modificado es su huella SHA-256:

```
7a108d7cfa98ac413ddb38f82fd509fb2037dfcc25ccf466567520cbb6bdf1fa  testharness.js
```

Para regenerarlo: `curl -fsSL https://raw.githubusercontent.com/web-platform-tests/wpt/master/resources/testharness.js -o wpt/upstream/testharness.js`.

## Estructura

```
wpt/
  runner.html                 contexto de ejecución con el shim local
  runner-upstream.html        contexto de ejecución con el harness real
  upstream/
    testharness.js            harness real de WPT (resources/testharness.js)
    testharnessreport.js      stub de integración del vendor
  resources/
    lwd-asserts.js            assert_deep_equals (WPT no trae comparación profunda)
  local-harness/
    testharness.js            shim del API de testharness.js
    testharnessreport.js      publica __WPT_RESULTS__ y el resumen
  tests/*.window.js           las pruebas
```

## Detalles del modo upstream

Cargar el harness real tiene tres requisitos que el shim local no exigía y que
merece la pena conocer:

1. **Carga síncrona en `<head>`.** `testharness.js` registra su callback de
   `all_loaded` en el evento `load` del documento. Si se evalúa con `fetch` o
   `import` después de `load`, el listener llega tarde, `all_loaded` nunca se
   activa y la suite se cierra por el tiempo de espera global (10 s) con
   `status` 2 (TIMEOUT) en vez de por `all_done()`. Por eso se carga con un
   `<script src>` clásico y bloqueante.
2. **`setup({ explicit_done: true })` + `done()`.** Con el harness cargado
   antes de `load`, el primer test síncrono ya encuentra `all_loaded` a `true` y
   el harness cierra la suite tras él. `explicit_done` deja el cierre en
   manos del runner, que llama a `done()` cuando el módulo ya se ejecutó.
3. **Aserciones con la firma de WPT.** `assert_throws_js` exige un subtipo real
   de `Error` (recorre la cadena de prototipos en busca del constructor
   `Error`) y `promise_rejects_*` recibe el objeto `test` como primer
   argumento. `assert_deep_equals` no existe en WPT; lo aporta
   `resources/lwd-asserts.js`.

El runner cuenta el `status` del harness además de los resultados de los tests:
un TIMEOUT con todos los tests en PASS es un fallo, no un OK.

## Relación con WPT real

Estos archivos siguen la convención de nombres (`.window.js`) y el API público
de `testharness.js`, de modo que pueden servirse desde un checkout de
`web-platform-tests` bajo `/livewebdoc/`. Lo que **no** es portable tal cual es
el harness local: WPT ya proporciona `/resources/testharness.js` y
`/resources/testharnessreport.js`, así que en un checkout real sólo haría falta
copiar `tests/` (y, si se quiere comparación profunda, `resources/lwd-asserts.js`)
y ajustar las rutas de carga del runtime.

Los vectores de `tests/codec.window.js` son la parte con valor portable
directo: son fijas doradas de bytes, así que cualquier implementación que
pretenda conformidad con el códec v2 puede decodificarlos sin depender de el
codificador de referencia.
