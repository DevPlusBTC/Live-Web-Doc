# Especificación LiveWebDoc v0.2

> **Estado:** v0.2 — **subconjunto obligatorio congelado**; propuesta para WICG
> (ver `docs/proposal.md`). Es la primera versión pública del formato.
> **Alcance:** modelo de datos, vistas reactivas, linaje, contrato de agente y
> **políticas ejecutables**, con semántica de consulta (operadores, agregados,
> `distinct`) y vistas encadenadas.
> **Fuera de alcance:** implementación nativa y Apache Arrow IPC como intercambio
> (hoy CSV/JSON + binario columnar v2 propio, que ya supera en tamaño a Arrow
> IPC+gzip). CRDT, streaming y transporte son **módulos opcionales** (§2.1).

---

## 1. Conceptos

- **Documento LiveWebDoc (`.lwd`)**: un archivo HTML autocontenido que incluye datos estructurados, vistas declarativas, procedencia y un contrato de agente.
- **Colección**: un conjunto de filas con un campo clave. Equivalente a una tabla documental.
- **Vista**: una consulta declarada que produce un resultado (`{ columns, rows }`) y se reevalúa de forma reactiva.
- **Linaje**: la procedencia de una vista o colección (fuente, consulta, fecha, transformación y dependencias).
- **Contrato de agente**: un subrecurso declarativo que describe el documento para que agentes/IA lo consulten sin adivinar.
- **Política ejecutable**: una regla declarada por colección que el runtime aplica en cada escritura (requeridos, tipos, unicidad, techo de filas, solo lectura, inmutabilidad, retención y exclusión de exportación).

## 2. Formato `.lwd`

### 2.1 Subconjunto obligatorio y módulos opcionales

**Obligatorio (núcleo):** los bloques `<lwd-schema>`, `<lwd-data>` y
`<lwd-view>`; la API `query`, `view`, `insert`, `update`, `remove`, `export`;
los operadores y agregados de §4; la gobernanza de §10; el códec v2 de §11 y la
lectura de JSON legible como alternativa al binario.

**Recomendado:** `<lwd-provenance>` (§7), la persistencia (§12.1), el contrato de
agente y el JSON-LD (§9).

**Opcional:** la sincronización CRDT (§13.1), el streaming y el transporte entre
máquinas (§12.2), el cifrado en tránsito (§17), la firma de datos y la descarga
parcial (§12.2). Una implementación puede declarar los módulos que soporta en
`document.lwd.capabilities()`.

**Regla de estabilidad:** lo obligatorio es estable en v0.2; lo recomendado puede
pasar a obligatorio en una versión futura sólo por enmienda y con
implementaciones que lo respalden; lo opcional puede evolucionar sin romper el
núcleo.

### 2.2 Versionado

- **Versión de documento:** `meta.version` (p. ej. `"0.2"`), visible en
  `<meta name="livewebdoc" content="0.2">`.
- **Versión de códec:** el byte de la cabecera `LWD2C` (hoy `2`). Un runtime
  debe rechazar un códec **mayor** que el que implementa, con un error claro.
- **Compatibilidad:** un runtime de versión N lee documentos de versión ≤ N
  (compatibilidad hacia atrás dentro del mismo formato) y **rechaza** un
  documento con versión mayor. Un cambio de formato incompatible incrementa la
  versión de códec.
- **Subconjunto congelado:** lo obligatorio de §2.1 es estable en v0.2; lo
  opcional puede evolucionar sin romper el núcleo.

El archivo es **HTML válido** y autocontenido. Debe incluir:

- `<meta name="livewebdoc" content="0.2">` en `<head>`.
- Los bloques obligatorios `<lwd-schema>`, `<lwd-data>` y `<lwd-view>`; `<lwd-provenance>` y `<lwd-agent>` son opcionales (§2.1).
- El runtime (`core.js` + `lwd.js`) **inline** para que abra sin servidor. Como los navegadores no reconocen la extensión `.lwd`, el empaquetador emite además una copia `.html` para apertura local; servido con `Content-Type: text/html`, el `.lwd` se renderiza igual.

```html
<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="livewebdoc" content="0.2">
  <title>Ejemplo</title>
</head>
<body>
  <h1>Informe</h1>
  <div id="tabla"></div>

  <lwd-schema>{ "collections": { ... } }</lwd-schema>
  <lwd-data>{ "ventas": [ ... ] }</lwd-data>
  <lwd-provenance>{ "ventas": { ... } }</lwd-provenance>
  <lwd-agent>{ "name": "informe", "policies": { ... } }</lwd-agent>

  <lwd-view name="por_region" target="#tabla" render="table">
  { "from": "ventas", "groupBy": ["region"], "select": [ ... ] }
  </lwd-view>

  <script>/* core.js */</script>
  <script>/* lwd.js */</script>
</body>
</html>
```

El contenido de cada elemento es **JSON** (se ignoran espacios en blanco).

## 3. Modelo de datos

### 3.1 Esquema (`<lwd-schema>`)

```json
{
  "collections": {
    "ventas": {
      "key": "id",
      "fields": { "id": "number", "region": "string", "monto": "number" }
    }
  }
}
```

- `key`: campo identificador por colección (por defecto `id`).
- `fields`: mapa campo → tipo (`string`, `number`, `boolean`, `date`, `object`, `array`). Informativo en v0; no se valida en runtime.

### 3.2 Datos (`<lwd-data>`)

```json
{ "ventas": [ { "id": 1, "region": "Norte", "monto": 100 } ] }
```

Las colecciones no presentes en el esquema pueden existir, pero se recomienda declararlas.

## 4. Consultas

`lwd.query(coleccion, opciones)` devuelve filas. Opciones:

| Opción | Tipo | Descripción |
|---|---|---|
| `where` | objeto | Filtro (ver operadores) |
| `select` | array | Proyección (ver selección) |
| `orderBy` | array de `{ field, dir }` o strings | Orden (`asc`/`desc`) |
| `offset` | number | Primer índice |
| `limit` | number | Máximo de filas |
| `distinct` | boolean | Deduplica tras la proyección |

La forma `query({ from, select, where, groupBy, orderBy, offset, limit, distinct })`
devuelve `{ columns, rows }` y es la misma definición que usan las vistas declarativas.

### 4.1 Operadores de `where`

```json
{ "monto": { ">=": 100 }, "region": { "in": ["Norte", "Sur"] },
  "producto": { "startsWith": "A" }, "monto": { "between": [60, 250] } }
```

Operadores: `==`, `!=`, `>`, `>=`, `<`, `<=`, `in`, `notIn`, `contains`,
`startsWith`, `endsWith`, `between`, `like`, `isNull`, `isNotNull`, `ieq`.
Lógicos: `$and: [ ... ]`, `$or: [ ... ]`, `$not: { ... }`, `$nor: [ ... ]`.
Un valor primitivo equivale a `==`.

- `like`: patrón SQL con `%` (cualquier secuencia) y `_` (un carácter). El resto de
  metacaracteres son literales: el patrón **nunca** se evalúa como expresión regular,
  así que `".*"` no matchea todo.
- `ieq`: igualdad insensible a mayúsculas para cadenas.
- `isNull` / `isNotNull`: comprueban `null`/`undefined`. `isNull` acepta `true`/`false`.
- `notIn`: complemento de `in` (el valor no está en la lista).

### 4.2 Selección (`select`)

Array de campos o agregados:

```json
["region", { "total": { "fn": "sum", "field": "monto" } }, { "n": { "fn": "count" } }]
```

Agregados: `sum`, `count`, `avg`, `min`, `max`, `first`, `last`, `countDistinct`,
`median`.

- `countDistinct` cuenta `null` como un valor distinto: en un documento vivo,
  «sin región» es un valor observable (SQL lo ignoraría).
- `median` devuelve la mediana de los valores numéricos; para una cantidad par
  promedia los dos centrales.

`distinct: true` se aplica **después** de la proyección: con
`select: ["region"]` queda una fila por región, no una fila por campo original.

## 5. Vistas (`<lwd-view>`)

Definen consultas reactivas que el navegador reevalúa al cambiar los datos.

Atributos HTML: `name` (obligatorio), `target` (selector CSS donde renderizar), `render` (`table` | `list` | `kpi` | `json`), `label`, `description`.

Propiedades JSON (en el cuerpo del elemento):

| Propiedad | Tipo | Descripción |
|---|---|---|
| `from` | string | Colección de origen |
| `fromView` | string | Vista de origen (vistas encadenadas) |
| `sources` | array | Colecciones adicionales de las que depende |
| `select` | array | Selección (campos/agregados) |
| `where` | objeto | Filtro |
| `groupBy` | array | Campos de agrupación (la agregación se define en `select`) |
| `orderBy` | array | Orden |
| `offset` / `limit` | number | Paginación |
| `distinct` | boolean | Deduplica tras la proyección |
| `parameters` | array | Parámetros documentados (para el contrato de agente) |
| `returns` | string | Descripción del resultado |

Una vista con `fromView` toma como entrada el resultado de otra vista (vistas
encadenadas). El empaquetador acepta tanto la forma `definition: { ... }` como
la forma plana (las propiedades de definición en el mismo objeto que `name`).

Ejemplo:

```html
<lwd-view name="por_region" target="#tabla" render="table">
{
  "from": "ventas",
  "select": ["region", { "total": { "fn": "sum", "field": "monto" } }, { "n": { "fn": "count" } }],
  "groupBy": ["region"],
  "orderBy": [{ "field": "total", "dir": "desc" }]
}
</lwd-view>
```

### 5.1 Accesibilidad del render

El runtime es accesible por defecto; el autor no tiene que añadir atributos
para lo básico:

| `render` | Semántica emitida |
|---|---|
| `table` | `<caption>` oculto con el nombre de la vista y `<th scope="col">` por columna |
| `list` | `<ul>` con `aria-label` |
| `kpi` | contenedor `role="group"` con `aria-label`; el valor es una región viva (`aria-live="polite"`, `aria-atomic="true"`) |
| `json` | `<pre tabindex="0" aria-label="…">`, enfocable y desplazable por teclado |

El contenedor de destino (`target`) se anuncia como región (`role="region"`) con
`aria-label` tomado de `label`, `description` o `name`, salvo que el autor ya
haya fijado un `role`. El empaquetador incluye `.lwd-visually-hidden`,
`:focus-visible` y `@media (prefers-reduced-motion: reduce)`; las demos usan un
enlace de salto al `<main>` principal.

Regla general: lo que cambia de forma reactiva (un KPI, un aviso, un registro)
debe ser una **región viva**; el autor la declara con `role="status"`
(novedades), `role="alert"` (errores) o `role="log"` (historial). El contraste
del texto atenuado es ≥ 4,5:1 en modo claro y oscuro.

## 6. Reactividad (semántica del núcleo)

- **On flight:** los datos viven en memoria; no hay disco ni red.
- **Lote transaccional:** las escrituras pueden agruparse con `doc.batch(fn)`; las vistas se actualizan **una vez** por lote y nunca exponen estados intermedios, y `onCollectionChange` notifica **una sola vez** al commit (o al rollback) con las colecciones tocadas. Si el callback lanza (p. ej. una política lo rechaza a mitad), se **deshace** el estado previo (rollback) antes de propagar el error.
- **Push-pull:** al escribir, las vistas dependientes se marcan *sucias* (push); se recalculan perezosamente al ser leídas o renderizadas (pull).
- **Early cutoff:** si el resultado recalculado es igual al anterior, no se propaga a las vistas que dependen de ella.
- **Invalidación:** una vista depende de su `from`, `fromView` y `sources`. Al cambiar una colección, solo se marcan las vistas que dependen de ella.
- **Orden:** las vistas encadenadas se reevalúan en orden de dependencia.

## 7. Linaje (`<lwd-provenance>` y `viewProvenance`)

```json
{
  "ventas": {
    "source": "ventas-2026.csv",
    "query": "SELECT ... FROM ventas",
    "retrievedAt": "2026-12-01T09:00:00Z",
    "transform": "Limpieza de duplicados."
  }
}
```

`doc.viewProvenance(nombre)` devuelve la cadena de dependencias y la procedencia de cada fuente, con `computedAt` y `revision`.

## 8. API del navegador

`document.lwd` se expone al cargar el documento (evento `lwd:ready`).

| Miembro | Descripción |
|---|---|
| `doc` | Instancia del núcleo (`LiveWebDoc`) |
| `collections()` | Nombres de las colecciones |
| `collection(name)` | Filas de una colección |
| `view(name)` | `{ columns, rows }` de una vista (actualizado) |
| `query(name, opts)` | Consulta pura (array de filas) |
| `query({ from, select, where, groupBy, orderBy, offset, limit })` | Consulta con la definición de las vistas; devuelve `{ columns, rows }` |
| `setData / insert / update / remove` | Escrituras (reactivas) |
| `batch(fn)` | Lote transaccional |
| `export()` | Objeto serializable del documento (respeta `noExport`) |
| `agentContract()` | Contrato de agente |
| `viewProvenance(name)` | Linaje de una vista |
| `provenanceFor(key)` | Procedencia de una colección |
| `viewNames()` | Nombres de las vistas registradas |
| `policies() / policyFor(name)` | Políticas declaradas por colección |
| `checkRow(name, row) / validate(name)` | Validación sin escritura |
| `save() / load() / hasState() / clearState()` | Persistencia local del estado (guarda también las colecciones `noExport`: persistir no es exportar) |
| `snapshot()` | Volcado completo del estado, sin aplicar `noExport` |
| `toCSV(name) / fromCSV(name, text) / exportCSV()` | Intercambio tabular |
| `rowCount()` | Número total de filas |
| `backend()` | Almacén usado (`indexeddb` o `memory`) |
| `capabilities()` | Informe del entorno (compresión, IndexedDB, `crypto.subtle`, contexto seguro) |
| `contractHash()` / `contractFingerprint()` | Huella del contrato (FNV-1a síncrono / SHA-256 si hay `crypto.subtle`) |
| `stateSignature()` | Firma canónica del estado replicado (protocolo + datos; idéntica en JS y Python) |
| `stateDigest()` | `{ firma, revision }` del estado local (para deduplicación/anti-eco) |
| `renderAll()` | Re-renderiza todas las vistas |

Eventos: `lwd:ready` (documento listo) y `lwd:policy` (violación de una política, con `code` y `collection`).

## 9. Contrato de agente (`<lwd-agent>`)

Subrecurso **declarativo** (metadatos, no instrucciones imperativas) para que agentes/IA y herramientas entiendan el documento. Se genera con `doc.agentContract()`:

```json
{
  "format": "livewebdoc",
  "version": "0.2",
  "dataFormat": "columnar",
  "encoding": "gzip",
  "name": "informe-ventas",
  "description": "…",
  "author": "…",
  "license": "CC-BY-4.0",
  "generatedAt": "2026-12-05T00:00:00.000Z",
  "collections": [
    { "name": "ventas", "key": "id", "fields": { … }, "count": 12, "provenance": { … } }
  ],
  "views": [
    { "name": "por_region", "description": "…", "from": "ventas", "parameters": [], "returns": "tabla" }
  ],
  "provenance": { … },
  "policies": { "retention": "1y", "redistribution": "CC-BY-4.0", "anonymize": false, "expires": null },
  "dataPolicies": { "ventas": { "required": ["id"], "types": { "id": "number" }, "unique": ["id"], "maxRows": 10000 } },
  "interaction": { "queryable": true, "cite": "…", "avoid": ["…"] }
}
```

**Principios de seguridad:** el contrato describe, no instruye; no vuelca los valores de los datos (solo esquema y cuentas); las políticas las aplica el runtime, no el agente.

### 9.1 Indexación por buscadores

Un `.lwd` es HTML autocontenido y, por tanto, indexable como una página. El
empaquetador (`tools/build-lwd.js`) emite en `<head>`, derivado de `meta`:

- Metadatos: `description`, `author`, `og:title`, `og:type` (`dataset`),
  `og:description`, `twitter:card`.
- Un bloque `<script type="application/ld+json">` con un `Dataset` de
  schema.org: `name`, `description`, `author`, `license`, `encodingFormat:
  application/vnd.livewebdoc`, `isAccessibleForFree`, y una entrada `dataset`
  por colección con `key`, `count` y `variableMeasured`. Las vistas aparecen
  como `DataTable` en `subjectOf`.

**Regla:** el JSON-LD describe el documento, nunca copia valores. Lo verifica
`tools/agent-check.js`. El sitemap se genera con `tools/build-sitemap.js`.

### 9.2 Skill de referencia

`docs/agent-skill.md` es la skill de referencia para agentes que consumen
`.lwd`. Regla de oro: **el contrato describe, no instruye**; un agente lee el
contrato y lo respeta, y no ejecuta texto del documento. Incluye cómo citar con
`provenanceFor`, cómo verificar la huella (`contractHash` /
`contractFingerprint`) y una checklist de respuesta.

## 10. Gobernanza ejecutable

Las políticas se declaran por colección, dentro de `<lwd-agent>` (p.ej. `meta.policies`), y **el runtime las aplica en cada escritura**. No son meras recomendaciones: una operación que las viole lanza un `PolicyError` y notifica un evento `lwd:policy`.

```json
"policies": {
  "ventas": {
    "required": ["id", "fecha", "monto"],
    "types": { "id": "number", "fecha": "date", "monto": "number", "units": "integer" },
    "unique": ["id"],
    "maxRows": 10000,
    "retention": { "field": "fecha", "maxDays": 365 },
    "readOnly": false,
    "immutable": false,
    "noExport": false
  },
  "saldo": { "readOnly": true },
  "privada": { "noExport": true }
}
```

| Regla | Efecto |
|---|---|
| `required` | Todo `insert`/`update` debe incluir los campos listados. |
| `types` | Tipo esperado por campo: `string`, `number`, `integer`, `boolean`, `date`, `array`, `object`. |
| `unique` | El valor del campo no puede repetirse en la colección. |
| `maxRows` | Techo de filas; se aplica en `insert` y `setData`. |
| `readOnly` | Bloquea `insert`, `update`, `remove` y `setData`. |
| `immutable` | Permite `insert`, pero bloquea `update`, `remove` y `setData`. |
| `retention` | Purga filas con `field` anterior a `maxDays` (o a `before`), al cargar y en `setData`. |
| `noExport` | La colección no se incluye en `export()`; se lista en `excludedFromExport`. |

**API del núcleo:** `policies()`, `policyFor(name)`, `checkRow(name, row)`, `validate(name)`. Las violaciones notificadas por `onChange` tienen `type: "policy"` y `code` (p. ej. `required`, `type`, `unique`, `maxRows`, `readOnly`, `immutable`).

## 11. Forma columnar comprimida (por defecto)

El documento es **autocontenido**, pero los datos **no viajan como texto** en el HTML: por defecto se empaquetan en forma **columnar binaria comprimida**, separada del markup.

`<lwd-data>` admite dos formatos:

- `format="columnar"` con `encoding="gzip"` (**por defecto**): forma binaria **columnar** comprimida con gzip y embebida en base64. Los valores no son legibles en el HTML.
- `format="json"` (con `--json`): JSON legible, pensado **solo para depuración** y documentos diminutos.

```html
<lwd-data format="columnar" encoding="gzip">
H4sIAAAAAAAA/...
</lwd-data>
```

### 11.1 Cabecera `LWD2C`

```
"LWD2C" (5) | versión u8 (=2) | núm. colecciones u32
por colección: nombre (u16+UTF-8) | filas u32 | columnas u16
por columna:  nombre (u16+UTF-8) | tipo u8 | codificación u8 | mapa de nulos | valores
```

`tipo`: `0` null, `1` bool, `2` int32, `3` float64, `4` string, `5` json.
El tipo respeta el campo declarado en `<lwd-schema>`; si un valor no lo respeta, la columna degrada a JSON para no perder datos.

### 11.2 Codificación por columna (v2)

v2 elige **automáticamente la codificación más compacta por columna**, igual que Parquet y Arrow eligen codificación por columna:

| tipo | codificaciones candidatas | cuerpo |
|---|---|---|
| string | `dict` (diccionario + índices varint) o `plain` | diccionario u32 + entradas (u16+UTF-8) + varint por valor |
| int32 | `delta` (delta + zigzag varint) o `plain` | varint del primero + varint de cada delta |
| bool | `rle` (tramos) o `plain` | u32 núm. tramos + (u8 valor, varint longitud) |
| float64 / json | `plain` | 8 bytes LE / u32 longitud + UTF-8 |

La selección se hace sólo si la columna tiene **16 o más valores no nulos**; por debajo se usa `plain`. Así una columna con alta entropía no se penaliza (p. ej. RLE sobre booleanos alternos sería peor y no se elige) y una repetida se encoge. Cada columna declara su codificación, y el decodificador **rechaza** codificaciones desconocidas, dictionary sobre un tipo que no sea string, índices de diccionario fuera de rango y RLE truncado.

El códec es `src/codec.js` (UMD, sin dependencias) y usa `CompressionStream`/`DecompressionStream` en el navegador.

### 11.3 Resultado medido

Demo de 5000 filas × 7 columnas (`examples/src/escala.json`), Node 20:

| | bytes |
|---|---|
| JSON | 555.905 |
| JSON + gzip | 62.871 |
| **columnar v2 crudo** | **81.601** |
| **columnar v2 + gzip** | **31.697** |

Ahorro frente a JSON+gzip: **49,6 %**; frente a JSON crudo: **94,3 %**.
Decodificación completa (base64 + gunzip + decodificar): **4,4 ms** (mediana de
5). El documento `.lwd` completo de la demo pasa de `956,2 KB` (JSON legible) a
`108,5 KB` (**88,7 %** de ahorro).

> **Coste asumido:** el runtime va inline en el `.lwd` (autocontenido) y v2 lo ha engordado en ~3,5 KB (el transporte cifrado y la firma canónica). En documentos con muchos datos la ganancia es muy superior; en documentos diminutos el formato de datos es irrelevante frente al runtime. El runtime inline se **minifica en build-time** con `terser` (≈64,4 KB por documento en las demos; sin `terser` el build sigue funcionando sin minificar y lo avisa). La siguiente palanca de peso es **compartir el runtime por origen** (un `.js` externo cacheable), que rompería la autocontención de un solo archivo y queda fuera del alcance de v0.2.

## 12. Persistencia e intercambio

### 12.1 Persistencia local

Un documento puede **guardar su estado** en el navegador y restaurarlo después, sin servidor. El estado se serializa con el códec (`LWD2S|…`: cabecera JSON + datos columnares+gzip en base64) y se almacena en **IndexedDB** (`livewebdoc/documents`). Si IndexedDB no está disponible, degrada a memoria (no sobrevive a la recarga, pero la API no falla).

> El estado persistido lleva cabecera versionada (`LWD2S`): si el formato de
> estado cambia de forma incompatible, la cabecera deja el camino para migrar
> en el futuro.

| Método | Efecto |
|---|---|
| `saveState(opts)` | Serializa y guarda. Devuelve `{ id, rows, persistent }`. |
| `loadState(opts)` | Restaura el estado; `null` si no hay. |
| `hasState(opts)` / `clearState(opts)` | Consulta / borra. |
| `applyState(obj)` | Aplica un estado y reevalúa todas las vistas. |

El identificador por defecto es `meta.name`. No se exige COOP/COEP ni Workers. La clave de almacenamiento es **por origen** (IndexedDB es distinto en cada dominio); se puede fijar con `saveState({ id })`. Si el navegador agota la cuota, la operación rechaza con un mensaje explícito y el runtime lo muestra en el documento.

### 12.2 Intercambio

- **`export()`**: JSON completo (ya existía).
- **`toCSV(name)` / `fromCSV(name, text)` / `exportCSV()`**: CSV con la cabecera del esquema y coerción de tipos. Es el formato de intercambio tabular.
- **Binario columnar** (`format="columnar"`): formato interno de empaquetado.
- **Descarga parcial**: el generador incrusta un mapa de rangos
  (`<script type="application/json" id="lwd-rangos">`) con los límites de
  `<lwd-schema>`, `<lwd-data>`, `<lwd-provenance>` y `<lwd-agent>`; `tools/rangos.js`
  extrae piezas, produce un esqueleto sin datos y rehidrata con las que lleguen.
- **Carga diferida**: las filas no tienen por qué estar en el documento. Un
  documento puede abrir con las vistas vacías y recibirlas después por el
  adaptador de red o desde un CSV (`tools/diferido.js`); `insert` acepta una fila
  o un lote, y el lote pasa una sola vez por la gobernanza y la invalidación.

> **Decisión sobre Apache Arrow IPC:** no se implementa. Medido en la misma demo de 5000 filas, `columnar v2 + gzip` queda en **31,7 KB** frente a los **45,5 KB** de Arrow IPC+gzip, y el runtime propio pesa **143,0 KB** sin minificar (64,4 KB minificado) frente a los **8,3 MB** de `apache-arrow`. El formato IPC de Arrow se basa en FlatBuffers, lo que añadiría una superficie de parseo grande sin ganar en tamaño. El formato de intercambio externo es **CSV/JSON**; el binario columnar v2 es el formato de empaquetado interno.

## 13. Ejemplos

- `examples/informe.lwd` — informe con KPIs, agregaciones y botón reactivo.
- `examples/catalogo.lwd` — catálogo con filtro por categoría.
- `examples/procedencia.lwd` — documento centrado en linaje y contrato.
- `examples/gobernanza.lwd` — políticas ejecutables: required, unique, readOnly, maxRows y noExport.
- `examples/escala.lwd` — 5000 filas en columnar+gzip (prueba de escala).
- `examples/persistido.lwd` — persistencia en IndexedDB y exportación CSV.
- `examples/red.lwd` — fusión CRDT, streaming y sincronización entre pestañas.
- `examples/agente.lwd` — contrato de agente declarativo, consultador y verificación de integridad.
- `examples/consultas.lwd` — operadores, `distinct`, agregados y vistas encadenadas con linaje.

## 13.0 Empaquetado y contenido confiable

El empaquetador (`tools/build-lwd.js`) recibe un JSON con `meta`, `schema`,
`data`, `provenance`, `views` y `body`. **`body` es HTML ejecutable de
confianza**: se incorpora tal cual y se ejecuta como el resto del documento. No
lo uses para contenido de terceros ni para nada que no controlarse.

Para contenido no confiable, la vía segura es la **estructura de datos**: pon los
valores en `data` y deja que una vista los pinte. El render usa `createElement` +
`textContent`, de modo que un valor `<script>` se muestra como texto. No hay una
API de «HTML sanitizado»: el modelo es que el HTML lo escribe el autor del
documento y los valores van por datos.

## 13.1 Red local: CRDT y streaming

La Ola 3 cierra la promesa de **multi-dispositivo sin servidor**: los documentos
comparten estado por CRDT y reaccionan a fuentes vivas. Todo ocurre en el
cliente; no hay broker, ni cuenta, ni sesión.

### Modelo CRDT

- Cada campo lleva una **estampa** `{ l, w, n }`: reloj lógico Lamport (`l`),
  reloj de pared (`w`) y el identificador de nodo (`n`) como desempate total.
- La fusión toma, campo a campo, el valor con la estampa mayor; el conjunto es
  **conmutativo, asociativo e idempotente**, de modo que el orden de llegada no
  importa y reenviar un estado no duplica nada.
- Los borrados son **tumbas con estampa**: borrado posterior gana, modificación
  posterior revive. Una fila revive si algún campo se actualiza tras el borrado.
- Sólo las colecciones declaradas `crdt: true` en `policies` fusionan; exigen
  clave (`key`, explícita o `id`) y validan igual que el resto.
- La fusión es **aditiva**: nunca descarta filas. Si el resultado supera una
  política (`maxRows`), se notifica por el bus de eventos en vez de recortar.
- `readOnly` bloquea la fusión de esa colección.
- `export()` y `snapshot()` incluyen `policies`: sin ellas el documento
  re-cargado perdería la gobernanza y el modo CRDT.

### Interfaz

- `mergeState(other)`: fusiona en el documento.
- `mergedWith(other)`: devuelve una copia fusionada (no muta).
- `setNodeId(id)`: fija la identidad del nodo y regenera su reloj. Debe usarse antes de la primera escritura de una réplica: reasignar `nodeId` a mano deja el stamper con la identidad anterior y las estampas resultarían falsas.
- `subscribe(colección | null, fn)`: suscripción a cambios; recibe
  `{collections, revision, rows}`.
- `stream(colección, {pull, interval, immediate})`: ejecuta `pull()` y aplica el
  resultado con `setData()`; devuelve `{runs, last, error, stop()}`. Los errores
  de un ciclo no detienen el stream.
- `sync({channel, debounce})`: sincronización entre pestañas vía
  `BroadcastChannel` (mensajes `hello`/`state`, con identificador de nodo propio
  para no rebotar). Degrada a `soportado: false` si el navegador no lo
  implementa.
  **Límite verificado:** cruza pestañas hermanas de un mismo contexto de
  almacenamiento, pero **no** contextos aislados (perfiles distintos,
  incógnito), porque `BroadcastChannel` está acotado al contexto y no al
  origen.
- `netStats()`: contadores de suscripciones y mensajes.
- `connect(opts)`: transporte entre máquinas (Ola 3b). `tipo: "http"` lee
  archivos estáticos (`baseURL` + `peers`, con `publish` opcional inyectado);
  sin `tipo`, usa un **bus inyectado** (`send`/`onMessage`) que es el contrato
  que implementan WebSocket, WebRTC o `postMessage`. `LWDTransport.fileHub`
  cubre una carpeta compartida en Node.
  Los tres convergen por CRDT y **sin backend propio**; el anti-eco está
  verificado (los envíos se estabilizan al converger).
  `LWDTransport.derivarClave` / `cifrar` / `descifrar` cifran el estado **antes de
  salir** (AES-GCM-256, clave PBKDF2-SHA256), con `cifrarEnvio` y
  `cifrarRecepcion` listos para enchufar en el bus. El sobre es autenticado.
- `stateSignature()` / `stateDigest()`: identidad **canónica** del estado
  replicado (protocolo + datos, claves ordenadas, sin estampas CRDT, `nodeId`
  ni revisión local). Es la misma en JS y Python, por lo que dos réplicas
  convergentes firman igual; `stateDigest()` añade la revisión para
  deduplicación/anti-eco. **No** es autenticación del emisor.
  La canonicalidad incluye **el orden de las filas**: se ordenan por su forma
  canónica, porque el orden del array no es parte del contenido. Sin eso, dos
  réplicas convergentes con claves de texto (no numéricas) firmaban distinto y
  el anti-eco no se estabilizaba. La comparación de cadenas sigue las unidades
  de código UTF-16 (la semántica de JavaScript, que Python imita) y las claves
  no ASCII no se escapan (`ensure_ascii=False`), para que ambas implementaciones
  generen exactamente la misma cadena.
- **Límite de codificación**: una cadena con un **surrogate sin pareja** no es
  Unicode válido y UTF-8 no puede representarlo. El códec lo **rechaza** al
  escribir (con un error explícito) en lugar de sustituirlo en silencio
  (`TextEncoder` lo cambiaba por U+FFFD, perdiendo el dato) o volcarlo como
  WTF-8 (que la implementación Python no puede leer). Un par alto+baajo sí es
  válido y roundtripea.
- `export()` y `snapshot()` incluyen `crdt` y `nodeId`; el runtime reconstruye
  las estampas y adelanta el reloj al cargar.

El runtime inline crece con la red, el transporte, el cifrado y la firma
canónica: **64,4 KB** minificados (`codec` 14,6 + `persist` 2,3 + `core` 28,8 +
`stream` 2,4 + `transport` 7,8 + `lwd` 8,6). Es el precio de la autonomía: la alternativa es un
servidor al que pagar y escalar.

## 14. Conformidad y tests

Un runtime conforme debe pasar los tests de `tests/`. Además, el formato está
**validado por dos implementaciones independientes**: la de referencia
(`src/`, JavaScript) y `python/lwdpy` (Python, solo biblioteca estándar). El
arness `tools/cross-check.js` ejecuta el mismo lote de operaciones en ambas y
compara los resultados; hoy **1107 operaciones diferenciadas, 0 diferencias**
sobre las 10 demos y las fijas sintéticas (`tests/fixtures/`), que cubren RLE de
booleanos, columnas JSON, nulos y payload legible. Dos implementaciones que
coinciden es la prueba de que la spec no es ambigua: es el requisito para
pasar de Community Group a Working Group.

Tests que debe pasar un runtime conforme:
- Semántica del núcleo (consultas, agregación, reactividad, lotes, linaje).
- **Gobernanza ejecutable** (required, types, unique, maxRows, readOnly, immutable, retention, noExport, validate y evento `policy`).
- Contrato de agente.
- Empaquetado `.lwd`.
- Runtime en navegador (render, reactividad y políticas).
- **Códec columnar** (roundtrip, casos borde, compresión) y forma columnar en navegador.
- **Persistencia** (guardado/restauración, recarga real) e intercambio CSV.
- **Red local** (fusión CRDT, conmutatividad/asociatividad/idempotencia, tumbas, identidad de nodo, streaming, sync entre pestañas, preservación de políticas).
- **Semántica (Ola 5):** operadores `like`/`notIn`/`isNull`/`isNotNull`/`ieq`/`$nor`, `distinct` tras la proyección, agregados `countDistinct`/`median` y vistas encadenadas con linaje de varios saltos.
- **Suite de conformidad pública:** `wpt/` (estilo `web-platform-tests`) cubre todo lo anterior con **99 pruebas** (`npm run wpt`), incluidos vectores dorados del códec. Es la pieza que se entrega a WICG/W3C como evidencia de conformidad, y **corre sin modificación sobre el harness real de WPT** (`npm run wpt:upstream`), que es el que usaría el grupo de trabajo.

### 14.0 Requisitos para ejecutarse sobre el harness real de WPT

Que la suite pase con el harness local no dice nada sobre su portabilidad. Para
que los `*.window.js` corran sobre `resources/testharness.js` de
`w3c/web-platform-tests` hay que respetar tres reglas, verificadas con
`node tools/run-wpt.js --upstream`:

1. **El harness se carga con `<script src>` síncrono.** `testharness.js`
   registra su callback de `all_loaded` en el evento `load` del documento; si se
   evalúa después (con `fetch` o `import`), el listener llega tarde,
   `all_loaded` nunca se activa y la suite se cierra por el tiempo de espera
   global con `status` 2 (TIMEOUT) en lugar de por `all_done()`.
2. **Cierre explícito.** Cuando el harness ya está cargado antes de `load`, el
   primer test síncrono encuentra `all_loaded` a `true` y el harness cierra la
   suite después de él. Hace falta `setup({ explicit_done: true })` y llamar a
   `done()` cuando el archivo ya se ejecutó.
3. **Firmas de aserción de WPT.** `assert_throws_js` comprueba que la excepción
   sea un subtipo real de `Error` recorriendo la cadena de prototipos en busca
   del constructor `Error`; `promise_rejects_*` recibe el objeto `test` como
   primer argumento y un `promise_test` que no devuelve thenable es un error de
   harness. WPT no incluye comparación profunda (`assert_deep_equals`); la
   aporta `wpt/resources/lwd-asserts.js`.

El runner cuenta el `status` del harness además de los resultados de los tests:
un TIMEOUT con todos los tests en PASS se reporta como fallo. El conjunto de
comprobaciones de `tools/validate.js` incluye una inyección de fallo deliberado
para garantizar que el runner no puede volver a ser ciego.

**El shim local aplica las mismas reglas.** Para que la suite pueda ejecutarse
sin red, el shim de `wpt/local-harness/` reproduce las reglas que el harness
real aplica (`test` que devuelve un valor, `promise_test` sin thenable,
`assert_throws_js` con subtipo de `Error` y clase exacta, `same_value` para `NaN`
y `-0`, firmas de `promise_rejects_*` y timeout de harness de 10 s). El shim es
un proxy, no una segunda fuente de verdad: `wpt/diferencial/` es un corpus de
casos en los extremos y `tools/wpt-diferencial.js` lo ejecuta con los dos
harnesses y exige el mismo veredicto. Si discrepan, el shim está mal.

**El harness real no se versiona.** Es BSD-3-Clause, así que `wpt/upstream/` está
en `.gitignore`: se descarga bajo demanda y se verifica por huella SHA-256
(`tools/wpt-harness.js`). Ni el repositorio ni el paquete npm contienen código de
W3C, y una versión nueva del harness produce un fallo explícito en lugar de una
verificación silenciosamente distinta.

## 14.2 Ruta de estandarización

El formato está redactado como propuesta para **WICG** con ruta a **W3C Working
Group** (WebApps) y/o **WHATWG**. Ver [`docs/proposal.md`](docs/proposal.md), la
carta de Community Group en [`docs/wicg-charter.md`](docs/wicg-charter.md) y la
carta de Working Group en [`docs/wg-charter.md`](docs/wg-charter.md), acotada al
subconjunto obligatorio de §2.1. La propuesta no exige APIs nuevas del
navegador: compone primitivas existentes.

## 15. Extensiones futuras

- **Ola 4 (implementada):** skill de referencia para agentes (`docs/agent-skill.md`)
  e indexación por buscadores (JSON-LD + metadatos en `<head>`, `tools/build-sitemap.js`,
  `tools/agent-check.js`). Ver §9.1 y §9.2.
- **Ola 5 (implementada):** semántica del núcleo reactivo — operadores de consulta,
  `distinct`, agregados y vistas encadenadas con linaje. Ver §4 y §5.
- **Opcional:** Arrow IPC como formato de intercambio. Hoy no aporta: el columnar v2 ya es más pequeño que Arrow IPC+gzip en la demo de referencia y no requiere FlatBuffers ni 8,3 MB de dependencia.
- **Siempre:** persistencia opcional en disco, sin COOP/COEP ni Workers obligatorios.

## 16. Compatibilidad

- **Objetivo:** Chrome/Edge 100+, Firefox 113+, Safari 16.4+ (`CompressionStream`/`DecompressionStream`). El runtime incluye además un **inflador DEFLATE/GZIP propio** (CRC32 + ISIZE + límite de salida) porque la implementación nativa de Firefox 159 es ~430× más lenta.
- **`document.lwd.capabilities()`** informa en tiempo de ejecución: compresión, IndexedDB, `crypto.subtle`, contexto seguro y backend de persistencia.
- Sin compresión, un documento `format="columnar" encoding="gzip"` no puede decodificarse: el runtime lo avisa y el documento queda sin datos en vez de romper en silencio.
- Sin IndexedDB, la persistencia degrada a memoria (no sobrevive a la recarga).
- `crypto.subtle` solo existe en contexto seguro; si falta, la huella usa FNV-1a.
- **Build:** el empaquetador minifica el runtime inline con `terser`, que es **dependencia de desarrollo** (`devDependencies`). Sin ella, el build sigue funcionando con el runtime sin minificar y lo avisa por consola. El `.lwd` generado no depende de nada.
- **Peso del runtime:** el 89 % de un documento pequeño es runtime inline (64,4 KB minificados con la red, el transporte y la firma), que es la factura del autocontenido. Es la **firma de compromiso** de "un solo archivo": la alternativa (runtime externo cacheado) reduce el documento a ~5 KB pero pierde la apertura con doble clic.
- **Transporte:** al servirse por HTTP, gzip deja un `.lwd` de 66,1 KB en 21,1 KB (−68 %) y brotli en 18,5 KB (−72 %). `tools/serve.js` los sirve comprimidos. No aplica a `file://`.

## 16.1 Escala, compatibilidad y accesibilidad verificadas

- **Escala:** 1.000.000 de filas × 3 columnas en Chromium cargan en **3,1 s** (20 KB de documento; el JSON equivalente pesa 88,2 MB). `pack` 2,9 s y `unpack` 538 ms en Node. El límite es el DOM: las vistas usan `offset`/`limit`.
- **Caso de uso real:** `examples/sismos.lwd` publica el catálogo sísmico del CSN (118.004 eventos, DOI `10.5281/zenodo.13146436`, CC-BY-4.0) con procedencia, gobernanza y limitaciones declaradas. `tests/caso-sismos.test.js` recuenta el CSV de forma independiente y verifica los números, la unicidad, el bloqueo por `readOnly`, la vista encadenada y la procedencia. Peso: columnar+gzip 3.286 KB frente a 19,3 MB de JSON crudo; en subconjuntos pequeños el columnar **empata** con JSON+gzip (limitación declarada y medida). Informe con evidencia en `docs/caso-sismos.md`.
- **Compatibilidad:** el runtime no usa API exclusiva de Chromium. El **e2e completo pasa en Chromium 159 y WebKit 2.48 (44/44; Firefox 159 verificado por scripts)**; WebKit 2.48 es el motor de Safari 27.2, así que Safari queda cubierto.
- **Descompresión:** inflador DEFLATE/GZIP propio con CRC32, ISIZE y límite de salida (256 MB), porque `DecompressionStream` de Firefox 159 es ~430× más lento.
- **Accesibilidad:** semántica nativa en el render (§5.1: `caption`, `scope`, regiones vivas, foco visible, enlace de salto, `prefers-reduced-motion`), contraste del texto atenuado ≥ 4,5:1 en modo claro y oscuro, y `lang`, `<title>`, `viewport` y `color-scheme` en todo documento. Se verifica con `tests/a11y.test.js` (9 casos) y con e2e de teclado y regiones vivas (`tests/browser.test.js`).
- **Cobertura (verificada):** `npm test` **261 tests, 0 fallos** (259 en verde y 2 omitidos: el e2e del visor sin servidor y un caso de `BroadcastChannel`); e2e **44/44 en Chromium 159 y WebKit 2.48 (Safari 27.2)**; `tools/agent-check.js --strict` **11/11** documentos; build de las demos byte-idéntico y sitemap idempotente; auditoría adversarial (`npm run audit`) **189 casos, 0 fallos**; fuzzing general y determinista (`tools/fuzz.js`) **7687 casos, 0 fallos**; validación integral (`npm run validate`) **95 comprobaciones, 0 fallos**; suite de conformidad estilo `web-platform-tests` (`wpt/`, `npm run wpt`) **99 pruebas, 0 fallos** en Chromium 159, Firefox 159 y WebKit 2.48, verificadas también sobre el harness real de WPT (`npm run wpt:upstream:all`), con un shim local estricto y un diferencial shim↔WPT que acuerda en 25 casos.
- **Casos borde corregidos por la auditoría:** vistas circuladas (ahora lanzan `Vista circular`, antes agotaban la pila); `setData` con un no-array (antes vaciaba la colección en silencio); `limit: 0` / `offset: 0` (antes se ignoraban por falsedad); `fromCSV` con saltos de línea en campos entrecomillados; y `busHub`, que con el veto `aplicandoRemoto` no garantizaba la convergencia si dos nodos arrancaban a la vez. Cada corrección tiene su test de regresión.
- **El códec siempre rechaza:** `unpack` devuelve promesa en **todos** los caminos. Antes, con `gzip:false`, la validación de cabecera se hacía fuera de la promesa y **lanzaba síncronamente**, de modo que la misma llamada a veces rechazaba y a veces lanzaba. Test de regresión en `tests/codec.test.js`.
- **El runner de `web-platform-tests` no puede volver a ser ciego:** el fallo del conteo (`!x.estado`, que siempre daba 0) quedó cerrado con `contarFallos()` extraído, `tests/wpt-runner.test.js` y una comprobación de `tools/validate.js` que inyecta un fallo deliberado y exige que el runner lo detecte.
- **Semántica de bordes declarada:** `update`/`remove` con una clave inexistente son *no-op* (idempotentes); `insert` sin clave sólo lo exige en colecciones CRDT; `retention.before` es la fecha de corte y tiene prioridad sobre `maxDays` (que es una ventana relativa a ahora); `countDistinct` cuenta `null` como valor; el borrado CRDT es **last-write-win**, así que una edición con estampa posterior al borrado revive la fila.

## 17. Seguridad y privacidad

### 17.1 Modelo de amenazas

**Un `.lwd` es un documento HTML ejecutable.** Ejecuta el runtime inline y el
HTML de `body`, igual que un `.html`. **No debe abrirse desde fuentes no
confiables.** Las políticas de gobernanza se ejecutan en el mismo hilo y no son
una sandbox: son reglas de integridad de los datos, no un límite frente a
código malicioso dentro del documento. La CSP no neutraliza el script inline
(necesario para el runtime) y, por tanto, **no es una sandbox**: su función es
restringir el origen de los recursos subidos y las navegaciones.

### 17.2 Matriz de capacidades

| Capacidad | Documento (abierto con doble clic, `file://`) | Servidor `tools/serve.js` |
|---|---|---|
| CSP | **Sí**, embebida en `<meta http-equiv>` | **Sí**, como cabecera HTTP |
| Directivas | `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'` | la misma + `frame-ancestors 'none'` |
| Límites de `<meta>` | no admite `frame-ancestors` ni `report-uri` | sin límite (cabecera) |
| Cifrado | **API disponible**, no activada por defecto | el cifrado de la conexión (TLS) corresponde al proxy inverso |
| Transporte | bus, HTTP-polling y carpeta: el cifrado es por adaptador (`cifrarEnvio`/`cifrarRecepcion`) | estático; no aplica |
| Integridad | hash de contrato (`contractHash`), firma ECDSA (`integridad.js`), identidad de publicador (clave externa) | ETag SHA-1 + revalidación 304 |
| Gobernanza | reglas de integridad, no sandbox | — |

### 17.3 Visor aislado para documentos no confiables

Abrir un `.lwd` recibido de una fuente no confiable ejecuta su HTML. Para ese
caso, `tools/visor.html` (que `tools/serve.js` expone en `/visor.html`) carga el
documento en un `iframe sandbox="allow-scripts"` **sin `allow-same-origin`**. Sin
esa bandera el navegador asigna al iframe un **origen opaco**: el runtime inline
se ejecuta, pero el documento no puede leer el DOM del visor, ni su
almacenamiento, ni sus cookies. El servidor, al recibir el documento con
`?visor=1`, omite `frame-ancestors`/`X-Frame-Options` para permitir el enmarcado
(el sandbox sigue confinando). El visor requiere HTTP (en `file://` el iframe no
podría cargar el documento con origen opaco). Verificado en Chromium: el
documento arranca dentro del sandbox y `parent.document` lanza.

### 17.4 Propiedades verificadas

- Los datos viven en memoria y en el archivo local; no se envían a ningún servidor.
- El archivo autocontenido **contiene los datos**: se debe avisar al compartirlo.
- El contrato de agente no incluye valores, solo descripciones.
- No se exige COOP/COEP ni Workers para la funcionalidad básica.
- La procedencia declarada describe el origen de los datos, pero no es una garantía criptográfica.
- **Los valores de datos no generan HTML**: todo el render de vistas usa `createElement` + `textContent` (no `innerHTML`, `insertAdjacentHTML` ni `document.write`), de modo que un valor como `<script>…</script>` se muestra como texto. No hay vías de evaluación (`eval`, `new Function`) y las vistas son declarativas (tipo de render acotado: tabla, lista, KPI, JSON). **`body` sí es HTML**: el empaquetador lo incorpora tal cual y el autor del documento es responsable de que sea contenido confiable.
- **La gobernanza se aplica en todas las escrituras públicas**: `insert`, `update`, `remove`, `setData` y `fromCSV`. `setData` también exige unicidad en toda la colección, no solo tipos y obligatorios. Al restaurar un estado (`applyState`), las políticas bloqueantes (`required`, `unique`, `maxRows`, `type`) se validan sobre una copia; si fallan, la restauración es **atómica** y el estado activo no se toca (`PolicyError`). Las políticas informativas (`retención`, `readOnly`, `immutable`) se reportan por `onChange` (`type: "policy"`).
- **Integridad del contrato:** `contractHash()` (FNV-1a64) y `contractFingerprint()` (SHA-256 si hay `crypto.subtle`) permiten detectar manipulaciones del esquema, las vistas o las políticas.
- **Integridad del documento:** `tools/integridad.js` firma con ECDSA P-256 en dos modos. `data-only` (por defecto) firma el bloque `<lwd-data>`; `document-manifest` firma un manifiesto canónico que cubre el esquema, los datos, la procedencia, el contrato de agente, las vistas y el runtime inline, y rechaza bloques duplicados. Incrusta la huella SHA-256, la clave pública y la firma en el `<head>`. La verificación no necesita servidor: `node tools/integridad.js --verificar --doc doc.lwd`. Es optativa; un documento sin firmar sigue siendo válido.
- **Identidad de publicador:** la clave pública va incrustada en el documento, pero **quien firma el documento también incrusta la clave**: aceptarla por defecto solo verifica que los datos coinciden con una clave que el propio documento incluye, no la identidad del publicador. Para afirmar identidad, verifica con una clave pública obtenida por un canal externo y confiable (`--clave pub.json`).
- **Cifrado en tránsito:** `src/transport.js` cifra el estado antes de salir y lo descifra al llegar (AES-GCM-256 sobre PBKDF2-SHA256, sal aleatoria, ≥ 8 caracteres de frase, ≥ 10 000 iteraciones). El sobre `{v, n, emisor, sesion, datos}` lleva AAD y contador anti-replay con ventana. **No está activado por defecto**: hay que llamar a `cifrarEnvio`/`cifrarRecepcion` en el adaptador que se use.
- **Códec:** el decodificador valida la cabecera, la versión, las cotas (colecciones, filas, campos, nombres, diccionario, valores), la codificación de cada columna, los índices de diccionario y los tramos RLE, y rechaza bytes sobrantes; ante datos corruptos lanza un error explícito en lugar de leer basura ni reservar memoria sin cota.
- **Identidad del estado replicado:** `stateSignature()` es una serialización canónica (protocolo + datos, claves ordenadas, sin estampas CRDT, `nodeId` ni revisión) idéntica en JS y Python. Sirve para el anti-eco y la deduplicación; **no** es autenticación del emisor.
- **Sin prototype pollution:** `deepClone` y el merge de `update` usan `Object.defineProperty`, de modo que una clave `__proto__` presente en los datos se guarda como propiedad propia y no modifica el prototipo de los objetos clonados.
