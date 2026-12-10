"""Interfaz de línea de comandos de ``lwdpy`` y modo por lotes.

Uso interactivo::

    python -m lwdpy informe.lwd info
    python -m lwdpy informe.lwd query ventas --where '{"monto":{">=":100}}'
    python -m lwdpy informe.lwd view por_region
    python -m lwdpy informe.lwd contract

Modo por lotes (lo usa ``tools/cross-check.js`` para diferenciar contra la
implementación de referencia)::

    python -m lwdpy --batch < operaciones.json
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any

from .engine import Document, PolicyError, VistaError, json_ready
from .parser import load_file


def _emit(val: Any) -> None:
    print(json.dumps(json_ready(val), ensure_ascii=False))


def _cargar(ruta: str) -> Document:
    return Document(load_file(ruta))


def run_batch(doc_path: str, ops: list[dict[str, Any]]) -> dict[str, Any]:
    """Ejecuta una lista de operaciones sobre un documento y devuelve resultados."""
    doc = _cargar(doc_path)
    results = []
    for op in ops:
        oid = op.get("id")
        try:
            kind = op.get("kind")
            if kind == "query":
                value = doc.query(op.get("collection"), op.get("options") or {})
            elif kind == "query-object":
                value = doc.query(op.get("definition") or {})
            elif kind == "view":
                value = doc.view(op["name"])
            elif kind == "views":
                value = doc.view_names()
            elif kind == "contract":
                value = doc.agent_contract()
            elif kind == "capabilities":
                value = doc.capabilities()
            elif kind == "validate":
                value = doc.validate(op["collection"])
            elif kind == "check-row":
                value = doc.check_row(op["collection"], op.get("row") or {})
            elif kind == "policy":
                value = doc.policy_for(op["collection"])
            elif kind == "csv":
                value = doc.to_csv(op["collection"])
            elif kind == "export":
                value = doc.export()
            elif kind == "provenance":
                value = doc.provenance_for(op["collection"])
            elif kind == "view-provenance":
                value = doc.view_provenance(op["name"])
            else:
                raise VistaError(f"Operación desconocida: {kind}")
            results.append({"id": oid, "ok": True, "value": json_ready(value)})
        except Exception as exc:  # la diferenciación necesita ver el error, no morir
            results.append({"id": oid, "ok": False, "error": f"{type(exc).__name__}: {exc}"})
    return {"results": results}


def _op_query(args: argparse.Namespace) -> None:
    doc = _cargar(args.documento)
    options = {}
    if args.where:
        options["where"] = json.loads(args.where)
    if args.select:
        options["select"] = json.loads(args.select)
    if args.order:
        options["orderBy"] = json.loads(args.order)
    if args.offset is not None:
        options["offset"] = args.offset
    if args.limit is not None:
        options["limit"] = args.limit
    if args.distinct:
        options["distinct"] = True
    _emit(doc.query(args.coleccion, options))


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)

    if argv and argv[0] == "--batch":
        payload = json.load(sys.stdin)
        out = run_batch(payload["document"], payload.get("operations") or [])
        print(json.dumps(out, ensure_ascii=False))
        return 0

    p = argparse.ArgumentParser(prog="lwdpy", description="LiveWebDoc en Python")
    sub = p.add_subparsers(dest="comando", required=True)

    def añade(name: str, help_text: str) -> argparse.ArgumentParser:
        s = sub.add_parser(name, help=help_text)
        s.add_argument("documento")
        return s

    s = añade("info", "metadatos y capacidades")
    s.add_argument("--colecciones", action="store_true")

    s = añade("query", "consulta una colección")
    s.add_argument("coleccion")
    s.add_argument("--where")
    s.add_argument("--select")
    s.add_argument("--order")
    s.add_argument("--offset", type=int)
    s.add_argument("--limit", type=int)
    s.add_argument("--distinct", action="store_true")

    s = añade("view", "evalúa una vista declarada")
    s.add_argument("nombre")

    sub.add_parser("views", help="lista de vistas").add_argument("documento")
    sub.add_parser("contract", help="contrato de agente").add_argument("documento")
    sub.add_parser("capabilities", help="capacidades del runtime").add_argument("documento")

    s = añade("validate", "valida la gobernanza de una colección")
    s.add_argument("coleccion")

    s = añade("csv", "exporta una colección a CSV")
    s.add_argument("coleccion")

    sub.add_parser("export", help="exporta el estado del documento").add_argument("documento")

    args = p.parse_args(argv)
    doc = _cargar(args.documento)

    if args.comando == "info":
        _emit({"version": doc.version, "capabilities": doc.capabilities(),
               "collections": list(doc.data.keys())})
    elif args.comando == "query":
        _op_query(args)
    elif args.comando == "view":
        _emit(doc.view(args.nombre))
    elif args.comando == "views":
        _emit(doc.view_names())
    elif args.comando == "contract":
        _emit(doc.agent_contract())
    elif args.comando == "capabilities":
        _emit(doc.capabilities())
    elif args.comando == "validate":
        _emit(doc.validate(args.coleccion))
    elif args.comando == "csv":
        print(doc.to_csv(args.coleccion))
    elif args.comando == "export":
        _emit(doc.export())
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
