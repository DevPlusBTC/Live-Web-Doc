# LiveWebDoc — Documentos vivos de datos

> **LiveWebDoc (LWD)** es un estándar del web para **documentos de datos vivos**: archivos únicos que contienen datos, vistas reactivas, procedencia y políticas de uso, y que el navegador evalúa incrementalmente **sin backend y sin JavaScript obligatorio para las vistas**.

Estado: **v0.2 congelada** (P0 de producción cerrado; dos implementaciones independientes verificadas).
Extensión: `.lwd` · Formato: HTML autocontenido · Licencia: MIT (código) / CC-BY (documentos).

---

## 1. El problema

La web separa cuatro cosas: presentación (HTML), estilo (CSS), lógica (JS) y **datos** (que viven fuera, en un servidor, o "pegados" al HTML). Para publicar un informe interactivo o un documento consultable, hoy hay que elegir entre:

- **HTML + JSON incrustado + JS a medida**: los datos quedan pegados al documento y no hay semántica de consulta ni reactividad estándar.
- **Una app con backend**: exige servidor, autenticación y despliegue para algo que debería ser un archivo.
- **Una librería** (IndexedDB, Dexie, RxDB, SQLite WASM): resuelve el almacenamiento, no el **documento**; la reactividad y la procedencia se cablean a mano.

El resultado: los "informes autocontenidos" son un patrón real (CoCo, Altair, Plotly, Flourish) pero artesanal, y nadie ha estandarizado **el documento que es datos**.

## 2. La tesis

> El documento no contiene datos; **es** un nodo de datos vivos.

LiveWebDoc eleva la capa de datos a ciudadano de primera clase **del documento**, no de la app:

- **On flight**: la base de datos vive en memoria, se reconstruye al recargar y las consultas son instantáneas.
- **Reactivo**: las vistas se reevalúan automáticamente al cambiar los datos, en lotes y sin estados intermedios.
- **Declarativo**: las vistas se declaran en el marcado; el JavaScript es opcional para lógica avanzada.
- **Verificable**: cada cifra tiene procedencia (fuente, consulta, fecha, transformación).
- **Autocontenido**: un solo archivo `.lwd` se abre en cualquier navegador y es su propia copia de seguridad.

## 3. Las siete innovaciones (capas del sistema)

| Capa | Innovación | Qué define |
|---|---|---|
| Núcleo | **Forma columnar comprimida** | Datos en memoria, serializados en binario columnar (dictionary/delta/RLE por columna) + gzip, con persistencia local |
| Reacción | **Reactividad nativa en el markup** | `<lwd-view>` nativo, push-pull, cero JS para las vistas |
| Linaje | **Procedencia embebida** | De dónde sale cada valor: fuente, consulta, fecha, transformación |
| Gobernanza | **Políticas ejecutables** | Retención, redistribución, anonimización, caducidad |
| Red | **Sincronización y streaming** | CRDT entre documentos y suscripción a fuentes, sin servidor (estampa por campo, fusión conmutativa) |
| Interfaz | **Contrato para agentes/IA** | Schema, vistas y linaje legibles por máquinas |

En el Hito 1 se implementan el **núcleo**, la **reacción**, el **linaje** y el **contrato para agentes** (declarativo). La Ola 2 añade la **gobernanza ejecutable**, la **forma columnar comprimida** (por defecto: los datos no viajan como texto en el HTML) y la **persistencia local**. La Ola 3 añade la **red** (CRDT + streaming + transporte entre máquinas). La Ola 4 cierra el **skill de agentes** y la **indexación por buscadores**. La Ola 5 cierra la **semántica del núcleo reactivo**: operadores, `distinct`, agregados y vistas encadenadas con linaje.

## 4. Casos de uso

1. **Informes interactivos verificables** (ventas, KPIs, trimestrales).
2. **Publicaciones de datos** con filtros y narrativa.
3. **Documentación viva** con ejemplos consultables.
4. **Catálogos y directorios** offline.
5. **Documentos para agentes**: consultables por IA con procedencia y políticas.

## 5. Oleadas

1. **Ola 1 — Núcleo verificable** (este Hito 1): datos + vistas reactivas + linaje + contrato de agente.
2. **Ola 2 — Gobernanza y escala**: políticas ejecutables ✅ + forma columnar comprimida ✅ + persistencia local e intercambio ✅.
3. **Ola 3 — Red**: CRDT local-first ✅ + streaming ✅ + sync entre pestañas ✅ + transporte entre máquinas (bus, HTTP, carpeta) ✅.
4. **Ola 4 — Agentes**: skill de referencia + indexación por buscadores. ✅
5. **Propuesta de estándar (WICG/W3C):** redactada en `docs/proposal.md` con carta de Community Group (`docs/wicg-charter.md`). ✅
6. **Ola 5 — Semántica**: operadores de consulta (`like`, `notIn`, `isNull`, `isNotNull`, `ieq`, `$nor`), `distinct`, agregados `countDistinct`/`median` y vistas encadenadas con linaje. ✅

## 6. Límites deliberados

- **No es una base de datos de servidor** ni compite con SQLite/IndexedDB: es un **documento**.
- **No exige backend, auth ni build step** para abrir un `.lwd`.
- **No ata el estándar a un motor externo ni a una versión** (lección de WebSQL).
- **La persistencia en disco es opcional**: el archivo es la fuente portátil.

## 7. Gobernanza y adopción

Ruta prevista: **WICG (incubación) → prototipo/polyfill → intent to migrate → W3C WG / WHATWG**, con licencias abiertas y implementaciones de referencia. Ver `README.md` y `spec-v0.md`.

## 8. Una frase para recordar

**HTML fueron documentos que se ven. Las SPA son apps que corren en el navegador. LiveWebDoc son documentos que son datos.**
