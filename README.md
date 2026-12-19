<p align="center">
  <img src="assets/livewebdoc-wordmark.svg" alt="LiveWebDoc — Documentos vivos. Datos en red." width="540">
</p>

<p align="center">
  <a href="https://github.com/DevPlusBTC/Live-Web-Doc/actions"><img src="https://github.com/DevPlusBTC/Live-Web-Doc/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="spec-v0.md"><img src="https://img.shields.io/badge/versi%C3%B3n-0.2.10-2563EB" alt="versión 0.2.10"></a>
  <a href="spec-v0.md"><img src="https://img.shields.io/badge/spec-v0.2-0B1220" alt="spec v0.2"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencia-MIT%20%2F%20CC--BY-34A853" alt="Licencia MIT / CC-BY"></a>
  <a href="https://github.com/DevPlusBTC/Live-Web-Doc/actions"><img src="https://img.shields.io/badge/tests-331%20passing-0F9D58" alt="331 tests"></a>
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
- [Propiedades verificadas y condiciones de despliegue](#propiedades-verificadas-y-condiciones-de-despliegue) · [Seguridad](#seguridad)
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
npm test                            # 331 tests
npm run validate                    # 97 comprobaciones
```

Ejemplos incluidos: `informe`, `catalogo`, `procedencia`, `gobernanza`, `red`
(CRDT + streaming), `agente`, `consultas`, `escala` (5.000 filas), `diferido`
(carga diferida), `persistido` y `sismos` (caso real, 118.004 filas).

> **Ojo con la extensión.** El formato es `.lwd`, pero los navegadores no la
> reconocen y la abren como texto. Usa la copia `.html` que genera el
> empaquetador (o renombra a `.html`). Servido por HTTP con
> `Content-Type: text/html` el `.lwd` se renderiza igual.

## Demos

| | |
|---|---|
| <img src="assets/informe-hero.png" alt="Informe reactivo" width="440"><br>**Informe reactivo** | <img src="assets/sismos-hero.png" alt="Caso real: sismicidad de Chile" width="440"><br>**Caso real** (118.004 filas) |
| <img src="assets/gobernanza.png" alt="Gobernanza ejecutable" width="440"><br>**Gobernanza ejecutable** | <img src="assets/red.png" alt="Red: CRDT y streaming" width="440"><br>**Red** (CRDT · streaming) |
| <img src="assets/agente.png" alt="Contrato de agente e indexación" width="440"><br>**Agentes e IA** · [consultas](examples/consultas.html) · [escala](examples/escala.html) · [diferido](examples/diferido.html) | |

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

### Cifrado extremo a extremo

El estado viaja cifrado **antes de salir** y se descifra **al llegar**
(AES-GCM-256 sobre una clave PBKDF2-SHA256). Da igual el transporte —bus,
HTTP-polling o carpeta compartida— porque el cifrado está en la capa de estado:

```js
const clave = await LWDTransport.derivarClave("frase compartida");
const bus = LWDTransport.busHub(doc, {
  send:      LWDTransport.cifrarEnvio(clave, (sobre) => ws.send(sobre)),
  onMessage: LWDTransport.cifrarRecepcion(clave, (recibir) => ws.onmessage = recibir)
});
```

AES-GCM es autenticado: si el sobre se altera en tránsito, el descifrado rechaza.
`document.lwd.capabilities()` lo declara (`cifrado: true`).

### Integridad verificable sin servidor

`tools/integridad.js` firma con ECDSA P-256 e incrusta la huella, la clave
pública y la firma en el `<head>`. Hay dos modos: `data-only` (firma el bloque
`<lwd-data>`) y `--document-manifest` (firma un manifiesto que cubre esquema,
datos, procedencia, contrato de agente, vistas y runtime inline, y rechaza
bloques duplicados).

```bash
node tools/integridad.js --generar                   # par de claves
node tools/integridad.js --firmar --doc doc.lwd --clave priv.json
node tools/integridad.js --firmar --doc doc.lwd --clave priv.json --document-manifest
node tools/integridad.js --verificar --doc doc.lwd    # íntegro / COMPROMETIDO
```

Es optativo: un `.lwd` sin firmar sigue siendo válido. Verificar con la clave
incrustada solo demuestra que los datos no cambiaron; para **acreditar la
identidad del publicador** hay que pasar una clave obtenida por un canal externo
(`--verificar --doc doc.lwd --clave pub.json`).

### Carga diferida y descarga parcial

El documento no tiene por qué mostrarlo todo de una vez. `insert` acepta un lote,
y las filas pueden entrar después —por el adaptador de red o desde un CSV— pasando
por la gobernanza y el CRDT (`tools/diferido.js`, demo `diferido.html`). Y el
generador incrusta un mapa de rangos para pedir piezas sueltas
(`tools/rangos.js --mapa doc.lwd`).

### Forma columnar comprimida

El códec (`src/codec.js`, sin dependencias) escribe una columna por campo y elige
la codificación más compacta para cada una, como Parquet/Arrow: `dict`
(diccionario + índices varint), `delta` (delta + zigzag varint), `rle` (tramos)
y `plain` (floats y JSON). Cada columna declara su codificación en la cabecera
`LWD2C`, y el decodificador rechaza lo que no entiende.

Medido con 5.000 filas × 7 columnas (Node 20):

| | bytes |
|---|---|
| JSON | 555.905 |
| JSON + gzip | 62.871 |
| **columnar v2 + gzip** | **31.697** |

**49,6 %** de ahorro frente a JSON+gzip, con decodificación completa en **4,4 ms**.

### Peso

El runtime viaja inline (autocontenido) y el build lo minifica con `terser`
(sólo dependencia de desarrollo): **66,5 KB** (codec 16,5 · core 28,8 ·
runtime 8,6 · transporte 8,0 · stream 2,4 · persist 2,3). Un documento pequeño
queda en 64–70 KB; el caso real (118.004 filas) en **3.373,0 KB** (gzip
2.474,4 · brotli 2.459,9).

## Evidencia y verificación

Toda limitación declarada está comprobada; nada queda como enunciado.

| Comprobación | Resultado |
|---|---|
| `npm test` | **340 tests, 0 fallos** (338 en verde, 2 omitidos) |
| e2e en navegador (Chromium 159, Firefox 159 y WebKit 2.48) | **44/44** en Chromium y WebKit; Firefox verificado por scripts |
| `web-platform-tests` (`wpt/`) | **99 pruebas, 0 fallos** con **los dos harnesses** y en los tres motores |
| Diferencial shim ↔ harness real de WPT | **25 casos, acuerdo** en los tres motores |
| Diferenciación JS ↔ Python | **1107 operaciones, 0 diferencias** · parser de HTML concordado (11 casos) |
| Suite propia de Python | **45 casos, OK** |
| Auditoría adversarial (`npm run audit`) | **118 + 12 + 33 + 26 casos, 0 fallos** |
| Fuzzing general (`tools/fuzz.js`) | **7687 casos, 0 fallos** (semilla fija, 120 iteraciones) |
| Validación integral (`npm run validate`) | **97 comprobaciones, 0 fallos** |
| Contratos de agente (`agent-check --strict`) | **11/11** documentos conformes |
| Accesibilidad (`tests/a11y.test.js` + e2e + axe-core) | **9 casos** + 4 e2e + **0 violaciones WCAG 2.2 AA** en las 11 demos (`npm run audit:a11y`) |
| Benchmarks (`npm run benchmarks`) | 20.000 filas: `.lwd` **147,1 KB** vs 1.575 KB de HTML estático/JSON embebido |
| Pentest ejecutado (`npm run pentest`) | **7 escenarios, 0 hallazgos nuevos** · gzip bomb de 1 GiB rechazada en 6 ms (0,2 MB de heap) |
| Build de demos | byte-idéntico (dos pasadas) |
| `npm pack --dry-run` | 188 ficheros · 11,4 MB desempaquetado · 6,6 MB tarball · 0 de `wpt/upstream` |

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

Pentest ejecutado (ataques reales, no revisión de código):
[`docs/pentest-informe-2026-12-18.md`](docs/pentest-informe-2026-12-18.md).
La **evaluación humana** de accesibilidad/UX sigue pendiente de personas
([protocolo](docs/evaluacion-humana-a11y-ux.md)).

La CI (`.github/workflows/ci.yml`) corre todo en cada push y PR: el job de
verificación (tests, Python, diferenciación, WPT, auditoría, contratos, build
idempotente, harness real de WPT descargado y verificado, diferencial shim↔WPT y
validación) y un job de e2e en matriz de tres navegadores.

### Cómo se ejecuta la suite de WPT

La suite de conformidad corre sobre dos harnesses: el **shim local**, para
trabajar sin red, y el **harness real de `w3c/web-platform-tests`**, que es el
que usaría un grupo de trabajo.

```bash
npm run wpt:all            # shim local, en Chromium + Firefox + WebKit
npm run wpt:upstream:all   # harness real de WPT, en los tres
npm run wpt:diferencial    # comprueba que ambos dictan lo mismo
```

El harness real no se versiona (es BSD-3-Clause): `tools/wpt-harness.js` lo
descarga y verifica por huella SHA-256. `wpt/README.md` documenta el detalle, el
shim y el diferencial.

Dos cosas a tener en cuenta al escribir tests para WPT:

- **`assert_deep_equals` no existe en WPT.** La suite aporta la suya
  (`wpt/resources/lwd-asserts.js`); `assert_array_equals` de WPT compara con
  `===` y no sirve para arrays de objetos.
- **`assert_throws_js` de WPT exige un subtipo real de `Error` y la clase
  exacta.** Un error construido con `prototype = Object.create(Error.prototype)`
  no lo es: la cadena de prototipos no contiene el constructor `Error`.

### Propiedades verificadas y condiciones de despliegue

1. **`sync` opera por contexto.** Dos pestañas hermanas se sincronizan; perfiles
   o incógnito son contextos de almacenamiento distintos, como en cualquier
   aplicación local-first. El e2e incluye la comprobación negativa.
2. **Cifrado extremo a extremo integrado.** `derivarClave`/`cifrar`/`descifrar`
   cifran el estado antes de salir (AES-GCM-256 sobre PBKDF2-SHA256), de modo que
   el transporte da igual: bus, HTTP-polling o carpeta compartida. AES-GCM es
   autenticado, así que un sobre alterado no se descifra.
3. **CSP embebida.** El documento lleva la CSP en un `<meta>`, de modo que se
   aplica también en `file://`; el servidor añade `frame-ancestors 'none'`.
4. **Un `.lwd` es código.** Ejecuta el runtime inline y el HTML de `body`: se
   abre como un `.html`, no desde fuentes no confiables.
5. **Integridad verificable por el lector.** `tools/integridad.js` firma el
   documento (`data-only` o `document-manifest`) e incrusta la huella, la clave
   pública y la firma en el `<head>`; `node tools/integridad.js --verificar --doc
   doc.lwd` lo comprueba sin servidor. La procedencia sigue siendo
   autodeclarada, y la clave incrustada no acredita por sí sola la identidad del
   publicador.
6. **El documento es autocontenido.** No requiere *streaming* de colecciones
   enormes: las vistas usan `offset`/`limit` y el códec columnar mantiene los
   documentos manejables.
7. **El columnar gana con el tamaño.** En subconjuntos pequeños **empata** con
   JSON+gzip (dentro del 10 %); la ventaja crece con el número de filas.
8. **Escala verificada:** 1.000.000 de filas cargan en **3,1 s** (20 KB de
   documento, frente a 88,2 MB de JSON). El límite es la interfaz, no el motor.
9. **La carpeta compartida no sale de su directorio.** `fileHub` confina la
   identidad del nodo (`nodeId`/peers) y comprueba que la ruta escrita sigue
   dentro de `dir`; un `nodeId` de trayectoria no escribe fuera (AUD-018).
10. **La fusión no pierde borrados ni se salta la gobernanza.** Las tumbas se
    retienen aunque la fila falte en las dos réplicas, y un estado remoto que
    violara las políticas no se aplica (AUD-018).
11. **Un *stream* no corrompe la colección.** Una respuesta que no es un array se
    rechaza sin tocar los datos, y el intervalo no solapa consultas (AUD-018).

## Seguridad

- **CSP estricta** en `tools/serve.js`: `default-src 'none'`, `object-src 'none'`,
  `frame-ancestors 'none'`, `connect-src 'self'`, con `nosniff` y
  `X-Frame-Options`.
- **Los datos no generan HTML:** el render usa `createElement` + `textContent`;
  un valor `<script>` se muestra como texto. Sin `eval` ni `new Function`.
- **El decodificador valida** cabecera, versión, codificación por columna e
  índices de diccionario; ante corrupción lanza un error explícito.
- **Sin *prototype pollution*:** los clones, el *merge*, la proyección y los
  mapas internos definen y leen las claves con `defineProperty` /
  `hasOwnProperty`, así que `__proto__`/`constructor`/`prototype` en los datos
  no alteran el prototipo (AUD-018).
- **La gobernanza se aplica en todas las escrituras** (`insert`, `update`,
  `remove`, `setData`, `fromCSV`), al restaurar estado y **en la fusión CRDT**:
  un estado remoto que violara `required`, `unique`, `maxRows`, `type` o
  `immutable` no se aplica y se reporta (AUD-018).
- **Accesibilidad (WCAG AA):** el render es accesible por defecto — `caption`
  y `<th scope="col">` en las tablas, el KPI como región viva
  (`aria-live="polite"`), el foco visible, el enlace de salto al `<main>` y
  `prefers-reduced-motion` (spec §5.1). Contraste del texto atenuado ≥ 4,5:1 en
  modo claro y oscuro; `lang`, `<title>`, `viewport` y `color-scheme` en todo
  documento. Verificado con 9 casos y e2e de teclado.
- **Un `.lwd` es código.** Ejecuta el runtime inline y el HTML de `body`, como
  un `.html`: no lo abras desde fuentes no confiables. La CSP va embebida en el
  documento (también en `file://`) y el servidor la envía como cabecera, pero
  **no es una sandbox**.
- **Visor aislado para documentos recibidos:** `tools/visor.html` (en
  `/visor.html`) carga el `.lwd` en un `iframe sandbox="allow-scripts"` sin
  `allow-same-origin`, de modo que el documento no toca el origen que lo sirve.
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
- [Guía de despliegue](docs/guia-despliegue.md) · [Publicar un documento](docs/publicar-un-documento.md) · [Prácticas recomendadas](docs/practicas-recomendadas.md)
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
