# Publicar un documento `.lwd`

Un `.lwd` se construye a partir de un **JSON de entrada** con seis partes. El
empaquetador inserta el runtime y emite un HTML autocontenido.

```bash
node tools/build-lwd.js mifactoria.json -o mifactoria.lwd
```

## 1. El JSON de entrada

```json
{
  "meta": {
    "name": "ventas-2026",
    "title": "Ventas 2026",
    "description": "Informe reactivo de ventas.",
    "version": "0.2",
    "author": "Equipo de datos",
    "license": "CC-BY-4.0"
  },
  "schema": {
    "collections": {
      "ventas": {
        "key": "id",
        "fields": {
          "id": "integer",
          "fecha": "string",
          "region": "string",
          "producto": "string",
          "monto": "number"
        }
      }
    }
  },
  "data": {
    "ventas": [
      { "id": 1, "fecha": "2026-01-05", "region": "Norte", "producto": "A", "monto": 120 },
      { "id": 2, "fecha": "2026-01-06", "region": "Sur",  "producto": "B", "monto": 80 }
    ]
  },
  "provenance": {
    "ventas": {
      "source": "fuente-de-los-datos",
      "retrievedAt": "2026-12-01T00:00:00Z",
      "license": "CC-BY-4.0",
      "doi": "10.0000/ejemplo",
      "citation": "Autor (año). Título.",
      "timezone": "UTC",
      "limitacion": "Lo que la fuente no cubre.",
      "transform": "Qué se hizo con los datos."
    }
  },
  "views": [
    { "name": "por_region", "target": "#tabla-region", "render": "table",
      "label": "Por región",
      "definition": {
        "from": "ventas",
        "select": ["region", { "total": { "fn": "sum", "field": "monto" } }],
        "groupBy": ["region"],
        "orderBy": [{ "field": "total", "dir": "desc" }]
      }
    }
  ],
  "body": "<h1>Ventas 2026</h1><div id=\"tabla-region\"></div>"
}
```

### Campos de `meta`

| Campo | Obligatorio | Notas |
|---|---|---|
| `name` | sí | identificador estable del documento |
| `title` | sí | título visible |
| `description` | recomendado | lo usan el contrato y la indexación |
| `version` | sí | `0.2` |
| `author` | recomendado | |
| `license` | recomendado | p. ej. `CC-BY-4.0` |

### `schema`

Va envuelto en `collections` (es lo que lee el runtime y lo que documenta la
spec): cada colección declara `key` (campo identificador) y `fields` con tipos:
`string`, `number`/`float`, `integer`/`int`, `boolean`/`bool`, `date`, `json`.

Además de `key`/`fields`, una colección puede declarar **políticas** (véase la
referencia de la API y `spec-v0.md`): `readOnly`, `required`, `unique`,
`maxRows`, `noExport`, `crdt`, `retention`.

### `views`

Declarativas: `name`, `target`, `render` y, en la definición, `from`
(colección u otra vista), `where`, `select`, `groupBy`, `orderBy`, `limit`,
`offset`, `distinct`. El empaquetador acepta la definición en un objeto
`definition` (forma recomendada, y la que genera él) o plana (las propiedades
de definición en el mismo objeto que `name`). `render` admite `table`, `kpi`,
`list` y `json` (texto JSON). Las vistas pueden **encadenarse**
(`fromView`/`from` apuntando a otra vista) y su linaje se resolve
automáticamente.

## 2. Opciones del empaquetador

```bash
node tools/build-lwd.js entrada.json -o salida.lwd
  --json        # datos en JSON legible (sólo depuración; mayor)
  --no-gzip     # sin gzip
  --no-inline   # sin runtime inline (para depurar el HTML)
  --no-minify   # sin minificar el runtime
```

Por defecto: **columnar v2 + gzip + runtime inline minificado**. Esa es la
configuración que se recomienda y la que miden los benchmarks.

## 3. El HTML resultante

El `.lwd` es HTML con:

- `<meta name="livewebdoc" content="0.2">`;
- bloques `<lwd-schema>`, `<lwd-data>`, `<lwd-provenance>`, `<lwd-view>` y
  `<lwd-agent>` (**los genera el empaquetador** a partir de tu JSON);
- el runtime inline en un `<script>`;
- tu `body`, que sólo necesita los **contenedores de destino** (`<div
  id="tabla-region">`) que referencian los `target` de las vistas. No escribas
  `<lwd-view>` a mano: el empaquetador los inserta.

### Accesibilidad del `body`

El runtime ya emite semántica accesible para las vistas (spec §5.1). En tu
`body` solo tienes que:

- poner un **enlace de salto** como primer elemento y un
  `<main id="contenido" tabindex="-1">` que lo reciba;
- marcar como **región viva** lo que cambia: `role="status"` (novedades),
  `role="alert"` (errores) o `role="log"` (historial);
- no desactivar el foco ni eliminar `outline` sin un indicador visible que lo
  sustituya (`:focus-visible` ya viene en el CSS del empaquetador).

## 4. Verificar antes de publicar

```bash
node tools/validate.js                 # 76 comprobaciones integrales
node tools/agent-check.js examples --strict
node tools/build-sitemap.js examples https://tus-dominio.example
node --test tests/a11y.test.js         # 9 casos de accesibilidad
```

El contrato de agente genera además el JSON-LD en `<head>` y la huella del
documento; si un agente va a consumirlo, comprueba que `c.interaction.cite` y
`c.interaction.avoid` dicen lo que quieres.

## 5. Caso real como referencia

`tools/gen-sismos.js` genera el caso real (118.004 filas) y es el mejor ejemplo
de un documento completo: procedencia con DOI, dos zonas horarias, políticas,
vistas encadenadas y colección viva. Documentado en
[`caso-sismos.md`](caso-sismos.md).
