# lwdpy — segunda implementación de LiveWebDoc (Python)

Implementación **independiente** del formato [LiveWebDoc](https://livewebdoc.example)
(`spec-v0.md` en la raíz del repositorio), escrita **solo con la biblioteca
estándar de Python 3.9+**. Existe para una sola razón: demostrar que la
especificación está bien definida.

Si dos implementaciones escritas por separado (JavaScript y Python) producen
los mismos resultados sobre el mismo lote de operaciones, la spec no es
ambigua. Eso es lo que verifica `tools/cross-check.js`:

```
node tools/cross-check.js
# … 876 operaciones diferenciadas, 0 diferencias
```

## Qué cubre

| Módulo | Contenido |
|---|---|
| `lwdpy/codec.py` | Decodificador columnar v2 (`LWD2C`): `plain`, `dict`, `delta`, `rle`, columnas `json`, mapa de nulos, gzip+base64 y la alternativa `format="json"` |
| `lwdpy/engine.py` | Consultas, operadores (`§4.1`), agregados (`§4.2`), vistas encadenadas con linaje (`§5`–`§7`), gobernanza ejecutable (`§10`), exportación (`export`, `serialize`, `to_csv`) |
| `lwdpy/parser.py` | Lectura del `.lwd` (HTML autocontenido): `<lwd-schema>`, `<lwd-data>`, `<lwd-provenance>`, `<lwd-agent>`, `<lwd-view>` |
| `lwdpy/cli.py` | CLI y modo por lotes (`--batch`) para la diferenciación |

**Declarado en `capabilities()`:** `schema`, `data`, `view`, `query`,
`provenance`, `governance`, `codec`. No implementa los módulos **opcionales**
del `§2.1` (CRDT, streaming, transporte entre máquinas, persistencia,
JSON-LD), que la spec permite omitir.

## Uso

```bash
cd python
python3 -m lwdpy query ../examples/informe.lwd ventas --where '{"monto":{">=":100}}' --limit 5
python3 -m lwdpy view ../examples/informe.lwd por_region
python3 -m lwdpy contract ../examples/informe.lwd
python3 -m lwdpy validate ../examples/gobernanza.lwd saldo
```

Como biblioteca:

```python
import sys; sys.path.insert(0, "python")
from lwdpy import Document
from lwdpy.parser import load_file

doc = Document(load_file("examples/informe.lwd"))
print(doc.query("ventas", {"where": {"region": "Norte"}, "orderBy": ["monto"]}))
print(doc.view("por_region"))
```

Instalable:

```bash
pip install ./python
lwdpy query examples/informe.lwd ventas --limit 3
```

## Tests

```bash
cd python && python3 -m unittest discover -s tests
```

La suite propia (22 casos) verifica valores concretos: operadores, agregados
(`median` par/impar, `countDistinct` con `null`), `distinct` tras proyección,
orden con nulos al final, vistas encadenadas y ciclo, gobernanza
(`required`/`type`/`unique`/`maxRows`/`readOnly`/`immutable`/`noExport`),
rechazo de versión mayor y el códec sobre el documento sintético
(`tests/fixtures/sintetico.lwd`), que cubre RLE de booleanos, columnas JSON,
nulos y payload legible.

## Divergencias conocidas y declaradas

- `countDistinct` distingue objetos **por identidad**, igual que el `Set` de
  JavaScript; dos arrays estructuralmente iguales cuentan como dos. La spec no
  define el caso, así que se documenta aquí.
- La comparación de cadenas sigue el orden de **unidades de código UTF-16** de
  JavaScript; para caracteres fuera del plano básico el orden puede diferir de
  una comparación por puntos de código.
- Los campos `generatedAt`/`computedAt` son sellos de tiempo y no se comparan
  en la diferenciación.

## Licencia

MIT (igual que la implementación de referencia).
