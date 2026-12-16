# Guía de despliegue

Cómo servir un `.lwd` para que el navegador lo **renderice** (no lo descarge),
con las cabeceras correctas y un presupuesto de rendimiento honesto.

## 1. Lo esencial: el MIME

El formato es `.lwd`, pero el contenido es **HTML autocontenido**. El navegador
no conoce la extensión: si el servidor lo manda como `application/octet-stream`
(o no manda `Content-Type`), el navegador lo **descarga** en vez de renderizarlo.

Regla: **`.lwd` se sirve como `text/html; charset=utf-8`.**

Servidor de referencia (CSP, compresión y MIME):

```bash
node tools/serve.js examples 8080
```

Sirve `examples/` en `http://127.0.0.1:8080/` con:

| Cabecera | Valor |
|---|---|
| `Content-Type` | `text/html; charset=utf-8` para `.lwd` y `.html` |
| `Content-Security-Policy` | `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `SAMEORIGIN` |
| `Content-Encoding` | `br` o `gzip` si encoge |

> `python -m http.server` **no** sirve: manda `application/octet-stream` para
> `.lwd` y el navegador lo descarga.

## 2. Opciones de despliegue

### a) Carpeta estática / CDN

Sube el `.lwd` junto a las cabeceras de arriba. Funciona en GitHub Pages, S3 +
CloudFront, Nginx, Caddy, Netlify, etc. **No hay build ni backend.**

- `.lwd` y `.html` son el mismo archivo; publica el que quieras.
- Activa compresión HTTP (`br` preferible): el caso real pasa de 3,36 MB a
  **2,46 MB en brotli**.
- `Cache-Control`: el documento es inmutable si su contenido no cambia; usa
  `ETag`/`Last-Modified` (el runtime no los exige, pero el proxy sí los agradece).

### b) `file://` (doble clic)

Cada build emite una copia `.html` idéntica. Ábrela con doble clic: funciona
sin servidor. **Limitación conocida:** en `file://` no se aplican las cabeceras
de seguridad del servidor (CSP, `nosniff`), porque no hay servidor. No lo uses
como vía principal para documentos sensibles.

### c) Incrustado en una página existente

El runtime es inline; el documento trae lo que necesita. Para incrustarlo en un
`<iframe>` o cargarlo con `fetch`, respeta la CSP del anfitrión: el documento
necesita `script-src 'unsafe-inline'` (el runtime inline) y `style-src
'unsafe-inline'`.

### d) npm

El paquete está registrado en npm (`livewebdoc@0.2.1`). npm retiene la primera
versión de un paquete nuevo en un *stage* hasta que un mantenedor la aprueba con
2FA; mientras tanto, la vía verificada es instalar directamente desde git:

```bash
# Instalación directa desde el repositorio (verificada):
npm install github:DevPlusBTC/Live-Web-Doc
node tools/serve.js node_modules/livewebdoc/examples 8080

# Cuando la versión se apruebe en el registro:
npm install livewebdoc
```

El `package.json` lleva declarados `repository`, `homepage` y `bugs`, así que
npmjs enlaza bien.

## 3. Seguridad

- **Un `.lwd` es código**: ejecuta el runtime inline y el HTML de `body`. Trátalo
  como un `.html`: no lo abras desde fuentes no confiables. Quien construye el
  documento es responsable de que `body` sea HTML de confianza.
- **No se inyecta HTML desde los datos**: el render usa `createElement` +
  `textContent`. Un valor `<script>` se muestra como texto. `body` sí es HTML.
- **La CSP va embebida en el documento** y `serve.js` la envía además como
  cabecera. **No es una sandbox** (necesita `script-src 'unsafe-inline'`): no
  la omitas, pero no promises lo que no da.
- **La procedencia es autodeclarada**: describe el origen, no es garantía
  criptográfica. La huella del contrato (`document.lwd.contractFingerprint()`)
  detecta manipulaciones *después* de recibirlo.
- **El cifrado es opcional**: `cifrarEnvio`/`cifrarRecepcion` (AES-GCM-256,
  anti-replay) hay que usarlos en el adaptador elegido; no se activan solos.
  La **sal es obligatoria** (`derivarClave` ya no tiene sal por defecto) y el
  `emisor` del sobre se toma del `nodeId` del documento; un receptor con
  `nodeId` propio descarta los sobres de otro emisor.
- **Firmar no es acreditar identidad**: la clave pública va en el documento,
  así que para afirmar quién publica hay que verificar con una clave obtenida
  por un canal externo (`--clave pub.json`).
- **Para abrir un documento no confiable**, no lo sirvas suelto: usa el visor
  aislado (`/visor.html?doc=informe.lwd`), que lo enmarca en un
  `iframe sandbox="allow-scripts"` sin `allow-same-origin` (origen opaco: el
  runtime corre, pero no accede a este origen). Requiere HTTP.
- La spec resume el modelo de amenaza en §17 y la matriz de capacidades en
  §17.2 ([`../spec-v0.md`](../spec-v0.md)).

## 4. Rendimiento (medido, no prometido de más)

| Concepto | Peso / tiempo |
|---|---|
| Runtime inline minificado | **64,4 KB** (codec 14,6 · core 28,8 · runtime 8,6 · transporte 7,8 · stream 2,4 · persist 2,3) |
| Documento pequeño típico | 64–68 KB |
| Caso real (118.004 filas) | **3,36 MB** · gzip 2,47 MB · brotli 2,46 MB |
| Apertura del caso real, Chromium (HTTP) | 12,2 s |
| Apertura del caso real, Firefox (`file://`) | 10,8 s |
| 1.000.000 de filas (códec + runtime) | 3,1 s, 20 KB de documento |

**Presupuesto razonable:** menos de **100 KB** de runtime + datos razonables. El
runtime no crece con los datos (viaja una vez por documento); los datos sí.

### Benchmarks: `.lwd` contra HTML estático y JSON embebido

`tools/benchmarks.js` genera las tres variantes con los mismos datos, las sirve
por HTTP y las mide en un navegador real. Con **20.000 filas** (id, región,
producto, monto, fecha):

| variante | bytes (deterministas) | agregado (Chromium) | agregado (WebKit) |
|---|---|---|---|
| HTML estático (tabla pre-renderizada) | 1.574,7 KB | ~35 ms | ~35 ms |
| JSON embebido + pintado con JS | 1.557,2 KB | ~5 ms | ~5 ms |
| **`.lwd`** | **147,1 KB** | ~95 ms | ~26 ms |

Los **bytes son deterministas** (misma entrada, mismas variantes); los tiempos
dependen de la máquina y varián entre ejecuciones (p. ej. el `reduce` de JSON
osciló entre 2 y 46 ms en el mismo sandbox). Son del entorno de desarrollo de
este repositorio (2 CPU, ~2 GB de RAM).

```bash
npm run benchmarks                    # 20.000 filas, Chromium
npm run benchmarks:all                # Chromium + WebKit
node tools/benchmarks.js --filas=50000 --navegador=chromium
```

Qué dice esto, sin adornos:

- **El documento es ~11 veces más pequeño** que la página equivalente, porque el
  columnar+gzip sustituye al HTML repetido. Esa es la ganancia que importa en la
  descarga.
- **El agregado es más lento que un `reduce` sobre un array** (~95 ms frente a
  ~5 ms en Chromium): `query` pasa por el núcleo reactivo, la gobernanza y el
  linaje. Es el precio de que la vista sea declarativa y con linaje.
- En este sandbox **Firefox no se pudo medir con la suite completa** (2 GB de RAM;
  el navegador muere tras la primera página). El `.lwd` sí abre en Firefox
  (verificado por separado con `informe` y `diferido`); la CI cubre el motor con
  la suite entera.

El cuello de una apertura grande es la **descarga**, no el motor: la
decodificación columnar tarda ~0,1 s para 118.004 filas y el parseo del HTML
< 0,5 s.

**Dos palancas para documentos grandes:**

- **Descarga parcial.** El generador incrusta un mapa de rangos
  (`tools/rangos.js --mapa`), así que un visor puede bajar primero el esqueleto y
  pedir las piezas que le falten, en vez de mover el archivo entero.
- **Carga diferida.** El documento abre sin las filas y las recibe después, por
  el adaptador de red o desde un CSV (`tools/diferido.js`). Las escrituras pasan
  por la gobernanza y el CRDT del documento, igual que cualquier otra.

> **Diagnóstico antes de culpar al formato:** en un equipo con poca RAM libre
> la apertura de un `.lwd` grande se degrada y parece un fallo del formato
> cuando es del entorno. Detalle en
> [`caso-sismos.md`](caso-sismos.md#6-coste-de-apertura-medido-con-matiz-de-entorno).

## 5. Checklist de publicación

- [ ] `.lwd` servido como `text/html; charset=utf-8`.
- [ ] CSP estricta y `nosniff` + `X-Frame-Options` presentes.
- [ ] Compresión `br`/`gzip` activada.
- [ ] Copia `.html` generada (para `file://`).
- [ ] `<meta name="livewebdoc" content="0.2">` presente.
- [ ] Procedencia con DOI/licencia y limitaciones declaradas.
- [ ] Contrato de agente conforme (`npm run agent:check -- --strict`).
- [ ] `npm run validate` en verde.
