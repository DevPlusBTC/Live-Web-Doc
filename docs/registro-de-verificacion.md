# Registro de verificación

Evidencia de que cada corrección **falla antes y pasa después**. Sin este
registro, una prueba que siempre pasa no demuestra nada.

Método por hallazgo:

1. **Contrato por módulo** — qué debe garantizar el código, en una frase.
2. **Matriz requisito → test** — cada requisito tiene al menos un test que lo
   exercises y un nombre que lo identifica.
3. **Dominio exhaustivo** — el corpus versionado cubre el dominio completo
   (casos límite incluidos), no una muestra.
4. **Diferencial JS ↔ Python** — misma entrada, mismo resultado en los dos
   runtimes, contra una **definición de referencia** independiente del código
   bajo prueba.
5. **Evidencia de fallo previo** — la prueba se ejecutó contra el código sin
   corregir y falló; se anota la salida.

---

## AUD-018 — octava revisión externa (2026-12-18)

Informe `AUD-018`, sobre `4537ce3`. Veredicto: **no aprobada**. Tres defectos
**P1** y cinco **P2**, más documentación. No se reabre ningún hallazgo anterior
(`H1`–`H19`). Criterios de `AUD-019`: P1 con pruebas de regresión, P2 corregidos
o justificados, CI completa, instalación limpia, pentest real y evaluación
humana de accesibilidad/UX.

**Evidencia de fallo previo.** `tests/aud018.test.js` (14 casos) se ejecutó
contra `4537ce3`: **10 fallan, 4 pasan**; con la corrección, **14 pasan, 0
fallan**. `python/tests/test_parser.py` (6 casos): **5 fallan y 1 error** antes,
**6 OK** después. `tests/parser-diferencial.test.js`: falla antes (el primer caso
que diverge es `comillasSimples`: JS acepta, Python rechaza) y pasa después.

### P1-1 — `fileHub` escribía fuera del directorio (path traversal)

- **Contrato:** el adaptador de carpeta compartida sólo escribe dentro de `dir`.
- **Antes:** `ficheroDe(id) = path.join(dir, "lwd-" + id + ".lwd.json")`. Con
  `nodeId = "x/../../../../tmp/otro/pwn"` la ruta se normaliza y **se crea
  `pwn.lwd.json` fuera de `dir`** (reproducido: fichero creado y leído de nuevo).
  `normalizarPeers` no filtraba.
- **Corrección:** `idSeguro(id)` (no vacío, ≤ 128, sin separadores, sin `.`/`..`,
  sin unidad) y, en profundidad, `ficheroDe()` comprueba que
  `path.dirname(path.resolve(dir, nombre)) === path.resolve(dir)`. La identidad
  propia también se confina al escribir.
- **Tests:** `tests/aud018.test.js` — «un nodeId con trayectoria no escribe fuera
  del directorio» (falla antes: el fichero aparece en `fuera`), «un peer con
  trayectoria no se lee», «una identidad normal sigue funcionando».

### P1-2 — la fusión CRDT resucitaba filas borradas

- **Contrato:** una tumba gana a cualquier escritura anterior, sea cual sea la
  réplica que fusione.
- **Antes:** `mergeState` construía el conjunto de claves sólo desde
  `porClaveA` y `porClaveB` (arrays de datos). La tumba de una fila ausente en
  los dos **se descartaba**; una réplica con la fila vieja la recuperaba.
- **Corrección:** la unión de claves incluye también `tablaA.rows` y
  `tablaB.rows`.
- **Tests:** `tests/aud018.test.js` — «una réplica con la fila vieja no la
  resucita tras un borrado» y «la tumba sobrevive a una fusión idempotente».

### P1-3 — `stream()` vaciaba la colección con una respuesta inválida

- **Contrato:** una respuesta que no es un array de filas no toca los datos.
- **Antes:** `doc.setData(collection, Array.isArray(filas) ? filas : [])`
  convertía `null`, `{}` o `undefined` en un **borrado silencioso**.
- **Corrección:** se rechaza con error y no se aplica; un array vacío sí vacía
  (respuesta válida, verificable en el generador: `validarFilas` ya rechazaba
  la portada vacía).
- **Tests:** `tests/aud018.test.js` — «una respuesta que no es un array no vacía
  la colección», «un array vacío sí reemplaza la colección».

### P2-1 — `__proto__`/`constructor`/`prototype`

- **Contrato:** una clave con esos nombres es **dato**, no estructura.
- **Antes:** `projectRow`, `filaCanonica`, `indexBy`, las estampas, el `unique` y
  las claves de la fusión usaban asignación simple: con `__proto__` la clave se
  perdía o tocaba el prototipo. Reproducido: `select:["__proto__"]` devolvía
  `[{}]`; `insert` con `id:"__proto__"` rompía con
  `Object.defineProperty called on non-object`.
- **Corrección:** `setOwn`/`getOwn` (con `defineProperty` y `hasOwnProperty`) en
  todos los mapas internos con claves de usuario.
- **Tests:** `tests/aud018.test.js` — proyección, `unique` y ciclo CRDT con clave
  `__proto__`.

### P2-2 — el parser de Python divergía del runtime

- **Contrato:** las dos implementaciones leen el mismo `.lwd`.
- **Antes:** tres divergencias reales (diferencial JS↔Python): atributos con
  comillas simples (`name='v'`) o sin comillas (`name=v`), un `>` dentro de un
  atributo entrecomillado (`title="a>b"`) y comentarios dentro del bloque
  (`<!-- c -->`). El runtime los lee; Python los perdía o rechazaba.
- **Corrección:** `_blocks` escanea la etiqueta respetando comillas y excluye los
  comentarios; `_attrs` admite las tres formas y normaliza nombres a minúscula.
- **Tests:** `python/tests/test_parser.py` (6 casos) y
  `tests/parser-diferencial.test.js` (11 casos frente al runtime).

### P2-3 — límites de decodificación sin validar

- **Contrato:** `decodeColumnar(buffer, límites)` sólo admite cotas válidas.
- **Antes:** `mezclarLimites` aceptaba cualquier número: `0` desactiva la cota,
  un negativo hace fallar la primera colección y `NaN` rompe las comparaciones
  en silencio.
- **Corrección:** enteros positivos finitos; se lanza con el nombre del límite.
- **Tests:** `tests/aud018.test.js` — `0`, `-1`, `1.5`, `NaN`, `Infinity`,
  `"10"` y `null` se rechazan; `10` funciona.

### P2-4 — consultas solapadas en el *stream*

- **Contrato:** una fuente no puede tener dos peticiones en vuelo.
- **Antes:** `setInterval` lanzaba un `pull` sin esperar al anterior; con una
  fuente lenta, dos respuestas concurrentes se pisaban y la **más vieja** podía
  ganar.
- **Corrección:** guarda de reentrada (`enCurso`).
- **Tests:** `tests/aud018.test.js` — «el stream no solapa consultas ni se pisaban
  las respuestas» (antes: `maximoEnVuelo > 1`).

### P2-5 — la fusión no estaba sometida a gobernanza

- **Contrato:** una réplica no aplica por la red un estado que viole sus
  políticas.
- **Antes:** `mergeState` validaba `readOnly` y nada más. Reproducido:
  `maxRows: 1` recibía 3 filas; una colección `immutable` recibía filas nuevas.
- **Corrección:** el resultado se valida antes de tocar `data` con
  `primeraBloqueante` (required/type/unique/maxRows) y con `immutable`; si
  bloquea, la colección **no se fusiona** y se reporta. Es determinista (mismo
  estado y mismas políticas ⇒ misma decisión), por lo que la convergencia se
  mantiene.
- **Tests:** `tests/aud018.test.js` — «la fusión no puede violar maxRows ni
  immutable», «la fusión rechazada no rompe la conmutatividad». Se actualizaron
  dos tests que asumían la semántica anterior (`tests/crdt.test.js` y
  `tests/crdt-invariants.test.js`).

### Verificación de la corrección (`cierra-aud-018`)

| Comprobación | Resultado |
|---|---|
| `tests/aud018.test.js` contra `4537ce3` | **10 fallan, 4 pasan** |
| `tests/aud018.test.js` con la corrección | **14 pasan, 0 fallan** |
| `python/tests/test_parser.py` contra `4537ce3` | **5 fallos, 1 error** |
| `python/tests/test_parser.py` con la corrección | **6 OK** |
| `tests/parser-diferencial.test.js` | falla antes (primer caso: `comillasSimples`), pasa después |
| `npm test` | **331 tests, 0 fallos** (327 en verde, 4 omitidos) |
| Suite Python | **45 casos, OK** |
| Validación integral | **97 comprobaciones, 0 fallos** |
| e2e Chromium | **45/45** |
| `npm run audit:a11y` | **0 violaciones** WCAG 2.2 AA |
| `npm run wpt` | **99/0** |
| `npm run cross:check` | **1107 operaciones, 0 diferencias** |
| `npm run audit` | **118 + 12 + 33 + 26 casos, 0 fallos** |
| Fuzzing | **3839 casos, 0 fallos** |
| Presupuesto de tamaño | **68,0 KB** (presupuesto 68 KB) |
| Build de demos | byte-idéntico (dos pasadas) |

### Pentest ejecutado

`node tools/pentest.js` (script del repositorio, `npm run pentest`) ejecuta los
escenarios del pliego y mide de verdad: path traversal HTTP, escape del sandbox
con un `.lwd` malicioso (Chromium), manipulación del documento firmado,
**gzip bomb de 1 GiB medido** (rechazada en 6 ms con 0,2 MB de heap), anti-replay
con ciphertext forjado y repetidos concurrentes, y el P1-1 de `fileHub`. No
encontró ningún fallo nuevo y confirmó el P1-1 corregido. Informe:
[`docs/pentest-informe-2026-12-18.md`](pentest-informe-2026-12-18.md).

**Pendiente:** un pentester **externo e independiente** (el pliego lo pide) y la
**evaluación humana** de accesibilidad/UX
([`docs/evaluacion-humana-a11y-ux.md`](evaluacion-humana-a11y-ux.md)).

### CI, release y el fallo intermitente

PR #16 (`856411d`): la CI dio **4/5** — «Tests, auditoría y validación» falló
porque `validate` ejecuta `npm test` **dos veces** y la segunda arrojó
**1 fallo** sin nombre, mientras la primera fue 0. Tres pasadas locales seguidas
dieron **327/327**, así que el fallo era intermitente y no atribuible. PR #17
(`a356909`) hace que el gate imprima las líneas `not ok`; la CI en `a356909` está
**5/5** y el release se publicó sobre ella.

| Comprobación | Resultado |
|---|---|
| CI en `a356909` | **5/5 SUCCESS** (tests + 3 motores + accesibilidad) |
| `npm test` (tres pasadas locales) | **331 · 327 · 0 fallos** |
| Tag `v0.2.8` | `921ca65` → `a356909` |
| Release `v0.2.8` | id `487895626` |
| Artefactos | `livewebdoc-0.2.8.tgz` (6.870.112 B); `lwdpy-0.2.8-py3-none-any.whl` + `lwdpy-0.2.8.tar.gz` (`twine check` PASSED) |

### Documentación

`README.md` (versión, evidencia, seguridad y tres propiedades nuevas),
`CHANGELOG.md` (`[0.2.8]`), `docs/api.md` (`fileHub`, `stream`, `mergeState`),
`docs/pentest-informe-2026-12-18.md` y esta sección.

---

## AUD-012 — tercera auditoría externa (2026-12-16)

Veredicto: **aprobación condicionada**. El auditor pide no declarar el producto
seguro para documentos no confiables hasta cerrar los P1, y parar las ampliaciones
hasta resolverlos. Siete hallazgos: cinco P1 y dos P2.

### H1 (P1) — las capacidades del visor eran públicas

- **Contrato:** sólo el visor aislado, servido por el mismo origen, puede
  enmarcar un documento; nadie más.
- **Antes:** la capacidad HMAC de la segunda auditoría se emitía desde un
  extremo público a **cualquier** solicitante, sin caducidad, sin un solo uso y
  sin vinculación al documento. Entregaba el enmarcado relajado a quien la
  pidiera, que es exactamente lo que H1 debía impedir.
- **Corrección:** se **elimina** la capacidad por completo. El visor y el
  documento comparten origen, así que `frame-ancestors 'self'` basta; una página
  externa sigue bloqueada por `X-Frame-Options: SAMEORIGIN`. El confinamiento
  lo da el `sandbox="allow-scripts"` del iframe, sin `allow-same-origin`.
- **Tests:** `tests/visor.test.js` — «el enmarcado se restringe al mismo origen»,
  «el visor se sirve con `frame-src 'self'`», «el visor existe…».
- **Evidencia:** `GET /visor-clave` → **404**; `GET /informe.lwd` →
  `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN`; `GET /visor.html` →
  añade `frame-src 'self'`.

### H2 (P1) — los límites eran por colección, no por documento

- **Contrato:** el documento completo está acotado, no cada colección por
  separado.
- **Antes:** con `colecciones = 4096` y `celdas = 5 M` por colección, un
  documento podía declarar 4096 × 5 M = 20 G de celdas.
- **Corrección:** `filasTotal = 4 M` y `celdasTotal = 12 M`, acumulados al leer
  cada cabecera y comprobados **antes de reservar columnas**; con ellos la salida
  queda acotada (~350 MB en el peor caso). JS y Python aplican las mismas cotas.
- **Tests:** `tests/codec.test.js` — «el presupuesto global de filas se aplica al
  documento», «el presupuesto global de celdas se aplica al documento»,
  «un documento legítimo con varias colecciones sigue decodificándose» (el caso
  CSN, 118.004 filas, sigue pasando).
- **Nota de diseño:** el acumulador no puede ir dentro del bucle de campos
  (sumaría `nFields` veces cada colección); por eso se comprueba una vez por
  colección, antes de la reserva.

### H3 (P1) — gzip sin límite en todas las rutas

- **Contrato:** ninguna ruta de descompresión infla más de `GZIP_MAX`.
- **Antes:** el inflador propio respetaba `GZIP_MAX` (256 MiB), pero
  `zlib.gunzipSync` y `DecompressionStream` + `Response.arrayBuffer()` no tenían
  cota: un gzip de 1 KB podía declarar gigabytes.
- **Corrección:** `gunzipSync` pasa `{ maxOutputLength: GZIP_MAX }` (abandona en
  cuanto lo supera) y su `ERR_BUFFER_TOO_LARGE` se propaga en vez de caer al
  inflador propio; en Python, `zlib.decompressobj(16 + MAX_WBITS).decompress(raw,
  GZIP_MAX + 1)`. La ruta de `DecompressionStream` comprueba el tamaño al terminar.
- **Tests:** `tests/codec.test.js` — «una bomba gzip se rechaza sin inflar más de
  la cuenta» (300 MB de ceros en 305 KB), «un gzip corrupto se rechaza con error
  controlado», «ungzip sigue sirviendo un gzip legítimo».

### H4 (P1) — el manifiesto no cubría los recursos del documento

- **Contrato:** la firma cubre todo lo que el documento ejecuta o aplica.
- **Antes:** el manifiesto se calculaba con regex y sólo recogía los `<script>`
  inline. Un `<script src>`, una hoja externa, un manejador inline o un meta de
  seguridad podían sustituirse sin romper la firma.
- **Corrección:** parser HTML estructural (tokeniza etiquetas, comentarios,
  doctype y texto, con atributos entre comillas) que registra `<script src>`,
  hojas externas (`<link rel=stylesheet>`), manejadores inline (`onclick`, …) y
  metas de seguridad. Manifiesto `v:3`.
- **Tests:** `tests/integridad.test.js` — «el manifiesto registra los recursos…»
  (las cuatro vías, cada sustitución cambia el manifiesto), «el parser no se
  traga un `>` dentro de un atributo», «los comentarios no ocultan recursos».

### H5 (P1) — transporte: emisor ausente y contadores sin validar

- **Contrato:** un sobre autenticado identifica a un nodo del grupo y su número
  de mensaje es un entero válido.
- **Antes:** la comprobación era `meta.emisor && meta.emisor !== nodeId`, así que
  un sobre **sin** `emisor` pasaba. El número de mensaje no se validaba: un `n`
  negativo, fraccionario o inseguro rompía la ventana anti-replay.
- **Corrección:** con `opts.nodeId`, el sobre tiene que traer `emisor === nodeId`
  (sin excepciones); `n` debe ser entero, finito, no negativo y ≤
  `Number.MAX_SAFE_INTEGER`. Se documenta en `docs/api.md` que la clave AES
  compartida acredita **pertenencia al grupo**, no identidad individual: para
  «un miembro miente sobre quién es» hace falta además firma ECDSA.
- **Tests:** `tests/transport.test.js` — «un sobre sin emisor no pasa cuando el
  receptor declara nodeId», «números de mensaje no enteros, negativos o
  inseguros se descartan».

### H6 (P2) — `__proto__`/`constructor`/`prototype` en el decodificador

- **Contrato:** JS y Python decodifican las mismas claves.
- **Antes:** `obj["__proto__"] = v` no crea una propiedad en JS (invoca el setter
  heredado y el valor se pierde); Python sí lo trata como una clave.
- **Corrección:** `Object.defineProperty` para esos tres nombres, con
  `enumerable/writable/configurable`. No se usa `Object.create(null)` para las
  filas porque rompe `assert.deepEqual` y el `instanceof` de los consumidores.
- **Tests:** `tests/codec.test.js` — «los nombres `__proto__`/`constructor`/
  `prototype` sobreviven al roundtrip», «una colección llamada `__proto__` no se
  pierde ni contamina».

### H7 (P2) — UX/a11y real

- **Contrato:** las demos superan WCAG 2.2 AA, medido con una herramienta
  independiente y en un navegador real.
- **Antes:** la accesibilidad se verificaba con comprobaciones propias sobre el
  CSS y el marcado, no con una auditoría externa.
- **Corrección:** `tools/audit-a11y.js` inyecta axe-core y evalúa las 11 demos
  contra `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` y `wcag22aa`. Encontró un
  fallo real (`#q` de `agente.lwd` sin etiqueta) que ya está corregido con
  `<label for="q">`; el generador `tools/gen-agente.js` había perdido además el
  enlace de salto, el `<main>` y el `role="status"`, y se restauraron.
- **Evidencia:** **0 violaciones** en las 11 demos. El auditor corre en la CI en
  un job propio (`npm run audit:a11y`).

---

## AUD-014 — quinta revisión externa (2026-12-16)

Informe `AUD-014`, sobre `ee23fa6`. Veredicto: **no aprobado para cierre de
seguridad**. Confirma H1–H12 y añade cuatro hallazgos (H14–H17). Los cuatro son
reales y están cerrados; el veredicto de «cierre de seguridad» depende, como en
las rondas anteriores, de validación que no es código (pentest, revisión ajena,
evaluación humana de accesibilidad).

### H14 (P1) — amplificación de memoria en la descompresión

- **Contrato:** el límite acota el **consumo de memoria**, no sólo los bytes
  descomprimidos.
- **Antes:** `inflateRaw()` guardaba la salida en un array normal de JS
  (`var out = []` + `push`). Cada byte ocupaba un número con etiqueta, así que
  un output de 256 MiB consumía bastantes cientos de MB. `leerLimitado()` además
  guardaba todos los trozos y luego hacía una segunda asignación para
  concatenar.
- **Corrección:** `BufAcotado()` — un `Uint8Array` tipado que crece por
  duplicación y entrega una copia exacta con `aUint8()`. `leerLimitado()` acumula
  directamente en ese buffer, sin trozos ni segunda copia. El consumo queda
  acotado por una constante pequeña (≈2× la salida) en vez de por la
  representación de JS.
- **Evidencia:** en Chromium, inflar **64 MiB** desde 65 KB de gzip da un buffer
  exacto y **0 MB de delta en el heap JS** (`performance.memory`), donde antes el
  array de JS lo habría ocupado entero. Tests: «la salida inflada usa buffer
  tipado», «un output justo por debajo del límite se infla; por encima, se
  rechaza».

### H15 (P2) — `<base>` fuera del manifiesto

- **Contrato:** ningún cambio relevante en la resolución de recursos o de
  navegación pasa inadvertido dentro del alcance declarado.
- **Antes:** el manifiesto no registraba `<base>`, que cambia la resolución de
  **todas** las URL relativas sin tocar el `body` ni las referencias ya
  huelladas. Tampoco `preload`/`modulepreload`/`prefetch`/`dns-prefetch`.
- **Corrección:** `recursosDe()` registra `bases` (`href`, `target`) y
  `preloads` (`rel`, `href`, `as`, `type`, `crossorigin`); el manifiesto los
  huella y la política de SRI los tiene en cuenta.
- **Tests:** «`<base>` y los preloads quedan cubiertos» — insertar, cambiar la
  URL y añadir un preload rompen el manifiesto.

### H16 (P2) — fixture externa opcional

- **Contrato:** una prueba crítica no puede convertirse en opcional.
- **Antes:** `if (!fs.existsSync(ruta)) return;` hacía que la prueba pasara sin
  comprobar el parser si faltaba la fixture: cobertura aparente.
- **Corrección:** la fixture es requisito (`assert.ok(fs.existsSync(...))`) y se
  verifica su **SHA-256** (`71320f29…1271f3`); si cambia sin revisión, la prueba
  falla.
- **Tests:** «el parser de la portada contra la respuesta real».

### H17 (P2) — procedencia ambigua sin caché

- **Contrato:** cada colección informa inequívocamente si fue recuperada, cuándo,
  desde dónde y con qué contenido.
- **Antes:** `hayCache` era un único booleano agregado y, si faltaba una caché,
  se sustituía por la fecha de build: un `retrievedAt` «reciente» podía ser en
  realidad la fecha de compilar.
- **Corrección:** `metadatosDeRecuperacion()` devuelve por colección
  `{recovered, retrievedAt, source, sha256}` y aparte `buildAt`. Sin caché:
  `recovered:false`, `retrievedAt:null`, `sha256:null`. El documento lleva esos
  campos en `provenance`.
- **Tests:** «la procedencia de cada colección es la suya» (ampliado) y «la fecha
  de recuperación es determinista».

---

## AUD-016 — verificación del cierre de AUD-015 (2026-12-17)

Informe `AUD-016`, sobre `f6d7c7b` (`0.2.4`). Veredicto: **no aprobado para
cierre técnico**. Confirma **H15**, **H17** y **H19**, y reabre **H14** y
**H18** como parciales. Ambos se cierran en `0.2.5`.

### H14 (P1) — la memoria concurrente no se medía

- **Antes:** `pico` era el mayor buffer **individual**, no el total concurrente;
  `transitorio` no estaba cubierto por aserciones; no se probaba el límite exacto
  de ISIZE con contenido inválido ni el consumo transitorio de `leerLimitado`.
- **Corrección:** el registro distingue `pico` (buffer individual) de
  **`concurrente`** (máximo de bytes vivos: entrada + buffers de salida + trozo
  que se copia) y `transitorio` (solape viejo + nuevo). `leerLimitado` valida
  antes de copiar y registra la entrada acumulada. Presupuesto máximo real
  documentado: **1× la salida** en la ruta gzip (reserva exacta con el ISIZE) y
  **≈2× la salida** en `leerLimitado` (longitud desconocida: conviven el buffer
  viejo y el nuevo). Ninguna ruta asigna por encima de `GZIP_MAX` para un solo
  buffer.
- **Evidencia (AUD-016):** 1 MiB en Chromium y WebKit → `concurrente == salida +
  entrada`, `transitorio == 0`, `ampliaciones == 0`, `copias == 0`; `leerLimitado`
  con dos trozos → `transitorio > pico` y `concurrente <= 2× salida`; ISIZE =
  `GZIP_MAX` exacto con contenido inválido → se reserva exacto y falla la
  **estructura**; `GZIP_MAX + 1` → se rechaza sin reservar (`pico == 0`).
  Entradas malformadas (magic, cabecera truncada, cuerpo corrupto, CRC, ISIZE)
  se rechazan sin reserva desproporcionada.

### H14 (P1) — AUD-017: el ISIZE no autoriza la reserva

- **Antes (0.2.5):** `inflateRaw` reservaba **exacto** con el ISIZE. El auditor
  lo rechaza: un gzip de 21 bytes puede declarar 256 MiB y provocar una reserva
  de 256 MiB; el ISIZE es metadato de la entrada, no una autorización.
- **Corrección:** el ISIZE pasa a ser **techo**, nunca pre-reserva. La capacidad
  parte de 4 KiB y **crece con lo que el cuerpo produce** (por duplicación).
  Un solo buffer nunca supera `min(GZIP_MAX, ISIZE)`. `ISIZE > GZIP_MAX` se
  rechaza; `ISIZE == 0` significa salida vacía y el primer byte ya se rechaza;
  el tamaño final ha de coincidir exactamente con el ISIZE.
- **Presupuesto real: pico concurrente < 2× la salida + la entrada.** Razón:
  en la ruta gzip, al terminar se verifica `salida === ISIZE`, así que la
  capacidad nunca pasa de la salida; un salto deja vivos `viejo` y `nuevo`, con
  `viejo < salida` y `nuevo ≤ salida`. En `leerLimitado` el crecimiento es
  exacto por bloque (`nuevo = len + bloque`). La copia final de `aUint8()` no
  ocurre en la ruta gzip (`cap === len`). *(La cifra «1,5×» de `0.2.6` era el
  **mejor** caso —salida `2^k`—, no el peor; el auditor la señaló y se
  corrige.)*
- **Evidencia de frontera (byte a byte):**

  | salida | `pico` | `transitorio` | `transitorio`/salida |
  |---|---|---|---|
  | 4096 | 4096 | 0 | 0,00 |
  | 4097 | 4097 | 8193 | 2,00 |
  | 8192 | 8192 | 12288 | 1,50 |
  | 8193 | 8193 | 16385 | 2,00 |
  | 65536 | 65536 | 98304 | 1,50 |
  | 65537 | 65537 | 131073 | 2,00 |
  | 1 048 576 | 1 048 576 | 1 572 864 | 1,50 |
  | 1 048 577 | 1 048 577 | 2 097 153 | 2,00 |

  El peor caso es `salida = 2^k + 1`: el último salto pasa de `2^k` a `2^k + 1`
  y el solape es `2^(k+1) + 1`. Además: ISIZE 256 MiB con cuerpo de 1 byte →
  rechazo y `pico 4096`; ISIZE 0 → `pico 0`.
- **Tests:** `H14-T01…T10` en `tests/codec.test.js` (incluidos `T01` ISIZE 0 y
  `T02` ISIZE menor que la salida), más `H14-T11` (frontera byte a byte en
  `2^k` y `2^k ± 1`), `H14-T12` (frontera por bloque en `leerLimitado`) y
  `H14-T13` (memoria externa real: el crecimiento es del orden de la salida).
  El check de navegador infla `2^20` y `2^20 + 1` y asienta `concurrente`,
  `transitorio` y `ampliaciones`.

### H18 (P2) — validación semántica del parser

- **Antes:** sólo se exigía `id` numérico y fecha con forma; no se validaban las
  horas, la unicidad, la positividad, los campos obligatorios ni la coherencia
  con el esquema.
- **Corrección:** `validarFilas` exige identificador **entero positivo y único**,
  fecha **real** (`fechaReal`: 29 de febrero solo si existe, año 1970–2100),
  hora **real** (`horaReal`, con o sin segundos), lugar no vacío y
  profundidad/magnitud numéricos no negativos si están. La generación
  (`asegurarVivos`) también valida, y el script embebido inyecta los helpers.
  *(AUD-017, H18: la regla se endureció — el validador pasó a exigir
  `Number.isSafeInteger`, los cinco campos obligatorios de la colección `vivos`
  y los límites de dominio 0–750 km / 0–10. El texto de arriba describe la
  versión de `0.2.4`; la vigente es la de AUD-017.)*
- **Tests:** fecha imposible, fecha fuera de rango, fecha mal formada, hora
  imposible, hora mal formada, id negativo/decimal/texto, id duplicado, lugar
  vacío, profundidad negativa, magnitud no numérica, más de 200 filas y
  respuestas **parcialmente corruptas** sobre la fixture real.

---

## AUD-015 — sexta revisión externa (2026-12-17)

Informe `AUD-015`, sobre `ad4a7d2`. Veredicto: **no aprobado para cierre
técnico**. Confirma H16 y reabre H14 y H15 como **parciales**, y añade dos
hallazgos nuevos (H18, H19). Los cuatro pendientes están cerrados en `0.2.4`.

### H14 (P1) — la copia iba antes que la comprobación

- **Contrato:** ninguna ruta asigna por encima del presupuesto.
- **Antes:** `leerLimitado()` hacía `out.pushBloque(paso.value)` **antes** de
  comprobar `GZIP_MAX`; `BufAcotado.aUint8()` devolvía `buf.slice(0, len)`
  (copia completa que coexiste con el interno) y el crecimiento por duplicación
  mantenía viejo y nuevo. Los tests de 4 MiB y 256 MiB corrían en Node por la
  ruta `zlib.gunzipSync` y **no ejercitaban `BufAcotado`**.
- **Corrección:** `BufAcotado` reserva **exacto** (el ISIZE del gzip) y
  comprueba antes de copiar; `aUint8()` devuelve el buffer interno cuando la
  capacidad coincide. `leerLimitado` valida antes de añadir el bloque. El
  inflador de Node usa el inflador propio (el de `zlib` duplicaba el buffer).
  Nuevo registro `estadisticasDeInflado()` (`reservado`, `pico`, `transitorio`,
  `ampliaciones`, `copias`).
- **Evidencia:** en Chromium y WebKit, inflar 1 MiB desde gzip da `reservado ==
  pico == 1 MiB`, `ampliaciones == 0`, `copias == 0`; un gzip con ISIZE de
  300 MiB se rechaza con `pico == 0`. En Node, las mismas tres pruebas.

### H15 (P2) — preloads sin `integrity` ni `referrerpolicy`

- **Contrato:** el manifiesto cubre los atributos que afectan a la carga.
- **Antes:** `preloads` registraba `rel/href/as/type/crossorigin` pero no
  `integrity` ni `referrerpolicy`; `politicaDeRecursos()` lee `p.integrity`, así
  que un preload **con** SRI se clasificaba como sin integridad.
- **Corrección:** se registran ambos atributos y las pruebas los manipulan de
  forma individual (cambiar o quitar el SRI rompe el manifiesto).

### H17 — `retrievedAt` sin base documentada

- **Antes:** `retrievedAt` era el `mtime` del fichero local, pero no se decía.
- **Corrección:** `retrievedAtBasis` explica que es el mtime del fichero local
  (escritura de la recuperación); el documento lo muestra y la ausencia también
  se documenta (`ausente: no hay fichero local`).

### H18 (P2) — la actualización en vivo podía vaciar la colección

- **Antes:** `pull()` del script embebido re-implementaba las expresiones
  regulares y devolvía `filas` sin asegurar que una respuesta no vacía produjera
  filas; `setData("vivos", filas)` y `stream()` sustituyen la colección por una
  vacía sin informar.
- **Corrección:** el parser se inyecta (`filasDePortada.toString()`), de modo que
  la generación y la actualización usan el mismo código. `validarFilas` rechaza
  respuestas vacías o incompatibles; al fallar, `stream()` y el botón conservan
  la colección anterior y registran el error.

### H19 (P2) — versión no publicada

- **Corrección:** `0.2.4` con tag `v0.2.4` → `0e28cfd` y Release de GitHub
  (id `485678889`). Fusión del PR #5 en `e593a29` con la CI **5/5**. Artefactos
  verificados: `livewebdoc-0.2.4.tgz` y `lwdpy-0.2.4` (`twine check` PASSED).

---

## AUD-013 — cuarta auditoría externa (2026-12-16)

Informe `AUD-LWD-2026-03`. Veredicto: **no aprobado para cierre de seguridad**.
El informe reabre la lista de AUD-012 (nuestros H1–H7) y añade seis hallazgos.
Su propia tabla de revisión marca H1/H2/H6 como **corregidos**; los nuevos
H8/H9/H10 profundizan H3/H5/H4. No son regresiones: son la misma corrección
llevada más lejos. Los cinco de código están cerrados y H13 queda cubierto con
sus dos límites honestos documentados (repo personal, una sola cuenta).

### H8 (P1) — descompresión sin límite efectivo en navegador

- **Contrato:** ninguna ruta de descompresión materializa una salida por encima
  de `GZIP_MAX`.
- **Antes:** el fallback `DecompressionStream` usaba `Response.arrayBuffer()`, que
  infla **toda** la salida antes de poder comprobarla. El límite existía, pero
  llegaba después de reservar la memoria.
- **Corrección:** `leerLimitado(stream)` lee con `getReader()`, suma
  `byteLength` por bloque y llama a `reader.cancel()` en cuanto la suma supera
  `GZIP_MAX`. La salida no llega a existir completa por encima del límite.
- **Tests:** `tests/codec.test.js` — «el fallback DecompressionStream no
  materializa por encima del límite», «leerLimitado cancela al superar el
  límite».

### H9 (P1) — envenenamiento de la ventana anti-replay

- **Contrato:** un mensaje no autenticado nunca modifica el estado anti-replay.
- **Antes:** `registrar(meta.n)` se llamaba **antes** de `descifrar`. Un
  ciphertext inválido con `n` elevado movía `maxN` y dejaba fuera de ventana a
  los mensajes legítimos posteriores. Era una compensación deliberada (evitar el
  duplicado concurrente), pero el auditor la señala con razón.
- **Corrección:** el número pasa por un estado `pendientes`; `confirmar()` sólo
  se llama si el descifrado autentica, y `soltar()` lo retira si falla. La
  reserva se mantiene, así que dos repetidos concurrentes del mismo `n` siguen
  entregándose una sola vez.
- **Tests:** `tests/transport.test.js` — «un ciphertext inválido no envenena la
  ventana anti-replay», «dos repetidos concurrentes del mismo n sólo se entregan
  una vez».

### H10 (P1) — integridad incompleta de recursos externos

- **Contrato:** el manifiesto detecta cualquier modificación relevante de los
  recursos ejecutados o aplicados, y distingue un documento verificable de uno
  que depende de recursos externos no controlados.
- **Antes:** el manifiesto registraba `src`/`href` y dos atributos. Registrar la
  URL no acredita que el contenido siga siendo el firmado; cambiar `integrity`,
  `crossorigin` o `async` no rompía la firma.
- **Corrección:** se huellan `integrity`, `crossorigin`, `referrerpolicy`,
  `async`/`defer`/`nomodule` (scripts) y `integrity`/`crossorigin`/
  `referrerpolicy`/`disabled` (hojas); los booleanos van por **presencia**, no
  por valor. El manifiesto incorpora `politica` (`sriExigido`,
  `sinIntegridad`, `verificables`) y se exportan `sriDe`/`sriCoincide`, que
  calculan el resumen `sha384`/`sha256` del cuerpo. Sin SRI, el documento queda
  marcado como no verificable **dentro de la firma**.
- **Tests:** `tests/integridad.test.js` — «el manifiesto distingue recursos
  verificables de no controlados», «los atributos de carga y SRI quedan
  huellados», «sriDe/sriCoincide calculan el resumen del cuerpo».

### H11 (P2) — pruebas insuficientes de fuentes externas

- **Contrato:** una respuesta externa incorrecta nunca se transforma
  silenciosamente en datos aparentemente válidos.
- **Antes:** el parser de la portada del CSN se probaba sólo de pasada y, ante
  un cambio de estructura, devolvía `[]` en silencio: el documento quedaba con
  la colección viva vacía, aparentemente válida.
- **Corrección:** fixture de la portada real
  (`tests/fixtures/csn-portada-real.html`, capturada 2026-12-16), `parsearPortada`
  exportado y con avisos por campo ausente; una respuesta no vacía que no produce
  filas **falla** en `asegurarVivos()` en vez de escribir una colección vacía.
- **Tests:** `tests/gen-sismos.test.js` — «el parser de la portada contra la
  respuesta real», «una portada vacía o cambiada no se vuelve datos válidos».

### H12 (P2) — procedencia incorrecta de fechas

- **Contrato:** cada colección informa de su propia procedencia real.
- **Antes:** `marcaDeRecuperacion()` tomaba la caché más reciente de las dos y la
  estampaba en ambas, de modo que actualizar los datos vivos cambiaba la fecha de
  recuperación del catálogo histórico sin que éste se hubiera vuelto a descargar.
- **Corrección:** `fechasDeRecuperacion()` devuelve `{catalogo, vivos, hayCache}`
  con la fecha de cada caché; `examples/sismos.lwd` queda regenerado con las dos
  fechas distintas.
- **Tests:** `tests/gen-sismos.test.js` — «la procedencia de cada colección es la
  suya»; `tests/caso-sismos.test.js` — «la fecha de recuperación es
  determinista» (actualizado para exigir las dos fechas).

### H13 (P2) — protección insuficiente de la rama principal

- **Contrato:** la integración y la publicación están sujetas a controles
  verificables.
- **Corrección:** `main` protegida con la API (PUT
  `/repos/…/branches/main/protection`): cinco checks exigidos, `strict`
  (ramas al día), `enforce_admins`, sin force pushes ni borrados y **sin
  aprobación exigida** (ver el límite 2).
- **Evidencia reproducible:** un `git push` directo a `main` es **rechazado** por
  el servidor:
  `! [remote rejected] … (protected branch hook declined)`, con
  `remote: - Changes must be made through a pull request.` y
  `remote: - 5 of 5 required status checks are expected.`
- **Dos límites honestos** (repositorio personal, no de organización):
  1. GitHub sólo permite *restringir quién empuja* en repositorios de
     **organización**; la API respondió `422 Only organization repositories can
     have users and team restrictions`. En uno personal no se puede prohibir el
     push al propietario. Lo exigible de verdad son los **cinco checks**, y eso
     sí es control real.
  2. **No se exige aprobación, y no por olvido.** Configurada a 1, bloqueaba
     *todos* los merges: GitHub rechaza la autoaprobación
     (`422 Review Can not approve your own pull request`, comprobado) y con una
     sola cuenta no hay nadie más que aprobar. Una regla que bloquea el único
     camino no es un control, es un bloqueo. Con una **segunda cuenta** de
     escritura se sube a 1 y este aviso desaparece.
- **Firma de commits:** activa por SSH. Clave `livewebdoc@arena`
  (`SHA256:vPqDBLHOIoJDRUB3jBCEOwdfuBBKXJCEnhPDZl+i0iQ`) registrada como *signing
  key* (id `1435292`). Evidencia: el commit `6e217c5` de la rama
  `docs/gobernanza-rama` devuelve `verification.verified: true`,
  `reason: valid`, `signature` presente; en local, `%G?` = `G`. La historia
  anterior no puede firmarse retroactivamente: la garantía empieza en el primer
  commit firmado.

---

## AUD-011 — segunda auditoría externa (2026-12-15)

Hallazgos **H1–H7** (bugs reales) + **CI** (higiene) + fuzzing (mejora).

### H1 — `?visor=1` relajaba el enmarcado sin autorización

- **Contrato:** el visor aislado es el único que puede pedir un documento
  enmarcable, y debe probar que es quien dice ser.
- **Antes:** `cabecerasSeguridad()` quitaba `frame-ancestors 'none'` y
  `X-Frame-Options` si la URL contenía `visor=1` — un parámetro que cualquiera
  puede poner. Una página externa enmarcaba cualquier `.lwd`.
- **Corrección:** capacidad HMAC firmada con `LWD_VISOR_KEY`, extremo
  `/visor-clave` y verificación en tiempo constante (`crypto.timingSafeEqual`).
  Sin clave no hay emisión ni relajación.
- **Tests:** `tests/visor.test.js` — «sin clave no se relaja el enmarcado
  (AUD-011)», «con clave válida…», «una clave ajena o manipulada no abre el
  enmarcado».
- **Evidencia de fallo previo:** antes, `GET /informe.lwd?visor=1` devolvía una
  CSP sin `frame-ancestors` y sin `X-Frame-Options`. Ahora devuelve
  `frame-ancestors 'none'` y `X-Frame-Options: SAMEORIGIN`.

### H2 — sin presupuesto agregado de celdas

- **Contrato:** las cotas por campo no deben permitir la expansión
  filas × campos.
- **Antes:** `filas ≤ 2 M` y `campos ≤ 4096` se validaban por separado; el
  decodificador reservaba `new Array(nRows)` **antes** de validar el total.
- **Corrección:** `celdas = 5 000 000` por colección, validado con división
  entera **antes** de leer nombres o reservar columnas, en JS y Python.
- **Tests:** `tests/codec.test.js` «la suma filas×campos se rechaza antes de
  reservar columnas».
- **Evidencia de fallo previo:** con 4096 campos y 2 M de filas, el decode
  entraba al bucle de reservas; ahora rechaza con `presupuesto de celdas`.

### H3 — `varint` truncaba en JS y no en Python

- **Contrato:** un varint de más de 32 bits es un error, no un valor truncado.
- **Antes:** `src/codec.js` comprobaba `result > 4294967295` (correcto) pero el
  código histórico truncaba; `python/lwdpy/codec.py` enmascaraba con
  `& 0xFFFFFFFF`. JS y Python discrepaban en el dominio.
- **Corrección:** ambos rechazan con error si el resultado excede `0xFFFFFFFF`.
- **Tests:** corpus `tests/fixtures/codec-vectores.json.gz` (20 811 vectores, 61 KB),
  `tests/vector-codec.test.js` y `python/tests/test_varint.py`.
- **Dominio:** exhaustivo hasta 4 bytes (78⁴ combinaciones sobre los valores que
  importan) + 5 bytes sistemático + aleatorio con semilla fija + límites
  exactos (`0xFFFFFFFF`, `0x100000000`).
- **Diferencial:** definición de referencia en el generador del corpus,
  independiente de `src/codec.js` y de `lwdpy/codec.py`.

### H4 — booleano PLAIN inválido se colaba como `false`

- **Contrato:** sólo `0` y `1` son booleanos válidos.
- **Corrección:** `b !== 0 && b !== 1` → `CodecError` / `Error` en ambos
  runtimes.
- **Tests:** `tests/codec.test.js` (hostil: booleano PLAIN) y
  `tools/audit-codec.js`.

### H5 — delta sin rango `int32`

- **Contrato:** la suma acumulada de deltas permanece en `[-2³¹, 2³¹−1]`.
- **Corrección:** cota tras cada `svarint()` en JS y Python.
- **Tests:** `tests/codec.test.js` (hostil: delta fuera de rango) y
  `tools/audit-codec.js`.

### H6 — el manifiesto no cubría el `body`

- **Contrato:** la firma de documento cubre todo lo que se muestra.
- **Antes:** el modo `document-manifest` cubría bloques, vistas y runtime, pero
  no el `<body>` ni los `<style>`: se podía falsificar la presentación
  manteniendo íntegro el dato firmado.
- **Corrección:** manifiesto `v:2` con huella del `body` y de los `<style>`.
  Los `<meta>` quedan excluidos (la huella, la clave y la firma viven ahí).
- **Tests:** `tests/integridad.test.js` «el manifiesto detecta una presentación
  alterada (AUD-011)».
- **Evidencia de fallo previo:** un `body` alterado verificaba `ok:true` antes;
  ahora `ok:false`.

### H7 — sal fija y emisor autodeclarado

- **Contrato:** el KDF recibe una sal elegida por quien cifra; el emisor del
  sobre es el `nodeId` del documento.
- **Antes:** `SAL_DEMO = "livewebdoc"` como sal por defecto (una sal pública no
  añade secreto) y `emisor` iba en claro, sin verificación.
- **Corrección:** `derivarClave` exige sal (sin valor por defecto); el emisor
  por defecto es `opts.nodeId`, y el receptor con `nodeId` descarta los sobres
  de otro emisor.
- **Tests:** `tests/transport.test.js` «la sal es obligatoria (AUD-011)» y «el
  emisor se toma del nodeId y se verifica (AUD-011)».
- **Nota:** sin identidad criptográfica, la comprobación es por posesión de
  estado, no una autenticación; se documenta como tal.

### CI — Node 22 LTS, acciones fijadas a SHA, auditoría de dependencias

- Node `20` → **`22`** (LTS) en los dos jobs.
- `actions/checkout@v4`, `actions/setup-node@v4` y `actions/setup-python@v5`
  fijados a SHA (la versión se conserva en comentario).
- `npm audit --audit-level=high` en el job de verificación.
- `npm ci` ya estaba; se mantiene.

Pasar a Node 22 destapó dos fallos que Node 20 ocultaba; ambos se corrigieron
y se verificaron en los dos runtimes:

1. **Puertos al azar en los tests de servidor.** `serve.test.js`,
   `visor.test.js` y `security.test.js` elegían puerto en rangos solapados, y
   `arrancarCon` reutilizaba un puerto obsoleto. Con la concurrencia de un
   runner de 4 vCPU, el servidor no llegaba a escuchar y `npm test` fallaba a
   los 8 s. `serve.js` ahora informa del puerto real cuando se pide `0`, y los
   tres ficheros de test lo usan. Verificado 4 ejecuciones consecutivas con
   `--test-concurrency=4`: 259 pass, 0 fail.
2. **`audit-codec` comprobaba el mensaje de error.** Con Node 22 un gzip con la
   magic corrompida se rechaza con un `TypeError` de mensaje vacío (vía
   `DecompressionStream`); Node 20 lo reportaba como `Error` con texto. La
   aserción era `msg.length > 0`, así que el caso fallaba solo en Node 22. El
   contrato es «`unpack` rechaza», que es lo que se comprueba ahora.
3. **`build:examples` dependía de la red.** El paso de «build idempotente» de la
   CI descargaba el catálogo sísmico (4,6 MB de Zenodo) y la portada del CSN,
   porque `datasets/` no viaja en el repo. Si la red fallaba, `gen-sismos.js`
   salía con código 1 y el paso rompía. Ahora `gen-sismos.js --si-cache` sólo
   regenera si hay caché; si no, mantiene el `examples/sismos.lwd` versionado.
   Verificado en un clon sin `datasets/`: build idempotent, 0 fallos.

### Fuzzing / vectores de códec

- `tests/fixtures/codec-vectores.json.gz`: corpus versionado y generado con una
  definición de referencia (no con el código bajo prueba); se gzipa para no
  inflar el paquete (61 KB en vez de 987 KB).
- `tools/vector-codec.js`: runner JS↔referencia (`--json` para integrable).
- `tests/vector-codec.test.js` + `python/tests/test_varint.py`: conformidad en
  ambos runtimes.
- `tools/fuzz.js`: fuzzing general y **determinista** (mulberry32 con semilla)
  del códec, el núcleo (CRDT, consulta, gobernanza, `batch`, CSV, firma), la
  persistencia, el *streaming* y el transporte. `--semilla=N` reproduce una
  ejecución; `--solo=<nombre>` acota a un grupo. CI lo ejecuta con una semilla
  fija y una aleatoria.

### Fuzzing 0.2.2 — tres fallos reales encontrados y corregidos

`tools/fuzz.js` se escribió en 0.2.2 y en la primera ejecución ya encontró:

1. **La firma dependía del orden de las filas.** Con claves de texto, dos
   réplicas convergentes firmaban distinto (el `merge` deja el array en orden
   de inserción) y el anti-eco no se estabilizaba. Ahora las filas se ordenan
   por su forma canónica (JS y Python).
2. **La firma divergía entre JS y Python con claves no ASCII** (`á` frente a
   `á`, porque `json.dumps` escapa por defecto). Corregido con
   `ensure_ascii=False` y ordenación por unidades de UTF-16.
3. **El códec perdía surreales solitarios en silencio** (`TextEncoder` los
   sustituía por U+FFFD; el *fallback* los volcaba como WTF-8, que Python no
   lee). Ahora se **rechaza** la escritura con un error explícito.

Además, `stream.subscribe` entregaba **referencias vivas** a las filas (el
payload de un evento se reescribía con posteriores `insert`); ahora entrega
una copia.

### Empaquetado PyPI (`lwdpy`)

`python/pyproject.toml` se corrigió a la forma SPDX (`license = "MIT"` con
`license-files`, `setuptools>=77`, sin el clasificador de licencia obsoleto):
`python -m build` ya no emite avisos. Verificado:

- `twine check dist/*` → **PASSED** en el `sdist` y en la rueda.
- Rueda instalada en un `venv` limpio: `import lwdpy` resuelve desde
  `site-packages`, la CLI `lwdpy` arranca y `state_signature`, `query` y
  `agent_contract` responden.
- Metadatos de la rueda: `Name: lwdpy`, `Version: 0.2.2`,
  `License-Expression: MIT`, `Requires-Python: >=3.9`, `LICENSE` incluido.

Pendiente únicamente `twine upload` (requiere token de PyPI).

---

## AUD-017 — octava revisión externa (2026-12-17)

Informe `AUD-017`, sobre `v0.2.5` (`5763011`). Veredicto: **no aprobado para
cierre técnico**. `H14` queda **abierto** (P1) y `H18` **parcial** (P2); el
resto (`H1`–`H13`, `H15`, `H17`, `H19`) no se reabre. Ambos pendientes se
cierran en `66d9dd7` + `c7c9793` + `5777f4a` (PR #9 → `7da5179`) y se publican
como **`0.2.6`** (`v0.2.6` → `2ea23cd`, Release `486561956`).

### H14 (P1) — el ISIZE no autoriza la reserva

- **Rechazo del auditor:** la reserva exacta con el ISIZE permite que una
  entrada de 21 bytes declare 256 MiB y provoque una reserva de 256 MiB. El
  ISIZE es metadato de la entrada, no una autorización.
- **Corrección:** `inflateRaw(data, start, isize)` usa el ISIZE solo como
  **techo**; la capacidad parte de 4 KiB y crece con lo que el cuerpo produce
  (duplicando). `BufAcotado(capInicial, tope, mensaje)` admite `tope >= 0`
  (ISIZE 0 ≡ salida vacía) y el aviso de exceso es específico por ruta.
  `ISIZE > GZIP_MAX` se rechaza; `ISIZE == 0` rechaza el primer byte; el tamaño
  final debe coincidir exactamente con el ISIZE.
- **Presupuesto:** un solo buffer ≤ `min(GZIP_MAX, ISIZE)`; **pico concurrente
  < 2× la salida + la entrada** (demostrado por fronteras, más abajo).
- **Tests:** **H14-T01…T10** (ISIZE 0, ISIZE menor que la salida, ISIZE enorme,
  límites `GZIP_MAX`, CRC/ISIZE que no cuadra, simultáneas, límite global) y
  **H14-T11…T13** (frontera byte a byte, frontera por bloque y memoria externa
  real). El check de navegador infla `2^20` y `2^20 + 1`.

### H14 (P1) — segunda vuelta: el límite declarado era el mejor caso

- **Rechazo del auditor (sobre `0.2.6`):** la reserva basada en ISIZE se
  corrigió, pero **no estaba demostrado** que el crecimiento respetara el
  límite declarado de 1,5×. Era de hecho el **mejor** caso.
- **Corrección:** el límite real es **< 2× la salida + la entrada**, y se
  demuestra en las fronteras. Con el ISIZE como techo, la capacidad nunca pasa
  de la salida verificada; un salto deja vivos `viejo < salida` y
  `nuevo ≤ salida`. El peor caso es `salida = 2^k + 1` (solape
  `2^(k+1) + 1`).
- **Evidencia de frontera:**

  | salida | `pico` | `transitorio` | `transitorio`/salida |
  |---|---|---|---|
  | 4096 | 4096 | 0 | 0,00 |
  | 4097 | 4097 | 8193 | 2,00 |
  | 8191 | 8191 | 12287 | 1,50 |
  | 8192 | 8192 | 12288 | 1,50 |
  | 8193 | 8193 | 16385 | 2,00 |
  | 65536 | 65536 | 98304 | 1,50 |
  | 65537 | 65537 | 131073 | 2,00 |
  | 1 048 575 | 1 048 575 | 1 572 863 | 1,50 |
  | 1 048 576 | 1 048 576 | 1 572 864 | 1,50 |
  | 1 048 577 | 1 048 577 | 2 097 153 | 2,00 |

- **Tests nuevos:** `H14-T11` (byte a byte en `2^k` y `2^k ± 1`), `H14-T12`
  (por bloque en `leerLimitado`), `H14-T13` (memoria externa real: el
  crecimiento es del orden de la salida, no una pre-reserva). El check de
  navegador asienta `concurrente`, `transitorio` y `ampliaciones` en `2^20` y
  `2^20 + 1`.

### H18 (P2) — el validador sigue la policy documental

- **Rechazo del auditor:** `validarFilas` admitía `profundidadKm`/`magnitud`
  ausentes o `null`, pero la colección `vivos` las declara obligatorias.
- **Corrección:** `id` entero **positivo y seguro** (`Number.isSafeInteger`) y
  único; `profundidadKm` y `magnitud` **obligatorias**, finitas y dentro de
  **0–750 km** / **0–10**; `fechaLocal` obligatoria y real; `horaLocal`
  opcional pero real. Tests **H18-T01…T10**.

### Evidencia de la corrección

| Entrada hostil | Antes (0.2.5) | Después (`66d9dd7`) |
|---|---|---|
| ISIZE 256 MiB, cuerpo 1 byte | reserva 256 MiB | rechazo, `pico 4096` |
| ISIZE 0, salida no vacía | — | «ISIZE declara 0…», `pico 0` |
| ISIZE 1, 10 bytes de salida | — | rechazo inmediato |
| 1 MiB válido | `reservado == pico == 1 MiB`, `transitorio 0` | `reservado 1 MiB`, `pico 1 MiB`, `transitorio 1,5 MiB`, `ampliaciones 8`, `copias 0` |
| 1 MiB + 1 válido | — | `transitorio 2 MiB + 1` (el peor caso, ≈ 2×) |

### Instalación limpia independiente

`git clone --branch cierra-aud-017` en `/tmp/limpio017` + `npm ci`:
`npm ci` rc=0 · **308 tests, 0 fallos** (6 omitidos por RAM en el sandbox) ·
`validate` **97/0**. Repetido desde el tag `v0.2.6` (`/tmp/limpio026`): mismo
resultado.

---

| Release `v0.2.7` | etiqueta `v0.2.7` → `20ac7af` · Release `487163295` · PR #14 → `0688f56` (CI 5/5) |
| **Instalación limpia** (`git clone --branch v0.2.7`) | `npm ci` rc=0 · **316 tests, 0 fallos** · `validate` **97/0** |

## Cifras después de la segunda vuelta de AUD-017 (límite de memoria)

| Comprobación | Resultado |
|---|---|
| `npm test` | **316 tests, 0 fallos** (4 omitidos por RAM) |
| Frontera byte a byte (`H14-T11`) | `transitorio ≤ 2× salida` en `4096, 4097, 8191, 8192, 8193, 65536, 65537, 2^20, 2^20+1` |
| Frontera por bloque (`H14-T12`) | `leerLimitado` con trozos `4096+4096`, `4096+1`, `1+4096+4096`, `8192+1`, `8191+2`, `2^20+1`, `3+3+3`: `transitorio ≤ 2× salida` |
| Memoria externa real (`H14-T13`) | inflar 1 MiB → `process.memoryUsage().external` crece del orden de la salida (< 8×), no de 256 MiB |
| Navegador (Chromium) | `2^20` → `transitorio 1,5×`; `2^20 + 1` → `transitorio 2×`; `concurrente = transitorio + entrada` |
| `validate` | **97/0** · e2e Chromium **45/45** · `size-budget` **66,6 KB/68 KB** |

---

## Cifras después de la octava revisión (AUD-017)

| Comprobación | Resultado |
|---|---|
| `npm test` | **308 tests, 0 fallos** (4 omitidos por RAM) |
| e2e Chromium | **45/45** |
| e2e WebKit | **45/45** |
| WPT (harness real, Chromium) | **99 pruebas, 0 fallos** |
| Diferenciación JS ↔ Python | **1107 operaciones, 0 diferencias** |
| Suite Python (`unittest`) | **39 tests, OK** |
| Auditoría adversarial | **118 + 12 + 33 + 26 casos, 0 fallos** |
| Fuzz del códec | **3843 casos, 0 fallos** |
| Accesibilidad (axe-core, WCAG 2.2 AA) | **0 violaciones** en las 11 demos |
| Validación integral | **97 comprobaciones, 0 fallos** |
| Contratos de agente | **11/11** |
| Presupuesto de tamaño | **66,6 KB** (presupuesto 68 KB) |
| Inflado 1 MiB (Chromium/WebKit) | `pico 1 MiB` · `transitorio 1,5 MiB` · `ampliaciones 8` |
| Inflado 1 MiB + 1 (peor caso) | `transitorio 2 MiB + 1` (≈ 2×) · `pico 1 MiB + 1` |
| Fronteras `2^k` / `2^k ± 1` | `transitorio/salida ≤ 2,00` en los 10 tamaños |
| ISIZE 256 MiB con cuerpo corto | rechazado, `pico 4096` |

| Commit | `66d9dd7` + `c7c9793` + `5777f4a` (firmados SSH `livewebdoc@arena`) · PR #9 → `7da5179` |
| Release | `v0.2.6` → `2ea23cd` · Release `486561956` · PR #10 → `46c0506` (CI 5/5) |
| **Instalación limpia** (`git clone --branch v0.2.6` + `npm ci`) | rc=0 · **308 tests, 0 fallos** · `validate` **97/0** |
| PR #12 (post-tag) | divide las pruebas agrupadas: `npm test` **313** (309 pass, 4 skip), `H14-T01…T10` y `H18-T01…T10` uno a uno |

Pendiente de cierre humano: **pentest independiente** (plígo en
`docs/pentest-pliego.md`) y **evaluación humana de a11y/UX**
(protocolo en `docs/evaluacion-humana-a11y-ux.md`).

---

## Cifras después de la séptima revisión (AUD-016)

| Comprobación | Resultado |
|---|---|
| `npm test` | **296 tests, 0 fallos** (4 omitidos por RAM en el sandbox) |
| e2e Chromium | **45/45** |
| e2e WebKit | **45/45** |
| Diferenciación JS ↔ Python | **1107 operaciones, 0 diferencias** |
| Auditoría adversarial | **118 + 12 + 33 + 26 casos, 0 fallos** |
| Accesibilidad (axe-core, WCAG 2.2 AA) | **0 violaciones** en las 11 demos |
| Validación integral | **97 comprobaciones, 0 fallos** |
| Contratos de agente | **11/11** |
| Presupuesto de tamaño | **66,5 KB** (presupuesto 68 KB) |
| Inflado 1 MiB (Chromium/WebKit) | `concurrente == salida + entrada` · `transitorio 0` |
| `leerLimitado` (2 trozos) | `transitorio > pico` · `concurrente <= 2× salida` |
| ISIZE = `GZIP_MAX` con contenido inválido | reserva exacta + fallo estructural |
| ISIZE = `GZIP_MAX + 1` | rechazado con `pico == 0` |
| **Instalación limpia** (`git clone --branch v0.2.5` + `npm ci` en `/tmp/limpio025`) | `npm ci` rc=0 · **296 tests, 0 fallos** (6 omitidos por entorno) |
| Tag / Release | `v0.2.5` → `5763011` · Release `485770025` |

## Cifras después de la sexta revisión (AUD-015)

| Comprobación | Resultado |
|---|---|
| `npm test` | **290 tests, 0 fallos** (3 omitidos por RAM en el sandbox) |
| Diferenciación JS ↔ Python | **1107 operaciones, 0 diferencias** |
| Auditoría adversarial | **118 + 12 + 33 + 26 casos, 0 fallos** |
| Accesibilidad (axe-core, WCAG 2.2 AA) | **0 violaciones** en las 11 demos |
| e2e Chromium | **45/45** |
| e2e WebKit | **45/45** |
| Validación integral | **97 comprobaciones, 0 fallos** |
| Contratos de agente | **11/11** |
| Presupuesto de tamaño | **66,7 KB** (presupuesto 68 KB) |
| Inflado 1 MiB en Chromium/WebKit | `reservado == pico == 1 MiB` · `ampliaciones 0` · `copias 0` |
| ISIZE de 300 MiB (Chromium/WebKit/Node) | rechazado con `pico == 0` |
| **Instalación limpia** (`git clone --branch v0.2.4` + `npm ci` en `/tmp/limpio024`) | `npm ci` rc=0 · **293 tests, 0 fallos** (5 omitidos: 2 sin la caché `datasets/csn/`, 1 sin `BroadcastChannel`, 1 sin servidor, 1 por RAM) · `validate` 97/0 |
| Tag / Release | `v0.2.4` → `0e28cfd` · Release `485678889` |

## Cifras después de la quinta revisión (AUD-014)

| Comprobación | Resultado |
|---|---|
| `npm test` | **287 tests, 0 fallos** (285 en verde, 2 omitidos) |
| Suite Python | **39 casos, OK** |
| Diferenciación JS ↔ Python | **1107 operaciones, 0 diferencias** |
| Auditoría adversarial | **118 + 12 + 33 + 26 casos, 0 fallos** |
| Accesibilidad (axe-core, WCAG 2.2 AA) | **0 violaciones** en las 11 demos |
| e2e Chromium | **44/44** |
| Validación integral | **97 comprobaciones, 0 fallos** |
| Contratos de agente | **11/11** |
| Presupuesto de tamaño | **65,7 KB** (presupuesto 66 KB) |
| Inflado 64 MiB en Chromium | buffer exacto · **0 MB de delta en el heap JS** |
| **Instalación limpia** (`git clone` + `npm ci` en `/tmp/limpio`, rama `cierra-aud-014`) | `npm ci` rc=0 · **287 tests, 0 fallos** (4 omitidos: 2 sin la caché `datasets/csn/`, 1 sin `BroadcastChannel`, 1 sin servidor) · `build:examples` ok · `validate` 97/0 |

## Cifras después de la cuarta auditoría (AUD-013)

| Comprobación | Resultado |
|---|---|
| `npm test` | **284 tests, 0 fallos** (282 en verde, 2 omitidos) |
| Suite Python | **39 casos, OK** |
| Diferenciación JS ↔ Python | **1107 operaciones, 0 diferencias** |
| Vectores de códec | **20 811 / 20 811 conformes** |
| Auditoría adversarial | **118 + 12 + 33 + 26 casos, 0 fallos** |
| Accesibilidad (axe-core, WCAG 2.2 AA) | **0 violaciones** en las 11 demos |
| Validación integral | **97 comprobaciones, 0 fallos** |
| Contratos de agente | **11/11** |
| Presupuesto de tamaño | **65,7 KB** (presupuesto 66 KB) |
| CI | **5/5 SUCCESS** |

## Cifras después de la tercera auditoría (AUD-012)

| Comprobación | Resultado |
|---|---|
| `npm test` | **274 tests, 0 fallos** (272 en verde, 2 omitidos) |
| Suite Python | **39 casos, OK** |
| e2e Chromium | **44/44** |
| CI en `0dd6a91` | **5/5 SUCCESS** (3 motores + tests + accesibilidad) |
| Auditoría de accesibilidad (axe-core, WCAG 2.2 AA) | **0 violaciones** en las 11 demos |
| Vectores JS↔referencia | **20 811 / 20 811 conformes** |
| Diferenciación JS ↔ Python | **1107 operaciones, 0 diferencias** |
| Auditoría adversarial | **118 + 12 + 33 + 26 casos, 0 fallos** |
| Fuzzing general (semilla 20261216, 120 iteraciones) | **7687 casos, 0 fallos** |
| Validación integral | **97 comprobaciones, 0 fallos** |
| WPT (Chromium) | **99 pruebas, 0 fallos** |
| Contratos de agente | **11/11** |
| Presupuesto de tamaño | **65,1 KB** (presupuesto 66 KB) |

## Cifras después de la segunda auditoría (AUD-011)

| Comprobación | Resultado |
|---|---|
| `npm test` | **262 tests, 0 fallos** (260 en verde, 2 omitidos) |
| Suite Python | **39 casos, OK** |
| Vectores JS↔referencia | **20 811 / 20 811 conformes** |
| Diferenciación JS ↔ Python | **1107 operaciones, 0 diferencias** |
| Auditoría adversarial | **189 casos, 0 fallos** |
| Fuzzing general (semilla 20261216, 120 iteraciones) | **7687 casos, 0 fallos** |
| Validación integral | **95 comprobaciones, 0 fallos** |
| WPT (Chromium) | **99 pruebas, 0 fallos** |
| Diferencial shim ↔ WPT | **25 casos, acuerdo** |
| Contratos de agente | **11/11** |
| Presupuesto de tamaño | **64,4 KB** (presupuesto 66 KB) |
| `npm pack` (0.2.2) | 169 ficheros, 6,39 MB, shasum `ff205e94357e59e5…`, 0 menciones a `privado` |
| Empaquetado PyPI (`lwdpy` 0.2.2) | `python -m build` sin avisos; `twine check` **PASSED** en `lwdpy-0.2.2.tar.gz` y `lwdpy-0.2.2-py3-none-any.whl`; instalada la rueda en un `venv` limpio: `import lwdpy` desde `site-packages`, `lwdpy` CLI, firma, `query` y contrato OK; metadatos `License-Expression: MIT`, `Requires-Python: >=3.9`, `LICENSE` incluido |
| Paquete instalado (`.tgz` en un proyecto vacío) | `npm install` rc=0; 11 `.lwd` de ejemplo; `require("livewebdoc/src/core.js")` OK; `lwdpy` OK; `audit` 118/0, `audit-codec` 33/0, `audit-net` 26/0, `agent-check --strict` 11/11, `vector-codec` 20.811/20.811; `size-budget` y `build-lwd` avisan y salen con rc=0 sin `terser` | el paquete se instala y sus herramientas funcionan sin devDeps |
| Build de demos | byte-idéntico (dos pasadas) |

## El fallo intermitente de la CI y su causa raíz (AUD-018, `856411d`)

La CI del commit fusionado `856411d` dio **4/5**: «Tests, auditoría y
validación» falló con «tests 331, pass 326, fail 1» **sin nombre de test**,
mientras la primera pasada de `npm test` en el mismo job fue 0 fallos. Tres
pasadas locales también dieron 0, así que se investigó en vez de re-etiquetar.

**Causa raíz (dos factores).**

1. **El sandbox se había quedado sin RAM por un `tmpfs` lleno.** `/tmp` es un
   `tmpfs` de 992 MB que estaba al **100 %** por clones y artefactos de
   verificaciones anteriores; como un `tmpfs` **vive en RAM**, esos ~990 MB
   estaban restados a la memoria disponible (de ~1224 MB libres a ~120 MB). Con
   ese margen, el kernel mata cualquier proceso que reserve cientos de MB.
2. **`node --test <29 archivos>` ejecuta todos los archivos en un solo proceso**,
   así que la memoria de cada archivo se acumula. Al llegar al límite el kernel
   mata el proceso con `SIGKILL`, y el runner lo reporta como un **fallo del
   archivo**, no como un omito — de ahí el «fail 1» imposible de atribuir. El
   registro del kernel lo confirma: `Out of memory: Killed process … (node)
   anon-rss ~280 MB`.

Segundo factor: varios tests reservan cientos de MB (la bomba de 300 MB, los
trozos de 256 MiB, los dos presupuestos globales).

**Corrección (`0.2.9`).**

| Comprobación | Resultado |
|---|---|
| `npm test` | **331 · 329 · 0 fallos · 2 omitidos** (sólo dos inherentes: `BroadcastChannel` ausente y visor sin `BASE`) |
| Pico de `tests/codec.test.js` (tests pesados ejecutándose) | **606 MB** |
| Pico del test «presupuesto global de filas» | **50 MB** (antes 284 MB) |
| `npm run validate` | **97 comprobaciones, 0 fallos** (e2e de Chromium ejecutado) |
| `npm run python:test` | **45 OK** |
| `npm run cross:check` | **1107 operaciones, 0 diferencias** |
| `npm run audit` | **118 + 12 + 33 + 26 casos, 0 fallos** |
| `npm run agent:check -- --strict` | **11/11** |
| `npm run build:examples` | byte-idéntico |
| `npm run audit:a11y` | **0 violaciones** WCAG 2.2 AA |
| `node tools/fuzz.js --semilla=20261216` | **7687 casos, 0 fallos** |
| `npm run pentest` | **0 hallazgos** · 9 escenarios (A–I) · memoria medida en Chromium (pico RSS **121 MB**, heap **0,0 MB**) |
| `node tools/size-budget.js` | **69,3 KB / 70 KB** |
| Instalación limpia de `0.2.9` (`npm ci` + `npm test`) | `npm ci` **rc=0** (0 `ENOSPC`) · `npm test` **331 · 327 · 0 · 4** |
| Artefactos `0.2.9` | `livewebdoc-0.2.9.tgz` (6.885.916 B); rueda + sdist (`twine check` PASSED) |

**Instalación limpia de `v0.2.9`.** Clon de `arregla-caida-ci-029` (`d7a37aa`) en
un directorio vacío: `npm ci` **rc=0** sin un solo `ENOSPC` (antes del arreglo
llenaba el `tmpfs`), y `npm test` **331 · 327 · 0 fallos · 4 omitidos** — los
cuatro omisos son ambientales, no de RAM: dos de `caso-sismos` (no está la
caché `datasets/csn/`), uno de `stream` (`BroadcastChannel` ausente en
`node:test`) y el visor (no hay servidor en `BASE`).

**Deuda del presupuesto global (`AUD-012 H2`) — corregida en `0.2.9`.** El
presupuesto global se validaba antes de reservar **cada** colección, de modo que
un documento que lo supera en la **última** reservaba las anteriores: el test
«presupuesto global de filas» se quedó en **284 MB** de RSS antes de rechazar.
`decodeColumnar` hace ahora un **pre-escaneo** (recorre cabeceras y suma filas y
celdas sin reservar) y rechaza el documento antes de materializar nada: el pico
baja a **50 MB**. Los dos tests ya no llevan `siPocaRam`. Coste: ~1 KB de
runtime; el presupuesto de tamaño sube de 68 a **70 KB** (69,3 KB reales).

## AUD-019 — segunda revisión adversarial (2026-12-19)

**Veredicto del revisor: NO APROBADA** sobre `v0.2.9`, con tres hallazgos. Los
tres se **reproducen antes de corregir** (evidencia «falla antes» en
`/home/user/repro019.js`, `/home/user/repro2.js`, `/home/user/repro-hub.js`).

| ID | Severidad | Hallazgo | Corrección | Regresión |
|---|---|---|---|---|
| AUD-019-01 | P1 | `fileHub` seguía un **symlink** y escribía fuera (`writeFileSync` atraviesa el enlace) | rechazo de rutas enlazadas + escritura atómica (temporal + `rename`) | `tests/aud019.test.js` (2) + pentest **J** |
| AUD-019-02 | P1 | la fusión CRDT perdía un campo `__proto__` (`row[f] = v` sobre objeto normal) | `ponerCampo` con `defineProperty` en `mergeCrdtRow` | `tests/aud019.test.js` (2) + pentest **K** |
| AUD-019-03 | P2 | `offset: 0` y `limit: 0` se convertían en `null` (`\|\|`, `or None`) | `!= null` / `is not None` | `tests/aud019.test.js` (4) + `parser-diferencial` (1) + pentest **L** |

**Limitaciones del pentest señaladas y corregidas:**

- El muestreo de RSS era de 200 ms para un rechazo de ~6 ms: no demostraba el
  pico. Ahora **25 repeticiones** con muestreo de **15 ms** por motor.
- Sólo se medía en Chromium. Ahora se mide en **Chromium, Firefox y WebKit**
  (Firefox se omite en el sandbox si no arranca; se anota).

**Verificación de `0.2.10`:**

| Comprobación | Resultado |
|---|---|
| `npm test` | **340 · 338 · 0 fallos · 2 omitidos** |
| `npm run validate` | **97 comprobaciones, 0 fallos** |
| `npm run python:test` | **45 OK** |
| `npm run cross:check` | **1107 operaciones, 0 diferencias** |
| `npm run audit` | **189 casos, 0 fallos** |
| `node tools/fuzz.js --semilla=20261216` | **7687 casos, 0 fallos** |
| `npm run pentest` | **12 escenarios (A–L), 0 hallazgos** |
| `node tools/size-budget.js` | **dentro de 70 KB** |
| `npm run build:examples` | byte-idéntico |

## Gate de cierre de fase (`npm run fase`)

`tools/cierre-de-fase.js` es el instrumento que sostiene la firma de una fase.
No es parte de `npm test` y no opina: recopila evidencia y cae si algo no la
sostiene.

**Cinco barridas:**

1. **Identidad** — el árbol tiene que estar limpio; el veredicto queda atado a
   un commit, un hash de árbol y una versión coherente (`package.json`,
   `pyproject.toml`, `__init__.py`).
2. **Suites canónicas** — `npm test`, `validate`, `python:test`, `cross:check`,
   `audit`, `fuzz`, `size-budget`, idempotencia de las demos, `agent:check
   --strict` y `pentest`.
3. **Falsabilidad** — siete mutaciones inyectadas en una copia del árbol, cada
   una de las cuales **debe** volver rojo un test. Si un test no puede fallar,
   no es cobertura. Esto es lo que destapó tres coberturas falsas.
4. **Lectura adversaria** — recorrido del código por clases de fallo
   (`|| null`, asignación por clave, `writeFileSync`, `JSON.parse`,
   `Buffer.concat`, `Math.random`, `Number`/`parseInt`) con las ocurrencias
   que hay que revisar a mano.
5. **Veredicto** — `APROBADA` solo si las cinco barridas sostienen la firma.
   Las reservas (evaluación humana, Firefox omitido, PyPI, IANA) se declaran
   por escrito, no se esconden.

**Las siete mutaciones:** symlink en `fileHub`, escritura no atómica, `__proto__`
en `mergeCrdtRow` (las dos ramas), `offset || null`, `offset or None` en Python,
`GZIP_MAX` sin cota, y respuesta no-array en `stream`.

**Hallazgo del primer gate:** cuatro de las siete mutaciones no eran detectadas.
Dos causas: una mutación mal elegida (solo tocaba una rama) y **tres coberturas
falsas** (no existía ningún test para `stream` no-array, para la atomicidad de
la escritura ni para el `offset` 0 en Python). Las tres se corrigieron; el gate
volvió a dar verde en las siete.

El informe se escribe en `~/privado/cierres/cierre-<fecha>.md`, fuera del
repositorio, para no ensuciar el árbol que acaba de limpiarse.

