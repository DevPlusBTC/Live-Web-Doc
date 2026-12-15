# El formato `.lwd`

Un `.lwd` es **HTML autocontenido**: una página web con los datos, las vistas,
la procedencia, un contrato para agentes y el runtime inline. No necesita
servidor, base de datos ni dependencias.

## 1. Anatomía

```html
<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="livewebdoc" content="0.2">
  <title>…</title>
  <script type="application/ld+json">{ … } JSON-LD del documento … </script>
  <style>…</style>
  <script>/* runtime inline (64,1 KB minificado) */</script>
</head>
<body>
  <lwd-schema>…</lwd-schema>
  <lwd-data format="columnar" encoding="gzip">… base64 …</lwd-data>
  <lwd-provenance>…</lwd-provenance>
  <lwd-agent>…</lwd-agent>
  <lwd-view name="por_region" target="#tabla" render="table">…</lwd-view>

  <h1>Título</h1>
  <lwd-view name="por_region"></lwd-view>
</body>
</html>
```

| Bloque | Contenido |
|---|---|
| `<meta name="livewebdoc" content="0.2">` | versión del documento; el runtime rechaza versiones mayores |
| `<lwd-schema>` | colecciones: clave, campos y políticas |
| `<lwd-data>` | datos en forma columnar + gzip (base64), o JSON |
| `<lwd-provenance>` | origen, licencia, DOI, zona horaria y limitaciones |
| `<lwd-agent>` | contrato para agentes |
| `<lwd-view>` | definición declarativa de cada vista |
| `<script>` inline | el runtime (`src/*.js` minificados) |

El **runtime es código**: va inline a propósito, para que un solo archivo sea
autocontenido y no dependa de nada. Por eso un `.lwd` se trata como un `.html`.

## 2. Forma de datos: columnar v2 + gzip

Los datos viajan en binario columnar (una columna por campo) y, por defecto,
comprimidos con gzip y codificados en base64. El códec **elige la codificación
más compacta por columna**, como Parquet o Arrow:

| Tipo | Codificaciones posibles |
|---|---|
| `string` | *dictionary* (diccionario + índices varint) o *plain* |
| `int32` | *delta* + zigzag varint, o *plain* |
| `bool` | *run-length* (RLE) o *plain* |
| `float64` | *plain* |
| `json` | *plain* (longitud + UTF-8) |

Cabecera binaria (little-endian):

```
"LWD2C" (5 bytes) | versión (u8) | núm. colecciones (u32)
por colección:
  nombre (u16 longitud + UTF-8)
  núm. filas (u32)
  núm. columnas (u16)
  por columna:
    nombre (u16 longitud + UTF-8)
    tipo (u8: 0=null, 1=bool, 2=int32, 3=float64, 4=string, 5=json)
    codificación (u8: 0=plain, 1=dict, 2=delta, 3=rle)
    mapa de nulos (ceil(filas/8) bytes)   [si tipo != 0]
    valores (sólo no nulos, en orden de fila)
```

El decodificador **valida** cabecera, versión, codificación por columna e
índices de diccionario: ante datos corruptos lanza un error explícito.

### Cuándo gana y cuándo no

Medido con datos reales:

| Conjunto | JSON crudo | JSON+gzip | columnar+gzip |
|---|---|---|---|
| Catálogo sísmico (118.004 × 10) | 19,3 MB | ~4.200 KB | **~3.286 KB** |
| Subconjunto (1.695 filas) | — | ~64 KB | **~64 KB** (empata) |

**Limitación declarada:** con IDs secuenciales o subconjuntos pequeños el
columnar **no siempre gana**; paga el esquema y el alineamiento. No se promete
«siempre más pequeño».

## 3. Versiones

- **Versión de documento:** `meta.version` (hoy `0.2`). El runtime rechaza
  versiones mayores y lee compatiblemente las de la misma o menor versión.
- **Versión de códec:** el byte de versión de `LWD2C`; cambia sólo si el
  binario es incompatible.

## 4. Render y seguridad

- El render usa `createElement` + `textContent`: **ningún `innerHTML`**,
  `document.write`, `eval` ni `new Function` en el runtime. Un `<script>` en los
  datos se muestra como texto.
- Las vistas son declarativas; el HTML de `body` lo escribe el autor del
  documento.
- Sin `prototype pollution`: los clones y el *merge* definen las claves con
  `defineProperty`, así que una clave `__proto__` no contamina el prototipo.
- **Sirve `.lwd` como `text/html`** y con la CSP de `tools/serve.js`
  ([guía de despliegue](guia-despliegue.md)).

## 5. Herramientas

| Comando | Qué hace |
|---|---|
| `node tools/build-lwd.js entrada.json -o salida.lwd` | empaqueta (columnar+gzip+inline) |
| `node tools/lwd-load.js salida.lwd` | carga en Node (verificación) |
| `node tools/validate.js` | validación integral |
| `node tools/agent-check.js examples --strict` | contratos de agente |
| `node tools/build-sitemap.js examples https://dominio` | `sitemap.xml` + `robots.txt` |
| `python -m lwdpy …` | segunda implementación (Python estándar) |

## 6. Implementaciones

- **JavaScript** (`src/`): runtime de referencia.
- **Python** (`python/lwdpy/`): implementación independiente, solo biblioteca
  estándar. Ambas acuerdan en **1107 operaciones diferenciadas, 0 diferencias**
  (`npm run cross:check`).

## 7. Límites conocidos

- El documento es código; no es a prueba de manipulación (la procedencia es
  autodeclarada; la huella del contrato detecta cambios tras la entrega).
- En `file://` no se aplican las **cabeceras HTTP** del servidor, pero la CSP del documento va embebida en `<meta>` y sí se aplica.
- Un `.lwd` grande tarda lo que tarde su descarga; el motor en sí es rápido
  (~0,1 s para 118.004 filas).
- El transporte no cifra por defecto: `src/transport.js` ofrece `cifrarEnvio`/`cifrarRecepcion`
  (AES-GCM-256 + anti-replay) y hay que usarlos en el adaptador que elijas;
  también puedes terminar el transporte en HTTPS/WSS. La **sal es obligatoria**
  (sin sal por defecto) y el `emisor` va ligado al `nodeId` del documento.
