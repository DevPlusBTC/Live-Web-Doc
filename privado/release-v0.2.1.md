## v0.2.1 — revisión de seguridad (AUD-011)

Cierra los **siete fallos** de la segunda auditoría externa y endurece la CI.
El **formato de documento no cambia** (`meta.version` sigue en `0.2`, binario
`LWD2C`); es una revisión de runtime y de higiene.

> **Aviso honesto:** `v0.2.0` queda marcada como **publicada con fallos
> conocidos** (H1–H7). No se ha retractado; el tag y la Release de `v0.2.0`
> apuntan a `731b185`.

### Corregido

| | Fallo | Corrección |
|---|---|---|
| **H1** | El visor se activaba con `?visor=1`, un parámetro que cualquiera puede poner: quitaba `frame-ancestors` y `X-Frame-Options` a cualquier documento servido | Capacidad HMAC firmada con `LWD_VISOR_KEY` (extremo `/visor-clave`, comparación en tiempo constante). Sin la variable no se emite nada |
| **H2** | Las cotas sueltas de filas y campos no impedían la expansión | Presupuesto agregado de **5 M de celdas** por colección, validado antes de reservar columnas (JS y Python) |
| **H3** | `varint` discrepaba entre JS y Python (truncado vs. rechazo) | Ambos rechazan `> 0xFFFFFFFF`; corpus de **20 811 vectores** como referencia |
| **H4** | Un booleano PLAIN inválido se colaba como `false` | Sólo `0`/`1` son válidos |
| **H5** | Delta sin rango `int32` | Cota tras cada `svarint()` |
| **H6** | La firma no cubría el `<body>` ni los `<style>`: se podía falsificar la presentación con el dato firmado intacto | Manifiesto `v:2` con huella del `body` y de los `<style>` |
| **H7** | Sal fija y pública; `emisor` autodeclarado en claro | `derivarClave` **exige sal**; el `emisor` se toma del `nodeId` y el receptor descarta sobres de otro emisor |

### Mejorado

- **CI en Node 22 LTS**, acciones de GitHub fijadas a SHA y
  `npm audit --audit-level=high` en cada ejecución.
- **Tests deterministas**: `serve.js` informa del puerto real cuando se pide `0`
  y los tests de servidor lo usan (la concurrencia de la CI hacía que dos
  ficheros de test pudieran elegir el mismo puerto y romper `npm test`).
- **`audit-codec` comprueba el contrato** («rechaza»), no el mensaje de error,
  que depende del runtime.
- **`build:examples` ya no depende de la red**: `gen-sismos.js --si-cache`
  sólo regenera el caso real si existe la caché `datasets/csn/` (el paso de
  «build idempotente» de la CI descargaba el catálogo a Zenodo y fallaba si la
  red no respondía).
- **`docs/registro-de-verificacion.md`**: evidencia de que cada corrección
  **falla antes y pasa después**, con el método y el corpus.

### Verificación

| Comprobación | Resultado |
|---|---|
| `npm test` | **258 tests, 0 fallos** (2 omitidos) |
| Suite Python | **36 casos, OK** |
| Vectores JS↔referencia | **20 811 / 20 811 conformes** |
| Diferencial JS ↔ Python | **1107 operaciones, 0 diferencias** |
| Auditoría adversarial | **189 casos, 0 fallos** |
| Validación integral | **94 comprobaciones, 0 fallos** |
| WPT (Chromium) | **99 pruebas, 0 fallos** |
| Contratos de agente | **11/11** |
| Runtime inline minificado | **64,1 KB** (presupuesto 65 KB) |
| Build de demos | byte-idéntico (dos pasadas) |
| **CI** | **4/4 SUCCESS** (Node 22) |

### Instalación

```sh
npm install github:DevPlusBTC/Live-Web-Doc#v0.2.1
```

El paquete npm `livewebdoc` sigue **retenido en *stage*** (sólo visible
`0.0.0-stage`) hasta que un mantenedor apruebe la primera versión con 2FA.
