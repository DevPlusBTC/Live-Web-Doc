# Caso de uso real — Sismicidad de Chile 1982–2020

> Un `.lwd` no sintético: un catálogo real de 118.004 eventos sísmicos,
> publicado con su procedencia, su gobernanza y sus limitaciones declaradas.
> Sirve de referencia de adopción: muestra qué se puede prometer y qué no.

- **Documento:** `examples/sismos.lwd` (y su copia `examples/sismos.html` para
  apertura local con `file://`).
- **Generador:** `tools/gen-sismos.js` (`npm run gen:sismos`).
- **Fuente:** *CSN — Chilean Seismic Catalogue 1982–mid-2020*, Zenodo,
  DOI [`10.5281/zenodo.13146436`](https://doi.org/10.5281/zenodo.13146436),
  licencia **CC-BY-4.0**. Artículo: Potin *et al.* (2024), *Seismol. Res.
  Lett.*, DOI [`10.1785/0220240047`](https://doi.org/10.1785/0220240047).
- **Fuente viva:** portada del CSN (`https://www.sismologia.cl/`), 15 informes
  recientes, hora **local (Chile)**.

## 1. Regenerar y verificar

```bash
npm run gen:sismos     # datasets/csn/ → examples/sismos.lwd + .html
npm run test           # incluye tests/caso-sismos.test.js (10 pruebas)
```

`datasets/csn/` es una **caché** de trabajo. Si no está, los dos tests que
necesitan el CSV (el recuenta y la fecha de recuperación) se **omiten** y el
documento se verifica contra los valores de referencia publicados por la fuente.
Para regenerar desde la fuente: `npm run gen:sismos` (requiere red).

## 2. Estructura del documento

| Bloque | Contenido |
|---|---|
| `meta` | `name: livewebdoc`, `version: 0.2`, título, autor, licencia |
| `schema` | `catalogo` (10 campos, clave `id`) y `vivos` (6 campos) |
| `data` | `catalogo`: 118.004 filas · `vivos`: 15 filas |
| `provenance` | DOI, licencia, cita, zona horaria y **limitación declarada** por colección |
| `views` | 11 vistas, incluida una **encadenada** (`mayores_por_zona` → `mayores` → `catalogo`) |
| `agent` | contrato para agentes + huella |

Colecciones:

- `catalogo` — `readOnly`, unicidad por `id`, **no exportable** (la fuente es
  abierta, pero el documento no debe redistribuir el dataset como propio).
- `vivos` — `crdt`, `maxRows: 200`, hora local; se actualiza en red.

## 3. Números verificados (y cómo)

Todos los valores de esta sección los comprueba `tests/caso-sismos.test.js`
(10/10 en verde). El test **recuenta el CSV de forma independiente** (no lee los
números del documento) y los contrasta con el documento.

| Hecho | Valor | Verificación |
|---|---|---|
| Eventos | 118.004 | `collection("catalogo").length` y recuenta del CSV |
| Sin magnitud | 8.694 | recuenta del CSV y `kpi_sin_medida` |
| Magnitud máxima | 8,8 | recuenta del CSV y `kpi_maxima` |
| Primera fecha | 1982-01-08 | recuenta del CSV |
| 27F (Maule) | 2010-02-27 06:34 UTC, 8,8, (−36,260371, −73,194144) | `query` por `magnitud >= 8.8` |
| Macrozonas | Zona Central 70.454 · Norte Grande 37.024 · Norte Chico 7.511 · Zona Sur 2.577 · Zona Austral 438 | recuento con `awk` sobre el CSV; el test exige que **sumen 118.004** |
| `por_anio` | coincide con el recuenta año a año | test de recuenta |
| Tipos de magnitud | recortados (`"W "` → `"W"`) | test «los valores del CSV vienen limpios» |
| Gobernanza | `insert` en `catalogo` lanza `PolicyError` | test «la gobernanza se aplica» |

Las macrozonas se **derivan de la latitud** en el generador; el catálogo no las
trae. La derivación está declarada en `provenance.catalogo.transform`.

## 4. Peso: dónde gana el formato y dónde no

Medido con el catálogo completo y con un subconunto real (el test lo vuelve a
medir en cada corrida):

| Representación | Peso |
|---|---|
| JSON crudo de `catalogo` | ~19,3 MB |
| JSON + gzip | ~4.200 KB |
| **columnar v2 + gzip (`LWD2C`)** | **~3.286 KB** (~6 % del JSON crudo) |
| Documento `examples/sismos.lwd` | 3.364,4 KB (gzip 2.471,2 · brotli 2.457,0) |

**Limitación declarada y verificada:** en subconjuntos pequeños el columnar
**no gana**. Con los 1.695 eventos de magnitud ≥ 5, columnar+gzip y JSON+gzip
quedan dentro del 10 % (el test lo comprueba con `Math.abs(...)/... < 0.10`).
La razón es estructural: el columnar paga el esquema y el alineamiento aunque
haya pocas filas. No se promete «siempre más pequeño».

## 5. Limitaciones declaradas — cada una con evidencia

Directriz de proyecto: **ninguna limitación se declara sin verificación**.

| # | Limitación | Evidencia |
|---|---|---|
| L1 | Las **réplicas** posteriores a un gran terremoto no están completas: la fuente es un **piso, no un censo** | Declarada en `provenance.catalogo.limitacion`; el test la exige (`/piso/`). Es una propiedad de la fuente, no del formato |
| L2 | La colección viva **no trae coordenadas** (la portada del CSN no las publica); hay que seguir el enlace de cada informe | Declarada en `provenance.vivos.limitacion`; `vivos` tiene 6 campos, sin `lat`/`lon` |
| L3 | La colección viva es **efímera**: `maxRows: 200` y `crdt`; los datos de ayer desaparecen al actualizar | `policyFor("vivos")` → `crdt: true, maxRows: 200` (test) |
| L4 | El catálogo completo viaja **embebido** (3,3 MB): no es streaming del catálogo, es «un solo archivo autocontenido» | `examples/sismos.lwd` = 3.364,4 KB; `dataFormat: "columnar"` (test) |
| L5 | El columnar **no siempre gana** al JSON (subconjuntos pequeños) | test «medición honesta de peso» |
| L6 | El documento **no es a prueba de manipulación**: es HTML+texto; `readOnly` se aplica en el runtime, no criptográficamente | `docs/threat-model.md`; la única garantía es la huella del contrato (`contractFingerprint`) |
| L7 | `file://` **no aplica la CSP** del servidor | `docs/threat-model.md`; el documento se sirve con CSP estricta vía `tools/serve.js` |
| L8 | La fuente viva depende de un **proxy relativo** (`/proxy/csn`) porque `sismologia.cl` no envía CORS | `tools/serve.js` (`PROXY`), e2e con proxy 200 y 0 errores JS |
| L9 | Dos **zonas horarias** distintas conviven en el mismo documento | `catalogo.timezone = "UTC"`, `vivos.timezone = "local (Chile)"` (test) |
| L10 | Apertura de 118.004 filas: **~10 s** en Firefox con RAM suficiente; con la RAM del sandbox agotada, >60 s | Medido; el e2e de apertura local reintenta (véase §6) |

## 6. Coste de apertura (medido, con matiz de entorno)

Medición de las fases del runtime en Firefox, sobre `fetch` del documento:

| Fase | ms |
|---|---|
| `fetch` del `.lwd` | 4.785 |
| base64 → bytes | 25 |
| inflado gzip | 538 |
| decodificación columnar | 88 |
| `new LiveWebDoc` | 106 |
| `validate` | 98 |
| `query` + `groupBy` | 152 |
| **total** | **5,7 s** |

El **parseo del HTML no es el cuello**: el bloque `<lwd-data>` aislado parsea en
306–492 ms. Tampoco el códec (~0,6 s). El coste dominante es la **descarga**.

> **Matiz de entorno (importante).** En este sandbox `/tmp` es tmpfs (RAM) y
> las dependencias de los navegadores llegaron a ocupar cientos de MB; con
> 56–300 MB libres, Firefox «colgaba» la apertura a 90 s y Chromium con un
> documento de 131 KB. Al mover las dependencias a disco y liberar RAM,
> `file://…/sismos.html` pasa a **~10 s**. Es un fallo del **entorno**, no del
> formato: por eso el e2e de apertura local (`tests/browser.test.js`) reintenta
> antes de dar el caso por fallido, y por eso conviene no diagnosticar el
> formato sin antes mirar `free -m`.

Tiempos de referencia en este host (RAM suficiente):

| Vía | Chromium | Firefox |
|---|---|---|
| `http://…/sismos.html` | 12,2 s | 51,6 s |
| `file://…/sismos.html` | — | 10,8 s (dcl 3,7 s) |

WebKit 2.48 carga `file://…/sismos.html` correctamente (e2e 39/39), pero en este
host su arranque es tan lento que no se tiene un número de apertura fiable; no
se publica una cifra que no se haya medido.

## 7. Qué apporta este caso al estándar

1. **Prueba de que el formato escala** a un documento real de 118.004 filas sin
   backend y sin incrustar los datos como texto.
2. **Procedencia y gobernanza verificables**: DOI, licencia, zona horaria y
   limitaciones viven en el documento y el test las exige.
3. **Honestidad de medición**: el caso real es también la evidencia de dónde el
   columnar **no** gana.
4. **Referencia de adopción**: regenerable con un solo comando y con test
   propio que recuenta la fuente.
