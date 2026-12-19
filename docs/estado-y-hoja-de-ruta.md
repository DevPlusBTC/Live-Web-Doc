# Estado y hoja de ruta

Estado al cierre del P0 de producción y del caso de uso real.

## 1. Dónde está

| Hito | Estado |
|---|---|
| **Ola 1** — formato y runtime base (`document.lwd`, bloques, build) | ✅ |
| **Ola 2** — gobernanza ejecutable + códec columnar v2 + persistencia | ✅ |
| **Ola 3** — CRDT local-first + streaming sin servidor | ✅ |
| **Ola 3b** — transporte real entre máquinas (bus, HTTP, carpeta) | ✅ |
| **Ola 4** — contrato de agente + skill + indexación (JSON-LD, sitemap) | ✅ |
| **Ola 5** — semántica del núcleo (`like`, `notIn`, `isNull`, `$nor`, `distinct`, `median`, `countDistinct`, vistas encadenadas) | ✅ |
| **P0 de producción** — v0.2 congelada, seguridad, CI, dos implementaciones | ✅ |
| **Caso de uso real** — catálogo sísmico CSN, 118.004 filas, verificado | ✅ |
| **Documentación de entrega** | ✅ (este conjunto) |
| **Estandarización** (WICG → W3C WG) | propuesta y cartas listas |
| **Adopción amplia / implementación nativa en navegador** | fuera de alcance v0.2 |

## 2. Verificación (números de esta entrega)

| Comprobación | Resultado |
|---|---|
| `npm test` | **331 tests, 0 fallos** (329 en verde, 2 omitidos inherentes) |
| e2e Chromium 159 / Firefox 159 / WebKit 2.48 | **45/45** en Chromium; WebKit y Firefox verificados por scripts |
| `web-platform-tests` (`wpt/`) | **99 pruebas, 0 fallos** con los dos harnesses y en los tres motores |
| Diferencial shim ↔ harness real de WPT | **25 casos, acuerdo** en los tres motores |
| Diferenciación JS ↔ Python | **1107 operaciones, 0 diferencias** · parser concordado (11 casos) |
| Suite Python | **45 casos, OK** |
| Vectores de códec JS↔referencia | **20 811 / 20 811 conformes** (corpus versionado) |
| Auditoría adversarial | **189 casos, 0 fallos** (118 + 12 + 33 + 26) |
| Fuzzing general (`tools/fuzz.js`) | **7687 casos, 0 fallos** (semilla fija, 120 iteraciones) |
| Validación integral | **97 comprobaciones, 0 fallos** |
| Contratos de agente | **11/11** documentos conformes |
| Accesibilidad (`tests/a11y.test.js` + e2e) | **9 casos** + 4 e2e + **0 violaciones WCAG 2.2 AA** en las 11 demos (`npm run audit:a11y`) |
| Build de demos | byte-idéntico (dos pasadas) |
| `npm pack --dry-run` | 188 ficheros · 11,4 MB desempaquetado · 6,6 MB tarball · 0 de `wpt/upstream` |
| **Auditoría externa consolidada** | **10 de 10 hallazgos cerrados** (ver §2.1) |
| **AUD-018** | 3 P1 + 5 P2 cerrados; `aud018.test.js` 14/14 y `parser-diferencial` 11/11 |
| **Pentest ejecutado** | **9 escenarios (A–I), 0 hallazgos** · gzip bomb rechazada en 12 ms · memoria medida en Chromium (pico RSS 121 MB) |
| **CI** | **5/5** en `cbdffac` y en `8a8e590` (`v0.2.9`) |

La auditoría adversarial se ejecuta con `npm run audit` (189 casos, 0 fallos).

### 2.5 Quinta revisión externa (2026-12-16, AUD-014)

Informe `AUD-014`, sobre `ee23fa6`. Veredicto: **no aprobado para cierre de
seguridad** (igual que las dos rondas anteriores: la aprobación pide pentest,
revisión ajena y evaluación humana de accesibilidad). Confirma H1–H12 y añade
cuatro hallazgos, **los cuatro reales y cerrados**:

| Hallazgo | Prioridad | Estado | Corrección |
|---|---|---|---|
| H14 amplificación de memoria en la descompresión | P1 | ✅ | `BufAcotado()`: buffer tipado con crecimiento por duplicación, sin array de JS ni segunda copia en `leerLimitado()`; en Chromium, 64 MiB inflados con **0 MB de delta de heap JS** |
| H15 `<base>` fuera del manifiesto | P2 | ✅ | se huellan `bases` y `preloads`/`modulepreload`/`prefetch` |
| H16 fixture externa opcional | P2 | ✅ | la fixture es requisito y se verifica su SHA-256 |
| H17 procedencia ambigua sin caché | P2 | ✅ | `metadatosDeRecuperacion()`: `recovered`/`retrievedAt`/`source`/`sha256` por colección, con `buildAt` aparte |

Ver el detalle en `docs/registro-de-verificacion.md`.

### 2.4 Cuarta auditoría externa (2026-12-16, AUD-013)

Veredicto del auditor: **no aprobado para cierre de seguridad**. El informe
reabre la lista anterior (nuestros H1–H7) y añade seis hallazgos; tres de ellos
profundizan correcciones ya hechas y tres son nuevos.

**Sobre «los mismos issues»:** el informe no es una auditoría nueva del código,
es la lista de AUD-012 más seis hallazgos. Su propia tabla de revisión marca
H1/H2/H6 como **corregidos** y el resto como «corrección incompleta» o
«parcial», que es exactamente lo que señalan los nuevos H8/H9/H10:
profundizan H3 (gzip), H5 (transporte) y H4 (manifiesto). No son regresiones.

| Hallazgo | Prioridad | Estado | Corrección |
|---|---|---|---|
| H8 descompresión sin límite efectivo en navegador | P1 | ✅ | el fallback `DecompressionStream` lee por bloques con `getReader()`, acumula bytes al vuelo y **cancela** al superar `GZIP_MAX`: ya no materializa la salida entera antes de comprobar |
| H9 envenenamiento de la ventana anti-replay | P1 | ✅ | el número pasa por un estado `pendientes` y sólo se confirma al autenticar: un ciphertext inválido con `n` alto ya no mueve `maxN`; se mantiene la reserva concurrente |
| H10 integridad incompleta de recursos externos | P1 | ✅ | el manifiesto huella los atributos de carga y SRI (`integrity`, `crossorigin`, `referrerpolicy`, `async`, `defer`, `nomodule`) y distingue `politica.verificables` de los recursos sin SRI; `sriDe`/`sriCoincide` calculan y comparan el resumen |
| H11 pruebas insuficientes de fuentes externas | P2 | ✅ | fixture de la portada real (`tests/fixtures/csn-portada-real.html`), parser exportado y avisos por campo ausente; una respuesta no vacía que no produce filas **falla** en vez de dejar la colección vacía |
| H12 procedencia incorrecta de fechas | P2 | ✅ | `fechasDeRecuperacion()` da una fecha **por colección**: el catálogo histórico ya no cambia de fecha al actualizar los vivos |
| H13 protección insuficiente de la rama principal | P2 | ✅ | `main` protegida: 5 checks exigidos, ramas al día y aplicación a administradores; verificada rechazando un push directo. Sin aprobación exigida (con una sola cuenta es infufible y bloquearía todos los merges) ni push directo posible (sólo repos de organización); firmado SSH activo. Todo documentado |

El detalle por hallazgo está en `docs/registro-de-verificacion.md`.

### 2.3 Tercera auditoría externa (2026-12-16, AUD-012)

Veredicto: **aprobación condicionada** — el producto **no** debe declararse seguro
para documentos no confiables hasta cerrar los P1. Siete hallazgos (H1–H7); los
cinco P1 y los dos P2 están cerrados con prueba de regresión.

| Hallazgo | Prioridad | Estado | Corrección |
|---|---|---|---|
| H1 las capacidades del visor eran públicas | P1 | ✅ | se **elimina** la capacidad HMAC: `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN` + `sandbox` sin `allow-same-origin` |
| H2 límites por colección, no por documento | P1 | ✅ | `filasTotal` (4 M) y `celdasTotal` (12 M) acumulados por documento, antes de reservar (JS y Python) |
| H3 gzip sin límite en todas las rutas | P1 | ✅ | `maxOutputLength` en `gunzipSync`; `decompressobj(…, GZIP_MAX+1)` en Python; el inflador propio ya lo tenía |
| H4 el manifiesto no cubría los recursos | P1 | ✅ | parser HTML estructural: `<script src>`, hojas externas, manejadores inline y metas de seguridad; manifiesto `v:3` |
| H5 transporte: emisor ausente y contadores sin validar | P1 | ✅ | `opts.nodeId` exige `emisor === nodeId`; `n` debe ser entero no negativo ≤ `MAX_SAFE_INTEGER`; se documenta que la clave AES acredita pertenencia al grupo |
| H6 `__proto__`/`constructor`/`prototype` en el decodificador | P2 | ✅ | `Object.defineProperty` para esos nombres: no se pierden ni contaminan |
| H7 UX/a11y real | P2 | ✅ | auditoría con axe-core (WCAG 2.2 AA) en las 11 demos: **0 violaciones**; el fallo real de `#q` sin etiqueta queda corregido |

La auditoría de accesibilidad se ejecuta con `npm run audit:a11y` y corre en la CI
en un job propio.

### 2.2 Segunda auditoría externa (2026-12-15, AUD-011)

Siete fallos reales (H1–H7) y dos mejoras de higiene. Todos cerrados con prueba
de regresión que falla antes de la corrección; el detalle por hallazgo está en
`docs/registro-de-verificacion.md`.

| Hallazgo | Estado | Corrección |
|---|---|---|
| H1 `?visor=1` relaja el enmarcado sin autorización | ✅ | clave de un solo uso con token HMAC (`LWD_VISOR_KEY`), extremo `/visor-clave`, comparación en tiempo constante |
| H2 sin presupuesto agregado de celdas | ✅ | `celdas = 5 M` por colección, validado antes de reservar columnas (JS y Python) |
| H3 `varint` discrepaba entre JS y Python | ✅ | ambos rechazan `> 0xFFFFFFFF`; corpus de 20 811 vectores como referencia |
| H4 booleano PLAIN inválido → `false` | ✅ | sólo `0`/`1` son válidos, en ambos runtimes |
| H5 delta sin rango `int32` | ✅ | cota tras cada `svarint()` |
| H6 el manifiesto no cubría el `body` | ✅ | manifiesto `v:2` con huella del `body` y los `<style>` |
| H7 sal fija y emisor autodeclarado | ✅ | sal obligatoria; emisor por defecto = `nodeId`, verificado por el receptor |
| CI Node 20 (deprecado) y acciones sin fijar | ✅ | Node 22 LTS, acciones a SHA, `npm audit --audit-level=high` |
| Fuzzing del códec | ✅ | corpus versionado + runner JS↔referencia + tests en ambos runtimes |

### 2.1 Auditoría externa consolidada (2026-12-14)

Los diez hallazgos de la auditoría externa están **cerrados** con pruebas de
regresión que fallan antes de la corrección:

| Hallazgo | Estado | Corrección |
|---|---|---|
| AUD-001 firma no cubre el documento | ✅ | modo `--document-manifest` (esquema, datos, procedencia, agente, vistas y runtime); rechazo de bloques duplicados |
| AUD-002 el documento no confiable ejecuta código | ✅ | modelo de amenazas + **visor aislado** (`/visor.html`, `iframe sandbox` sin `allow-same-origin`) |
| AUD-003 sobre sin identidad ni anti-replay | ✅ | sobre versionado `{v,n,emisor,sesion,datos}`, AAD, sal aleatoria y ventana anti-replay |
| AUD-004 decodificador confiado | ✅ | cotas, `Reader.ensure`, `varint` ≤ 5 B, rechazo de bytes sobrantes |
| AUD-005 restauración ambigua | ✅ | `applyState` atómico; `PolicyError` sin tocar el estado activo |
| AUD-006 identidad con `JSON.stringify` | ✅ | `stateSignature()` canónica, idéntica en JS y Python |
| AUD-007 servidor en todas las interfaces | ✅ | `127.0.0.1` por defecto; `HOST` para exponer |
| AUD-008 documentación contradictoria | ✅ | matriz única de capacidades (spec §17.2) |
| AUD-009 `body` sin sanitizar | ✅ | `body` declarado HTML de confianza; contenido no confiable por `data` + vistas |
| AUD-010 CI con `npm install` | ✅ | `npm ci` en los dos jobs |

## 3. Pendiente (honestamente)

**`0.2.5`** cierra los dos puntos que **AUD-016** dejó parciales: la memoria
concurrente del inflador se mide de verdad (`pico` vs `concurrente` vs
`transitorio`, con el presupuesto máximo documentado) y el parser CSN valida
semánticamente (id positivo y único, fecha y hora reales, campos obligatorios).
Ver el [registro de verificación](registro-de-verificacion.md#aud-016--verificacin-del-cierre-de-aud-015-2026-12-17).

**`0.2.4`** cierra los pendientes de la **sexta revisión externa (AUD-015)**:
el inflador reserva exacto y se mide en el navegador (H14), los preloads
registraban `integrity` y `referrerpolicy` (H15), la fecha de recuperación
documenta su base (H17), la actualización en vivo no puede vaciar la colección
(H18) y la versión queda publicada (H19). Ver el
[registro de verificación](registro-de-verificacion.md#aud-015--sexta-revisin-externa-2026-12-17).


**`0.2.6`** cierra los dos puntos que **AUD-017** dejó abiertos sobre `0.2.5`:
el **ISIZE deja de autorizar la reserva** (H14, P1) — el inflado crece con lo que
produce el cuerpo y el pico concurrente queda en **1,5× la salida + la entrada** —
y el **validador del CSN sigue la policy documental** (H18, P2): id entero
positivo y seguro, `profundidadKm`/`magnitud` obligatorias y acotadas al dominio
de la fuente. Se añaden el **plígo de pentest** (`docs/pentest-pliego.md`) y el
**protocolo de evaluación humana de a11y/UX**
(`docs/evaluacion-humana-a11y-ux.md`), que requiere personas y no se ha ejecutado.
Ver el [registro de verificación](registro-de-verificacion.md#aud-017--octava-revisin-externa-2026-12-17).

**`0.2.8`** cierra la **octava revisión externa (AUD-018)**, veredicto *no
aprobada*: tres defectos **P1** (`fileHub` escribía fuera del directorio; la
fusión CRDT resucitaba filas borradas; `stream()` vaciaba la colección con una
respuesta inválida) y cinco **P2** (`__proto__`, parser de Python, límites de
decodificación, consultas solapadas en el *stream* y gobernanza de la fusión).
No cambia el binario (`LWD2C`) ni la versión de documento (`meta.version` 0.2) y
no añade funcionalidades. `tests/aud018.test.js` (14 casos) y
`python/tests/test_parser.py` (6 casos) **fallan contra `4537ce3`** y pasan con
la corrección; `tests/parser-diferencial.test.js` concorda el parser de HTML de
las dos implementaciones. Se ejecuta además un **pentest real**
(`npm run pentest`, informe en
[`docs/pentest-informe-2026-12-18.md`](pentest-informe-2026-12-18.md)): siete
escenarios ejecutados (path traversal, sandbox, integridad, gzip bomb medido,
anti-replay, `fileHub` y códec JS↔Python) sin hallazgos nuevos. Queda pendiente
la **evaluación humana** de accesibilidad/UX. Ver el
[registro de verificación](registro-de-verificacion.md#aud-018--octava-revisin-externa-2026-12-18).


**`0.2.9`** no cambia el binario ni la versión de documento y no añade
funcionalidades: arregla el **fallo intermitente de la CI** detectado al fusionar
`v0.2.8`. La causa raíz son dos factores sumados: **el sandbox se había quedado
sin RAM por un `tmpfs` lleno** (`/tmp`, 992 MB al 100 %, que vive en RAM y dejó
~120 MB libres) y **`node --test` ejecuta los 29 archivos en un solo proceso**, por
lo que la memoria se acumula hasta que el kernel mata el proceso con `SIGKILL` —
reportado como un fallo del archivo y no como un omito. `npm test` pasa a
ejecutar **un proceso por archivo** (`tools/test.js`, con reintento si el proceso
muere sin dejar recuento) y los tests que reservan cientos de MB se **omiten con
constancia** si no hay margen (`tests/ram.js`); `validate` vuelca la salida de
`npm test` e imprime las líneas `not ok`. Resultado: **331 · 329 · 0 fallos · 2 omitidos** con los tests pesados ejecutándose (pico 606 MB) y `validate` **97/0**.
Ver el [registro de verificación](registro-de-verificacion.md#el-fallo-intermitente-de-la-ci-y-su-causa-raíz-aud-018-856411d).

**Release `v0.2.8` publicada** (id `487895626`,
<https://github.com/DevPlusBTC/Live-Web-Doc/releases/tag/v0.2.8>): etiqueta
`v0.2.8` → `a356909`; fusión del PR #16 (`856411d`, la CI dio un fallo
intermitente en la segunda pasada de `npm test`) y del PR #17 (`a356909`), que
hace que el gate imprima las líneas `not ok`; la CI en `a356909` está **5/5**.
Artefactos verificados localmente: `livewebdoc-0.2.8.tgz` (npm pack,
6.870.112 B) y `lwdpy-0.2.8-py3-none-any.whl` + `lwdpy-0.2.8.tar.gz`
(`twine check` PASSED). `npm test` **331 · 327 · 0 fallos** (3 pasadas
locales) · `validate` **97/0** · presupuesto **69,3 KB / 70 KB**. Siguen sin
publicarse en npm (decisión tomada) y en PyPI (pendiente de token).

**`0.2.7`** cierra la **segunda vuelta de AUD-017**: el auditor aceptó que el
ISIZE dejara de autorizar la reserva, pero marcó que el **límite de memoria
declarado (1,5×) no estaba demostrado** y era el mejor caso. El límite real es
**< 2× la salida + la entrada**, demostrado en las fronteras `2^k` y `2^k ± 1`
(byte a byte y por bloque) y con medida de memoria externa real. Ver el
[registro de verificación](registro-de-verificacion.md#aud-017--octava-revisin-externa-2026-12-17).

**Release `v0.2.7` publicada** (id `487163295`,
<https://github.com/DevPlusBTC/Live-Web-Doc/releases/tag/v0.2.7>): etiqueta
`v0.2.7` → `20ac7af`; fusión del PR #14 en `0688f56` con la CI 5/5. Artefactos
verificados localmente: `livewebdoc-0.2.7.tgz` (npm pack, 6.832.302 B) y
`lwdpy-0.2.7-py3-none-any.whl` + `lwdpy-0.2.7.tar.gz` (`twine check` PASSED).
Instalación limpia desde el tag: `npm ci` rc=0 · **316 tests, 0 fallos** (6
omitidos por RAM en el sandbox) · `validate` **97/0**. Siguen sin publicarse en
npm (decisión tomada) y en PyPI (pendiente de token).

**Release `v0.2.6` publicada** (id `486561956`,
<https://github.com/DevPlusBTC/Live-Web-Doc/releases/tag/v0.2.6>): etiqueta
`v0.2.6` → `2ea23cd`; fusión del PR #10 en `46c0506` con la CI 5/5. Artefactos
verificados localmente: `livewebdoc-0.2.6.tgz` (npm pack, 6.829.224 B) y
`lwdpy-0.2.6-py3-none-any.whl` + `lwdpy-0.2.6.tar.gz` (`twine check` PASSED).
Instalación limpia desde el tag: `npm ci` rc=0 · **308 tests, 0 fallos** (6
omitidos por RAM en el sandbox) · `validate` **97/0**. Siguen sin publicarse en
npm (decisión tomada) y en PyPI (pendiente de token).

**Release `v0.2.5` publicada** (id `485770025`,
<https://github.com/DevPlusBTC/Live-Web-Doc/releases/tag/v0.2.5>): etiqueta
`v0.2.5` → `5763011`; fusión del PR #7 en `6f36541` con la CI 5/5. Artefactos
verificados localmente: `livewebdoc-0.2.5.tgz` (npm pack) y
`lwdpy-0.2.5-py3-none-any.whl` + `lwdpy-0.2.5.tar.gz` (`twine check` PASSED).
Instalación limpia desde el tag: **296 tests, 0 fallos**. Siguen sin publicarse
en npm y en PyPI (decisión tomada y pendiente de token, respectivamente).

**Release `v0.2.4` publicada** (id `485678889`,
<https://github.com/DevPlusBTC/Live-Web-Doc/releases/tag/v0.2.4>): etiqueta
`v0.2.4` → `0e28cfd`; fusión del PR #5 en `e593a29` con la CI 5/5. Artefactos
verificados localmente: `livewebdoc-0.2.4.tgz` (npm pack) y
`lwdpy-0.2.4-py3-none-any.whl` + `lwdpy-0.2.4.tar.gz` (`twine check` PASSED).
Siguen sin publicarse en npm y en PyPI (decisión tomada y pendiente de token,
respectivamente).

**`0.2.3`** cierra los siete hallazgos de la **tercera auditoría externa
(AUD-012)**, con veredicto de aprobación condicionada: se eliminan las
capacidades públicas del visor (H1), los límites pasan a ser por documento (H2),
gzip queda acotado en todas las rutas (H3), el manifiesto cubre los recursos que
el documento ejecuta (H4), el transporte exige `emisor` y valida los contadores
(H5), el decodificador conserva `__proto__`/`constructor`/`prototype` (H6) y la
accesibilidad se mide con axe-core (H7). Ver el
[registro de verificación](registro-de-verificacion.md#aud-012--tercera-auditoría-externa-2026-12-16).

**`main` (sin versionar todavía)** cierra los cinco hallazgos de la **cuarta
auditoría externa (AUD-013)** que son código: la descompresión del fallback del
navegador deja de materializar la salida entera (H8), un ciphertext inválido ya
no envenena la ventana anti-replay (H9), el manifiesto huella los atributos de
carga y el SRI y distingue recursos verificables de no controlados (H10), el
parser de la portada tiene fixture real y avisa ante cambios de estructura
(H11) y cada colección informa de su propia fecha de recuperación (H12). H13
(protección de `main`) es un paso de cuenta. Ver el
[registro de verificación](registro-de-verificacion.md#aud-013--cuarta-auditoría-externa-2026-12-16).

**`v0.2.2`** (tag `v0.2.2` → `eb64e6a`) cierra las correcciones de
consistencia encontradas por el **fuzzing general** nuevo (`tools/fuzz.js`) y
por la verificación del paquete instalado: la firma de estado ya no depende del
orden de las filas (rompía el anti-eco con claves de texto) ni difiere entre JS
y Python con claves no ASCII, el códec rechaza los surreales solitarios en lugar
de perderlos en silencio, `stream.subscribe` entrega una copia y no una
referencia viva, un campo de fila llamado `crdt` se firma como dato, y la
integridad y la identidad de publicador son dos comprobaciones separadas.
Queda pendiente sólo la **Release de GitHub** (requiere token).

**Release `v0.2.3` publicada** (id `484871773`,
<https://github.com/DevPlusBTC/Live-Web-Doc/releases/tag/v0.2.3>): cuerpo con los
siete hallazgos de AUD-012 y las cifras.

**Release `v0.2.1` publicada** (id `484092135`,
<https://github.com/DevPlusBTC/Live-Web-Doc/releases/tag/v0.2.1>): cuerpo con los
siete fallos, las mejoras y las cifras. `v0.2.0` queda marcada como **publicada
con fallos conocidos** (AUD-011); su cuerpo también queda viejo (6 ms, 83
comprobaciones).

**Pendiente de credenciales:**

- **Revocar el token de GitHub** usado para crear la Release. El token va por el
  chat, así que debe revocarse en
  <https://github.com/settings/personal-access-tokens> (y el granular, en el mismo
  sitio). Es el único pendiente que no puede cerrarse desde el código: falta el
  secreto o el acceso a la cuenta.
- **Publicar `0.2.3` en PyPI** (requiere token de PyPI). `lwdpy-0.2.3` está
  construido y verificado: `twine check` pasa y la rueda se instaló en un `venv`
  limpio con la CLI, la firma y las 39 pruebas funcionando.

**Decisiones de publicación (tomadas, no pendientes):**

- **No se publica en npm.** La primera versión de un paquete nuevo queda retenida
  en un *stage* hasta que un mantenedor la aprueba con 2FA, y no se va a mover
  nada en ese registro hasta que todo esté cerrado. La vía verificada de
  instalación sigue siendo la directa desde el repositorio. `0.2.2` y `0.2.3`
  quedan como tags con artefactos verificados localmente y sin publicar.

**Externo (requiere a terceros):**

- Revisión de seguridad por un tercero. La spec §17 resume el modelo de
  amenaza y la auditoría externa consolidada está cerrada, pero una revisión
  ajena es irremplazable.
- Registrar el **MIME** en IANA (`D3`): hoy el `.lwd` se sirve como `text/html`,
  que es lo que funciona; el registro es un trámite.

**Pendiente de cuenta (requiere tus credenciales, no código):**

- **Revocar el token de GitHub** usado para crear la Release y proteger la rama
  (mismo sitio, en *Personal access tokens*).
- **Imagen de social preview** (`assets/social-preview.png`): solo se sube a mano
  en Settings → *Social preview*; la API no la admite.

**Pendiente de producto/adopción:**

- **Localización** (hoy `lang` y textos de los demos en español/inglés).
- Matriz **móvil** (Safari iOS, Chrome Android).
- **Validación de a11y** con un lector de pantalla real (requiere un tercero).

Cerrado en esta entrega: suite de conformidad en **WPT real** (con el harness de
`w3c/web-platform-tests` y un shim local que aplica las mismas reglas), ETag y
caché, presupuesto de tamaño en CI, `SECURITY.md` y `CONTRIBUTING.md`, releases
etiquetados, README ilustrado, a11y ampliada (spec §5.1) y pesos documentados.
Posteriormente: **`D7`** ([prácticas recomendadas](practicas-recomendadas.md)) y
**benchmarks** comparativos (`tools/benchmarks.js`, resultados en la
[guía de despliegue](guia-despliegue.md)). Cierre de **publicación**: metadatos
del repositorio, **Release `v0.2.0`** y **Discussions** (hechos con token de
GitHub, 2026-12-13) y **paquete registrado en npm** (`livewebdoc@0.2.0`, 2026-12-14).

## 4. Decisiones importantes ya tomadas

**No requiere API nueva del navegador.** El formato compone primitivas
existentes (custom elements, IndexedDB, `BroadcastChannel`,
`CompressionStream`, `crypto.subtle`, `fetch`) en un formato de documento
verificable. Eso es lo que le da opciones de estandarización sin depender de
una implementación nativa.

**Versionado genérico.** Se mantiene la regla de spec §2.2: un runtime lee
documentos de versión ≤ la suya y rechaza los mayores. **La única versión
pública es 0.2** (no hay migración desde ninguna versión anterior).

## 5. Riesgos

- Un `.lwd` es **código**: hay que tratarlo como un `.html` y servirlo con CSP.
- **La integridad es optativa.** La firma cubre los datos (modo `data-only`) o
  el documento completo (`--document-manifest`, con esquema, vistas y runtime),
  pero un documento que no la lleve no es inválido: la procedencia sigue siendo
  autodeclarada y la clave incrustada no acredita la identidad del publicador.
- **Escala**: el documento se descarga entero; no es streaming de colecciones
  enormes.
- **Adopción temprana**: la spec es v0.2; puede cambiar.
- **La regeneración del caso real depende de la red**: `npm run build:examples`
  (y por tanto la CI) descarga el catálogo de Zenodo y la portada del CSN. Si
  cualquiera de las dos fuentes cae o cambia de forma, la regeneración falla.
  Por eso el artefacto commiteado es el `.lwd` ya empaquetado; regenerar es una
  operación explícita, no una dependencia del arranque.

## 6. Hoja de ruta sugerida

1. **Consolidar** — WPT real, MIME IANA, revisión de seguridad externa.
2. **Medir** — benchmarks comparativos, matriz móvil, presupuesto de tamaño en CI.
3. **Comunidad** — carta de WICG, casos de uso publicados, implementaciones de
   terceros (ya hay dos: JS y Python).
4. **Working Group** — si la comunidad responde, carta de WG (ya redactada en
   [`wg-charter.md`](wg-charter.md)).

## Estado al cierre de `0.2.9` (2026-12-18)

**`main` = `31cb14c`** (protegida, 5 checks; el código de `v0.2.9` es `8a8e590`, y `31cb14c` sólo añade constancia) · **tag `v0.2.9`** → `c118f30` ·
**Release `488721984`** (<https://github.com/DevPlusBTC/Live-Web-Doc/releases/tag/v0.2.9>).

**Cobertura de AUD-019** (criterios de AUD-018):

| Criterio | Estado |
|---|---|
| P1 con regresión | ✅ `aud018.test.js` 14/14 |
| P2 corregidos o justificados | ✅ 8/8 corregidos |
| CI completa | ✅ **5/5 en `cbdffac`** y **5/5 en `8a8e590`** (los cinco checks) |
| Instalación limpia | ✅ clon del **tag `v0.2.9`**: `npm ci` **rc=0** (0 `ENOSPC`) y `npm test` **331 · 327 · 0 · 4** |
| Pentest real | ✅ `tools/pentest.js`, **9 escenarios (A–I), 0 hallazgos** |
| Evaluación humana a11y/UX | ⏳ **requiere personas**; el protocolo está listo |
| Fallo intermitente de la CI | ✅ causa raíz (tmpfs lleno + un proceso por archivo) y arreglo verificados |
| Deuda del presupuesto global (H2) | ✅ **corregida** (pre-escaneo sin reserva: 284 MB → 50 MB) |

**Artefactos de la release:** `livewebdoc-0.2.9.tgz` (6.886.048 B),
`lwdpy-0.2.9-py3-none-any.whl` y `lwdpy-0.2.9.tar.gz` (subidos a la Release,
`twine check` PASSED).

**Pendientes que requieren credenciales o personas** (el detalle y las
instrucciones exactas están en `privado/pendientes-instrucciones.md`):

- **Revocar los tokens de GitHub** (el 3º sigue activo; el 4º, el 5º y el del
  chat están borrados del disco pero sin revocar): la API no los revoca sin su
  valor ni scopes de administrador.
- **Publicar en PyPI** (no hay credenciales: `~/.pypirc` ausente y keyring vacío).
- **Imagen de social preview**: el asset está en `assets/social-preview.png`, pero
  GitHub no la expone por API; se sube a mano en *Settings*.
- **Evaluación humana a11y/UX**: requiere 2–4 personas.
- **Registro del MIME en IANA**: borrador listo en `docs/registro-iana.md`.
- **Pentester externo e independiente**: lo pide el pliego.

**Fuera de alcance (decidido):** grafos, nativo, backend, localización, matriz
móvil, lector real y publicación en npm.

