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
| `npm test` | **191 tests, 0 fallos** (3 omitidos en CI sin caché) |
| e2e Chromium 159 / Firefox 159 / WebKit 2.48 | **43/43 en los tres** |
| `web-platform-tests` (`wpt/`) | **99 pruebas, 0 fallos** con los dos harnesses y en los tres motores |
| Diferencial shim ↔ harness real de WPT | **25 casos, acuerdo** en los tres motores |
| Diferenciación JS ↔ Python | **1096 operaciones, 0 diferencias** |
| Suite Python | 22 casos, OK |
| Auditoría adversarial | **189 casos, 0 fallos** |
| Validación integral | **83 comprobaciones, 0 fallos** |
| Contratos de agente | **10/10** documentos conformes |
| Accesibilidad (`tests/a11y.test.js` + e2e) | **9 casos** + 4 e2e de teclado, semántica y regiones vivas |
| Build de demos | byte-idéntico (dos pasadas) |
| `npm pack --dry-run` | 153 ficheros · 11,1 MB desempaquetado · 6,5 MB tarball |

La auditoría adversarial se ejecuta con `npm run audit` (189 casos, 0 fallos).

## 3. Pendiente (honestamente)

**Externo (requiere a terceros):**

- Revisión de seguridad por un tercero. La spec §17 resume el modelo de
  amenaza, pero una revisión ajena es irremplazable.

**Pendiente de producto/adopción:**

- `D2`: mover la suite de conformidad a **WPT real** (hoy usa un harness propio
  con la convención de nombres y el API de `testharness.js`).
- `D3`: registrar el **MIME** en IANA.
- `D6`: despliegue — cubierto por la [guía de despliegue](guia-despliegue.md).
- `D7`: prácticas recomendadas (pendiente).
- Publicación en **PyPI** (npm ya está listo).
- **Benchmarks** comparativos contra HTML estático/JSON en varios navegadores.
- **Localización** (hoy `lang` y textos de los demos en español/inglés).
- `ETag`/cache y **releases** etiquetados.
- Matriz **móvil** (Safari iOS, Chrome Android).
- **Presupuesto de tamaño** en CI (que la CI falle si el runtime crece).
- **Matriz móvil** (Safari iOS, Chrome Android).
- **a11y**: ampliada y cerrada (spec §5.1; `caption`, `scope`, regiones vivas,
  foco visible, enlace de salto, `prefers-reduced-motion`; 9 casos + e2e de
  teclado). Pendiente solo la validación con lector de pantalla real, que
  requiere un tercero.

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
- **No es a prueba de manipulación**: la procedencia es autodeclarada.
- **El transporte de demostración no cifra**.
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
