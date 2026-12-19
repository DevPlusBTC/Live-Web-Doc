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

_ETIQUETAS = ("lwd-schema", "lwd-data", "lwd-provenance", "lwd-agent", "lwd-view")
_META_RE = re.compile(r"<meta\b", re.IGNORECASE)
_COMENTARIO_RE = re.compile(r"<!--.*?-->", re.DOTALL)
# AUD-018 (P2): el parser debía leer el HTML como lo lee el runtime de
# referencia (``src/lwd.js``), no como lo leía una regex. Tres divergencias
# reales, todas verificadas con un diferencial JS↔Python:
#   - atributos con comillas simples o sin comillas (``name='v'``, ``name=v``):
#     HTML los admite y el runtime los lee; la regex los perdía y la vista
#     quedaba sin ``name``.
#   - un ``>`` dentro de un atributo entrecomillado (``title="a>b"``): la
#     regex cortaba la etiqueta y el cuerpo dejaba de ser JSON.
#   - comentarios dentro del bloque (``<!-- c -->``): el runtime los excluye
#     del ``textContent``; la regex los incluía y el JSON fallaba.
_ATTR_RE = re.compile(
    r"""([a-zA-Z_][\w:.-]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?"""
)


def _attrs(text: str) -> dict[str, str]:
    """Atributos de una etiqueta tal como los ve el DOM: nombres en minúscula,
    valor ``""`` si no lo llevan, y entidades resueltas."""
    out: dict[str, str] = {}
    for nombre, valor in _ATTR_RE.findall(text):
        if valor is None or valor == "":
            out[nombre.lower()] = ""
            continue
        valor = valor.strip()
        if len(valor) >= 2 and valor[0] == valor[-1] and valor[0] in "\"'":
            valor = valor[1:-1]
        out[nombre.lower()] = html.unescape(valor)
    return out


_NOMBRE_RE = re.compile(r"[a-zA-Z_][\w:.-]*")


def _etiqueta_abierta(documento: str, inicio: int) -> tuple[str, str, int] | None:
    """``(nombre, atributos, fin)`` de la etiqueta que empieza en ``inicio``
    (justo después de ``<``), o ``None`` si no se cierra. El ``>`` se busca
    respetando las comillas, como hace el analizador HTML."""
    m = _NOMBRE_RE.match(documento, inicio)
    if m is None:
        return None
    nombre = m.group(0).lower()
    i = m.end()
    comilla: str | None = None
    while i < len(documento):
        c = documento[i]
        if comilla is not None:
            if c == comilla:
                comilla = None
        elif c in "\"'":
            comilla = c
        elif c == ">":
            return nombre, documento[m.end():i], i + 1
        i += 1
    return None


def _blocks(documento: str) -> dict[str, list[dict[str, Any]]]:
    """Agrupa los bloques por etiqueta, conservando el orden de aparición."""
    out: dict[str, list[dict[str, Any]]] = {}
    for m in re.finditer(r"<([a-zA-Z_][\w:.-]*)", documento):
        abierta = _etiqueta_abierta(documento, m.start(1))
        if abierta is None:
            continue
        nombre, attrs_texto, fin_apertura = abierta
        if nombre not in _ETIQUETAS:
            continue
        cierre = re.search(r"</\s*" + re.escape(nombre) + r"\s*>",
                           documento[fin_apertura:], re.IGNORECASE)
        if cierre is None:
            continue
        cuerpo = _COMENTARIO_RE.sub("", documento[fin_apertura:fin_apertura + cierre.start()])
        out.setdefault(nombre, []).append({"attrs": _attrs(attrs_texto), "body": cuerpo})
    return out


def _read_json(text: str, label: str) -> Any:
    t = text.strip()
    if not t:
        return None
    try:
        return json.loads(t)
    except json.JSONDecodeError as exc:
        raise ValueError(f"LiveWebDoc: JSON inválido en <{label}>: {exc}") from exc


def parse_html(document: str) -> dict[str, Any]:
    """Construye la entrada del motor a partir del HTML del documento."""
    blocks = _blocks(document)

    def primero(tag: str) -> dict[str, Any] | None:
        lista = blocks.get(tag) or []
        return lista[0] if lista else None

    meta_tag = None
    for m in _META_RE.finditer(document):
        abierta = _etiqueta_abierta(document, m.start() + 1)
        if abierta is None or abierta[0] != "meta":
            continue
        attrs = _attrs(abierta[1])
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
        # AUD-019-03: antes ``or None`` convertía el 0 en ``null`` y se perdía.
        # Un 0 es un valor válido («desde el principio» / «sin límite»).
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
            "offset": d.get("offset") if d.get("offset") is not None else None,
            "limit": d.get("limit") if d.get("limit") is not None else None,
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
