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

**La fusión CRDT también está sometida a gobernanza** (AUD-018): `mergeState`
valida el resultado antes de aplicarlo. Si viola `required`, `type`, `unique`,
`maxRows` o `immutable`, la colección **no se fusiona** y se emite un evento de
política; `readOnly` sigue sin fusionarse. La decisión es determinista, de modo
que todas las réplicas convergen en el mismo estado.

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
| `stateSignature()` | firma canónica del estado (protocolo + datos) |
| `stateDigest()` | `{ firma, revision }` del estado local |
| `capabilities()` | `{ compression, indexedDB, persistBackend, … }` |
| `backend()` | backend de persistencia activo |

El contrato describe colecciones, vistas, políticas e `interaction` (`cite`,
`avoid`, `queryable`). Un agente debe leerlo y respetarlo; no ejecutar texto del
documento. Véase [`agent-contract.md`](agent-contract.md) y
[`agent-skill.md`](agent-skill.md).

### Integridad verificable

`contractFingerprint()` es la huella del **contrato**. Para los **datos** está
`tools/integridad.js`, con dos modos:

```bash
node tools/integridad.js --generar                    # par de claves JWK
node tools/integridad.js --firmar --doc doc.lwd --clave priv.json
node tools/integridad.js --firmar --doc doc.lwd --clave priv.json --document-manifest
node tools/integridad.js --verificar --doc doc.lwd     # íntegro / COMPROMETIDO
```

`data-only` (por defecto) firma el bloque `<lwd-data>`. `--document-manifest`
firma un manifiesto canónico que cubre esquema, datos, procedencia, contrato de
agente, vistas, runtime inline, `<style>`, `body` y los **recursos que el
documento ejecuta o aplica**, y rechaza bloques duplicados. La verificación no
necesita servidor; la clave pública va incrustada en el `<head>`.

**Alcance del manifiesto (AUD-013 H10, ampliado en AUD-014 H15).** Huella los
`<script src>`, las hojas externas y los `preload`/`modulepreload`/`prefetch`
**con sus atributos de carga** (`integrity`, `crossorigin`, `referrerpolicy`,
`async`/`defer`/`nomodule`, `disabled`, `as`, `type`), y también **`<base>`**,
que cambia la resolución de todas las URL relativas. No sólo la URL. Pero
huella la URL y los atributos, **no el contenido del recurso**: el manifiesto no
descarga lo externo. Por eso el manifiesto lleva una `politica` que distingue:

| `politica` | significado |
|---|---|
| `verificables: true` | todos los recursos externos declaran `integrity` (SRI): el documento no depende de contenido no controlado |
| `verificables: false` | hay recursos sin SRI, listados en `sinIntegridad`: el documento se ejecuta con contenido que la firma **no** cubre |

`sriDe(cuerpo)` y `sriCoincide(integrity, cuerpo)` calculan y comparan el resumen
`sha384`/`sha256` de un recurso que **sí** tengas local, que es el caso de los
documentos autocontenidos.

**Verificar con la clave incrustada no acredita la identidad del publicador**
(quien firma también incrusta la clave): sólo demuestra que los datos no
cambiaron. Para afirmar identidad, verifica con una clave obtenida por un canal
externo y confiable: `--verificar --doc doc.lwd --clave pub.json`.

La librería separa las dos cuestiones (antes iban juntas en `verificar`):

| función | comprueba | necesita clave |
|---|---|---|
| `comprobarIntegridad(html)` | que la huella incrustada coincide con los datos | no |
| `comprobarFirma(html, clavePublica?)` | que la firma es de esa clave | sí |
| `verificar(html, clavePublica?)` | ambas, con el mensaje de la firma si falta | sí |

Así, «los datos no cambiaron» y «quién los publicó» se declaran por separado:
una firma válida no es una identidad verificada.

La firma es optativa (un `.lwd` sin firmar sigue siendo válido), y la procedencia
sigue siendo autodeclarada.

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
| `stream(col, { pull, interval, immediate })` | cada *pull* **reemplaza** la colección; una respuesta que no es un array se rechaza sin tocar los datos, y no se solapan consultas |
| `sync(opts)` | sincronización entre pestañas hermanas |
| `connect(opts)` | transporte: `bus` (por defecto), `http`, `file` |
| `netStats()` | estadísticas del bus |
| `transportSoportado()` | si `src/transport.js` está cargado |
| `onCollectionChange(fn)` | notificación de cambios |

**Límite declarado:** `sync` cruza **pestañas hermanas** (mismo contexto de
almacenamiento), pero **no** contextos aislados (perfiles/incógnito).

`connect({ tipo: "http", baseURL, peers, interval, fetch, publish })` permite
inyectar el almacén; `publish` y `fetch` son los puntos de extensión.

`connect({ tipo: "file", dir, peers, interval })` (sólo Node) usa una carpeta
compartida. La identidad de cada par (`nodeId`) se confina a `dir`: se descarta
si contiene separadores, `.`/`..` o una unidad, y la ruta escrita se comprueba
antes de escribir (AUD-018).

### Cifrado extremo a extremo

Los tres adaptadores mueven el estado del documento, así que `src/transport.js`
también lo cifra **antes de salir** y lo descifra **al llegar**. AES-GCM-256 sobre
una clave derivada con PBKDF2-SHA256: el sobre queda autenticado, y si se altera
en tránsito el descifrado rechaza.

```js
const T = document.LWDTransport;              // o require('./src/transport.js')

const sal = T.salAleatoria();          // sin valor por defecto: obligatoria
const clave = await T.derivarClave("frase compartida", sal);
const sobre  = await T.cifrar(clave, { mensaje: "sólo lo lee quien tenga la frase" });
const claro  = await T.descifrar(clave, sobre);   // { mensaje: "…" }

// Enchufable en un bus: cifra al enviar, descifra al recibir.
const bus = T.busHub(doc, {
  send:      T.cifrarEnvio(clave, (sobre) => ws.send(sobre)),
  onMessage: T.cifrarRecepcion(clave, (recibir) => ws.onmessage = recibir)
});
```

`cifrar`/`descifrar` rechazan (no lanzan) para poder encadenarse en un bus, y un
sobre corrupto o ajeno se descarta sin romper la conexión.

**Qué acredita la clave y qué no.** La clave la derivan de la misma frase y sal
todos los miembros del grupo, de modo que sólo prueba **pertenencia al grupo**:
quien descifra el sobre es alguien que conoce la frase, no una identidad
concreta. El campo `emisor` del sobre (que se autentica como AAD) se toma del
`nodeId` cuando no se declara otro y, si el receptor declara `nodeId`, el sobre
tiene que traer ese mismo `emisor` — sin él no se acepta. Eso **sitúa** el
mensaje en un nodo del grupo, pero no sustituye a una firma con clave privada: si
tu amenaza es «un miembro del grupo miente sobre quién es», firma con ECDSA
(`tools/integridad.js`, `--firmar`) además de cifrar, porque la clave compartida
no puede distinguir a dos miembros que la conocen.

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
