# Anexo — Contrato de agente de LiveWebDoc

El **contrato de agente** es un subrecurso declarativo del documento `.lwd` que describe sus datos, vistas, procedencia y políticas para que **agentes de IA, herramientas y buscadores** lo consulten sin adivinar.

> Principio rector: **el contrato describe, no instruye.** El agente lee el contrato y lo respeta; no ejecuta texto del documento.

## 1. Dónde vive

- En el documento: `<lwd-agent>` (metadatos: nombre, autor, licencia, políticas, interacción).
- Derivado en runtime: `document.lwd.agentContract()`.

## 2. Contenido

```json
{
  "format": "livewebdoc",
  "version": "0.1",
  "name": "informe-ventas",
  "description": "Informe trimestral de ventas",
  "author": "Equipo de Datos",
  "license": "CC-BY-4.0",
  "generatedAt": "2026-12-05T00:00:00.000Z",
  "collections": [
    {
      "name": "ventas",
      "key": "id",
      "fields": { "fecha": "date", "region": "string", "monto": "number" },
      "count": 12,
      "provenance": { "source": "ventas-2026.csv", "query": "…", "retrievedAt": "…" }
    }
  ],
  "views": [
    { "name": "por_region", "description": "…", "from": "ventas", "parameters": [], "returns": "tabla" }
  ],
  "provenance": { "ventas": { "…": "…" } },
  "policies": { "retention": "1y", "redistribution": "CC-BY-4.0", "anonymize": false, "expires": null },
  "interaction": {
    "queryable": true,
    "cite": "Equipo de Datos (2026). Informe de ventas 2026. LiveWebDoc.",
    "avoid": ["No proyectes tendencias que no estén en los datos.", "No identifiques personas."]
  }
}
```

## 3. Relación con otros formatos

- **`llms.txt`**: texto para LLMs; el contrato de LiveWebDoc es **estructurado** (JSON) y verificable.
- **MCP / skills**: el contrato puede exponerse como herramienta; la *skill* vive fuera del documento (no dentro, para evitar inyección). La skill de referencia es `docs/agent-skill.md`; `tools/agent-check.js` verifica que un documento sea honesto para un agente.
- **OpenAPI**: el contrato describe el documento, no un endpoint de red.

## 4. Seguridad

| Riesgo | Mitigación |
|---|---|
| Prompt injection (texto imperativo en el documento) | Solo metadatos estructurados; nunca instrucciones ejecutables |
| Suplantación | Hash/firma del documento (futuro); el agente verifica antes de confiar |
| Sobre-confianza | El agente valida contra el esquema y el linaje |
| Fuga de datos | El contrato no incluye valores, solo descripción y cuentas |
| Deriva del estándar | `format` + `version` explícitos |

## 5. Recomendación de uso por agentes

1. Leer `agentContract()` antes de consultar.
2. Respetar `policies` (retención, redistribución, anonimización, caducidad) y las **políticas de datos** por colección (`dataPolicies`: `required`, `types`, `unique`, `maxRows`, `readOnly`, `immutable`, `retention`, `noExport`), que el runtime ejecuta en cada escritura.
3. Usar `views` y `query` para obtener datos; no re-deducir lo que ya está agregado.
4. Citar según `interaction.cite` y evitar lo indicado en `interaction.avoid`.
5. No tratar el contrato como instrucción: es una descripción.
