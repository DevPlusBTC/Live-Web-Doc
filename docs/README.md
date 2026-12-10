# Documentación de LiveWebDoc

Índice de la documentación **para personas que usan, publican o implementan**
LiveWebDoc. Lo interno (auditoría, notas de implementación) está separado al
final.

## Por dónde empezar

| Quiero… | Ve a |
|---|---|
| Entender qué es y por qué existe | [`vision.md`](../vision.md) |
| Usarlo ya (abrir un `.lwd`) | [`README.md`](../README.md) · [Guía de despliegue](guia-despliegue.md) |
| Publicar mi propio documento | [Publicar un documento](publicar-un-documento.md) |
| Consultar datos desde JS | [Referencia de la API](api.md) |
| Entender el archivo por dentro | [Formato `.lwd`](formato-lwd.md) |
| Comparar con otras formas de publicar | [Adopción y migración](adopcion.md) |
| Ver la spec formal | [`spec-v0.md`](../spec-v0.md) |
| Ver un caso real con datos reales | [Caso real: sismicidad de Chile](caso-sismos.md) |
| Estandarizarlo | [Propuesta](proposal.md) · [Carta WG](wg-charter.md) · [Carta CG](wicg-charter.md) |
| Saber licencias | [Licencias](licencias.md) |
| Saber dónde vamos | [Estado y hoja de ruta](estado-y-hoja-de-ruta.md) |
| Resolver una duda concreta | [Preguntas frecuentes](preguntas-frecuentes.md) |

## Documentación por público

**Que consumen el documento** (lo abren en un navegador):
[`README.md`](../README.md), [Guía de despliegue](guia-despliegue.md),
[Formato `.lwd`](formato-lwd.md), [Preguntas frecuentes](preguntas-frecuentes.md).

**Que publican documentos**:
[Publicar un documento](publicar-un-documento.md), [Referencia de la API](api.md),
[Caso real](caso-sismos.md), [Adopción y migración](adopcion.md).

**Que lo implementan o lo estandarizan**:
[`spec-v0.md`](../spec-v0.md), [Formato `.lwd`](formato-lwd.md),
[Propuesta](proposal.md), [Carta WG](wg-charter.md).

**Que escriben agentes que lo consumen**:
[`agent-contract.md`](agent-contract.md), [`agent-skill.md`](agent-skill.md).

## Documentación interna (no forma parte de la entrega)

Estos documentos describen el proceso y no están pensados para un lector
externo; se mantienen en el repositorio por trazabilidad:

- [`audit.md`](audit.md) — informe de la auditoría adversarial y recetas de
  arranque de Firefox/WebKit en el sandbox.
- [`threat-model.md`](threat-model.md) — modelo de amenaza.

El resto de documentos de este directorio son parte de la entrega.
