# Adopción y migración

Cuándo merece la pena publicar un documento como `.lwd`, cómo se compara con lo
que se hace hoy y cómo migrar.

## 1. Comparativa

| Forma | Datos | Vistas | Procedencia | Gobernanza | Reactivo | Sin backend | Un archivo |
|---|---|---|---|---|---|---|---|
| HTML estático | incrustados en texto | fijas | no | no | no | sí | sí |
| JSON + JS a medida | archivo aparte | las que programes | si la programa | si la programa | sí | sí | no |
| CSV + hoja de cálculo | archivo aparte | limitadas | manual | no | no | sí | no |
| BDD + dashboard | servidor | sí | según | según | sí | **no** | no |
| **`.lwd`** | **columnar+gzip** | **declarativas** | **embebida** | **ejecutable** | **sí** | **sí** | **sí** |

Lo que aporta de verdad:

1. **Los datos no viajan como texto en el HTML**: binario columnar, una sola
   columna por campo, con la codificación que mejor le va a cada una.
2. **Las vistas son declarativas**: se escriben en el documento, no en JS.
3. **La procedencia y las políticas viajan con los datos**: no viven en un
   `README` que se separa del archivo.
4. **Sin backend**: lo sirve cualquier carpeta estática.
5. **Reactivo**: una escritura repinta lo que depende de ella.

## 2. Cuándo sí

- Publicaciones de datos / informes que deben ser **citables y verificables**.
- Documentos que se **comparten por correo o por chat**, o que se descargan (un archivo, no una URL).
- Datos que cambian y quieres **suscripción** sin montar servidor.
- Apps ligeras donde el backend es un coste que no quieres.
- Quieres que un **agente** pueda leer el documento con un contrato claro.

## 3. Cuándo no (todavía)

- **Datos que cambian cada segundo** a escala de millones: el documento se
  descarga entero; no es un *stream* de la colección completa.
- **Documentos enormes**: 118.004 filas ya pesan 3,36 MB; un millón de filas
  son ~20 KB de *datos* pero la interfaz no debe renderarlas todas (las vistas
  tienen `limit`/`offset`).
- **Necesitas transacciones de servidor**, permisos por fila o un backend con
  estado: el formato es cliente.
- **Estándar no ratificado**: está en propuesta (WICG/W3C); para un producto en
  producción, asume el riesgo de adoptar una spec v0.2.

## 4. Migración desde HTML estático

1. Extrae los datos de las tablas/HTML a JSON (`{ meta, schema, data,
   provenance, views, body }`).
2. Sustituye el HTML generado por **vistas declarativas** (`select`, `groupBy`,
   `orderBy`).
3. Convierta el `body` en HTML normal con `<lwd-view name="…">` donde querías
   cada tabla/gráfico.
4. Añade la procedencia (fuente, licencia, DOI, limitaciones).
5. Empaqueta y sirve como `text/html`.

```bash
node tools/build-lwd.js migracion.json -o informe.lwd
node tools/validate.js
node tools/serve.js examples 8080
```

## 5. Migración desde JSON + JS

El JS que hojeas de filtrar/agrupar se vuelve una vista:

```js
// antes
const porRegion = _.groupBy(ventas, "region").map(([r, fs]) => [r, _.sumBy(fs, "monto")]);
// después
{ "name": "por_region", "from": "ventas",
  "select": ["region", { "total": { "fn": "sum", "field": "monto" } }],
  "groupBy": ["region"], "orderBy": [{ "field": "total", "dir": "desc" }] }
```

El contrato de agente y el linaje de vistas sustituyen al «código que sabía
dónde estaba cada cosa».

## 6. Coste de entrada

- Runtime inline: **57,8 KB** minificado (una vez por documento).
- Un documento pequeño: 64–68 KB.
- Sin dependencias, sin build obligatorio (el build sólo empaqueta).
- Aprender la API: `document.lwd.query/collection/view/insert` y el `where` con
  operadores. Referencia en [`api.md`](api.md).
