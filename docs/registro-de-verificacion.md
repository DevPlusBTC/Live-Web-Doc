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

## Cifras después de la remediación

| Comprobación | Resultado |
|---|---|
| `npm test` | **261 tests, 0 fallos** (259 en verde, 2 omitidos) |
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
