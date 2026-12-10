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
node tools/run-wpt.js              # Chromium
node tools/run-wpt.js --firefox
node tools/run-wpt.js --webkit
node tools/run-wpt.js --test=codec # un solo archivo
```

El runner sirve la raíz del repositorio sobre HTTP (los módulos, `fetch` y
`crypto.subtle` lo exigen), carga `wpt/local-harness/testharness.js` en cada
contexto, importa el `*.window.js` pedido y recoge `__WPT_RESULTS__`.
Antepone las rutas de bibliotecas propias del sandbox cuando Firefox o WebKit
las necesitan.

Resultado verificado (2026-12-08): **99 pruebas, 0 fallos** en Chromium 159,
Firefox 159 y WebKit 2.48.

## Estructura

```
wpt/
  runner.html               contexto de ejecución (un archivo a la vez)
  local-harness/
    testharness.js          shim del API de testharness.js
    testharnessreport.js    publica __WPT_RESULTS__ y el resumen
  tests/*.window.js         las pruebas
```

## Relación con WPT real

Estos archivos siguen la convención de nombres (`.window.js`) y el API público
de `testharness.js`, de modo que pueden servirse desde un checkout de
`web-platform-tests` bajo `/livewebdoc/`. Lo que **no** es portable tal cual es
el harness local: WPT ya proporciona `/resources/testharness.js` y
`/resources/testharnessreport.js`, así que en un checkout real sólo haría falta
copiar `tests/` y ajustar las rutas de carga del runtime. El shim local es la
pieza que permite ejecutar la suite sin infraestructura de WPT.

Los vectores de `tests/codec.window.js` son la parte con valor portable
directo: son fijas doradas de bytes, así que cualquier implementación que
pretenda conformidad con el códec v2 puede decodificarlos sin depender de el
codificador de referencia.
