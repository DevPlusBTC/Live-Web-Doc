# LiveWebDoc — Propuesta de estándar

> **Estado:** borrador para WICG (Community Group) → W3C Working Group (WebApps) y/o WHATWG.
> **Implementación de referencia:** este repositorio (`livewebdoc`, v0.2).
> **Fecha:** 2026-12-07.

---

## Propuesta para WICG (English)

**Title:** *LiveWebDoc — a self-contained format for living data documents.*

**Summary:** LiveWebDoc (LWD) is a document format for publishing reports, data
publications and interactive documents whose data is **live in the client**, with
**no backend and no data embedded in the HTML**. A `.lwd` file is a single
self-contained document: the data ships as a compact columnar binary (compressed,
base64) and a small inlined runtime renders it, makes it reactive and keeps
provenance, governance and agent contracts. Opening the file by double-click is
the deployment model.

**Why it belongs on the Web platform:** it composes existing web platform
primitives — HTML, custom elements, IndexedDB, `BroadcastChannel`,
`CompressionStream`/`DecompressionStream`, `crypto.subtle`, `fetch`,
`WebSocket`/`WebRTC` — into one document format with a well-defined semantics
(queries, aggregations, views, lineage, CRDT merge). It requires **no new
browser API, no server and no build step**; a conforming implementation can be
written in ~55 KB of minified JavaScript and runs in any modern browser.

**Ask:** incubation in a WICG Community Group, with a path to a W3C Working
Group once two independent implementations and a web-platform-tests suite exist.
**Status of that requirement:** the reference implementation (JavaScript) and a
second, independent implementation (`python/lwdpy`, Python standard library
only) currently agree on **1096 differentiated operations, 0 differences**
(`tools/cross-check.js`), including the columnar codec, operators, aggregates,
chained views, governance and CSV export.

**Artifacts:** specification (`spec-v0.md`), reference runtime (`src/`),
packager (`tools/build-lwd.js`), demo documents (`examples/`), adversarial test
suite (`tests/`, `tools/audit*.js`, `tools/validate.js`).

---

## 1. Resumen ejecutivo

Los informes y las publicaciones de datos de hoy son **estáticos**: el HTML se
genera una vez y los datos quedan incrustados en el documento. Para que sean
interactivos hacen falta un servidor, una base de datos y una aplicación; el
documento deja de ser un documento y pasa a ser un producto con infraestructura.

**LiveWebDoc propone lo contrario:** un documento que **lleva los datos dentro**
(formato binario columnar comprimido), los **mantiene vivos en el cliente**
(reactivos, consultables, con linaje) y se **despliega con un doble clic**. Sin
backend, sin dependencias, sin build, sin datos hardcodeados en el HTML.

Tres consecuencias medibles:

- **Cero latencia de red:** los datos están en el archivo.
- **Un solo archivo:** se comparte, se archiva y se versiona como un documento.
- **Semántica verificable:** consultas, vistas, procedencia, gobernanza y
  contrato para agentes están especificadas y probadas.

## 2. Problema

1. **Incrustar los datos en el HTML** los duplica (se repiten en tablas,
   gráficos y JSON), los desactualiza y dificulta la citación.
2. **Las aplicaciones interactivas** exigen backend, auth y operaciones, aunque
   el caso de uso sea «un informe que se pueda filtrar».
3. **Las publicaciones de datos** (periodismo de datos, informes abiertos) no
   tienen un formato que sea a la vez **documento** y **consultable**.
4. **Los agentes/IA** no disponen de un contrato declarativo por documento que
   describa qué contiene, qué vistas ofrece y qué políticas respeta.

## 3. Propuesta

Un **formato de documento** (`.lwd`) y un **modelo de datos reactivo en cliente**:

- **Bloques declarativos:** `<lwd-schema>`, `<lwd-data>`, `<lwd-provenance>`,
  `<lwd-agent>`, `<lwd-view>`.
- **API runtime:** `document.lwd` (`query`, `view`, `insert`, `update`,
  `remove`, `export`, `viewProvenance`, `agentContract`, `save`, `connect`, …).
- **Datos embebidos** en forma binaria columnar comprimida (`LWD2C`), no como
  texto en el HTML.
- **Reactivación** push-pull con invalidación de vistas dependientes.
- **Linaje** por colección y por vista (cadena de dependencias hasta la fuente).
- **Gobernanza ejecutable:** `required`, `types`, `unique`, `maxRows`,
  `readOnly`, `immutable`, `retention`, `noExport`.
- **CRDT local-first** (Opcional por colección) y streaming de fuentes vivas.
- **Contrato para agentes** y **JSON-LD** para indexación por buscadores.

## 4. Casos de uso

1. **Informes interactivos verificables** (ventas, KPIs, trimestrales).
2. **Publicaciones de datos** con filtros y narrativa.
3. **Documentación viva** con ejemplos consultables.
4. **Catálogos y directorios** offline.
5. **Documentos para agentes**: consultables por IA con procedencia y políticas.

## 5. Requisitos

**Debe (MUST):**

- Ser autocontenido: un solo archivo, sin servidor ni dependencias.
- No incrustar los datos como texto en el HTML.
- Ser reactivo: las vistas se reevalúan al cambiar los datos.
- Declarar procedencia por colección.
- Especificar la semántica de consulta y agregación.
- Definir un mecanismo de gobernanza que la implementación ejecute.

**Debe poder (SHOULD):**

- Fusionar réplicas concurrentes (CRDT) sin servidor.
- Exponer un contrato legible por agentes.
- Comprimir el binario (gzip) y verificar su integridad (CRC).
- Persistir en el navegador (IndexedDB) con degradación a memoria.

**No (MUST NOT):**

- No ejecutar código del documento sin el runtime inlined declarado.
- No enviar datos a ningún servidor por defecto.
- No requerir build, auth ni dependencias externas.

## 6. Mapeo con la plataforma web

LiveWebDoc **no propone una API nueva**; compone primitivas existentes.

| Necesidad | Primitiva web | Nota |
|---|---|---|
| Estructura declarativa | HTML + custom elements (`<lwd-*>`) | los elementos los registra el runtime |
| Datos | `TextEncoder`/`TextDecoder`, binario columnar propio | el formato binario es parte del estándar |
| Compresión | `CompressionStream`/`DecompressionStream` | con inflador propio de respaldo (Firefox 159 era ~430× más lento) |
| Integridad | CRC32 + ISIZE en el códec | verificado en la decodificación |
| Persistencia | IndexedDB | con degradación a memoria |
| Sincronización local | `BroadcastChannel` | acotado al contexto de almacenamiento (limitación declarada) |
| Transporte entre máquinas | `WebSocket`/`WebRTC`/`postMessage`/`fetch` | bus inyectado, anti-eco por firma |
| Huella del contrato | `crypto.subtle` (SHA-256) | con FNV-1a si no hay contexto seguro |
| Reactividad | JS en el hilo principal | **no** requiere COOP/COEP ni Workers |
| Indexación | JSON-LD + meta en `<head>` | `schema.org/Dataset` |
| Intercambio tabular | CSV | con coerción de tipos |

**Implicación para los fabricantes:** la adopción no exige implementación nativa;
reduce el riesgo y el coste de la propuesta.

## 7. Diseño y semántica (resumen)

- **Colección:** `{ key, fields }` y filas.
- **Consulta:** `query({ from, select, where, groupBy, orderBy, offset, limit, distinct })`.
- **Operadores:** `==`, `!=`, `>`, `>=`, `<`, `<=`, `in`, `notIn`, `contains`,
  `startsWith`, `endsWith`, `between`, `like` (comodines SQL, sin evaluar regex),
  `isNull`, `isNotNull`, `ieq`; lógicos `$and`, `$or`, `$not`, `$nor`.
- **Agregados:** `sum`, `count`, `avg`, `min`, `max`, `first`, `last`,
  `countDistinct`, `median`.
- **Vistas:** declarativas, con `from` o `fromView` (encadenadas, con detección
  de ciclos).
- **Linaje:** `viewProvenance()` devuelve la cadena completa y la fuente final.
- **CRDT:** estampas por campo `{ l, w, n }` (Lamport, wall-clock, nodeId), fusión
  aditiva, borrado *last-write-win*.

## 8. Formato de empaquetado

- Cabecera `LWD2C`, versión, columnas con tipo y codificación
  (plain/dict/delta/rle), mapa de nulos.
- Compresión gzip + base64 para su embebido en HTML.
- Validación estricta: cabecera, versión, índices, CRC32, ISIZE y límite de
  salida (256 MB).

**Medido (5.000 filas × 7 columnas):** JSON crudo 555,9 KB · JSON+gzip 62,9 KB ·
**LWD2C+gzip 31,7 KB**. Con 1.000.000 de filas: el documento pesa **20 KB**
(el JSON equivalente, 88,2 MB — 5111× menos).

## 9. Seguridad y privacidad

- Un `.lwd` **es código** (runtime inline + HTML de `body`): tratarlo como un
  `.html`. No abrir desde fuentes no confiables.
- El documento **contiene los datos**: avisar al compartirlo.
- Sin `innerHTML`/`eval`/`Function`/`document.write` en la implementación de
  referencia; el JSON de bloques escapa `</`.
- El contrato de agente no incluye valores, sólo descripciones.
- Sin envío de datos por defecto; el transporte es explícito.

## 10. Gobernanza propuesta

1. **WICG Community Group** (incubación): carta, repo público, implementación de
   referencia y tests.
2. **W3C Working Group** (WebApps) y/o **WHATWG** (formato): cuando existan dos
   implementaciones independientes y un conjunto de tests de plataforma.
3. **Licencias:** W3C Software and Document (spec), MIT/Apache-2.0
   (implementación), CC-BY (documentación).
4. **Trabajo:** público, con versiones etiquetadas y un `spec-v*.md` como
   borrador de trabajo.

## 11. Implementación de referencia y evidencia

| Comprobación | Resultado |
|---|---|
| `npm test` | 191 tests, 0 fallos |
| e2e por motor | **43/43 en Chromium 159, Firefox 159 y WebKit 2.48 (Safari 27.2)** |
| `agent-check --strict` | 10/10 documentos conformes |
| Auditoría adversarial | 189 casos, 0 fallos |
| Validación integral | 83 comprobaciones, 0 fallos |
| Escala (1M filas) | 3,1 s en Chromium, 20 KB de documento |
| Segunda implementación (Python) | **1096 operaciones diferenciadas, 0 diferencias** |
| web-platform-tests (`wpt/`) | **99 pruebas, 0 fallos** en Chromium 159, Firefox 159 y WebKit 2.48, con los dos harnesses |
| Modelo de amenaza | `spec-v0.md` §17 (resumen y medidas) |

La implementación es JS puro, sin dependencias en tiempo de ejecución y con
runtime inline minificado de ~55 KB.

## 12. Plan de adopción

1. **Publicar la propuesta** en WICG (este documento, en inglés).
2. **Crear el Community Group** y el repo de trabajo con `spec-v0.md`.
3. **Portar la suite de tests** a `web-platform-tests` para que cualquier
   implementación pueda conformarse. **Hecha:** `wpt/` (13 archivos, 99
   pruebas), ejecutable con `npm run wpt` y en matriz de navegadores en la CI,
   y **verificada sobre el harness real de WPT** (`npm run wpt:upstream:all`),
   con un shim local estricto y un diferencial shim↔WPT (`npm run wpt:diferencial`).
4. **Implementación independiente** (otro lenguaje o runtime) para validar la
   spec sin ambigüedades. **Hecha:** `python/lwdpy` (Python, solo estándar),
   verificada por diferenciación (`tools/cross-check.js`).
5. **Casos de uso reales** con editores y periodistas de datos.
6. **Working Group** cuando haya dos implementaciones y tests cruzados.
   **Hecho:** `docs/wg-charter.md` — carta acotada al subconjunto obligatorio
   (`spec-v0.md` §2.1), con entregables, calendario, criterios de éxito,
   coordinación, gobernanza y licencias.

## 13. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Un `.lwd` malicioso ejecuta JS | Documento = HTML; aviso explícito; sin orígenes de confianza implícitos |
| Fragmentación del formato | Tests de plataforma + dos implementaciones independientes |
| Compresión como punto único de fallo | Inflador propio de respaldo + verificación CRC |
| Compatibilidad | Sin APIs nuevas; degradaciones declaradas (IndexedDB, `crypto.subtle`, compresión) |
| Adopción sin servidor | El formato no compite con las apps con backend: cubre el hueco de «documento consultable» |

## 14. Alternativas consideradas y rechazadas

- **Incrustar JSON en el HTML:** infla el documento y no es binario.
- **Apache Arrow IPC:** 45,5 KB frente a 31,7 KB (columnar v2+gzip) y añade
  FlatBuffers y ~8,3 MB de dependencia.
- **WebSQL:** atado a un motor y a una versión (lección histórica).
- **Backend + API:** pierde la apertura con doble clic y la autonomía offline.

## 15. Preguntas abiertas para la comunidad

1. ¿Debe el formato binario ser un estándar en sí o sólo una recomendación de
   empaquetado sobre un modelo de datos estándar?
2. ¿Los `<lwd-*>` deben ser custom elements registrados por el runtime o
   elementos nativos?
3. ¿Qué subconjunto debe ser obligatorio (núcleo) y qué opcional (CRDT,
   streaming, transporte, agente)?
4. ¿Cómo quieres citar y versionar un `.lwd`? (hash del contrato, `retrievedAt`).

---

## Resumen en español (para el repositorio)

**LiveWebDoc** es un formato de documento autocontenido para publicar informes y
datos **vivos en el cliente**, sin backend y sin datos incrustados en el HTML.
Se despliega con un doble clic, se consulta con una semántica verificable y
declara procedencia, gobernanza y un contrato para agentes. La propuesta pide
incubación en WICG con ruta a W3C Working Group, sin necesidad de nuevas APIs de
plataforma.
