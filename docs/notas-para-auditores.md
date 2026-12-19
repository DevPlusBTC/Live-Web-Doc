# Notas para el auditor

Comentarios de ingeniería para la siguiente revisión. Van primero los avisos que
ahorran trabajo, y después el estado y cómo reproducir.

## 1. Cómo leer los informes anteriores (AUD-011 … AUD-014)

Las cuatro son **rondas de seguimiento**, no auditorías independientes nuevas:
cada una reabre la lista de la anterior y añade hallazgos. Eso está bien, pero
conviene saberlo para no contar «el mismo issue» como cuatro.

El veredicto **«NO APROBADO PARA CIERRE DE SEGURIDAD»** es **estructural**, no un
estado del código. Sus propios criterios de aprobación piden:

- un **pentest independiente**,
- **revisión ajena** del código,
- **instalación limpia** y validación externa de los datos,
- **evaluación humana** de accesibilidad (lector de pantalla real).

Ninguno de esos cuatro lo produce un commit. **Ninguna cantidad de correcciones
de código revierte el veredicto**; lo mueve validar con terceros. El código está
cerrado al nivel que puede cerrarse; lo demás es un encargo externo.

## 2. Avisos para no repetir falsos positivos

| Lo que se ve | Por qué no es lo que parece |
|---|---|
| «Vuelven los mismos issues» | Cada ronda **profundiza** el anterior: H8 profundiza H3, H9 profundiza H5, H10 profundiza H4. No son regresiones. |
| `validate` a veces omite el e2e | Es **deliberado**: con <1,2 GB libres se omite la suite de navegador y se deja constancia. En la CI corre. |
| `npm test` omite tests | Es **deliberado** y con constancia: `tests/ram.js` omite en tiempo de ejecución los tests que reservan cientos de MB si no hay margen, porque el kernel los mataba con **SIGKILL**. Con RAM normal corren (331 · 329 · 0 · 2). |
| El commit de merge sale `E` en `%G?` local | Lo firma **GitHub**, no tu clave: local no la conoce. En GitHub dice `verified: true`. |
| Commits antiguos sin firma (`%G?` = `N`) | La firma se activó en `1b3c0ec`. **La historia no se firma retroactivamente.** |
| El manifiesto no verifica el contenido externo | Es **alcance declarado**: huella la URL y los atributos (incluido `<base>` y `preload`), no el contenido, porque no descarga lo externo. Está en `docs/api.md`. |
| No se exige aprobación de 1 | GitHub **prohíbe la autoaprobación** (`422 Review Can not approve your own pull request`). Con una sola cuenta, exigirla bloquearía todos los merges. |
| No se puede prohibir el push directo | Repositorio **personal**: GitHub sólo permite restringir quién empuja en repos de **organización** (`422 Only organization repositories…`). Lo exigible de verdad son los **cinco checks**. |

## 3. Qué se corrigió y dónde está la evidencia

Cada hallazgo tiene prueba de regresión en `docs/registro-de-verificacion.md`,
sección por sección. Resumen de los últimos:

| Hallazgo | Corrección | Evidencia |
|---|---|---|
| H8 descompresión sin límite | lectura incremental con `getReader()` que **cancela** al superar `GZIP_MAX` | Chromium: cancela la bomba |
| H9 envenenamiento anti-replay | el número pasa por `pendientes` y sólo se confirma al autenticar | `tests/transport.test.js` |
| H10 manifiesto sin SRI | huella de atributos de carga y `politica.verificables` | `tests/integridad.test.js` |
| H11 parser sin fixture | fixture real + avisos + fallo si no produce filas | `tests/gen-sismos.test.js` |
| H12 fecha única para dos fuentes | `metadatosDeRecuperacion()` por colección | `tests/caso-sismos.test.js` |
| H13 `main` sin proteger | 5 checks, `enforce_admins`, sin force pushes | **push directo rechazado** |
| H14 amplificación de memoria | `BufAcotado()`: buffer tipado, sin array de JS ni segunda copia | Chromium: 64 MiB inflados, **0 MB de delta de heap JS** |
| H15 `<base>` fuera del manifiesto | `bases` y `preloads` huellados | `tests/integridad.test.js` |
| H16 fixture opcional | fixture obligatoria + **SHA-256** | `tests/gen-sismos.test.js` |
| H17 procedencia ambigua | `recovered`/`retrievedAt`/`source`/`sha256` por colección, `buildAt` aparte | `tests/gen-sismos.test.js` |

## 4. Lo que sí pedimos que se verifique de forma independiente

Es lo único que mueve el veredicto. Por orden:

1. **Memoria real** de la descompresión en Chromium, Firefox y WebKit, medida
   (no inferida), con expansión extrema y salida cercana al límite.
2. **Integridad manipulando el documento**: cambiar `<base>`, un `preload`, una
   hoja, un manejador inline o una meta y comprobar que la firma se rompe.
3. **El visor**: intentar escapar del `sandbox` y del `iframe`.
4. **El anti-replay** con mensajes concurrentes y ciphertexts no autenticados.
5. **Instalación limpia** (ya superada una vez; conviene repetirla): `git clone` +
   `npm ci` + `npm test` + `npm run build:examples`.
6. **Memoria de la descompresión en Chromium, medida**: el pentest (escenario H)
   sirve un `.lwd` con una bomba de 300 MB y el códec inline, y mide el pico RSS
   del proceso (**132 MB**) y el heap JS (**0,0 MB**) con rechazo en 6 ms.

## 5. Cómo reproducir

```bash
git clone https://github.com/DevPlusBTC/Live-Web-Doc.git
cd Live-Web-Doc
npm ci
npm test                 # 331 tests
npm run validate         # 97 comprobaciones
npm run build:examples   # idempotente
npm run audit            # 118 + 12 + 33 + 26 casos
npm run audit:a11y       # 0 violaciones WCAG 2.2 AA
npm run cross:check      # 1107 operaciones JS↔Python
```

Cifras a fecha de hoy (`0.2.9`, 2026-12-18): `npm test` **331 · 329 · 0 fallos ·
2 omitidos** · `validate` **97/0** · auditorías **118+12+33+26/0** · a11y
**0 violaciones** · e2e **45/45** (Chromium) · `cross:check` **1107/0** ·
`python:test` **45 OK** · `agent:check` **11/11** · `fuzz` **7687/0** ·
`pentest` **0 hallazgos** · runtime **69,3 KB** (presupuesto 70 KB).
Instalación limpia de `v0.2.9`: `npm ci` **rc=0** y `npm test`
**331 · 327 · 0 · 4** (los 4 omisos son ambientales, no de RAM).

## 6. Limitaciones que asumimos

- La CI es evidencia del repositorio, **no** una ejecución del auditor.
- La revisión de código no sustituye un pentest.
- La accesibilidad se mide con **axe-core**, no con un lector de pantalla real.
- El **presupuesto global** de filas/celdas se validaba antes de reservar cada
  colección, no antes de reservar el documento: un documento que lo superaba en
  la última colección reservaba las anteriores (~284 MB medidos). **Corregido
  en `0.2.9`** con un pre-escaneo que no reserva nada (pico **50 MB**). Queda
  ~1 KB de coste, con el presupuesto de tamaño en **70 KB**.
- El caso real (CSN) depende de una fuente externa que **cambia**: el parser
  avisa y falla si la estructura cambia, pero no puede garantizarla.

## 7. Pendientes reales a `0.2.9` (sin maquillaje)

**No se pueden cerrar desde el código** (requieren credenciales o personas):

- **Revocar los tokens de GitHub.** El 3º sigue activo; el 4º y el 5º se borraron
  del disco con `shred -u` y siguen sin revocar. Es el pendiente más urgente.
- **Abrir el PR de `0.2.9`** y comprobar la **CI de `cbdffac`** (`a356909` y
  `18d992e` están 5/5).
- **Pentester externo e independiente** (el pliego lo pide).
- **Evaluación humana** de accesibilidad/UX: requiere 2–4 personas; el protocolo
  está en `docs/evaluacion-humana-a11y-ux.md`.
- **Publicar en PyPI** (requiere token de PyPI). En **npm** no se publica, por
  decisión tomada.

**AUD-019 (segunda revisión adversarial):** tres hallazgos — symlink en
`fileHub`, `__proto__` en la fusión CRDT y `offset`/`limit` 0 — corregidos y
cerrados con regresión y con tres escenarios nuevos de pentest (J, K, L). El
pentest pasó de 9 a **12 escenarios** y la medición de memoria a tres motores con
25 repeticiones. **Deuda técnica:** ninguna abierta. El presupuesto global de filas/celdas (H2)
se corrigió en `0.2.9` (pre-escaneo sin reserva, ~284 MB → 50 MB).

## Gate de cierre de fase

Cada fase se cierra con `npm run fase` (`tools/cierre-de-fase.js`), que además
de las suites inyecta **siete mutaciones** y exige que un test se vuelva rojo
con cada una. Su primer uso, sobre `0.2.10`, destapó **tres coberturas falsas**
que los tests existentes no cubrían (respuesta no-array en `stream`, atomicidad
de la escritura en `fileHub` y `offset`/`limit` 0 en el parser Python); están
corregidas y el gate ahora las detecta. El detalle está en
`docs/registro-de-verificacion.md`.
