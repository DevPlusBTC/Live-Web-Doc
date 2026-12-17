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
| `npm test` omite un test (3 omitidos) | El test que infla 256 MiB se omite con <1,5 GB libres porque recibía **SIGKILL** (OOM). En la CI corre. |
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

## 5. Cómo reproducir

```bash
git clone https://github.com/DevPlusBTC/Live-Web-Doc.git
cd Live-Web-Doc
npm ci
npm test                 # 290 tests
npm run validate         # 97 comprobaciones
npm run build:examples   # idempotente
npm run audit            # 118 + 12 + 33 + 26 casos
npm run audit:a11y       # 0 violaciones WCAG 2.2 AA
npm run cross:check      # 1107 operaciones JS↔Python
```

Cifras a fecha de hoy: `npm test` **290/0** · `validate` **97/0** · auditorías
**118+12+33+26/0** · a11y **0 violaciones** · e2e **45/45** (Chromium y WebKit) ·
`cross:check` **1107/0** · `agent:check` **11/11** · runtime **66,7 KB** (presupuesto 68 KB).

## 6. Limitaciones que asumimos

- La CI es evidencia del repositorio, **no** una ejecución del auditor.
- La revisión de código no sustituye un pentest.
- La accesibilidad se mide con **axe-core**, no con un lector de pantalla real.
- El caso real (CSN) depende de una fuente externa que **cambia**: el parser
  avisa y falla si la estructura cambia, pero no puede garantizarla.
