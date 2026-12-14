# Borrador de carta — W3C Working Group / WHATWG Working Group

> **Estado:** borrador **no sometido**, para discusión. Los nombres, plazos y
> repositorios son provisionales.
> **Destino:** W3C **WebApps Working Group** (semántica del documento) y/o
> **WHATWG** (formato y registro MIME).
> **Precedente:** `docs/proposal.md` (WICG) y `docs/wicg-charter.md`
> (Community Group). Este documento es el criterio 4 de salida de esa carta:
> «carta de Working Group con alcance acotado al subconjunto obligatorio».
> **Fecha:** 2026-12-08.

---

## 1. Nombre

**Living Data Documents (LWD) Working Group** — formato **LiveWebDoc** (`.lwd`).

## 2. Misión

Normalizar un **formato de documento autocontenido** para **documentos de datos
vivos**: documentos que llevan los datos dentro, los mantienen reactivos en el
cliente y declaran procedencia, gobernanza y un contrato para agentes, **sin
backend y sin datos incrustados en el HTML**.

El formato se despliega con un doble clic, se consulta con una semántica
verificable y no requiere **ninguna API nueva del navegador**: compone primitivas
existentes (HTML, custom elements, IndexedDB, `CompressionStream` /
`DecompressionStream`, `crypto.subtle`, `BroadcastChannel`, `fetch`,
`WebSocket`/`WebRTC`).

## 3. Alcance

El alcance está **acotado al subconjunto obligatorio** de la especificación
(`spec-v0.md` §2.1). Todo lo demás queda fuera de esta carta.

### 3.1 Dentro (normativo)

1. **Formato `.lwd` (núcleo).** Documento HTML válido y autocontenido con
   `<meta name="livewebdoc" content="…">`, los bloques `<lwd-schema>`,
   `<lwd-data>` y `<lwd-view>`, y el runtime inline que lo hace abrir sin
   servidor.
2. **Modelo de datos y semántica.** Colecciones con clave y filas; consultas
   (`where`, `select`, `groupBy`, `orderBy`, `offset`, `limit`, `distinct`);
   operadores y agregados; vistas declarativas y encadenadas con detección de
   ciclos; linaje (`viewProvenance`); gobernanza ejecutable (`required`, `types`,
   `unique`, `maxRows`, `readOnly`, `immutable`, `retention`, `noExport`) y el
   evento `policy`.
3. **Empaquetado.** El códec binario columnar v2 (`LWD2C`) con gzip y base64,
   y la alternativa de lectura de JSON legible. Validación estricta de cabecera,
   versión, índices, CRC32, ISIZE y límite de salida.
4. **Interfaz runtime.** `document.lwd` en el nivel obligatorio: `query`,
   `view`, `insert`, `update`, `remove`, `export`, `viewNames`, `batch`,
   `rowCount`, `toCSV`/`fromCSV`, `capabilities`, `contractHash` y `subscribe`.
5. **Conformidad.** Niveles (§3.3), mecanismo de declaración (`capabilities()`)
   y la suite de `web-platform-tests` que los evalúa.
6. **Registro de tipo MIME** (`application/lwd`) en IANA.
7. **Recomendado (normativo si se declara).** `<lwd-provenance>`, persistencia
   en el navegador con degradación a memoria, y el contrato de agente con
   JSON-LD para indexación.

### 3.2 Fuera (no normativo en esta carta)

- Implementación nativa en motores; **nuevas APIs de navegador**.
- Servidores, autenticación, cuentas y protocolos de red obligatorios.
- Visualización y gráficos: los aporta el HTML/CSS del documento.
- Bases de datos de servidor y SQL.
- **CRDT, streaming y transporte entre máquinas:** existen en la implementación
  de referencia como módulos opcionales, pero **no se normativizan** en esta
  carta; pueden añadirse por enmienda cuando haya dos implementaciones y tests.
- Formatos de intercambio ajenos (p. ej. Apache Arrow IPC).
- Herramientas de autoría, frameworks y gestores de formato.

### 3.3 Niveles de conformidad

| Nivel | Contenido | Obligación |
|---|---|---|
| **Core** | §3.1.1–3.1.5 | Obligatorio |
| **Recommended** | `<lwd-provenance>`, persistencia, agente, JSON-LD | Debe implementarse si se declara; el documento debe declararlo |
| **Optional** | CRDT, streaming, transporte | Fuera de esta carta |

Una implementación declara los módulos que soporta en
`document.lwd.capabilities()`; un documento puede declarar los que necesita.
Un agente o herramienta que lea un `.lwd` debe poder funcionar con **sólo** el
nivel Core.

## 4. Entregables

| # | Entregable | Descripción | Fase |
|---|---|---|---|
| D1 | **Especificación del núcleo** | `spec-v*.md`: formato, semántica, códec, conformidad | F1 |
| D2 | **Suite de conformidad** | `web-platform-tests` portada a WPT, con vectores dorados del códec | F1 |
| D3 | **Registro IANA** | `application/lwd` (y `text/lwd` si procede) | F2 |
| D4 | **Implementación de referencia** | Runtime + empaquetador, licencia MIT/Apache-2.0 | continuo |
| D5 | **Pruebas de interoperabilidad** | Fijas doradas y harness de diferenciación entre implementaciones | continuo |
| D6 | **Nota de adopción** | Guía de despliegue, casos de uso y requisitos del servidor estático | F3 |
| D7 | **Prácticas recomendadas** | Seguridad (un `.lwd` es código), privacidad, citación y versionado | F3 |

## 5. Calendario orientativo

| Fase | Contenido | Duración |
|---|---|---|
| **F1** | Primera versión de trabajo (WD) de D1 + D2 | 0–4 meses |
| **F2** | Registro IANA (D3) y borrador de Candidate Recommendation | 4–9 meses |
| **F3** | Nota de adopción y prácticas recomendadas | 9–12 meses |
| **CR** | Candidate Recommendation con dos implementaciones que superen D2 | 12–18 meses |
| **REC** | Recomendación | tras la fase de adopción |

La duración inicial de la carta es de **dos años**, prorrogable por enmienda.

## 6. Criterios de éxito

1. **Dos implementaciones independientes** que superen la suite de conformidad.
   **Hoy:** `src/` (JavaScript) y `python/lwdpy` (Python, solo estándar) acuerdan
   en **1107 operaciones diferenciadas, 0 diferencias**.
2. **Suite de plataforma** ejecutada por ambas. **Hoy:** `wpt/`, **99 pruebas, 0
   fallos** en Chromium 159, Firefox 159 y WebKit 2.48.
3. **Registro IANA** y al menos un servidor/motor que sirva `.lwd` correctamente.
4. **Casos de uso reales publicados** (informes, publicaciones de datos).
5. **Sin cambios incompatibles** en el núcleo congelado (§3.1).

## 7. Coordinación

- **W3C WebApps Working Group** — semántica del documento y elementos
  declarativos; sin APIs nuevas.
- **WHATWG** — formato y registro MIME; conviene coordinar con HTML y Fetch.
- **WICG** — incubación previa y transición al WG.
- **IANA** — registro de `application/lwd`.
- **schema.org** — JSON-LD (`Dataset`) para indexación.
- **Implementaciones de referencia** — un runtime JS y un runtime Python, fuera de
  los motores.

**No se propone trabajo que dependa de una API nueva**: todo el formato se apoya
en primitivas que ya existen en la plataforma web.

## 8. Participación y gobernanza

- **Silla(s):** una o dos, de organizaciones distintas si es posible.
- **Participación:** abierta; no se exige pertenencia a W3C para contribuir.
- **Decisiones:** consenso de los participantes; si no hay consenso, mayoría de
  las sillas con razones escritas y periodo de apelación.
- **Trabajo:** público en un repositorio, con *issues* y *pull requests*.
- **Reuniones:** síncronas abiertas, con acta pública; sin decisiones en canal
  privado. Las grabaciones, si las hubiera, se publican.
- **Mantenimiento:** la especificación se versiona (`spec-v*.md`) y los cambios
  incompatibles sólo entran por enmienda con nuevas implementaciones que los
  respalden.

## 9. Licencias y política de patentes

- **Especificación:** W3C Software and Document License.
- **Implementación:** MIT o Apache-2.0.
- **Documentación y demos:** CC-BY 4.0.
- **Pruebas:** licencia abierta compatible con WPT.
- **Patentes:** W3C Patent Policy (Royalty-Free).

## 10. Comunicación

- Repositorio público con `spec-v*.md` viviente, `tests/` y `wpt/`.
- Lista del grupo y canal de *issues*; las grabaciones, si las hubiera, se
  publican.

## 11. Pruebas y conformidad

- La suite de conformidad vive en `wpt/` (convención de nombres y API de
  `testharness.js`), con un **harness local** que permite ejecutarla sin
  infraestructura de WPT.
- Los **vectores del códec son fijas doradas**: cualquier implementación puede
  decodificarlos sin depender del codificador de referencia.
- La conformidad se evalúa en **los tres navegadores de referencia** (Chromium,
  Firefox, WebKit) y debe incluir degradaciones declaradas (sin IndexedDB, sin
  `crypto.subtle`, sin `CompressionStream`).

## 12. Plan de adopción

1. **WICG Community Group** (incubación): carta, repo, implementación y tests.
2. **Dos implementaciones + suite de plataforma** (criterios 1 y 2): **hecho**.
3. **Caso de uso real** con editores o publicadores de datos: pendiente; es el
   criterio 3.
4. **Working Group**: WD → CR → REC, con implementaciones de motores o servidores
   que sirvan `.lwd`.
5. **Autoría**: herramientas de empaquetado (la de referencia publica `.lwd` y su
   copia `.html` para apertura local).

## 13. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Un `.lwd` malicioso ejecuta JS | Un `.lwd` **es código** (tratarlo como `.html`); aviso explícito; sin orígenes de confianza implícitos |
| Fragmentación del formato | Fijas doradas + dos implementaciones + suite de plataforma |
| Compresión como punto único de fallo | Inflador propio de respaldo y verificación CRC32/ISIZE |
| Compatibilidad | Sin APIs nuevas; degradaciones declaradas (`capabilities()`) |
| Adopción sin servidor | El formato no compite con las apps con backend: cubre «documento consultable» |
| Procedencia autodeclarada | Se documenta como declaración del autor, no como garantía |
| Peso del runtime inline (~55 KB) | Es la factura del autocontenido; se documenta como compromiso |

## 14. Preguntas abiertas

1. ¿Debe el formato binario ser un estándar en sí o una recomendación de
   empaquetado sobre un modelo de datos estándar?
2. ¿Los `<lwd-*>` deben ser custom elements registrados por el runtime o
   elementos nativos?
3. ¿Qué subconjunto pasa a obligatorio y cuál queda recomendado? (hoy: §3.3)
4. ¿Cómo se cita y versiona un `.lwd`? (hash del contrato, `retrievedAt`).

## 15. Anexo A — Estado de la evidencia (2026-12-08)

| Comprobación | Resultado |
|---|---|
| `npm test` | 207 tests, 0 fallos |
| e2e por motor | 44/44 en Chromium y WebKit (Firefox verificado por scripts) |
| `tools/agent-check.js --strict` | 11/11 documentos conformes |
| Auditoría adversarial | 189 casos, 0 fallos |
| Validación integral | 85 comprobaciones, 0 fallos |
| Escala (1M filas) | 3,1 s en Chromium, documento de 20 KB |
| Segunda implementación (Python) | 1107 operaciones diferenciadas, 0 diferencias |
| `wpt/` | 99 pruebas, 0 fallos con los dos harnesses y en los tres motores; diferencial shim↔WPT |
| Modelo de amenaza | `spec-v0.md` §17 (resumen y medidas) |

## 16. Anexo B — Texto de presentación (English)

> **Proposal:** *LiveWebDoc (Living Data Documents) — a self-contained format
> for living data documents.*
>
> LiveWebDoc is a document format for publishing reports, data publications and
> interactive documents whose data is **live in the client**, with **no backend
> and no data embedded in the HTML**. A `.lwd` file is a single self-contained
> document: the data ships as a compact columnar binary (compressed, base64) and
> a small inlined runtime renders it, makes it reactive and keeps provenance,
> governance and agent contracts. Opening the file by double-click is the
> deployment model.
>
> It requires **no new browser API**: it composes existing web platform
> primitives (HTML, custom elements, IndexedDB, `CompressionStream`,
> `crypto.subtle`, `BroadcastChannel`, `fetch`, `WebSocket`/`WebRTC`) into one
> document format with a well-defined semantics (queries, aggregations, views,
> lineage, CRDT merge).
>
> **Evidence:** two independent implementations (JavaScript and Python) agree on
> **1107 differentiated operations, 0 differences**; a `web-platform-tests` suite
> passes **99 tests, 0 failures** in Chromium, Firefox and WebKit; the reference
> implementation loads one million rows in 3.1 s from a 20 KB document.
>
> **Ask:** charter a Working Group scoped to the mandatory core of the format,
> with a path to Candidate Recommendation once the two implementations and the
> platform tests are adopted.
