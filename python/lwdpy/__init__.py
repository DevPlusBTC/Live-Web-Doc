"""LiveWebDoc — implementación de referencia independiente (Python).

Segunda implementación del formato LiveWebDoc (spec-v0.md), escrita solo con la
biblioteca estándar de Python. Sirve para validar que la especificación está
bien definida: si dos implementaciones independientes producen los mismos
resultados sobre las mismas consultas, la spec no es ambigua.

El motor replica la semántica de ``src/core.js`` y ``src/codec.js``::

    from lwdpy import Document
    from lwdpy.parser import load_file

    doc = Document(load_file("informe.lwd"))
    filas = doc.query("ventas", {"where": {"monto": {">=": 100}}, "limit": 10})
    vista = doc.view("por_region")

Módulos:
    codec   — decodificador columnar v2 (``LWD2C``)
    engine  — consultas, vistas, agregados, gobernanza, exportación
    parser  — lectura del documento ``.lwd`` (HTML autocontenido)
    cli     — interfaz de línea de comandos y modo por lotes
"""

from .engine import (
    FORMAT,
    VERSION,
    Document,
    PolicyError,
    VistaError,
    match_where,
    aggregate_fn,
    json_ready,
    stable_stringify,
)
from .parser import load_file, parse_html

__all__ = [
    "FORMAT",
    "VERSION",
    "Document",
    "PolicyError",
    "VistaError",
    "match_where",
    "aggregate_fn",
    "json_ready",
    "stable_stringify",
    "load_file",
    "parse_html",
]

__version__ = "0.2.10"
