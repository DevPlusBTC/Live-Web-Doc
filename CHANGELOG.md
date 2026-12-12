# CHANGELOG — LiveWebDoc

Formato inspirado en [Keep a Changelog](https://keepachangelog.com/). Versionado
semántico: la **versión de documento** (`meta.version`) evoluciona con la spec;
la **versión de códec** (`LWD2C` byte) sólo cambia si el binario es incompatible.

## [No publicado]

### Añadido
- **Accesibilidad ampliada** (spec §5.1): el render es accesible por defecto —
  `caption` y `<th scope="col">` en las tablas, el KPI como región viva
  (`aria-live="polite"`), el bloque JSON enfocable, el contenedor de la vista
  anunciado como región con `label`/`description`/`name`, enlace de salto al
  `<main>`, `:focus-visible` y `prefers-reduced-motion`. Las demos marcan sus
  avisos con `role="status"`/`role="alert"`/`role="log"`. Verificado con
  `tests/a11y.test.js` (9 casos) y 4 e2e de teclado y regiones vivas.
- **README a nivel de repo de referencia**: wordmark, insignias, GIF de demo,
  diagrama de arquitectura, índice y galería; `assets/` incluido en `npm pack`.

### Cambiado
- **README reescrito como documento ejecutivo**: resumen ejecutivo, qué se
  entrega en v0.2, inicio rápido, evidencia en una sola tabla y limitaciones
  verificadas. Se eliminaron las secciones duplicadas (había dos «Seguridad»),
  la tabla de pesos histórica por oleada y las notas de entorno interno.
- **Documentación interna fuera de la entrega**: `docs/audit.md` (informe de
  auditoría y recetas de entorno) y `docs/threat-model.md` (modelo de amenaza)
  dejan de publicarse; la spec §17 conserva el resumen de seguridad. Referencias
  actualizadas en `README.md`, `spec-v0.md`, `docs/` y `tools/validate.js`.

### Corregido
- La spec declaraba los pesos de compresión obsoletos (58,3 KB → 18,0/15,9 KB);
  los reales son 64,6 KB → **20,5 KB (gzip)** y **18,0 KB (brotli)**.
- La spec decía que en CI se omitían dos tests; son **tres** (recuenta del CSV,
  determinismo de la fecha de recuperación y un caso de `BroadcastChannel`).
- El README decía «9 contratos»; `agent-check --strict` conforma **10/10**.

## [0.2] — 2026-12-07

### Añadido
- **Caso de uso real** (`examples/sismos.lwd`, `tools/gen-sismos.js`): el
  catálogo sísmico del CSN 1982–2020 (118.004 eventos, DOI
  `10.5281/zenodo.13146436`, CC-BY-4.0) más una colección viva de la portada.
  `tests/caso-sismos.test.js` (10 pruebas) **recuenta el CSV de forma
  independiente** y verifica los números, la unicidad, el bloqueo por
  `readOnly`, la vista encadenada y la procedencia declarada. La procedencia
  declara sus limitaciones (las réplicas son un piso, no un censo) y la
  medición de peso es honesta: columnar+gzip **3.286 KB** frente a 19,3 MB de
  JSON crudo, con la limitación de que en subconjuntos pequeños **empata**.
  Informe con evidencia en `docs/caso-sismos.md`.
- **Segunda implementación independiente** (`python/lwdpy`, Python solo
  estándar): códec columnar v2, consultas, vistas, gobernanza y exportación.
  `tools/cross-check.js` diferencia JS ↔ Python: **1096 operaciones, 0
  diferencias**; fijas sintéticas en `tests/fixtures/` (RLE, JSON, nulos).
- Semántica de consulta: operadores `like`, `notIn`, `isNull`, `isNotNull`,
  `ieq` y `$nor`; `distinct` tras la proyección; agregados `countDistinct` y
  `median`; vistas encadenadas (`fromView`) con linaje de varios saltos.
- Contrato de agente declarativo (`<lwd-agent>`), JSON-LD y metadatos en
  `<head>` para indexación; `tools/agent-check.js` y `tools/build-sitemap.js`.
- Red: CRDT local-first, streaming de fuentes vivas y transporte entre máquinas
  (bus, HTTP-polling, carpeta compartida).
- Auditoría adversarial (`tools/audit*.js`) y validación integral
  (`tools/validate.js`).
- **CI** (`.github/workflows/ci.yml`): en cada push/PR corre la suite Node, la
  suite Python, la diferenciación JS↔Python, la auditoría, los contratos, el
  build idempotente, la validación integral y el e2e en Chromium, Firefox y
  WebKit.
- **Carta de Working Group** (`docs/wg-charter.md`): alcance acotado al
  subconjunto obligatorio (`spec-v0.md` §2.1), con entregables, calendario,
  criterios de éxito, coordinación, gobernanza, licencias y riesgos. Cierra el
  criterio 4 de la carta de Community Group.
- **`web-platform-tests`** (`wpt/`): suite de conformidad con la convención de
  nombres y el API de `testharness.js`, ejecutable con `npm run wpt` (y
  `wpt:all` en los tres navegadores). 13 archivos, **99 pruebas, 0 fallos** en
  Chromium 159, Firefox 159 y WebKit 2.48. Los vectores del códec son fijas
  doradas congeladas: cualquier implementación puede decodificarlas sin
  depender del codificador de referencia.

### Corregido
- **La regeneración del caso real estaba rota**: `unzip -p /dev/stdin` con
  `execFileSync({ input })` falla (pipe no seekable) y el zip de Zenodo lleva un
  directorio raíz con fecha, así que no se encontraba el CSV. En un clon limpio
  `npm run build:examples` fallaba. Ahora se extrae de un fichero temporal y se
  localiza el CSV por sufijo; `tests/gen-sismos.test.js` cubre el caso con un zip
  real construido en Node.
- **Un test nuevo asumía la caché local** (`datasets/`) y dejaba la CI en rojo
  sin que el producto fallara; ahora se omite sin caché, como el recuenta.
- **La CI en rojo por falta de Chromium**: el job `verificacion` corre
  `npm run wpt` y `validate` (el guardián WPT usa Chromium) pero no instalaba
  el navegador; los tres jobs de navegadores sí pasaban, así que el fallo sólo
  se veía en el primer job. Añadido `npx playwright install chromium`.
- **Documentación corregida**: el JSON de entrada lleva `schema.collections`
  (no plano), el `body` contiene los contenedores de destino y el empaquetador
  inserta los `<lwd-view>`; `render` es `table|kpi|list|json` (no `csv`); las
  macrozonas son «Zona Central»/«Zona Sur»/«Zona Austral»; el runtime inline es
  **57,4 KB** (57,36, no 57,3).
- `tools/serve.js`: comentario de compresión obsoleto y, en el proxy, se corta
  también la respuesta aguas arriba al exceder el máximo (antes sólo se cerraba
  el socket del cliente).
- `gen-sismos.js` ya es **reproducible**: `retrievedAt` es la fecha de la caché
  más reciente, no la del build.
- Vistas circuladas: ahora lanzan `Vista circular` en vez de agotar la pila.
- `setData` con un no-array ya no vacía la colección en silencio.
- `limit: 0` / `offset: 0` se respetan.
- `fromCSV` entiende saltos de línea dentro de campos entrecomillados.
- `busHub` garantiza convergencia si dos nodos arrancan a la vez.

- **El runner de `web-platform-tests` contaba los fallos con `!x.estado`**.
  Como `estado` vale `"ok"`/`"error"`, `!"error"` es `false`: el conteo **siempre**
  daba 0 y la suite reportó «99/0 ×3» durante todo el desarrollo con **44 fallos
  reales**. Corregido a `x.estado !== "ok"`; la suite pasó de 44 a 0 fallos tras
  arreglar las expectativas y los dos bugs de `src/` siguientes. `contarFallos()`
  queda extraído y cubierto por `tests/wpt-runner.test.js`, y `tools/validate.js`
  inyecta un fallo deliberado para comprobar que el runner **lo detecta** (si el
  conteo vuelve a ser ciego, la validación falla).
- `unpack` **lanzaba síncronamente** con `gzip:false` (la validación de cabecera
  estaba fuera de la promesa) y rechazaba con `gzip:true`: una API que a veces
  lanza y a veces rechaza. Ahora siempre devuelve promesa y rechaza.
- `batch` no era transaccional para `onCollectionChange`: cada operación
  intermedia notificaba y el rollback avisaba por cada paso deshecho. Ahora el
  lote notifica **una sola vez** al commit o al rollback, con las colecciones
  tocadas.

### Seguridad
- `like` no evalúa el patrón como expresión regular (escapa los metacaracteres).
- El inflador verifica CRC32 e ISIZE y limita la salida a 256 MB.

### Compatibilidad
- **e2e completo 39/39 en Chromium, Firefox 159 y WebKit 2.48 (Safari 27.2).**
- `tools/webkit-check.js` prepara y verifica WebKit sin `sudo` (`npm run webkit:check`).

### Cambiado
- **Subconjunto obligatorio congelado.** Lo obligatorio de spec §2.1 es
  estable en v0.2; el runtime rechaza con error claro un documento cuya
  versión sea mayor que la suya.
