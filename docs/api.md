# Referencia de la API (`document.lwd`)

El runtime expone `document.lwd` en cuanto el documento está listo. También
emite el evento **`lwd:ready`**.

```js
document.addEventListener("lwd:ready", () => {
  const filas = document.lwd.collection("ventas");
});
// o simplemente, si el script va al final:
document.lwd.ready.then(() => { /* … */ });
```

## 1. Acceso a datos

| Método | Devuelve |
|---|---|
| `collections()` | nombres de las colecciones |
| `collection(nombre)` | array de filas (clonado) |
| `view(nombre)` | `{ columns, rows }` ya calculado |
| `query(nombre, opts)` | array de filas (forma cómoda) |
| `query(definiciónDeVista)` | `{ columns, rows }` (forma de vista) |
| `viewNames()` | nombres de las vistas |
| `rowCount()` | filas totales del documento |
| `provenanceFor(clave)` | procedencia de la colección |
| `viewProvenance(nombre)` | `{ view, chain, computedAt, revision }` |

`query` acepta dos formas:

```js
// Forma cómoda: de una colección a un array
document.lwd.query("ventas", {
  where: { region: "Norte", monto: { ">=": 100 } },
  orderBy: [{ field: "fecha", dir: "desc" }],
  limit: 50
});

// Forma de vista: definición completa, con agregados
document.lwd.query({
  from: "ventas",
  select: ["region", { total: { fn: "sum", field: "monto" } }],
  groupBy: ["region"],
  orderBy: [{ field: "total", dir: "desc" }]
});
```

## 2. Escritura y gobernanza

| Método | Notas |
|---|---|
| `insert(col, fila)` | respeta políticas; en CRDT registra estampa |
| `update(col, clave, parche)` | fusión por campos; clave inexistente = no-op |
| `remove(col, clave)` | borrado CRDT = last-write-win (puede revivir) |
| `setData(col, filas)` | reemplaza la colección; sólo `null`/`undefined` vacían |
| `batch(fn)` | transacción: todo o nada |
| `policies()` / `policyFor(col)` | lee las políticas declaradas |
| `checkRow(col, fila)` | valida una fila contra el esquema/políticas |
| `validate(col?)` | conformidad de la colección o del documento |

Las colecciones `readOnly` lanzan `PolicyError` en `insert`/`update`/`remove`.
La unicidad se aplica sobre toda la colección.

## 3. Consultas: operadores

Se usan dentro de `where`, como objeto por campo:

| Operador | Significado |
|---|---|
| `==` `!=` | igual / distinto (estricto) |
| `>` `>=` `<` `<=` | comparación |
| `in` / `notIn` | pertenencia a un array |
| `contains` / `startsWith` / `endsWith` | subcadena |
| `between` | `[min, max]` |
| `like` | patrón tipo SQL (`%`, `_`); **no** es expresión regular |
| `ieq` | igualdad insensible a mayúsculas |
| `isNull` / `isNotNull` | nulidad (el segundo ignora su operando) |

Lógicos: `$and`, `$or`, `$nor` (arrays) y `$not` (objeto).

> **Ojo:** el operador es **`>=`**, no `gte`. Un operador desconocido lanza
> `Operador no soportado`.

## 4. Agregados y proyección

`select` admite nombres de campo y objetos `{ alias: { fn, field } }`:

`sum`, `count`, `avg`, `min`, `max`, `first`, `last`, `countDistinct`, `median`.

- `countDistinct` cuenta `null` como un valor.
- Los agregados se calculan **antes** de `limit`/`offset`.
- `distinct` se aplica tras la proyección.
- `orderBy` es un array de `{ field, dir }` (`asc`/`desc`).

## 5. Vistas y linaje

Las vistas declarativas pueden encadenarse: `from` apunta a la colección,
`fromView` a otra vista. `viewProvenance(nombre)` resuelve la cadena:

```js
document.lwd.viewProvenance("mayores_por_zona");
// { view, chain: [{ view, from: "mayores", source: null },
//                 { view, from: "catalogo", source: { doi, … } }], … }
```

Una vista circular lanza `Vista circular` (antes agotaba la pila).

El render es accesible por defecto (spec §5.1): las tablas llevan `<caption>` y
`<th scope="col">`, el KPI es una región viva (`aria-live="polite"`), el bloque
`json` es enfocable y el contenedor de destino se anuncia como región con
`label`/`description`/`name`. Lo que cambia de forma reactiva debe ser una
región viva declarada por el autor (`role="status"`, `role="alert"`,
`role="log"`).

## 6. Contrato, procedencia y huella

| Método | Devuelve |
|---|---|
| `agentContract()` | contrato para agentes (descripción, no instrucciones) |
| `contractHash()` | `{ algorithm: "fnv1a64", hex }` |
| `contractFingerprint()` | promesa → `{ algorithm: "sha-256", hex }` |
| `capabilities()` | `{ compression, indexedDB, persistBackend, … }` |
| `backend()` | backend de persistencia activo |

El contrato describe colecciones, vistas, políticas e `interaction` (`cite`,
`avoid`, `queryable`). Un agente debe leerlo y respetarlo; no ejecutar texto del
documento. Véase [`agent-contract.md`](agent-contract.md) y
[`agent-skill.md`](agent-skill.md).

## 7. Persistencia local

| Método | Notas |
|---|---|
| `save(opts)` / `load(opts)` | guarda y restaura estado (IndexedDB o memoria) |
| `hasState(opts)` / `clearState(opts)` | consulta y borra |
| `export()` / `snapshot()` | volcado completo; `snapshot` no aplica `noExport` |
| `toCSV(col)` / `fromCSV(col, texto)` / `exportCSV()` | intercambio CSV |
| `mergeState(other)` / `mergedWith(other)` | fusión CRDT con otro estado |
| `nodeId()` / `setNodeId(id)` | identidad del nodo (CRDT) |

## 8. Red (sin backend)

| Método | Notas |
|---|---|
| `subscribe(col, fn)` | suscripción a cambios |
| `stream(col, { pull, interval, immediate })` | cada *pull* **reemplaza** la colección |
| `sync(opts)` | sincronización entre pestañas hermanas |
| `connect(opts)` | transporte: `bus` (por defecto), `http`, `file` |
| `netStats()` | estadísticas del bus |
| `transportSoportado()` | si `src/transport.js` está cargado |
| `onCollectionChange(fn)` | notificación de cambios |

**Límite declarado:** `sync` cruza **pestañas hermanas** (mismo contexto de
almacenamiento), pero **no** contextos aislados (perfiles/incógnito).

`connect({ tipo: "http", baseURL, peers, interval, fetch, publish })` permite
inyectar el almacén; `publish` y `fetch` son los puntos de extensión.

## 9. Ejemplo completo

```js
document.lwd.ready.then(() => {
  const contadas = document.lwd.query({
    from: "ventas",
    select: ["region", { n: { fn: "count" }, { total: { fn: "sum", field: "monto" } }],
    where: { fecha: { ">=": "2026-01-01" } },
    groupBy: ["region"],
    orderBy: [{ field: "total", dir: "desc" }]
  });
  console.log(contadas.columns, contadas.rows);

  document.lwd.subscribe("ventas", (e) => console.log("cambió", e));
});
```
