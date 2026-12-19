# CHANGELOG — LiveWebDoc

Formato inspirado en [Keep a Changelog](https://keepachangelog.com/). Versionado
semántico: la **versión de documento** (`meta.version`) evoluciona con la spec;
la **versión de códec** (`LWD2C` byte) sólo cambia si el binario es incompatible.

## [0.2.10] — 2026-12-19

Cierra la **segunda revisión adversarial (AUD-019)**, que encontró tres fallos
nuevos sobre `v0.2.9`. No cambia el binario (`LWD2C`) ni la versión de documento
(`meta.version` 0.2) y no añade funcionalidades.

### Corregido

- **AUD-019-01 (P1) — `fileHub` seguía los enlaces simbólicos.** Con
  `lwd-<id>.lwd.json` apuntando a un fichero ajeno, `writeFileSync` **atravesaba
  el enlace** y el estado se escribía fuera del directorio (reproducido: el
  fichero exterior quedaba sobrescrito). Ahora la ruta enlazada se **rechaza**
  (lectura y escritura) y la escritura es **atómica** (temporal en el mismo
  directorio + `rename`, que no sigue el enlace de destino).
- **AUD-019-02 (P1) — la fusión CRDT perdía un campo `__proto__`.**
  `mergeCrdtRow` asignaba `row[f] = v` sobre un objeto normal: con
  `f = "__proto__"` eso no crea la clave (cambia el prototipo o se ignora). Se
  define ahora con `Object.defineProperty` (`ponerCampo`), igual que ya hacía
  `mergeRow` y `deepClone`.
- **AUD-019-03 (P2) — `offset: 0` y `limit: 0` se convertían en `null`.**
  `def.offset || null` (JS) y `d.get("offset") or None` (Python) descartaban el
  cero, que es un valor válido («desde el principio» / «sin límite»). Ahora se
  conserva el 0 y sólo la ausencia es `null`.

### Pentest ampliado (12 escenarios, A–L)

- **H** mide la memoria en **tres motores** (Chromium, Firefox y WebKit, con
  reintento si un motor no arranca) y con **25 repeticiones** y muestreo de
  15 ms: el muestreo anterior (200 ms) no capturaba un rechazo de 6 ms.
- **J**, **K** y **L** atacan los tres hallazgos nuevos: symlink en `fileHub`,
  `__proto__` en la fusión CRDT y `offset`/`limit` 0 en los dos parseadores.

### Verificación

`npm test` **340 · 338 · 0 fallos · 2 omitidos** · `validate` **97/0** ·
`python:test` **45 OK** · `cross:check` **1107/0** · `audit` **189/0** ·
`fuzz` **7687/0** · `pentest` **12 escenarios, 0 hallazgos** · `size-budget`
**70 KB**. Las demos se regeneran (el runtime cambió).

## [0.2.9] — 2026-12-18

No cambia el binario (`LWD2C`) ni la versión de documento (`meta.version` 0.2) y
no añade funcionalidades: arregla el **fallo intermitente de la CI** detectado al
fusionar `v0.2.8` (`856411d`, «tests 331, pass 326, fail 1» sin nombre de test).

### Causa raíz

Dos factores se sumaron:

1. **El sandbox se quedó sin RAM por un `tmpfs` lleno.** `/tmp` es un `tmpfs` de
   992 MB que llegó al **100 %** por clones y artefactos de verificaciones
   anteriores. Un `tmpfs` **vive en RAM**, así que esos ~990 MB estaban restados
   a la memoria disponible (de ~1224 MB libres a ~120 MB). Con ese margen, el
   kernel mata cualquier proceso que reserve cientos de MB.
2. **`node --test <29 archivos>` ejecuta todos los archivos en un solo proceso**,
   de modo que la memoria de cada uno se acumula. Al llegar al límite, el kernel
   mata el proceso con `SIGKILL` y el runner lo reporta como un **fallo del
   archivo**, no como un omito — de ahí el «fail 1» imposible de atribuir. El
   registro del kernel: `Out of memory: Killed process … (node) anon-rss ~280 MB`.

### Corregido

- **`npm test` ejecuta un proceso por archivo** (`tools/test.js`): al terminar
  cada archivo su memoria se libera entera. Reintenta el archivo si el proceso
  muere sin dejar su recuento, y reimprime un único resumen global para que
  `validate` y la CI sigan parseando `# tests / # pass / # fail`.
- **Los tests que reservan cientos de MB se omiten si no hay margen**
  (`tests/ram.js`, `siPocaRam`): se comprueba en **tiempo de ejecución** el
  margen real —lo más restrictivo entre el tope del cgroup y la RAM libre del
  host— y se omiten con constancia la bomba de 300 MB, los trozos de 256 MiB,
  los límites del inflador y los dos presupuestos globales. La reserva pedida es
  de **250 MB**: suficiente para que el test se ejecute y deje aire a Chromium
  (con 300 MB los pesados pasan y Chromium se omite; con 700 MB se omiten los
  pesados).
- **Los tests que lanzan Chromium** (`runtime`, `visor`) se omiten sin margen y
  tienen `timeout`: antes, sin RAM, Chromium no arrancaba y el test se colgaba
  más de 20 minutos.
- **`validate` diagnostica**: vuelca la salida completa de `npm test` e imprime
  las líneas `not ok`; antes sólo decía cuántos fallaban.

### Ampliación del pentest (pliego §3.3 y §3.5)

- **H. Memoria de la descompresión medida en Chromium.** Un `.lwd` real con el
  códec inline y una bomba de 300 MB: **rechazado en 6 ms**, pico RSS del
  proceso **132 MB** y **0,0 MB** de delta de heap JS. Antes sólo se medía en
  Node (el pliego pide medir en los motores).
- **I. Transporte: identidad y suplantación.** Un sobre cifrado por A declarando
  `emisor: "b"` **se entrega** (comportamiento declarado: la clave comparte
  pertenencia, no identidad); una clave distinta entrega **0** y un ciphertext
  manipulado se **descarta por autenticidad** (AES-GCM). Sin hallazgos nuevos.

### Corregida la deuda del presupuesto global (AUD-012 H2)

El presupuesto global de filas/celdas se validaba al inicio de cada colección y
**antes de reservar esa colección**, pero las colecciones anteriores ya se habían
materializado: un documento que lo supera en la **última** colección reservaba
las anteriores (~**284 MB** medidos). `decodeColumnar` hace ahora un
**pre-escaneo** que recorre las cabeceras y suma las filas y celdas declaradas
**sin reservar nada**, y rechaza el documento antes de materializar ninguna
columna. El pico del test «presupuesto global de filas» baja de **284 MB a
50 MB**. Si el pre-escaneo no puede recorrer el documento con seguridad, se
omite y el bucle principal valida como antes.

Coste: **~1 KB** de runtime, así que el presupuesto de tamaño sube de 68 a
**70 KB** (69,3 KB reales).

### Verificación

`npm test` **331 · 329 · 0 fallos · 2 omitidos** (sólo dos omisos inherentes:
un `BroadcastChannel` ausente y el visor sin `BASE`) · `validate` **97/0** (con
el e2e de Chromium ejecutado) · `python:test` **45 OK** · `cross:check` **1107/0** ·
`audit` **118 + 12 + 33 + 26 / 0** · `agent-check --strict` **11/11** ·
`build:examples` byte-idéntico · `audit:a11y` **0 violaciones** · `fuzz`
**7687/0** · `pentest` **9 escenarios (A–I), 0 hallazgos** (memoria medida en Chromium) · `size-budget` **69,3 KB / 70 KB**.
Pico del proceso de `tests/codec.test.js`: **606 MB** con los tests pesados
ejecutándose; el sandbox tiene ahora ~1,2 GB libres.

## [0.2.8] — 2026-12-18

Cierra la **octava revisión externa (AUD-018)**, veredicto *no aprobada*: tres
defectos P1 y cinco P2. No cambia el binario (`LWD2C`) ni la versión de
documento (`meta.version` 0.2), y **no añade funcionalidades**.

### Corregido

- **P1 — `fileHub` escribía fuera del directorio.** Un `nodeId` como
  `x/../../../../tmp/otro/pwn` se usaba como nombre de fichero, de modo que
  `path.join` normalizaba la trayectoria y el estado se escribía **fuera** de
  `dir`. Ahora la identidad se filtra (`idSeguro`) y, además, `ficheroDe()`
  comprueba que la ruta resultante sigue dentro del directorio.
- **P1 — la fusión CRDT resucitaba filas borradas.** `mergeState` construía el
  conjunto de claves sólo desde los arrays de datos; la tumba de una fila
  ausente en los dos arrays se descartaba y una réplica con la fila vieja la
  recuperaba. La unión incluye ahora las claves estampadas (`crdt.*.rows`).
- **P1 — `stream()` vaciaba la colección con una respuesta inválida.**
  `Array.isArray(filas) ? filas : []` convertía `null`, `{}` o `undefined` en un
  borrado silencioso. Ahora se rechaza y no se tocan los datos; un array vacío
  sí vacía (es una respuesta válida).
- **P2 — claves `__proto__`/`constructor`/`prototype`.** Las claves dinámicas de
  los mapas internos (proyección, índice de fusión, estampas, `unique`) usaban
  asignación simple: con `__proto__` la clave se perdía o tocaba el prototipo.
  Se definen con `Object.defineProperty` y se leen con `hasOwnProperty`.
- **P2 — el parser de Python divergía del runtime.** Atributos con comillas
  simples o sin comillas, un `>` dentro de un atributo entrecomillado y los
  comentarios dentro del bloque. Ahora lee el HTML como el DOM.
- **P2 — límites de decodificación.** `decodeColumnar` aceptaba `0`, negativos,
  fraccionarios, `NaN` e `Infinity` como cotas. Se exigen enteros positivos.
- **P2 — consultas solapadas en el *stream*.** El intervalo no esperaba a que el
  *pull* anterior terminara: una fuente lenta tenía dos peticiones en vuelo y la
  respuesta más vieja podía escribir después de la nueva. Sólo hay una en vuelo.
- **P2 — la fusión no estaba sometida a gobernanza.** Una réplica podía recibir
  por la red un estado que violara `required`, `unique`, `maxRows`, `type` o
  `immutable`. El resultado se valida antes de tocar `data`; si bloquea, la
  colección no se fusiona y se reporta (decisión determinista en todas las
  réplicas).

### Ampliación del pentest (pliego §3.3 y §3.5)

- **H. Memoria de la descompresión medida en Chromium.** Un `.lwd` real con el
  códec inline y una bomba de 300 MB: **rechazado en 6 ms**, pico RSS del
  proceso **132 MB** y **0,0 MB** de delta de heap JS. Antes sólo se medía en
  Node (el pliego pide medir en los motores).
- **I. Transporte: identidad y suplantación.** Un sobre cifrado por A declarando
  `emisor: "b"` **se entrega** (comportamiento declarado: la clave comparte
  pertenencia, no identidad); una clave distinta entrega **0** y un ciphertext
  manipulado se **descarta por autenticidad** (AES-GCM). Sin hallazgos nuevos.

### Verificación

`tests/aud018.test.js` (14 casos) y `python/tests/test_parser.py` (6 casos)
**fallan contra `4537ce3`** (10 de 14 y 5 de 6, respectivamente) y pasan con
la corrección. `tests/parser-diferencial.test.js` compara el parser JS y Python
sobre HTML real.

## [0.2.7] — 2026-12-17

Cierra la **segunda vuelta de AUD-017**: el auditor aceptó la corrección de la
reserva (el ISIZE es techo) pero señaló que el **límite de memoria declarado
(1,5×) no estaba demostrado** y era, de hecho, el mejor caso. No cambia el
binario (`LWD2C`) ni la versión de documento (`meta.version` 0.2).

### Corregido
- **H14 (P1) — el límite real es < 2× la salida + la entrada.** Con el ISIZE
  como techo, la capacidad nunca pasa de la salida verificada (`salida ===
  ISIZE`), por lo que un salto deja vivos `viejo < salida` y `nuevo ≤ salida`.
  En `leerLimitado` el crecimiento es exacto por bloque. El peor caso es
  `salida = 2^k + 1`: el último salto pasa de `2^k` a `2^k + 1` y el solape es
  `2^(k+1) + 1` ≈ 2× la salida. La cifra «1,5×» de `0.2.6` queda registrada como
  el **mejor** caso (`salida = 2^k`).
- **H14 — evidencia de frontera.** `H14-T11` recorre `4096, 4097, 8191, 8192,
  8193, 65536, 65537, 2^20, 2^20 + 1` y acota `transitorio ≤ 2× salida`;
  `H14-T12` hace lo propio con `leerLimitado` por bloque; `H14-T13` mide la
  **memoria externa real** (`process.memoryUsage().external`) y comprueba que
  crece del orden de la salida. El check de navegador infla `2^20` y `2^20 + 1`
  y asienta `concurrente`, `transitorio` y `ampliaciones`.

### Cifras
- `npm test` **316 tests, 0 fallos** (4 omitidos por RAM) · `validate` **97/0** ·
  e2e Chromium **45/45** · `cross:check` **1107/0** · `agent:check` **11/11** ·
  axe-core AA **0 violaciones** · runtime **66,6 KB** (presupuesto 68 KB).
- Frontera byte a byte: `transitorio/salida` = **1,50** en `2^k` y **2,00** en
  `2^k + 1` (peor caso), nunca por encima.

## [0.2.6] — 2026-12-17

Cierra los dos puntos que **AUD-017** dejó abiertos sobre `0.2.5`: **H14** (P1)
y **H18** (P2). No cambia el binario (`LWD2C`) ni la versión de documento
(`meta.version` 0.2).

### Corregido
- **H14 (P1) — el ISIZE no autoriza la reserva.** `inflateRaw` usaba el ISIZE
  para **pre-reservar** la salida: un gzip de 21 bytes podía declarar 256 MiB y
  provocar una reserva de 256 MiB. Ahora el ISIZE es solo un **techo**; la
  capacidad parte de 4 KiB y crece con lo que el cuerpo produce (duplicando).
  `BufAcotado` admite `tope >= 0` (ISIZE 0 ≡ salida vacía) y el aviso de exceso
  es específico por ruta. `ISIZE > GZIP_MAX` se rechaza, `ISIZE == 0` rechaza
  el primer byte y el tamaño final debe coincidir exactamente con el ISIZE.
  Presupuesto: un solo buffer ≤ `min(GZIP_MAX, ISIZE)` y **pico concurrente
  ≤ 1,5× la salida + la entrada**.
- **H18 (P2) — el validador sigue la policy documental.** `validarFilas`
  admitía `profundidadKm`/`magnitud` ausentes o `null`, pero la colección
  `vivos` las declara obligatorias. Ahora `id` ha de ser entero **positivo y
  seguro** (`Number.isSafeInteger`) y único, y `profundidadKm`/`magnitud` son
  obligatorias, finitas y están acotadas a **0–750 km** y **0–10**.

### Añadido
- `docs/pentest-pliego.md`: encargo de pentest independiente, público y
  autónomo.
- `docs/evaluacion-humana-a11y-ux.md`: protocolo de evaluación humana de
  accesibilidad y experiencia (10 tareas, SUS, criterios de aceptación).
- Tests **H14-T01…T10** (`tests/codec.test.js`) y **H18-T01…T10**
  (`tests/gen-sismos.test.js`); el check de navegador asienta `concurrente`,
  `transitorio` y `ampliaciones`.

### Cifras
- `npm test` **308 tests, 0 fallos** (4 omitidos por RAM) · `validate` **97/0** ·
  e2e **45/45** en Chromium y WebKit · WPT **99/0** · `cross:check` **1107/0** ·
  `agent:check` **11/11** · auditorías **118+12+33+26/0** · fuzz **3843/0** ·
  axe-core AA **0 violaciones** · runtime **66,6 KB** (presupuesto 68 KB).
- **CI 5/5** en la PR #9 y en `main`. **Instalación limpia** de la rama
  (`git clone --branch cierra-aud-017` + `npm ci`): **308 tests, 0 fallos** y
  `validate` **97/0**.
### Nota posterior a la publicación

El PR #12 (fusionado después del tag `v0.2.6`) **dividió las pruebas agrupadas**
para que cada identificador del pliego sea una prueba independiente: `npm test`
pasa de **308** a **313** (309 pass, 4 skip). La versión **publicada**
`v0.2.6` se verificó con 308; el código de esa versión es el mismo.

- Evidencia H14: ISIZE 256 MiB con cuerpo de 1 byte → rechazo con `pico 4096`;
  1 MiB válido → `pico 1 MiB`, `transitorio 1,5 MiB`, `ampliaciones 8`,
  `copias 0`.

## [0.2.5] — 2026-12-17

Cierra los dos puntos que **AUD-016** dejó parciales de AUD-015. No cambia el
binario (`LWD2C`) ni la versión de documento (`meta.version` 0.2).

### Corregido
- **H14 (P1) — memoria concurrente medida de verdad.** El registro distingue
  `pico` (buffer individual) de **`concurrente`** (máximo de bytes vivos:
  entrada + buffers de salida + trozo copiado) y `transitorio` (solape viejo +
  nuevo). `leerLimitado` registra la entrada acumulada. Presupuesto máximo real
  documentado: **1× la salida** en la ruta gzip y **≈2×** en `leerLimitado`.
  Además, `ungzip` ya no cae a `DecompressionStream` cuando el inflador propio
  falla: ese reintento **re-inflaba** y enmascaraba el motivo real.
- **H18 (P2) — validación semántica del parser CSN.** `validarFilas` exige id
  entero positivo y único, fecha real, hora real, lugar no vacío y
  profundidad/magnitud no negativas si están; la generación también valida.

### Añadido
- Pruebas del límite exacto de ISIZE (`GZIP_MAX` y `GZIP_MAX + 1`), de entradas
  malformadas y del solape de `leerLimitado`.
- Pruebas adversariales de validación semántica y de respuestas parcialmente
  corruptas.

## [0.2.4] — 2026-12-17

Cierra los pendientes de la **sexta revisión externa (AUD-015)** — el
seguimiento de AUD-014 — y publica la versión. No cambia el binario (`LWD2C`)
ni la versión de documento (`meta.version` 0.2).

### Corregido
- **H14 (P1, parcial) — el inflador no asigna por encima del presupuesto.**
  `BufAcotado` reserva **exacto** usando el ISIZE del gzip, comprueba el
  presupuesto **antes** de copiar cada bloque y `aUint8()` ya no hace una copia
  completa cuando la capacidad coincide. `leerLimitado` valida antes de añadir.
  El inflador de Node deja de usar `zlib.gunzipSync`, que duplicaba el buffer y
  dejaba viejo y nuevo vivos. Nuevo registro de asignaciones
  (`estadisticasDeInflado`/`reiniciarRegistroInflado`): `performance.memory` no
  mide los buffers externos y no existe en Firefox/WebKit, así que la evidencia
  es medible y se comprueba en Chromium, WebKit y Node.
- **H15 (P2, parcial) — preloads con integridad.** El manifiesto registra
  `integrity` y `referrerpolicy`; antes un preload **con** SRI se clasificaba
  como no verificable porque `politicaDeRecursos()` lee `p.integrity`.
- **H17 — semántica de la fecha de recuperación.** `retrievedAt` documenta su
  base (`retrievedAtBasis`: mtime del fichero local) y el documento la muestra.
- **H18 (P2) — la actualización en vivo no puede vaciar la colección.** El
  script embebido deja de re-implementar el parser: se inyecta el mismo
  `filasDePortada` de la generación. `validarFilas` rechaza respuestas vacías o
  incompatibles, por lo que una respuesta mala nunca sustituye la colección
  válida y el error se informa.

### Añadido
- Pruebas del inflador en la ruta real del navegador (`tests/browser.test.js`)
  y del registro de asignaciones (`tests/codec.test.js`).
- Pruebas de manipulación de `integrity` y `referrerpolicy` en preloads.

### Cifras
- `npm test` **290/0** (3 omitidos por RAM en el sandbox) · `validate` **97/0** ·
  auditorías **118+12+33+26/0** · e2e **45/0** en Chromium y WebKit ·
  `cross:check` **1107/0** · `agent:check` **11/11** · runtime **66,7 KB**
  (presupuesto 68 KB).
- Firefox no pudo medirse en el sandbox (faltan `libgtk-3` y `libgdk-3`); la CI
  lo ejecuta en los tres motores.

## [0.2.3] — 2026-12-16

Cierra los siete hallazgos de la **tercera auditoría externa (AUD-012)**, con
veredicto de aprobación condicionada: los cinco P1 y los dos P2 están
remediados con prueba de regresión. No cambia el binario (`LWD2C`) ni la
versión de documento (`meta.version` 0.2).

### Corregido
- **H1 (P1) — se eliminan las capacidades públicas del visor.** La capacidad
  HMAC de 0.2.1 se emitía a cualquier solicitante, sin caducidad ni vinculación
  al documento. El enmarcado pasa a `frame-ancestors 'self'` (el visor y el
  documento comparten origen) con `X-Frame-Options: SAMEORIGIN`; el
  confinamiento lo da el `sandbox` del iframe, sin `allow-same-origin`.
- **H2 (P1) — límites por documento.** `filasTotal` (4 M) y `celdasTotal`
  (12 M) acumulados y comprobados antes de reservar columnas: las 4096
  colecciones de la cota individual ya no suman 4096 presupuestos. En JS y
  Python.
- **H3 (P1) — gzip con límite en todas las rutas.** `gunzipSync` usa
  `maxOutputLength`; Python usa `decompressobj(…, GZIP_MAX + 1)`; la ruta de
  `DecompressionStream` comprueba el tamaño al terminar. Antes sólo el
  inflador propio tenía cota.
- **H4 (P1) — manifiesto estructural.** Parser HTML que registra `<script src>`,
  hojas externas, manejadores inline y metas de seguridad; el manifiesto pasa a
  `v:3`. Antes sólo se cubría el `<script>` inline, con regex.
- **H5 (P1) — transporte.** Con `opts.nodeId`, el sobre tiene que traer
  `emisor === nodeId` (la comprobación anterior dejaba pasar un emisor
  ausente) y `n` debe ser entero, finito, no negativo y ≤
  `Number.MAX_SAFE_INTEGER`. Se documenta que la clave AES compartida acredita
  pertenencia al grupo, no identidad individual.
- **H6 (P2) — `__proto__`/`constructor`/`prototype`** se crean con
  `Object.defineProperty` en el decodificador: antes `__proto__` se perdía
  silenciosamente en JS mientras Python lo trataba como una clave.
- **H7 (P2) — accesibilidad medida de verdad.** `tools/audit-a11y.js` inyecta
  axe-core y evalúa las 11 demos contra WCAG 2.2 AA. Encontró un fallo real
  (`#q` sin etiqueta) ya corregido; el generador de `agente.lwd` había perdido
  además el salto al contenido, el `<main>` y el `role="status"`.

### Añadido
- `npm run audit:a11y` y un job propio de accesibilidad en la CI.

## [0.2.2] — 2026-12-16

Correcciones de consistencia encontradas con el **fuzzing general** nuevo
(`tools/fuzz.js`) y con la verificación del paquete instalado. No cambia el
binario (`LWD2C`) ni la versión de documento (`meta.version` 0.2).

### Corregido
- **La firma de estado dependía del orden de las filas.** Dos réplicas
  convergentes con claves de texto (no numéricas) firmaban distinto, de modo
  que el anti-eco no se estabilizaba y seguían reenviándose estados. Las filas
  se ordenan ahora por su forma canónica, en JS y en Python.
- **La firma divergía entre JS y Python con claves no ASCII.** `json.dumps`
  escapaba `á` como `á`; ahora se serializa sin escapar (`ensure_ascii=False`)
  y la ordenación sigue las unidades de código UTF-16, como JavaScript.
- **El códec perdía surreales solitarios en silencio.** `TextEncoder` los
  sustituía por U+FFFD y el *fallback* manual los volcaba como WTF-8 (que
  Python no puede leer): la misma entrada daba bytes distintos según el
  runtime. Ahora la escritura se **rechaza** con un error explícito; un par
  alto+bajo (emoji) sigue roundtripeando.
- **`stream.subscribe` entregaba referencias vivas.** El `rows` del payload era
  el array interno, que el núcleo muta con `push`: un consumidor que guardara
  el evento vería su historial reescrito. Ahora entrega una copia.
- **Un campo de fila llamado `crdt` se eliminaba de la firma.** Las estampas
  viven en `doc.crdt`, no en la fila; eliminarlo haría que dos filas distintas
  firmaran igual.
- **`python/pyproject.toml` en 0.2.0** mientras el resto estaba en 0.2.1;
  `tools/validate.js` ahora lo comprueba.

### Añadido
- **`tools/fuzz.js`**: fuzzing determinista (semilla reproducible) del códec,
  el núcleo, la consulta, la gobernanza, el `batch`, CSV, la firma, la
  persistencia, el *streaming* y el transporte. CI lo ejecuta con una semilla
  fija y una aleatoria.
- CI: dos pasos nuevos de fuzzing.

## [0.2.1] — 2026-12-15

Revisión de seguridad: cierra los siete fallos de la **segunda auditoría
externa (AUD-011)** y endurece la CI. El formato de documento (`meta.version`)
sigue en **0.2**; no cambia el binario (`LWD2C`).

### Corregido
- **H1 — el visor ya no se activa con `?visor=1`.** Ese parámetro quitaba
  `frame-ancestors` y `X-Frame-Options` a cualquier documento servido, de modo
  que una página externa podía enmarcarlo. Ahora hace falta una capacidad HMAC
  firmada con `LWD_VISOR_KEY` (extremo `/visor-clave`, comparación en tiempo
  constante). Sin la variable no se emite nada.
- **H2 — presupuesto agregado de celdas** (`5 M` por colección), validado antes
  de leer nombres o reservar columnas: las cotas sueltas de filas y campos no
  impedían la expansión. En JS y Python.
- **H3 — `varint` discrepaba entre JS y Python.** Ahora ambos rechazan un
  resultado mayor de `0xFFFFFFFF` en lugar de truncarlo. Con corpus versionado
  de **20 811 vectores** (`tests/fixtures/codec-vectores.json.gz`) como
  referencia independiente y tests en JS y Python.
- **H4 — booleano PLAIN inválido** se colaba como `false`; sólo `0`/`1` son
  válidos.
- **H5 — delta sin rango `int32`**: cota tras cada `svarint()`.
- **H6 — la firma no cubría la presentación.** El modo `document-manifest` pasa
  a manifiesto `v:2` con huella del `<body>` y de los `<style>`: antes se podía
  falsificar el texto y el estilo manteniendo íntegro el dato firmado.
- **H7 — sal fija y emisor autodeclarado.** `derivarClave` ya no tiene sal por
  defecto (una sal pública no añade secreto) y el `emisor` del sobre se toma
  del `nodeId`; el receptor descarta los sobres de otro emisor.

### Mejorado
- **CI en Node 22 LTS**, acciones de GitHub fijadas a SHA y
  `npm audit --audit-level=high` en cada ejecución.
- **Tests deterministas**: `serve.js` informa del puerto real cuando se pide `0`
  y los tests de servidor lo usan (la concurrencia de la CI hacía que dos
  ficheros de test pudieran elegir el mismo puerto).
- **`audit-codec` comprueba el contrato**, no el mensaje de error: con Node 22 un
  gzip corrupto se rechaza con un `TypeError` de mensaje vacío.
- **`build:examples` ya no depende de la red**: `gen-sismos.js --si-cache` sólo
  regenera el caso real si existe la caché `datasets/csn/`; si no, mantiene el
  `examples/sismos.lwd` versionado. En la CI (sin `datasets/`) el paso de
  «build idempotente» descargaba el catálogo a Zenodo y fallaba si la red no
  respondía.
- **`docs/registro-de-verificacion.md`**: evidencia de que cada corrección falla
  antes y pasa después.

### Cifras
`npm test` 258/0 (2 omitidos) · Python 36 OK · vectores 20 811/20 811 ·
diferencial JS↔Python 1107/0 · auditoría 189/0 · validación 94/0 · WPT 99/0 ·
contratos de agente 11/11 · runtime inline **64,1 KB** (presupuesto 65 KB).

## [0.2.0] — 2026-12-14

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
  `tools/cross-check.js` diferencia JS ↔ Python: **1107 operaciones, 0
  diferencias**; fijas sintéticas en `tests/fixtures/` (RLE, JSON, nulos).
- Semántica de consulta: operadores `like`, `notIn`, `isNull`, `isNotNull`,
  `ieq` y `$nor`; `distinct` tras la proyección; agregados `countDistinct` y
  `median`; vistas encadenadas (`fromView`) con linaje de varios saltos.
- Contrato de agente declarativo (`<lwd-agent>`), JSON-LD y metadatos en
  `<head>` para indexación; `tools/agent-check.js` y `tools/build-sitemap.js`.
- Red: CRDT local-first, streaming de fuentes vivas y transporte entre máquinas
  (bus, HTTP-polling, carpeta compartida).
- Auditoría adversarial (`tools/audit*.js`) y validación integral
  (`tools/validate.js`, 86 comprobaciones).
- **CI** (`.github/workflows/ci.yml`): en cada push/PR corre la suite Node, la
  suite Python, la diferenciación JS↔Python, la auditoría, los contratos, el
  build idempotente, la validación integral, el presupuesto de tamaño y el e2e
  en Chromium, Firefox y WebKit.
- **Carta de Working Group** (`docs/wg-charter.md`): alcance acotado al
  subconjunto obligatorio (`spec-v0.md` §2.1), con entregables, calendario,
  criterios de éxito, coordinación, gobernanza, licencias y riesgos. Cierra el
  criterio 4 de la carta de Community Group.
- **Suite de conformidad `web-platform-tests`** (`wpt/`): 13 archivos, **99
  pruebas, 0 fallos** en Chromium 159, Firefox 159 y WebKit 2.48, con un shim
  local estricto (MIT), el harness real de WPT descargado y verificado por
  SHA-256 y un diferencial shim↔WPT de **25 casos en acuerdo**. Los vectores del
  códec son fijas doradas congeladas: cualquier implementación puede
  decodificarlas sin depender del codificador de referencia. Es la pieza que se
  entrega a WICG/W3C como evidencia de conformidad.
- **Accesibilidad ampliada** (spec §5.1): el render es accesible por defecto —
  `caption` y `<th scope="col">` en las tablas, el KPI como región viva
  (`aria-live="polite"`), el bloque JSON enfocable, el contenedor de la vista
  anunciado como región con `label`/`description`/`name`, enlace de salto al
  `<main>`, `:focus-visible` y `prefers-reduced-motion`. Las demos marcan sus
  avisos con `role="status"`/`role="alert"`/`role="log"`. Verificado con
  `tests/a11y.test.js` (9 casos) y 4 e2e de teclado y regiones vivas.
- **README a nivel de repo de referencia**: wordmark, insignias, GIF de demo,
  diagrama de arquitectura, índice y galería; `assets/` incluido en `npm pack`.
- **Prácticas recomendadas** (`docs/practicas-recomendadas.md`) y **benchmarks**
  comparativos (`tools/benchmarks.js`): 20.000 filas, estático **1574,7 KB**,
  JSON **1557,2 KB** y `.lwd` **143,0 KB**; agregado 71/60/125 ms en Chromium y
  40/13/71 ms en WebKit.
- **Propiedades A1–A4**: cifrado extremo a extremo (`src/transport.js`,
  PBKDF2-SHA256 → AES-GCM-256), CSP embebida en `<meta>` (válida en `file://`),
  firma de integridad verificable (`tools/integridad.js`, ECDSA P-256) y mapa de
  rangos para descarga parcial (`tools/rangos.js`).
- **Publicación**: metadatos del repositorio (descripción, *homepage*, *topics*
  y Discussions), Release `v0.2.0` y paquete registrado en npm.

### Corregido
- **El validador rompía la CI**: la comprobación «no se versiona bytecode de
  Python» hacía `ejecutar("git ls-files").split(...)`, pero `ejecutar` devuelve
  un objeto `{ code, out }`; el `TypeError` abortaba `npm run validate` en el
  step de validación integral (los jobs de navegadores sí pasaban, así que el
  repositorio parecía verde). Corregido a `.out.split(...)`.
- **El paquete npm dejaba fuera documentación enlazada**: `vision.md`,
  `SECURITY.md` y `CONTRIBUTING.md` no estaban en `files`, y el README y
  `docs/` enlazan a ellos — en `node_modules/livewebdoc` esos enlaces rotaban.
  Añadidos (157 → 160 ficheros). Nueva comprobación: la documentación sólo
  enlaza ficheros que viajan en el paquete.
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
  **60,3 KB** (60,27, no 57,36).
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
- **Números de la evidencia al día**: `agent-check --strict` conforma **11/11**
  documentos (el README decía «9 contratos» y luego «10/10») y
  `tools/cross-check.js` diferencia **1107 operaciones, 0 diferencias** (antes
  1096).

### Seguridad
- `like` no evalúa el patrón como expresión regular (escapa los metacaracteres).
- El inflador verifica CRC32 e ISIZE y limita la salida a 256 MB.
- **Cifrado extremo a extremo** (`src/transport.js`): PBKDF2-SHA256 con 120.000
  iteraciones y AES-GCM-256, con IV de 12 bytes.
- **CSP embebida** en `<meta http-equiv="Content-Security-Policy">`: misma
  política que `tools/serve.js`, sin `frame-ancestors` (que `<meta>` no admite).
- **Integridad verificable**: `tools/integridad.js` firma el bloque `<lwd-data>`
  con ECDSA P-256 e incrusta la huella en `<meta name="livewebdoc-data-sha256">`.

### Auditoría externa consolidada (2026-12-14)

Los diez hallazgos de la auditoría externa quedan cerrados con pruebas de
regresión que fallan antes de la corrección:

- **AUD-001 — la firma no cubría el documento completo.** Nuevo modo
  `--document-manifest`: firma un manifiesto canónico con huellas de esquema,
  datos, procedencia, contrato de agente, vistas y runtime inline, y rechaza
  bloques duplicados. `data-only` sigue firmando sólo los datos. La verificación
  con la clave incrustada ya se documenta como **no** acreditación de la
  identidad del publicador (para eso hace falta una clave externa).
- **AUD-002 — el documento no confiable ejecuta código.** El modelo de amenazas
  y la matriz de capacidades (spec §17) declaran que un `.lwd` es HTML
  ejecutable y que la CSP no es una sandbox. Nuevo **visor aislado**
  (`tools/visor.html`, `/visor.html`): carga el documento en un
  `iframe sandbox="allow-scripts"` sin `allow-same-origin` (origen opaco). El
  servidor omite `frame-ancestors`/`X-Frame-Options` al pedirlo con `?visor=1`.
  Verificado en Chromium: el documento arranca y no puede leer el DOM del visor.
- **AUD-003 — sobre sin identidad del emisor ni anti-replay.** `derivarClave`
  valida frase (no vacía, ≥ 8), sal no vacía e iteraciones en rango; nueva
  `salAleatoria()`; `cifrar`/`descifran` con AAD; `cifrarEnvio`/`cifrarRecepcion`
  con sobre versionado `{v, n, emisor, sesion, datos}` y anti-replay (reserva
  síncrona del número: varios repetidos concurrentes ya no pasan).
- **AUD-004 — el decodificador confiaba en longitudes del archivo.** Cotas
  (`LIMITES`), `Reader.ensure`, `varint` ≤ 5 bytes y rechazo de bytes sobrantes.
  Alineado en Python; `tools/audit-codec.js` (33 casos).
- **AUD-005 — restauración y políticas ambiguas.** `applyState` es **atómico**
  por defecto: valida el candidato con retención incluida y, si viola
  `required`/`unique`/`maxRows`/`type`, lanza `PolicyError` sin tocar el estado
  activo. `{atomico: false}` conserva el aviso por evento.
- **AUD-006 — identidad de estado con `JSON.stringify`.** `stateSignature()` es
  una serialización canónica (protocolo + datos, claves ordenadas, sin estampas
  CRDT, `nodeId` ni revisión local), idéntica en JS y Python. Los adaptadores de
  red la usan para el anti-eco.
- **AUD-007/010 — servidor y CI.** `serve.js` escucha en `127.0.0.1` por defecto
  (`HOST` para exponer) y la CI usa `npm ci`.
- **AUD-008/009 — documentación y `body`.** Matriz única de capacidades de
  seguridad (spec §17.2) y `body` declarado HTML ejecutable de confianza: el
  contenido no confiable va por `data` + vistas (`textContent`), nunca por
  `body`.

### Compatibilidad
- **e2e 44/44** en Chromium 159 y WebKit 2.48 (Safari 27.2); Firefox 159
  verificado por scripts (el sandbox no tiene RAM para la suite completa; la CI
  lo cubre). El e2e reintenta de forma proporcional al tamaño del documento para
  no depender de la RAM libre.
- `tools/webkit-check.js` prepara y verifica WebKit sin `sudo`
  (`npm run webkit:check`).

### Cambiado
- **Subconjunto obligatorio congelado.** Lo obligatorio de spec §2.1 es
  estable en v0.2; el runtime rechaza con error claro un documento cuya
  versión sea mayor que la suya.
- **README reescrito como documento ejecutivo**: resumen ejecutivo, qué se
  entrega en v0.2, inicio rápido, evidencia en una sola tabla y limitaciones
  verificadas. Se eliminaron las secciones duplicadas (había dos «Seguridad»),
  la tabla de pesos histórica por oleada y las notas de entorno interno.
- **Documentación interna fuera de la entrega**: `docs/audit.md` (informe de
  auditoría y recetas de entorno) y `docs/threat-model.md` (modelo de amenaza)
  dejan de publicarse; la spec §17 conserva el resumen de seguridad. Referencias
  actualizadas en `README.md`, `spec-v0.md`, `docs/` y `tools/validate.js`.
- **e2e robusto con poca RAM**: reintentos y *timeout* proporcionales al tamaño
  del documento, tras un fallo por contención de memoria en el sandbox.
