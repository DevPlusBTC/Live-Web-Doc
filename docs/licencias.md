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

## Harness de WPT: BSD-3-Clause

`wpt/upstream/testharness.js` no es código de LiveWebDoc: es el archivo
`resources/testharness.js` del repositorio
[`w3c/web-platform-tests`](https://github.com/web-platform-tests/wpt),
descargado tal cual para ejecutar la suite con el harness real. Se distribuye
bajo su licencia original, **BSD-3-Clause**, con el aviso de copyright de W3C.
`wpt/upstream/testharnessreport.js` es el *stub* de integración del vendor.

El resto de `wpt/` (los `*.window.js`, el runner y el shim local) es MIT y sí es
contribución propia.

## Contribuir

Al contribuir aceptas que tu contribución se publique bajo las licencias
correspondientes (MIT para el código, CC-BY para la documentación).
