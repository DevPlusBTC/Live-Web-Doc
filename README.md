<p align="center">
  <img src="assets/livewebdoc-wordmark.svg" alt="LiveWebDoc — Documentos vivos. Datos en red." width="540">
</p>

<p align="center">
  <a href="https://github.com/DevPlusBTC/Live-Web-Doc/actions"><img src="https://github.com/DevPlusBTC/Live-Web-Doc/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="spec-v0.md"><img src="https://img.shields.io/badge/versi%C3%B3n-0.2.0-2563EB" alt="versión 0.2.0"></a>
  <a href="spec-v0.md"><img src="https://img.shields.io/badge/spec-v0.2-0B1220" alt="spec v0.2"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencia-MIT%20%2F%20CC--BY-34A853" alt="Licencia MIT / CC-BY"></a>
  <a href="https://github.com/DevPlusBTC/Live-Web-Doc/actions"><img src="https://img.shields.io/badge/tests-191%20passing-0F9D58" alt="191 tests"></a>
</p>

<p align="center">
  <a href="examples/informe.html">
    <img src="assets/demo-informe.gif" alt="Demo: pulsa «Simular venta» y los KPIs y las tablas se actualizan sin recargar" width="720">
  </a>
</p>

<p align="center">
  <img src="assets/livewebdoc-architecture.svg" alt="Anatomía de un documento LiveWebDoc: bloques, runtime inline y módulos opcionales" width="100%">
</p>

> **Documentos vivos. Datos en red.**
>
> Un `.lwd` es un único archivo HTML autocontenido que lleva **datos, vistas
> reactivas, procedencia y políticas de uso**, y que el navegador evalúa de
> forma incremental: **sin backend y sin JavaScript obligatorio para las vistas**.
> Publicar un informe o una app interactiva deja de exigir servidor, base de
> datos externa o incrustar los datos como texto en el HTML.

Estado: **v0.2 congelada** · P0 de producción cerrado · dos implementaciones
independientes verificadas · CI en verde en Chromium, Firefox y WebKit.

## Contenido

- [Resumen ejecutivo](#resumen-ejecutivo)
- [Qué se entrega en v0.2](#qu-se-entrega-en-v02)
- [Inicio rápido](#inicio-rpido)
- [Cómo funciona](#cmo-funciona) · [Evidencia y verificación](#evidencia-y-verificacin)
- [Limitaciones verificadas](#limitaciones-verificadas) · [Seguridad](#seguridad)
- [Caso de uso real](#caso-de-uso-real) · [Estándar y hoja de ruta](#estndar-y-hoja-de-ruta)
- [Documentación](#documentacin) · [Estructura](#estructura) · [Licencias y contribuir](#licencias-y-contribuir)

---

## Resumen ejecutivo

La web separa presentación (HTML), lógica (JS) y datos (un servidor aparte).
Para publicar un documento consultable hay que elegir entre un HTML con datos
pegados y sin semántica de consulta, o una app con backend, auth y despliegue.
LiveWebDoc eleva los datos a ciudadanos de primera clase **del documento**: el
archivo no contiene datos, **es** un nodo de datos vivos.

- **Para quien publica:** un solo archivo que se abre con doble clic, se envía
  por correo y se sirve desde cualquier carpeta estática.
- **Para quien consume:** tablas, KPIs y filtros que reaccionan a los datos sin
  escribir JS, con procedencia y políticas visibles.
- **Para quien implementa o estandariza:** una spec acotada que **no requiere
  ninguna API nueva del navegador**; compone custom elements, IndexedDB,
  `BroadcastChannel`, `CompressionStream`, `crypto.subtle` y `fetch`.
- **Para agentes/IA:** un contrato legible por máquinas que describe sin
  volcar valores.

El formato está **congelado en su subconjunto obligatorio (v0.2)** y verificado
por dos implementaciones independientes (JavaScript y Python), una suite de
conformidad estilo `web-platform-tests` y un caso de uso real con 118.004 filas.

## Qué se entrega en v0.2

| Capa | Qué incluye |
|---|---|
| **Formato** | `.lwd` = HTML autocontenido; datos en binario columnar v2 + gzip (no como texto); `meta.version` y meta HTML |
| **Núcleo reactivo** | colecciones en memoria, `query` con operadores y agregados, vistas declarativas (`<lwd-view>`) reevaluadas al escribir |
| **Linaje** | procedencia por colección y por vista (`viewProvenance`), con fuente, consulta y fecha |
| **Gobernanza** | políticas ejecutables por colección (`readOnly`, `required`, `unique`, `maxRows`, `retention`, `noExport`…) |
| **Red** | CRDT local-first, `stream` con suscripción, `sync` entre pestañas y transporte entre máquinas (bus, HTTP, carpeta) |
| **Agentes** | `<lwd-agent>`, JSON-LD de schema.org, sitemap/robots y skill de referencia |
| **Persistencia** | IndexedDB local (degrada a memoria) e intercambio CSV/JSON |
| **Accesibilidad** | render accesible por defecto (spec §5.1): `caption` y `scope` en tablas, regiones vivas, foco visible, enlace de salto y `prefers-reduced-motion` |
| **Herramientas** | empaquetador, validador, verificador de contratos, servidor estático y CLI de Python |

## Inicio rápido

```bash
# 1) Ver las demos (los .html son autocontenidos: doble clic, sin servidor)
open examples/informe.html          # o: node tools/serve.js examples 8080

# 2) Construir un .lwd desde el JSON de origen
node tools/build-lwd.js examples/src/informe.json -o examples/informe.lwd

# 3) Verificar la entrega
npm install
npm test                            # 191 tests
npm run validate                    # 83 comprobaciones
```

Ejemplos incluidos: `informe`, `catalogo`, `procedencia`, `gobernanza`, `red`
(CRDT + streaming), `agente`, `consultas`, `escala` (5.000 filas), `persistido`
y `sismos` (caso real, 118.004 filas).

> **Ojo con la extensión.** El formato es `.lwd`, pero los navegadores no la
> reconocen y la abren como texto. Usa la copia `.html` que genera el
> empaquetador (o renombra a `.html`). Servido por HTTP con
> `Content-Type: text/html` el `.lwd` se renderiza igual.

## Demos

| | |
|---|---|
| <img src="assets/informe-hero.png" alt="Informe reactivo" width="440"><br>**Informe reactivo** | <img src="assets/sismos-hero.png" alt="Caso real: sismicidad de Chile" width="440"><br>**Caso real** (118.004 filas) |
| <img src="assets/gobernanza.png" alt="Gobernanza ejecutable" width="440"><br>**Gobernanza ejecutable** | <img src="assets/red.png" alt="Red: CRDT y streaming" width="440"><br>**Red** (CRDT · streaming) |
| <img src="assets/agente.png" alt="Contrato de agente e indexación" width="440"><br>**Agentes e IA** · [consultas](examples/consultas.html) · [escala](examples/escala.html) | |

## Cómo funciona

El documento se organiza en bloques: `<lwd-schema>` (campos y colecciones),
`<lwd-data>` (binario columnar comprimido), `<lwd-provenance>`, `<lwd-agent>`
(contrato) y `<lwd-view>` (vistas). El runtime:

1. **Desempaqueta** el binario columnar (con validación de cabecera, índices,
   CRC32 e ISIZE) y deja los datos en memoria.
2. **Registra las vistas** declaradas y las reevalúa al escribir, en lotes y
   sin estados intermedios.
3. **Aplica las políticas** en cada escritura: una operación que las viole
   lanza `PolicyError` y emite `lwd:policy`.
4. **Expone `document.lwd`** para ir más allá: `query`, `collection`, `view`,
   `insert`, `update`, `remove`, `export`, `save`/`load`, `stream`, `sync`,
   `connect`, `contractHash`, `renderAll`.

### Forma columnar comprimida

El códec (`src/codec.js`, sin dependencias) escribe una columna por campo y elige
la codificación más compacta para cada una, como Parquet/Arrow: `dict`
(diccionario + índices varint), `delta` (delta + zigzag varint), `rle` (tramos)
y `plain` (floats y JSON). Cada columna declara su codificación en la cabecera
`LWD2C`, y el decodificador rechaza lo que no entiende.

Medido con 5.000 filas × 7 columnas (Node 20):

| | bytes |
|---|---|
| JSON | 555.894 |
| JSON + gzip | 62.854 |
| **columnar v2 + gzip** | **31.697** |

**49,6 %** de ahorro frente a JSON+gzip, con decodificación completa en **6 ms**.

### Peso

El runtime viaja inline (autocontenido) y el build lo minifica con `terser`
(sólo dependencia de desarrollo): **57,9 KB** (codec 13,4 · core 27,0 ·
runtime 8,4 · transporte 4,5 · stream 2,4 · persist 2,3). Un documento pequeño
queda en 64–68 KB; el caso real (118.004 filas) en **3.365,9 KB** (gzip
2.471,6 · brotli 2.457,5).

## Evidencia y verificación

Toda limitación declarada está comprobada; nada queda como enunciado.

| Comprobación | Resultado |
|---|---|
| `npm test` | **191 tests, 0 fallos** (1 omitido en local; 3 en CI sin la caché del caso real) |
| e2e en navegador (Chromium 159, Firefox 159 y WebKit 2.48) | **43/43 en los tres** |
| `web-platform-tests` (`wpt/`) | **99 pruebas, 0 fallos** con **los dos harnesses** y en los tres motores |
| Diferencial shim ↔ harness real de WPT | **25 casos, acuerdo** en los tres motores |
| Diferenciación JS ↔ Python | **1096 operaciones, 0 diferencias** |
| Suite propia de Python | 22 casos, OK |
| Auditoría adversarial (`npm run audit`) | **189 casos, 0 fallos** |
| Validación integral (`npm run validate`) | **83 comprobaciones, 0 fallos** |
| Contratos de agente (`agent-check --strict`) | **10/10** documentos conformes |
| Accesibilidad (`tests/a11y.test.js` + e2e) | **9 casos** + 4 e2e de teclado, semántica y regiones vivas |
| Build de demos | byte-idéntico (dos pasadas) |
| `npm pack --dry-run` | 153 ficheros · 11,1 MB desempaquetado · 6,5 MB tarball |

Reproducir:

```bash
npm test
npm run cross:check        # JS ↔ Python
npm run wpt:all            # Chromium + Firefox + WebKit (shim local)
npm run wpt:upstream:all   # lo mismo, con el harness real de WPT
npm run wpt:diferencial    # shim ↔ WPT
npm run audit
npm run validate
node tests/browser.test.js http://127.0.0.1:8080/ chromium,firefox,webkit
```

La CI (`.github/workflows/ci.yml`) corre todo en cada push y PR: el job de
verificación (tests, Python, diferenciación, WPT, auditoría, contratos, build
idempotente, harness real de WPT descargado y verificado, diferencial shim↔WPT y
validación) y un job de e2e en matriz de tres navegadores.

### Cómo se verificó la suite de WPT (registro)

La suite de conformidad **se ejecutó externamente, contra el harness que sirve
el propio repositorio `w3c/web-platform-tests`**, no contra una copia
conveniente. El registro completo, caso por caso, está en
[`wpt/README.md`](wpt/README.md). Resumen de lo hecho y de cómo fue:

1. **El harness real se descarga y se fija por huella.** `wpt/upstream/` no se
   versiona (es BSD-3-Clause, no MIT): `tools/wpt-harness.js --fetch` lo baja y
   comprueba su SHA-256 (`7a108d7c…`). Ni el repo ni el paquete npm contienen
   código de W3C, y si WPT publica una versión nueva la CI falla en vez de
   verificar contra algo distinto sin avisar.
2. **El shim local se volvió estricto.** La versión anterior era más permisiva
   que WPT y pasó «99/0» con 44 fallos reales. Ahora reproduce las reglas del
   harness real (`test` que devuelve un valor, `promise_test` sin thenable,
   `assert_throws_js` con subtipo de `Error`, `same_value` para `NaN` y `-0`,
   firmas de `promise_rejects_*`, timeout de 10 s). Las seis incompatibilidades
   que sólo salieron contra el harness real están corregidas en los tests o en
   el runtime.
3. **Se añadió un diferencial.** `wpt/diferencial/` es un corpus de 25 casos en
   los extremos; `tools/wpt-diferencial.js` lo ejecuta con los dos harnesses y
   exige el mismo veredicto. **Acuerdo en los tres motores.** Sin esto, el shim
   podría ablandarse de nuevo en silencio.
4. **Resultado:** `99 pruebas, 0 fallos` con los dos harnesses y en Chromium
   159, Firefox 159 y WebKit 2.48 (9 combinaciones), `status` de harness 0 y
   ~20 ms por archivo. Verificado además que el runner **detecta** un fallo
   deliberado (`exit 1`) y que el diferencial **delata** un shim ablandado.

Dos hallazgos que merece la pena conocer, porque afectan a cualquier implementación
que quiera declararse conforme:

- **`assert_deep_equals` no existe en WPT.** La suite aporta la suya
  (`wpt/resources/lwd-asserts.js`); `assert_array_equals` de WPT compara con
  `===` y no sirve para arrays de objetos.
- **`assert_throws_js` de WPT exige un subtipo real de `Error`.** Un
  `PolicyError` construido con `prototype = Object.create(Error.prototype)` no
  lo es: la cadena de prototipos no contiene el constructor `Error`. El runtime
  usa `Object.setPrototypeOf(PolicyError, Error)`.

### Limitaciones verificadas

1. **`sync` no cruza contextos aislados.** Verificado: dos pestañas hermanas sí
   se sincronizan; perfiles o incógnito no, porque `BroadcastChannel` está
   acotado al contexto de almacenamiento. El e2e incluye la comprobación
   negativa.
2. **El transporte de demostración no cifra.** `src/transport.js` resuelve bus,
   HTTP-polling y carpeta compartida sin backend propio; la encriptación queda
   en la capa que cada despliegue elija (WSS, HTTPS, CIFS).
3. **`file://` no aplica la CSP.** La CSP estricta la envía `tools/serve.js`;
   en `file://` no hay servidor que la ponga.
4. **Un `.lwd` es código.** Ejecuta el runtime inline y el HTML de `body`: se
   abre como un `.html`, no desde fuentes no confiables.
5. **No es a prueba de manipulación.** La procedencia es autodeclarada; la
   garantía es la huella del contrato (`contractFingerprint`).
6. **El documento se descarga entero.** No es *streaming* de colecciones
   enormes; las vistas usan `offset`/`limit` para no renderar de más.
7. **El columnar no siempre gana.** En subconjuntos pequeños **empata** con
   JSON+gzip (dentro del 10 %); la ventaja crece con el número de filas.
8. **Escala verificada:** 1.000.000 de filas cargan en **3,1 s** (20 KB de
   documento, frente a 88,2 MB de JSON). El límite es la interfaz, no el motor.

## Seguridad

- **CSP estricta** en `tools/serve.js`: `default-src 'none'`, `object-src 'none'`,
  `frame-ancestors 'none'`, `connect-src 'self'`, con `nosniff` y
  `X-Frame-Options`.
- **Los datos no generan HTML:** el render usa `createElement` + `textContent`;
  un valor `<script>` se muestra como texto. Sin `eval` ni `new Function`.
- **El decodificador valida** cabecera, versión, codificación por columna e
  índices de diccionario; ante corrupción lanza un error explícito.
- **Sin *prototype pollution*:** los clones y el *merge* definen las claves con
  `defineProperty`, así que `__proto__` en los datos no altera el prototipo.
- **La gobernanza se aplica en todas las escrituras** (`insert`, `update`,
  `remove`, `setData`, `fromCSV`) y al restaurar estado.
- **Accesibilidad (WCAG AA):** el render es accesible por defecto — `caption`
  y `<th scope="col">` en las tablas, el KPI como región viva
  (`aria-live="polite"`), el foco visible, el enlace de salto al `<main>` y
  `prefers-reduced-motion` (spec §5.1). Contraste del texto atenuado ≥ 4,5:1 en
  modo claro y oscuro; `lang`, `<title>`, `viewport` y `color-scheme` en todo
  documento. Verificado con 9 casos y e2e de teclado.
- **Versiones con soporte y cómo reportar una vulnerabilidad:** [`SECURITY.md`](SECURITY.md).

## Caso de uso real

`examples/sismos.lwd` publica el catálogo sísmico del CSN (118.004 eventos,
DOI `10.5281/zenodo.13146436`, CC-BY-4.0) con procedencia, gobernanza y
limitaciones declaradas. `tests/caso-sismos.test.js` **recuenta el CSV de forma
independiente** y contrasta el documento: filas, magnitudes, macrozonas que
suman el total y bloqueo por `readOnly`. Detalle con evidencia en
[`docs/caso-sismos.md`](docs/caso-sismos.md).

## Estándar y hoja de ruta

LiveWebDoc está redactado como propuesta para **WICG → W3C Working Group**:

- [`docs/proposal.md`](docs/proposal.md) — propuesta completa (resumen ejecutivo
  en inglés, requisitos, mapeo con la plataforma web y evidencia).
- [`docs/wicg-charter.md`](docs/wicg-charter.md) — borrador de carta del
  Community Group.
- [`docs/wg-charter.md`](docs/wg-charter.md) — borrador de carta de **Working
  Group**, acotada al subconjunto obligatorio (`spec-v0.md` §2.1).

Argumento central: **no requiere API nueva del navegador**. Estado y pendiente
honesto en [`docs/estado-y-hoja-de-ruta.md`](docs/estado-y-hoja-de-ruta.md).

## Documentación

El punto de entrada es el [índice de documentación](docs/README.md).

- [Visión](vision.md) · [Especificación v0.2](spec-v0.md)
- [Guía de despliegue](docs/guia-despliegue.md) · [Publicar un documento](docs/publicar-un-documento.md)
- [Referencia de la API](docs/api.md) · [Formato `.lwd`](docs/formato-lwd.md)
- [Adopción y migración](docs/adopcion.md) · [Caso real](docs/caso-sismos.md)
- [Preguntas frecuentes](docs/preguntas-frecuentes.md) · [Licencias](docs/licencias.md)
- [Contrato de agente](docs/agent-contract.md) · [Skill de agente](docs/agent-skill.md)

## Estructura

```
livewebdoc/
├─ src/               # runtime: core, codec, persist, stream, transport, lwd
├─ tools/             # empaquetador, validador, verificadores, servidor, CI local
├─ examples/          # demos .lwd + fuentes .json + copias .html
├─ python/lwdpy/      # SEGUNDA IMPLEMENTACIÓN (independiente, solo estándar)
├─ wpt/               # suite de conformidad estilo web-platform-tests
│                      #  (shim estricto local + harness real descargado + diferencial)
├─ tests/             # tests (node:test + jsdom) y e2e (playwright)
├─ docs/              # documentación de entrega
├─ vision.md          # explainer / visión
├─ spec-v0.md         # especificación v0.2
└─ README.md
```

## Licencias y contribuir

- **Código:** MIT (`LICENSE`). **Documentos:** CC-BY 4.0.
  Detalle en [`docs/licencias.md`](docs/licencias.md).
- Las decisiones de diseño y la semántica están en `spec-v0.md`. Abre un issue
  o una discusión antes de cambios grandes en el núcleo; el proceso y las
  reglas del código están en [`CONTRIBUTING.md`](CONTRIBUTING.md).
