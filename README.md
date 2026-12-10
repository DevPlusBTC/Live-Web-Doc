# LiveWebDoc (LWD)

> **Documentos vivos de datos.** Un archivo `.lwd` contiene datos, vistas reactivas, procedencia y un contrato para agentes; el navegador lo evalúa incrementalmente, **sin backend y sin JavaScript obligatorio para las vistas**.

Estado: **v0.2 congelada** (P0 de producción cerrado; dos implementaciones independientes verificadas).

---

## Inicio rápido

1. Abre cualquiera de los ejemplos **`.html`** con doble clic (son HTML autocontenidos):

   - [`examples/informe.html`](examples/informe.html) — informe de ventas reactivo (pulsa «Simular venta»).
   - [`examples/catalogo.html`](examples/catalogo.html) — catálogo con filtro.
   - [`examples/procedencia.html`](examples/procedencia.html) — linaje y contrato de agente.
   - [`examples/gobernanza.html`](examples/gobernanza.html) — políticas ejecutables.
   - [`examples/red.html`](examples/red.html) — CRDT + streaming + transporte entre máquinas.
   - [`examples/agente.html`](examples/agente.html) — skill de agente e indexación.

   No necesitas servidor ni dependencias.

   > **Ojo con la extensión.** El formato del estándar es `.lwd`, pero los navegadores
   > no reconocen esa extensión y abren el archivo **como texto** (verías el código
   > fuente). Para abrirlo localmente usa la copia `.html` (que el empaquetador genera
   > automáticamente), o renombra el `.lwd` a `.html`. Servido por HTTP con
   > `Content-Type: text/html` (véase `tools/serve.js`) el `.lwd` se renderiza igual.

2. (Opcional) Sírvelos en local con el MIME correcto:

   ```bash
   node tools/serve.js examples 8080
   ```

   Importante: el servidor debe enviar `.lwd` como `text/html`; con `python -m http.server`
   el navegador lo descarga en vez de renderizarlo.

## Construir un `.lwd`

```bash
node tools/build-lwd.js examples/src/informe.json -o examples/informe.lwd
```

El JSON de entrada tiene `meta`, `schema`, `data`, `provenance`, `views` y `body` (HTML opcional). El generador inserta el runtime inline y produce un HTML autocontenido.

## Tests

```bash
npm install        # devDependencies: jsdom (tests), terser (build), playwright (e2e)
npm test
```

Incluye **183 tests**: semántica del núcleo (consultas, operadores, agregados, `distinct`, vistas encadenadas), **gobernanza ejecutable**, **códec columnar v2**, **CRDT e invariantes**, **red y transporte entre máquinas**, **persistencia e intercambio CSV**, **huella del contrato**, contrato de agente, **skill de agente e indexación**, empaquetado, **minificación del runtime**, runtime en navegador (jsdom) y **conformidad de las dos implementaciones**. Además, con navegadores reales (**39 comprobaciones e2e** por navegador, incluida la apertura local por `file://` de las 10 demos):

```bash
npx playwright install chromium firefox webkit
node tests/browser.test.js http://127.0.0.1:8080/            # chromium
node tests/browser.test.js http://127.0.0.1:8080/ firefox   # firefox
node tests/browser.test.js http://127.0.0.1:8080/ webkit     # webkit
# o varios a la vez:  BROWSERS=chromium,firefox,webkit node tests/browser.test.js
```

### Publicación (npm)

`package.json` lleva una lista `files` que incluye `src`, `tools`, `examples`,
`docs`, `tests`, `python` y los documentos raíz; **`datasets/` queda fuera** (es
la caché del caso real, no parte del paquete). Medido:

```bash
npm pack --dry-run --json
# 112 ficheros · desempaquetado 9,8 MB · tarball 5,75 MB
# incluye examples/sismos.lwd (3,36 MB); no incluye datasets/
```

### Segunda implementación (Python) y diferenciación

`python/lwdpy` es una **implementación independiente** del formato, escrita solo
con la biblioteca estándar de Python. Existe para probar que la spec no es
ambigua: el harness `tools/cross-check.js` ejecuta el mismo lote de operaciones
en JavaScript y en Python y compara los resultados.

```bash
npm run cross:check     # 1096 operaciones diferenciadas, 0 diferencias
npm run python:test     # la suite propia de Python (22 casos)
```

Cubre el códec columnar v2, los operadores y agregados, las vistas encadenadas,
la gobernanza, el linaje, el contrato y el CSV. Las fijas sintéticas
(`tests/fixtures/sintetico.lwd`) añaden RLE de booleanos, columnas JSON, nulos
y payload legible. Es el requisito que desbloquea el paso a **W3C Working Group**.

### Integración continua

`.github/workflows/ci.yml` corre todo en cada push y PR, en dos jobs:

- **`verificacion`** — `npm test` (incluida la conformidad JS↔Python), la suite
  Python, `cross:check`, la auditoría adversarial, `agent:check --strict`, el
  build idempotente y `validate` con el preview levantado.
- **`navegadores`** — e2e completo en **Chromium, Firefox y WebKit** en matriz.

```bash
act -j verificacion    # opcional: reproducir la CI en local con nektos/act
```

### Auditoría adversarial

Además de las suites, cuatro scripts buscan fallos que las pruebas felices no cubren (casos borde, corrupción, ciclos, convergencia):

```bash
npm run audit     # audit.js + audit-runtime.js + audit-codec.js + audit-net.js
```

El informe completo está en `docs/audit.md`.

### Validación integral

```bash
npm run validate   # 67 comprobaciones: suites, contratos, coherencia spec↔código, versionado, compatibilidad, segunda impl., CI, WPT, carta WG, enlaces y preview
npm run wpt         # 99 pruebas de conformidad (estilo web-platform-tests) en Chromium
npm run wpt:all     # la misma suite en Chromium, Firefox y WebKit
```

Comprueba que las suites pasan, que los 9 contratos son conformes, que los
operadores/agregados/API documentados existen en el código y viceversa, que los
enlaces internos resuelven y que el preview responde.

En la última pasada de la auditoría encontró y corrigió: vistas circuladas que agotaban la pila, `setData` que vaciaba una colección al recibir un no-array, `limit: 0`/`offset: 0` que se ignoraban, `fromCSV` que no entendía saltos de línea en campos entrecomillados, y `busHub` que no garantizaba convergencia si dos nodos arrancaban a la vez. Cada corrección tiene su test de regresión.

Un navegador que no pueda lanzarse en el entorno se reporta como **no disponible**, no como fallo. Los tres motores están verificados: Chromium 159, Firefox 159 y **WebKit 2.48 (motor de Safari 27.2)**. En el sandbox, Firefox y WebKit requieren las recetas de `docs/audit.md` (`npm run firefox:check` y `npm run webkit:check` las preparan y ejecutan); en un equipo con las dependencias, `node tests/browser.test.js <base> chromium,firefox,webkit` los cubre.

## Estructura

```
livewebdoc/
├─ src/
│  ├─ core.js          # núcleo semántico + CRDT (UMD, sin dependencias)
│  ├─ codec.js         # forma columnar v2 + gzip (UMD)
│  ├─ persist.js       # persistencia local (IndexedDB / memoria)
│  ├─ stream.js        # hub de red local: subscribe / stream / sync
│  ├─ transport.js     # transporte entre máquinas (bus, HTTP, carpeta)
│  └─ lwd.js           # runtime del navegador (custom elements + render)
├─ tools/
│  ├─ build-lwd.js     # empaquetador .lwd (JSON-LD + runtime inline)
│  ├─ build-sitemap.js # sitemap.xml + robots.txt para los .lwd
│  ├─ agent-check.js   # verificador de contrato de agente
│  ├─ gen-agente.js    # genera la fuente del demo de agentes
│  ├─ gen-sismos.js    # caso real: catálogo CSN → examples/sismos.lwd
│  ├─ serve.js         # servidor estático con el MIME correcto
│  ├─ lwd-load.js      # carga un .lwd en Node (para la diferenciación)
│  └─ cross-check.js   # diferenciación JS ↔ Python
├─ examples/
│  ├─ src/*.json       # fuentes de los demos
│  ├─ *.lwd            # demos en el formato del estándar
│  └─ *.html           # copias para apertura local (doble clic)
├─ python/             # SEGUNDA IMPLEMENTACIÓN (independiente, solo estándar)
│  ├─ lwdpy/
│  │  ├─ codec.py      # decodificador columnar v2
│  │  ├─ engine.py     # consultas, vistas, gobernanza, exportación
│  │  ├─ parser.py     # lee el .lwd (HTML autocontenido)
│  │  └─ cli.py        # CLI + modo por lotes
│  └─ tests/           # suite propia (22 casos)
├─ tests/              # tests (node:test + jsdom) y e2e (playwright)
│  ├─ record.js        # utilidad: capturas de los demos en Chromium
│  ├─ cross-impl.test.js # conformidad JS ↔ Python
│  └─ fixtures/        # fijas sintéticas (RLE, JSON, nulos, payload legible)
├─ datasets/           # caché del caso real (catálogo CSN, no versionado)
├─ .github/workflows/  # CI: verificación + e2e en Chromium/Firefox/WebKit
├─ docs/               # anexos (contrato de agente, propuesta, auditoría)
├─ vision.md           # explainer / visión
├─ spec-v0.md          # especificación v0.2
└─ README.md
```

## Decisiones de diseño (v0)

- **On flight:** la base de datos vive en memoria; el archivo es la fuente portátil.
- **Reactivo:** push-pull, lotes transaccionales y early cutoff.
- **Declarativo:** las vistas se declaran en el markup; el JS es opcional.
- **Verificable:** linaje por vista (fuente, consulta, fecha, transformación).
- **Gobernable:** las políticas por colección se ejecutan en cada escritura (no son solo metadatos).
- **Autocontenido:** HTML válido + runtime inline; abre en cualquier navegador.
- **Datos en v0:** binario columnar comprimido en `<lwd-data>` (sin texto legible en el HTML); JSON legible solo con `--json` para depurar. Persistencia local opcional.

## Gobernanza ejecutable

Las políticas se declaran por colección y el runtime las aplica de verdad: una operación que las viole lanza `PolicyError` y emite un evento `lwd:policy`.

```json
"policies": {
  "ventas": { "required": ["id","monto"], "types": { "monto": "number" },
              "unique": ["id"], "maxRows": 10000,
              "retention": { "field": "fecha", "maxDays": 365 } },
  "saldo":   { "readOnly": true },
  "privada": { "noExport": true }
}
```

Reglas: `required`, `types`, `unique`, `maxRows`, `readOnly`, `immutable`, `retention`, `noExport`.
API: `policies()`, `policyFor()`, `checkRow()`, `validate()`. Demo: `examples/gobernanza.html`.

## Forma columnar comprimida (por defecto)

El `.lwd` es **autocontenido pero sin datos hardcodeados**: los valores viajan en `<lwd-data>` como binario columnar comprimido, **no como texto en el HTML**. Así el documento no se puede "leer" por encima y pesa mucho menos.

```bash
node tools/build-lwd.js examples/src/escala.json -o examples/escala.lwd        # columnar+gzip (por defecto)
node tools/build-lwd.js examples/src/escala.json -o /tmp/x.lwd --json         # legible, solo depuración
```

El códec (`src/codec.js`, sin dependencias) escribe una columna por campo y **elige solo la codificación más compacta para cada columna**, como Parquet/Arrow: `dict` (diccionario + índices varint) para textos, `delta` (delta + zigzag varint) para enteros, `rle` (tramos) para booleanos, y `plain` para floats y JSON. Cada columna declara su codificación en la cabecera `LWD2C`, y el decodificador rechaza lo que no entiende.

Medido con 5000 filas × 7 columnas (Node 20):

| | bytes |
|---|---|
| JSON | 555.894 |
| JSON + gzip | 62.854 |
| **columnar v2 + gzip** | **31.697** |

**49,6 %** de ahorro frente a JSON+gzip. Decodificación completa: **6 ms**. Demo: `examples/escala.html`.

Atributos: `format="columnar"` y `encoding="gzip"` (este último se omite con `--no-gzip`).

**Descompresión propia.** El runtime incluye un inflador DEFLATE/GZIP (con verificación de CRC32 e ISIZE y límite de salida) porque `DecompressionStream` de Firefox 159 tarda ~21 s en descomprimir 0,4 KB (Chromium: 49 ms). Con el inflador, Firefox pasa de 21 s a 0,8–2,2 s por documento. `tests/inflate.test.js` comprueba el inflador contra `zlib.gunzipSync` (20 casos, niveles 0/1/6/9, flags FNAME/FEXTRA/FCOMMENT, corrupción y bomba de compresión). En Node se usa `zlib.gunzipSync`; `DecompressionStream` queda como último recurso.

### Peso del documento

El runtime viaja **inline** (autocontenido), así que es casi todo el peso de un documento pequeño. El build lo **minifica** con `terser` (dependencia de desarrollo, sólo para el build): el runtime inline queda en **57,3 KB** (codec 13,3 · persist 2,3 · core 26,9 · stream 2,4 · transport 4,5 · runtime 7,9).

| demo | Ola 3b (histórico) | actual (Ola 5) |
|---|---|---|
| `informe` | 56,7 KB | **64,6 KB** |
| `catalogo` | 55,6 KB | **63,6 KB** |
| `procedencia` | 55,2 KB | **62,9 KB** |
| `gobernanza` | 57,7 KB | **65,8 KB** |
| `persistido` | 57,4 KB | **65,2 KB** |
| `red` (CRDT) | 58,1 KB | **65,6 KB** |
| `agente` (skill) | — | **66,7 KB** |
| `consultas` | — | **65,5 KB** |
| `escala` (5000 filas) | 96,3 KB | **104,0 KB** |
| `sismos` (caso real, 118.004 filas) | — | **3364,4 KB** |

La red y el transporte suman **~6,9 KB** minificados (stream 2,4 + transport 4,5: estampas + `BroadcastChannel` + `setNodeId` + bus): es el precio de la autonomía, frente a pagar un servidor y escalarlo.

```bash
node tools/build-lwd.js examples/src/escala.json -o examples/escala.lwd --no-minify   # sin minificar
```

`npm run build:examples` reconstruye las 10 demos **y** el índice (`examples/src/index.html` → `examples/index.html`), así que borrar las salidas no deja el preview vacío. Ojo: `rm examples/*.html` destruye el índice generado; el origen está en `examples/src/`.

Sin `terser` el build sigue funcionando y lo avisa por consola; el `.lwd` generado no depende de nada.

**El runtime está en su suelo.** Minificación por módulos o como bundle único da lo mismo (57,3 KB con la red, el transporte y el inflador) y las opciones agresivas (`unsafe`, `passes: 2`) sólo sacan <2 %: el 89 % de un documento pequeño es runtime, y esa es la factura del autocontenido. Bajar más exigiría recortar características del estándar.

### Transporte

Al servir los `.lwd` por HTTP, la compresión de transporte es la palanca grande:

| `informe.lwd` (actual) | bytes |
|---|---|
| archivo | 64,6 KB |
| **gzip** | **20,5 KB** (−68 %) |
| **brotli** | **18,0 KB** (−72 %) |

`tools/serve.js` ya los sirve comprimidos (elige brotli o gzip según `Accept-Encoding`, sólo si el resultado es más pequeño). Esto **no** aplica a `file://`: abierto con doble clic no hay servidor que comprima.

## Persistencia local e intercambio

El documento puede guardar su estado en el navegador (IndexedDB) y restaurarlo después, sin servidor. El estado usa el mismo binario columnar comprimido (`LWD2S`):

```js
await document.lwd.save();      // { id, rows, persistent }
await document.lwd.load();      // restaura (null si no hay)
await document.lwd.clearState();
```

La identificación por defecto es `meta.name`; sin COOP/COEP ni Workers. Si no hay IndexedDB degrada a memoria.

**Intercambio tabular:** `toCSV(name)`, `fromCSV(name, text)` (con coerción por el esquema) y `exportCSV()`. La cabecera sale de `<lwd-schema>`, el CSV escapa comas y comillas, y un valor no numérico en un campo numérico **lanza** un error claro en vez de propagar `NaN`.

**Lotes:** `batch(fn)` es transaccional: si algo falla a mitad, se restaura el estado previo. La persistencia (`save()`) guarda **todo** el estado, incluidas las colecciones `noExport` (persistir no es exportar; `export()` sí las excluye).

> **La clave de la persistencia es por origen**: IndexedDB es distinto para cada dominio, así que el estado guardado desde `127.0.0.1:8080` no aparece si abres el mismo `.lwd` desde otro dominio (p. ej. el live preview). Puedes fijarla con `save({ id: "mi-informe" })`.

## Red local: CRDT y streaming

Sin servidor: los documentos comparten estado por CRDT y reaccionan a fuentes vivas.

```js
const hub = document.lwd;

hub.subscribe("ventas", (e) => console.log(e.collections, e.revision, e.rows));
hub.stream("ventas", { interval: 5000, pull: () => fetch("/api/ventas").then((r) => r.json()) });
const s = hub.sync();                 // BroadcastChannel: sincroniza pestañas del mismo origen
s.soportado; s.canal; s.stop();

hub.mergeState(otroDocumento.export());  // fusiona estado de una réplica
hub.mergedWith(otro.export());           // fusión en una copia (no muta)
hub.setNodeId("replica-2");              // identidad propia ANTES de escribir
hub.netStats();
```

**Modelo CRDT:** cada campo lleva una estampa `{ l, w, n }` (reloj Lamport + reloj de pared + identificador de nodo). La fusión toma, campo a campo, el valor con la estampa mayor — **conmutativa, asociativa e idempotente** — y los borrados son tumbas con estampa (borrado posterior gana, modificación posterior revive). Sólo fusionan las colecciones declaradas `crdt: true` en `policies` (y exigen clave). La fusión es **aditiva**: nunca descarta datos; si supera `maxRows`, lo notifica por `onChange` en vez de recortar.

**Identidad:** el nodeId viaja en `export()`/`snapshot()`. Para crear una réplica escribe con `setNodeId(id)` antes de la primera escritura: reasignar `nodeId` a mano no regenera el reloj y produciría escrituras con identidad falsa. Dos pestañas del mismo origen comparten nodeId a propósito (el runtime lo genera al cargar), y `sync()` las mantiene iguales sin rebote.

La demo `examples/red.html` lo muestra con una réplica simulada, un stream y sync entre dos pestañas.

> **Red real:** el runtime ya emite y fusiona; conectar réplicas en máquinas distintas es elegir un transporte (WebSocket, WebRTC, S3/HTTP, iroh) y alimentar `mergeState`. Eso queda para Ola 4; hoy la red local demuestra que el modelo es el correcto y no necesita servidor para funcionar en origen.

**Límites verificados de `sync`** (no los prometas de más):
- Funciona entre **pestañas hermanas** del mismo contexto de almacenamiento.
- **No cruza contextos aislados** (perfiles distintos, incógnito): `BroadcastChannel` está acotado al contexto, no al origen. El e2e fija este límite con una comprobación negativa.
- Es local: no hay servidor, ni cuenta, ni sesión.

### Transporte entre máquinas (Ola 3b)

El CRDT es transport-agnóstico: `mergeState` acepta el estado de cualquier origen. `src/transport.js` da tres adaptadores, **todos sin backend propio**:

```js
// 1) Bus inyectado: WebSocket, WebRTC, postMessage… son implementaciones de esto
const bus = new WebSocket("wss://…");
lwd.connect({ send: (m) => bus.send(JSON.stringify(m)), onMessage: (f) => bus.onmessage = (e) => f(JSON.parse(e.data)) });

// 2) HTTP a archivos estáticos: funciona con GitHub Pages, S3 o nginx
lwd.connect({
  tipo: "http",
  baseURL: "https://cdn.ejemplo.test/lwd",
  peers: ["replica-2"],                    // nodeIds a los que leer
  publish: (state) => PUT("https://…/lwd-replica-1.lwd.json", state),  // opcional: dónde escribir
  interval: 1500
});

// 3) Carpeta compartida (Node): dos procesos, o Dropbox/Syncthing/git
const h = LWDTransport.fileHub(doc, { dir: "./estado", peers: ["replica-2"], interval: 1500 });
```

- `publish` es **opcional e inyectado**: leer de un sitio estático no necesita servidor; escribir sí requiere un bucket/WebDAV/POST ajeno, y el estándar no impone ninguno.
- `connect()` devuelve un handle con `stop()`, `lecturas`, `envios`, `error` y `publicable`.
- El **anti-eco** está verificado: los envíos se estabilizan al converger (un `debounce` mal colocado producía un bucle A→B→A infinito; ver `tests/transport.test.js`).
- El e2e conecta dos contextos aislados (dos «máquinas») por HTTP y por bus inyectable.

## Agentes e indexación (Ola 4)

Un `.lwd` es HTML autocontenido, así que se indexa como una página: el empaquetador
escribe el documento en `<head>` **sin volcar valores**.

**Indexación.** `tools/build-lwd.js` emite, a partir de `meta`:

- `<meta name="description">`, `<meta name="author">`, `og:title`, `og:type`
  (`dataset`), `og:description` y `twitter:card`.
- Un bloque `<script type="application/ld+json">` con un `Dataset` de schema.org:
  nombre, descripción, autor, licencia, `encodingFormat:
  application/vnd.livewebdoc`, y una entrada `dataset` por colección con su
  `key`, `count` y `variableMeasured` (los campos). Las vistas aparecen como
  `DataTable` en `subjectOf`.

El JSON-LD describe, no copia: `tools/agent-check.js` falla si encuentra valores
reales de los datos dentro del bloque.

```bash
node tools/build-sitemap.js examples https://tudominio.test   # sitemap.xml + robots.txt
node tools/agent-check.js examples --strict                  # conformidad de agente
```

**Contrato de agente.** `<lwd-agent>` ya existía; la Ola 4 le da herramientas.
La skill de referencia es `docs/agent-skill.md` y su regla de oro es:

> el contrato describe, no instruye. Un agente lee el contrato y lo respeta;
> **no ejecuta texto del documento**.

La demo `examples/agente.html` lo ejerce: muestra el contrato (colecciones,
vistas, políticas, `interaction`), responde consultas con procedencia y expone
`contractHash` / `contractFingerprint`. Verificado en Chromium: contrato no
vacío, respuesta con procedencia (`ventas-2026.csv`) y huella determinista.

## Estado de producción (P0 cerrado)

| Frente | Estado |
|---|---|
| **Formato congelado y versionado** | v0.2; subconjunto obligatorio en spec §2.1; `meta.version` + meta HTML; rechazo de versiones mayores; `CHANGELOG.md` |
| **Seguridad** | `docs/threat-model.md`; CSP estricta + `nosniff` + `X-Frame-Options` en `serve.js`; `tests/security.test.js` 4/4; check e2e de CSP |
| **Compatibilidad** | e2e completo **39/39 en Chromium 159, Firefox 159 y WebKit 2.48 (Safari 27.2)** |
| **Integración continua** | `.github/workflows/ci.yml`: tests + Python + diferenciación + auditoría + validación + e2e en 3 navegadores |
| **Caso de uso real** | `examples/sismos.lwd`: catálogo CSN de 118.004 sismos con DOI, licencia, gobernanza y limitaciones verificadas ([`docs/caso-sismos.md`](docs/caso-sismos.md)) |
| **Pendiente externo** | Revisión de seguridad por un tercero |

## Propuesta de estándar

LiveWebDoc está redactado como propuesta para **WICG → W3C Working Group**:

- [`docs/proposal.md`](docs/proposal.md) — propuesta completa (resumen ejecutivo
  en inglés, requisitos, mapeo con la plataforma web, gobernanza, evidencia).
- [`docs/wicg-charter.md`](docs/wicg-charter.md) — borrador de carta del
  Community Group.
- [`docs/wg-charter.md`](docs/wg-charter.md) — borrador de carta de **Working
  Group**, acotada al subconjunto obligatorio (`spec-v0.md` §2.1): entregables,
  calendario, criterios de éxito, coordinación, gobernanza, licencias y
  riesgos.

El argumento central: **no requiere API nueva del navegador**; compone primitivas
existentes (custom elements, IndexedDB, `BroadcastChannel`, `CompressionStream`,
`crypto.subtle`, `fetch`) en un formato de documento verificable.

## Semántica del núcleo (Ola 5)

`query` y las vistas comparten la misma definición. Operadores de `where`:
`==`, `!=`, `>`, `>=`, `<`, `<=`, `in`, `notIn`, `contains`, `startsWith`,
`endsWith`, `between`, `like`, `isNull`, `isNotNull`, `ieq` y los lógicos
`$and`, `$or`, `$not`, `$nor`.

- `like` usa comodines SQL (`%`, `_`) y **escapa** el patrón: nunca se evalúa como
  regex, así que `".*"` no matchea todo.
- `ieq` compara cadenas sin distinguir mayúsculas.
- `isNull`/`isNotNull` tratan `null` como valor.
- Agregados: `sum`, `count`, `avg`, `min`, `max`, `first`, `last`,
  `countDistinct` (cuenta `null` como valor distinto) y `median`.
- `distinct: true` deduplica **tras** la proyección: `select: ["region"]` deja una
  fila por región.
- **Vistas encadenadas:** una vista con `fromView` toma el resultado de otra;
  `viewProvenance("top")` devuelve la cadena completa y la fuente final.

```js
document.lwd.query({ from: "ventas", select: ["region"], distinct: true });
document.lwd.query("ventas", { where: { region: { like: "N%" } } });
document.lwd.viewProvenance("top");
// → { chain: [{view:"top",from:"grandes"}, {view:"grandes",from:"por_region"},
//            {view:"por_region",from:"ventas",source:{source:"ventas-2026.csv"}}] }
```

Demo: `examples/consultas.lwd` (7 casos de operador + agregados + cadena de 3 saltos).

## Compatibilidad

El polyfill apunta a **Chrome/Edge 100+, Firefox 113+, Safari 16.4+** (lo que exige `CompressionStream`/`DecompressionStream`). `document.lwd.capabilities()` informa en tiempo de ejecución de lo que hay disponible: sin compresión, un documento `format="columnar" encoding="gzip"` no puede decodificarse y el runtime lo avisa; sin IndexedDB, la persistencia degrada a memoria sin romper; `crypto.subtle` solo existe en contexto seguro (HTTPS o `localhost`), y si falta la huella usa FNV-1a.

## Seguridad

El modelo de amenaza está en [`docs/threat-model.md`](docs/threat-model.md).
Resumen: un `.lwd` **es código** (no abrir de fuentes no confiables); contiene
los datos; `tools/serve.js` envía una **CSP estricta** (`default-src 'none'`,
`object-src 'none'`, `frame-ancestors 'none'`, `connect-src 'self'`) con
`X-Content-Type-Options: nosniff` y `X-Frame-Options: SAMEORIGIN`. El binario
se valida (cabecera, índices, CRC32, ISIZE, tope de 256 MB) y los documentos
malformados no cuelgan el runtime (`tests/security.test.js`, 4/4).

## Limitaciones verificadas

Cada limitación declarada está comprobada; nada queda como enunciado.

**1. Los tres motores verificados con el e2e completo: Chromium 159, Firefox 159 y WebKit 2.48.**
* **Chromium, Firefox y WebKit superan el e2e completo** (**39/39** en los tres). WebKit 2.48 es el motor de **Safari 27.2**, así que Safari queda cubierto sin necesidad de un Mac.
* En el sandbox, Firefox y WebKit necesitan receta (sin `sudo`): `apt-get download` + `dpkg-deb -x` a rutas de usuario, y en el caso de WebKit además compilar `libyuv.so.0` (no está empaquetado en Debian trixie). `npm run firefox:check` y `npm run webkit:check` preparan el entorno y ejecutan el e2e; la receta completa está en `docs/audit.md`.
* **Causa raíz que frenaba WebKit** (ya resuelta): no era el runtime. Faltaban bibliotecas de sistema y, además, Playwright comprueba con `/sbin/ldconfig -p` —que ignora `LD_LIBRARY_PATH`— mientras `pw_run.sh` y `minibrowser-wpe/MiniBrowser` sobrescriben `LD_LIBRARY_PATH`, descartando las rutas del usuario. Por eso seguía fallando con `libgstreamer-1.0.so.0` aunque ya estuviera extraída.
* El runtime **no usa ninguna API exclusiva de Chromium**: `CompressionStream`/`DecompressionStream` (con inflador propio de respaldo), `BroadcastChannel`, `indexedDB`, `crypto.subtle`, `TextEncoder`/`TextDecoder`, `customElements` y `CustomEvent`. Reproducir:
```bash
grep -rnE "chrome\.|webkit|moz[A-Z]" src/ tools/     # cero coincidencias
```

**2. `sync` no cruza contextos aislados.**
Verificado en Chromium: dos pestañas hermanas **sí** se sincronizan; dos contextos aislados (perfiles/incógnito) **no**, porque `BroadcastChannel` está acotado al contexto de almacenamiento y no al origen. El e2e incluye la comprobación negativa para que el límite no se prometa de más.

**3. La red entre máquinas distintas (resuelta en Ola 3b).**
El runtime emite y fusiona, y la fusión es transport-agnóstica. `src/transport.js` aporta tres transportes sin backend: bus inyectado (WebSocket/WebRTC/postMessage), HTTP-polling a un archivo estático con publicación inyectada, y carpeta compartida. Verificado en Node (`tests/transport.test.js`) y en Chromium con **dos contextos aislados** convergiendo por HTTP y por bus. Los tres implementan anti-eco por firma: sin él, dos réplicas entran en un bucle infinito (medido: 11 envíos en 2 s → 2).

**4. `stream` con una fuente HTTP real.**
Verificado con `fetch()` interceptado por `page.route`: `pull: () => fetch('/fuente.json').then(r => r.json())` aplica los datos y los errores de un ciclo no detienen el stream.

**5. Compresión de transporte y `file://`.**
Verificado: `tools/serve.js` comprime (brotli/gzip, sólo si encoge) y en `file://` no hay servidor que comprima, pero el binario embebido se descomprime en el navegador con `DecompressionStream` (la demo `red` arranca en `file://` con 3 filas y sin errores).

**6. Apertura local del `.lwd`.**
Verificado: el navegador no reconoce la extensión y lo descarga; con `Content-Type: text/html` funciona, y por eso cada build emite la copia `.html` para doble clic.

**7. `jsdom` no implementa `CompressionStream`.**
Verificado: por eso `tests/runtime.test.js` compila con `{ json: true }`; el binario se verifica en navegador.

**8. Caso de uso real con procedencia y limitaciones verificadas.**
`examples/sismos.lwd` publica el catálogo sísmico del CSN (118.004 eventos,
DOI `10.5281/zenodo.13146436`, CC-BY-4.0) más una colección viva de la portada.
El test `tests/caso-sismos.test.js` **recuenta el CSV de forma independiente** y
contrasta el documento: 118.004 filas, 8.694 sin magnitud, magnitud máxima 8,8,
el 27F (2010-02-27 06:34 UTC, 8,8, −36,260371/−73,194144), macrozonas que suman
el total y `por_anio` año a año. También verifica que `readOnly` bloquea
`insert`, que la vista encadenada declara su origen y que la procedencia
declara su limitación (las réplicas son un **piso, no un censo**). La medición
de peso es honesta: columnar+gzip **3.286 KB** frente a JSON crudo 19,3 MB, pero
en subconjuntos pequeños **empata** con JSON+gzip (dentro del 10 %). Documentado
con evidencia en [`docs/caso-sismos.md`](docs/caso-sismos.md).

**9. Escala verificada con 1.000.000 de filas.**
Medido en Chromium (códec + runtime): carga completa **3,1 s** (`ready` 1,3 s; agregado 492 ms; `renderAll` 25 ms con `limit: 50`; filtro 445 ms) y **20 KB** de documento (el JSON crudo pesa 88,2 MB: 5111× menos). En Node: `pack` 2,9 s, `unpack` 538 ms, RSS 151→397 MB. El límite real es la interfaz, no el motor: renderizar un millón de filas en el DOM no es razonable, y para eso las vistas tienen `offset`/`limit`. Reproducir: `tests/inflate.test.js` (bomba de 8 MB) y la demo `escala` (5.000 filas).

## Seguridad

- **Un `.lwd` es código**: ejecuta el runtime inline y el HTML de `body`. Trátalo como un `.html`: no lo abras desde fuentes no confiables. La procedencia describe el origen de los datos, pero no es garantía criptográfica.
- **Los datos no generan HTML**: el render usa `createElement` + `textContent` (ningún `innerHTML`/`document.write`). Un valor `<script>…</script>` se muestra como texto. No hay `eval` ni `new Function`, y las vistas son declarativas.
- **La gobernanza se aplica en todas las escrituras**: `insert`, `update`, `remove`, `setData` (incluida la unicidad en toda la colección), `fromCSV` y al restaurar estado. Si un estado restaurado viola las políticas, se notifica por `onChange` en vez de aceptarse en silencio.
- **El decodificador valida** cabecera, versión, codificación por columna e índices de diccionario: ante datos corruptos lanza un error explícito.
- **Sin prototype pollution:** los clones y el merge de `update` definen las claves con `defineProperty`, así que una clave `__proto__` en los datos queda como propiedad propia y no altera el prototipo. Lo mismo aplica a las estampas CRDT: una estampa con `n: "__proto__"` no contamina.
- **Accesibilidad (WCAG AA):** el CSS generado mantiene el texto atenuado por encima de 4.5:1 en modo claro y oscuro (`tests/a11y.test.js` lo calcula), y todo documento declara `lang`, `<title>`, `viewport` y `color-scheme: light dark`.
- **`query` acepta dos formas:** `query(name, opts)` (array de filas, histórica) y `query({ from, select, where, groupBy, orderBy, offset, limit })` (la definición de las vistas, con agregados). Sin esta última, los agregados sin `groupBy` devolvían un array vacío (fallo real corregido).
- **`export()` conserva las políticas** (`policies` en la raíz): sin ellas, un documento re-cargado perdería la gobernanza y el modo CRDT (fallo real corregido y cubierto en `tests/crdt-invariants.test.js`).
- Las políticas son reglas de integridad en el mismo hilo, no una sandbox frente a código malicioso.
- El build usa `terser` sólo para minificar; el documento generado no depende de nada.

## Capacidades y huella del contrato

```js
document.lwd.capabilities();        // compression, indexedDB, subtleCrypto, secureContext, persistBackend…
document.lwd.contractHash();        // { algorithm: "fnv1a64", hex } — síncrono, excluye generatedAt
await document.lwd.contractFingerprint(); // SHA-256 si hay crypto.subtle; si no, FNV-1a
```

`capabilities()` permite a una app adaptarse: si no hay `CompressionStream` el runtime avisa al decodificar un documento columnar, y si no hay IndexedDB la persistencia degrada a memoria sin romper. La huella del contrato detecta manipulaciones (p. ej. un contrato editado a mano).

> **Sobre Apache Arrow IPC:** no se implementa. Medido en la misma demo, `columnar v2 + gzip` queda en **31,7 KB** frente a los **45,5 KB** de Arrow IPC+gzip, con un runtime propio de **122,0 KB** (sin minificar; 57,3 KB minificado) frente a los **8,3 MB** de `apache-arrow`. El binario columnar propio cubre el empaquetado y CSV/JSON el intercambio. Demo: `examples/persistido.html`.

## Documentación

El punto de entrada es el [índice de documentación](docs/README.md). Para usarlo
y publicarlo:

- [Guía de despliegue](docs/guia-despliegue.md) — MIME, CSP, compresión, rendimiento.
- [Publicar un documento](docs/publicar-un-documento.md) — el JSON de entrada y el build.
- [Referencia de la API](docs/api.md) — `document.lwd`, consultas, agregados, red.
- [Formato `.lwd`](docs/formato-lwd.md) — anatomía, columna v2, versiones.
- [Adopción y migración](docs/adopcion.md) — comparativa y cuándo sí/no.
- [Caso real](docs/caso-sismos.md) — 118.004 sismos del CSN, verificados.
- [Preguntas frecuentes](docs/preguntas-frecuentes.md) · [Licencias](docs/licencias.md) · [Estado y hoja de ruta](docs/estado-y-hoja-de-ruta.md).

## Licencias

- **Código:** MIT (`LICENSE`).
- **Documentos:** CC-BY 4.0.
- Detalle: [docs/licencias.md](docs/licencias.md).

## Hoja de ruta

> Estado completo y pendiente honestamente declarado en
> [docs/estado-y-hoja-de-ruta.md](docs/estado-y-hoja-de-ruta.md).

1. **Ola 1 — Núcleo verificable** (este repositorio). ✅
2. **Ola 2 — Gobernanza y escala:** políticas ejecutables ✅ + forma columnar comprimida ✅ + persistencia local e intercambio CSV ✅.
3. **Ola 3 — Red:** sincronización CRDT ✅ + streaming ✅ + sync entre pestañas ✅.
4. **Ola 4 — Agentes:** skill de referencia + indexación. ✅

5. **Segunda implementación y tests de plataforma:** `python/lwdpy` ✅ (diferenciación 0 diferencias) + `web-platform-tests` ✅ (`wpt/`, 99 pruebas en tres motores).
6. **Ruta de estandarización:** `docs/wg-charter.md` ✅ — carta de Working Group acotada al subconjunto obligatorio, con entregables, calendario, criterios de éxito, coordinación, gobernanza y licencias.

Adopción prevista: **WICG → prototipo/polyfill → intent to migrate → W3C WG / WHATWG**.

## Contribuir

Las decisiones de diseño y la semántica están en `spec-v0.md`. Abre un issue o una discusión antes de cambios grandes en la semántica del núcleo.

---

**Eslogan:** *Documentos vivos. Datos en red.*
