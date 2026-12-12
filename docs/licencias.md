# Licencias

LiveWebDoc separa tres capas, cada una con su licencia.

| Capa | Licencia | Qué cubre |
|---|---|---|
| **Código** (runtime, herramientas, demos, implementación Python) | **MIT** | `src/`, `tools/`, `python/`, `examples/`, `tests/`, `wpt/` (salvo `wpt/upstream/`, abajo) |
| **Documentación** | **CC-BY 4.0** | `README.md`, `docs/`, `vision.md`, `spec-v0.md`, `CHANGELOG.md` |
| **Especificación** | **W3C Software and Document Notice and License** | la spec cuando se entregue a W3C/WICG |
| **Datos** | la de cada fuente | los datos embebidos conservan su licencia original |

## Código: MIT

```text
MIT License
Copyright (c) 2026 LiveWebDoc contributors
```

Puedes usar, copiar, modificar, fusionar, publicar, distribuir, sublicenciar y
vender copias del software, con la única obligación de conservar el aviso de
copyright y la licencia. Sin garantía de ningún tipo.

## Documentación: CC-BY 4.0

Reconocimiento: debes citar la fuente y señalar si hiciste cambios. Puedes
reutilizar y adaptar la documentación libremente con esa atribución.

## Especificación: W3C

Cuando la spec se entregue formalmente a un grupo de W3C/WICG, se publicará bajo
la *W3C Software and Document Notice and License*, que es la que usan las
recomendaciones de W3C.

## Datos de terceros

El formato no cambia la licencia de los datos. El caso real
(`examples/sismos.lwd`) embebe el catálogo del CSN bajo **CC-BY-4.0** con DOI
`10.5281/zenodo.13146436`, y la colección viva cita al CSN
(`sismologia.cl`). Si publicas un `.lwd` con datos de otros, conserva su licencia
y su atribución en `<lwd-provenance>`.

## Harness de WPT: BSD-3-Clause (no versionado)

El harness `resources/testharness.js` del repositorio
[`w3c/web-platform-tests`](https://github.com/web-platform-tests/wpt) no es
código de LiveWebDoc y **no se incluye en el repositorio ni en el paquete npm**:
es BSD-3-Clause, así que se descarga bajo demanda en la CI y se verifica por
huella SHA-256 (`tools/wpt-harness.js`, `wpt/upstream/` está en `.gitignore`).

Como no se versiona, no hace falta gestionar su aviso de copyright dentro del
repositorio; basta con que la CI lo descargue del origen oficial y compruebe que
la huella coincide. Si WPT publica una versión nueva, la CI falla de forma
explícita.

El resto de `wpt/` — los `*.window.js`, los runners, el shim local
(`local-harness/`), el corpus diferencial y la aserción auxiliar — es MIT y sí es
contribución propia.

## Contribuir

Al contribuir aceptas que tu contribución se publique bajo las licencias
correspondientes (MIT para el código, CC-BY para la documentación).
