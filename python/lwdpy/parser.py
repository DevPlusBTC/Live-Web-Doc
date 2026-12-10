"""Parser de documentos ``.lwd`` (HTML autocontenido) a la forma de entrada.

Extrae ``<lwd-schema>``, ``<lwd-data>``, ``<lwd-provenance>``, ``<lwd-agent>`` y
``<lwd-view>`` tal como los lee el runtime de referencia (``src/lwd.js``), y
decodifica el payload columnar. Sin dependencias: usa ``html.parser``/regex de
la biblioteca estándar.
"""

from __future__ import annotations

import html
import json
import re
from typing import Any

from . import codec

_BLOCK_RE = re.compile(
    r"<(?P<tag>lwd-schema|lwd-data|lwd-provenance|lwd-agent|lwd-view)(?P<attrs>[^>]*)>"
    r"(?P<body>.*?)</(?P=tag)>",
    re.DOTALL,
)
_META_RE = re.compile(r"<meta\b[^>]*>", re.IGNORECASE)
_ATTR_RE = re.compile(r"([a-zA-Z_][\w:-]*)\s*=\s*\"([^\"]*)\"")


def _attrs(text: str) -> dict[str, str]:
    return {k: html.unescape(v) for k, v in _ATTR_RE.findall(text)}


def _read_json(text: str, label: str) -> Any:
    t = text.strip()
    if not t:
        return None
    try:
        return json.loads(t)
    except json.JSONDecodeError as exc:
        raise ValueError(f"LiveWebDoc: JSON inválido en <{label}>: {exc}") from exc


def _blocks(document: str) -> dict[str, list[dict[str, Any]]]:
    """Agrupa los bloques por etiqueta, conservando el orden de aparición."""
    out: dict[str, list[dict[str, Any]]] = {}
    for m in _BLOCK_RE.finditer(document):
        out.setdefault(m.group("tag"), []).append({
            "attrs": _attrs(m.group("attrs") or ""),
            "body": m.group("body"),
        })
    return out


def parse_html(document: str) -> dict[str, Any]:
    """Construye la entrada del motor a partir del HTML del documento."""
    blocks = _blocks(document)

    def primero(tag: str) -> dict[str, Any] | None:
        lista = blocks.get(tag) or []
        return lista[0] if lista else None

    meta_tag = None
    for m in _META_RE.finditer(document):
        attrs = _attrs(m.group(0))
        if attrs.get("name", "").lower() == "livewebdoc":
            meta_tag = attrs
            break
    version = (meta_tag or {}).get("content")

    schema_block = primero("lwd-schema")
    schema = _read_json(schema_block["body"], "lwd-schema") if schema_block else None
    schema = schema if schema is not None else {"collections": {}}

    prov_block = primero("lwd-provenance")
    provenance = _read_json(prov_block["body"], "lwd-provenance") if prov_block else None
    provenance = provenance if provenance is not None else {}

    data_block = primero("lwd-data")
    data_format = (data_block["attrs"].get("format") if data_block else "json") or "json"
    data_encoding = data_block["attrs"].get("encoding") if data_block else None
    if data_format == "columnar":
        if data_block is None:
            raise ValueError('LiveWebDoc: falta <lwd-data format="columnar">.')
        data = codec.decode_payload(data_block["body"], data_encoding)
    else:
        data = _read_json(data_block["body"], "lwd-data") if data_block else None
        data = data if data is not None else {}

    agent_block = primero("lwd-agent")
    agent = _read_json(agent_block["body"], "lwd-agent") if agent_block else None
    agent = agent if agent is not None else {}

    meta = {
        "name": agent.get("name"),
        "description": agent.get("description"),
        "author": agent.get("author"),
        "license": agent.get("license"),
        "policies": agent.get("policies") or {},
        "interaction": agent.get("interaction"),
        "dataFormat": data_format,
        "dataEncoding": data_encoding,
        "agent": agent,
    }

    views = []
    for i, vb in enumerate(blocks.get("lwd-view") or []):
        d = _read_json(vb["body"], "lwd-view") or {}
        attrs = vb["attrs"]
        name = attrs.get("name") or d.get("name")
        if not name:
            raise ValueError("LiveWebDoc: <lwd-view> sin 'name'.")
        # Se replica la forma del runtime de referencia: los valores falsos se
        # normalizan a ``null`` (``offset: 0`` y ``limit: 0`` se pierden aquí).
        views.append({
            "name": name,
            "description": attrs.get("description") or d.get("description") or "",
            "from": d.get("from") or None,
            "fromView": d.get("fromView") or None,
            "sources": d.get("sources") or None,
            "select": d.get("select") or None,
            "where": d.get("where") or None,
            "groupBy": d.get("groupBy") or None,
            "orderBy": d.get("orderBy") or None,
            "offset": d.get("offset") or None,
            "limit": d.get("limit") or None,
            "parameters": d.get("parameters") or [],
            "returns": d.get("returns") or None,
            "target": attrs.get("target") or d.get("target") or None,
            "render": attrs.get("render") or d.get("render") or "table",
            "label": attrs.get("label") or d.get("label") or None,
        })

    return {
        "version": version,
        "schema": schema,
        "data": data,
        "provenance": provenance,
        "meta": meta,
        "views": views,
        "dataFormat": data_format,
        "dataEncoding": data_encoding,
    }


def load_file(path: str) -> dict[str, Any]:
    with open(path, "r", encoding="utf-8") as fh:
        return parse_html(fh.read())
