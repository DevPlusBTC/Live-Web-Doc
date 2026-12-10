# Borrador de carta — WICG Community Group

> Sometido a WICG: https://wicg.io/ · Este documento es un **borrador** para
> discusión. Los nombres y repositorios son provisionales.

## Nombre provisional

**Living Data Documents (LWD) Community Group** (formato: LiveWebDoc, `.lwd`).

## Misión

Incubar un formato de documento abierto para **documentos de datos vivos**:
documentos autocontenidos que llevan los datos dentro, los mantienen reactivos
en el cliente y declaran procedencia, gobernanza y un contrato para agentes,
**sin backend y sin datos incrustados en el HTML**.

## Alcance

**Dentro:**

- El formato de documento `.lwd` y sus bloques declarativos.
- La semántica del modelo de datos (consultas, agregados, vistas, linaje).
- El formato de empaquetado (binario columnar comprimido).
- Gobernanza ejecutable, CRDT local-first, streaming y transporte (módulos
  opcionales).
- Contrato para agentes e indexación por buscadores.
- Pruebas de conformidad.

**Fuera:**

- Servidores, auth ni API de red obligatorias.
- Implementación nativa en motores (la referencia es JS en el cliente).
- Bases de datos de servidor.
- Visualización/gráficos (lo aporta el HTML/CSS del documento).

## Entregables

1. `spec-v0.md` — especificación del formato y la semántica.
2. `web-platform-tests` — suite de conformidad (`wpt/`, 99 pruebas en
   Chromium 159, Firefox 159 y WebKit 2.48), con harness local para ejecutarla
   sin infraestructura de WPT.
3. Implementación de referencia (`src/`, `tools/`) con licencia MIT.
4. Segunda implementación independiente (`python/lwdpy`, Python solo estándar)
   con harness de diferenciación (`tools/cross-check.js`): **1096 operaciones,
   0 diferencias**.
5. Documentos de ejemplos (`examples/`).

## Gobernanza

- **Decisiones:** consenso de los participantes; si no hay consenso, mayoría de
  los mantenedores con razones escritas.
- **Mantenedores:** dos o más, de distintas organizaciones si es posible.
- **Contribuciones:** pull requests públicas; licencias compatibles.
- **Versionado:** `spec-v*.md` y etiquetas; cambios incompatibles sólo en una
  nueva versión.

## Licencias

- Especificación: **W3C Software and Document License**.
- Implementación: **MIT** o **Apache-2.0**.
- Documentación y demos: **CC-BY 4.0**.

## Comunicación y reuniones

- Repositorio público con issues y un `spec-v0.md` viviente.
- Lista del grupo y reuniones síncronas abiertas (las grabaciones, si las
  hubiera, se publican).

## Cómo unirse

Participar en el repo, abrir un issue con una propuesta o asistir a una reunión.
No se exige pertenencia a W3C para contribuir al Community Group.

## Criterios de salida (a Working Group)

1. Dos implementaciones independientes del núcleo. ✅ (`src/` y `python/lwdpy`,
   1096 operaciones diferenciadas, 0 diferencias).
2. Suite de conformidad que ambas superen. ✅ (`wpt/`, 99 pruebas, 0 fallos en
   Chromium, Firefox y WebKit; los vectores del códec son fijas doradas
   portables, y `python/lwdpy` queda cubierta por la diferenciación).
3. Al menos un caso de uso real publicado. ⏳
4. Carta de Working Group con alcance acotado al subconjunto obligatorio. ✅
   (`docs/wg-charter.md`, acotada al núcleo de `spec-v0.md` §2.1).
