"""Motor semántico de LiveWebDoc (segunda implementación, Python).

Replica la semántica normativa de spec-v0.md §3–§10: modelo de datos,
consultas (operadores y agregados), vistas encadenadas con linaje,
gobernanza ejecutable y exportación. Es la contraparte independiente de
``src/core.js``; ``tools/cross-check.js`` verifica que ambas producen lo mismo.

Sólo usa la biblioteca estándar de Python.
"""

from __future__ import annotations

import json
import math
import re
from datetime import datetime, timezone
from functools import cmp_to_key
from typing import Any

FORMAT = "livewebdoc"
VERSION = "0.2"

# Sentinela para «campo ausente» (``undefined`` en JavaScript), distinto de
# ``None`` (``null``). Hace falta porque la igualdad estricta y el linaje los
# tratan de forma diferente.
class _Missing:
    __slots__ = ()

    def __repr__(self) -> str:  # pragma: no cover - depuración
        return "MISSING"


MISSING = _Missing()


class PolicyError(Exception):
    def __init__(self, code: str, collection: str, detail: str) -> None:
        super().__init__(f"LiveWebDoc · política [{code}] en '{collection}': {detail}")
        self.name = "PolicyError"
        self.code = code
        self.collection = collection
        self.detail = detail


class VistaError(Exception):
    pass


# --------------------------------------------------------------------------
# Utilidades de equivalencia con JavaScript
# --------------------------------------------------------------------------

def _is_plain(v: Any) -> bool:
    return v is not None and isinstance(v, dict)


def _js_num_str(v: Any) -> str:
    """Formatea un número como lo haría ``JSON.stringify`` de JavaScript."""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float):
        if v.is_integer() and abs(v) < 1e21:
            return str(int(v))
        s = repr(v)
        if "e" in s:
            mant, exp = s.split("e")
            sign = "+" if exp.startswith("+") else "-"
            digits = exp.lstrip("+-").lstrip("0") or "0"
            s = f"{mant}e{sign}{digits}"
        return s
    return json.dumps(v)


def _utf16_key(s: str) -> bytes:
    """Clave de ordenación por unidades de código UTF-16, como JavaScript.

    `sorted()` de Python compara por puntos de código y ``Array#sort()`` de
    JavaScript por unidades de UTF-16; ambos órdenes sólo difieren cuando
    entran caracteres fuera del plano básico (emoji), así que para que las dos
    implementaciones generen la misma firma canónica hay que ordenar igual.
    """
    return s.encode("utf-16-be", "surrogatepass")


def stable_stringify(v: Any) -> str:
    """Equivalente a ``stableStringify`` de la referencia (claves ordenadas)."""
    if isinstance(v, list):
        return "[" + ",".join(stable_stringify(x) for x in v) + "]"
    if isinstance(v, dict):
        return "{" + ",".join(
            # `ensure_ascii=False`: JSON.stringify de JavaScript no escapa los
            # caracteres no ASCII, y `json.dumps` sí lo haría por defecto, lo
            # que hacía que las dos implementaciones firmaran distinto.
            json.dumps(k, ensure_ascii=False) + ":" + stable_stringify(v[k])
            for k in sorted(v.keys(), key=_utf16_key)
        ) + "}"
    if v is MISSING:
        return "undefined"
    return _js_num_str(v)


def js_strict_eq(a: Any, b: Any) -> bool:
    """``===`` de JavaScript: sin coerción de tipos."""
    if a is MISSING or b is MISSING:
        return a is b
    if a is None or b is None:
        return a is b
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if isinstance(a, str) and isinstance(b, str):
        return a == b
    if isinstance(a, list) and isinstance(b, list):
        return a is b  # en JS la igualdad de arrays es por referencia
    if isinstance(a, dict) and isinstance(b, dict):
        return a is b
    return False


def _js_truthy(v: Any) -> bool:
    if v is MISSING or v is None:
        return False
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return v != 0 and not (isinstance(v, float) and math.isnan(v))
    if isinstance(v, str):
        return len(v) > 0
    return True


def _to_number(v: Any) -> float | None:
    """Coerción a número de los operadores relacionales; ``None`` es NaN."""
    if v is MISSING:
        return None
    if v is None:
        return 0.0
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        s = v.strip()
        if s == "":
            return 0.0
        try:
            return float(s)
        except ValueError:
            return None
    return None


def _cmp_str_units(a: str, b: str) -> int:
    """Compara por unidades de código UTF-16, como JavaScript."""
    ab = a.encode("utf-16-be")
    bb = b.encode("utf-16-be")
    return (ab > bb) - (ab < bb)


def js_rel(a: Any, b: Any, op: str) -> bool:
    """Operadores ``>``, ``>=``, ``<``, ``<=`` con la semántica de JavaScript."""
    if isinstance(a, str) and isinstance(b, str):
        c = _cmp_str_units(a, b)
        return {"<": c < 0, "<=": c <= 0, ">": c > 0, ">=": c >= 0}[op]
    na, nb = _to_number(a), _to_number(b)
    if na is None or nb is None:
        return False
    return {"<": na < nb, "<=": na <= nb, ">": na > nb, ">=": na >= nb}[op]


def js_gt(a: Any, b: Any) -> bool:
    return js_rel(a, b, ">")


def json_ready(v: Any) -> Any:
    """Normaliza una salida para compararla con ``JSON.stringify`` de JS."""
    if v is MISSING:
        return None
    if isinstance(v, list):
        return [json_ready(x) for x in v]
    if isinstance(v, dict):
        return {k: json_ready(x) for k, x in v.items() if x is not MISSING}
    if isinstance(v, float) and v.is_integer() and abs(v) < 1e21:
        return int(v)
    return v


def _js_str(v: Any) -> str:
    """Coerción a cadena de JavaScript (para ``contains``/``startsWith``)."""
    if v is MISSING or v is None:
        return "null" if v is None else "undefined"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return _js_num_str(v)
    if isinstance(v, str):
        return v
    return _dumps(v)


def like_to_regex(pattern: Any) -> re.Pattern[str]:
    """``like`` de SQL: ``%`` → cualquier secuencia, ``_`` → un carácter.

    El resto de metacaracteres son literales: el patrón nunca se evalúa como
    expresión regular (spec §4.1).
    """
    src = pattern if isinstance(pattern, str) else _js_str(pattern)
    out = []
    for ch in src:
        if ch == "%":
            out.append(".*")
        elif ch == "_":
            out.append(".")
        else:
            out.append(re.escape(ch))
    return re.compile("^" + "".join(out) + "$", re.DOTALL)


# --------------------------------------------------------------------------
# Operadores de ``where``
# --------------------------------------------------------------------------

def _op_in(a: Any, b: Any) -> bool:
    return isinstance(b, list) and any(js_strict_eq(a, x) for x in b)


def _op_not_in(a: Any, b: Any) -> bool:
    return isinstance(b, list) and not any(js_strict_eq(a, x) for x in b)


def _op_contains(a: Any, b: Any) -> bool:
    return isinstance(a, str) and _js_str(b) in a


def _op_starts_with(a: Any, b: Any) -> bool:
    return isinstance(a, str) and a.startswith(_js_str(b))


def _op_ends_with(a: Any, b: Any) -> bool:
    if not isinstance(a, str):
        return False
    s = _js_str(b)
    if s == "":
        return True
    return len(a) >= len(s) and a[-len(s):] == s


def _op_between(a: Any, b: Any) -> bool:
    return isinstance(b, list) and len(b) == 2 and js_rel(a, b[0], ">=") and js_rel(a, b[1], "<=")


def _op_is_null(a: Any, b: Any) -> bool:
    if _js_truthy(b):
        return a is None or a is MISSING
    return a is not None and a is not MISSING


OPERATORS = {
    "==": lambda a, b: js_strict_eq(a, b),
    "!=": lambda a, b: not js_strict_eq(a, b),
    ">": lambda a, b: js_rel(a, b, ">"),
    ">=": lambda a, b: js_rel(a, b, ">="),
    "<": lambda a, b: js_rel(a, b, "<"),
    "<=": lambda a, b: js_rel(a, b, "<="),
    "in": _op_in,
    "notIn": _op_not_in,
    "contains": _op_contains,
    "startsWith": _op_starts_with,
    "endsWith": _op_ends_with,
    "between": _op_between,
    "like": lambda a, b: isinstance(a, str) and like_to_regex(b).match(a) is not None,
    "isNull": _op_is_null,
    "isNotNull": lambda a, b: a is not None and a is not MISSING,
    "ieq": lambda a, b: isinstance(a, str) and isinstance(b, str) and a.lower() == b.lower(),
}


def match_where(row: dict[str, Any], where: Any) -> bool:
    if not where:
        return True
    if isinstance(where.get("$and"), list):
        return all(match_where(row, w) for w in where["$and"])
    if isinstance(where.get("$or"), list):
        return any(match_where(row, w) for w in where["$or"])
    if isinstance(where.get("$nor"), list):
        return not any(match_where(row, w) for w in where["$nor"])
    if where.get("$not"):
        return not match_where(row, where["$not"])

    for field, expected in where.items():
        if field in ("$and", "$or", "$not", "$nor"):
            continue
        actual = row.get(field, MISSING)
        if _is_plain(expected):
            for op, arg in expected.items():
                fn = OPERATORS.get(op)
                if fn is None:
                    raise VistaError(f"Operador no soportado: {op}")
                if not fn(actual, arg):
                    return False
        else:
            if not js_strict_eq(actual, expected):
                return False
    return True


# --------------------------------------------------------------------------
# Proyección y agregación
# --------------------------------------------------------------------------

def _is_number(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def aggregate_fn(name: str, values: list[Any]) -> Any:
    nums = [v for v in values if _is_number(v)]
    if name == "sum":
        return sum(nums, 0)
    if name == "count":
        return len(values)
    if name == "avg":
        return (sum(nums, 0) / len(nums)) if nums else None
    if name == "min":
        return min(nums) if nums else None
    if name == "max":
        return max(nums) if nums else None
    if name == "first":
        return values[0] if values else None
    if name == "last":
        return values[-1] if values else None
    if name == "countDistinct":
        # ``null`` cuenta como un valor distinto. Los objetos se distinguen por
        # identidad (como el ``Set`` de JavaScript), el resto por valor.
        vistos: set[Any] = set()
        for v in values:
            if isinstance(v, (list, dict)):
                vistos.add(id(v))
            else:
                vistos.add(stable_stringify(v))
        return len(vistos)
    if name == "median":
        if not nums:
            return None
        orden = sorted(nums)
        mitad = len(orden) // 2
        if len(orden) % 2:
            return orden[mitad]
        return (orden[mitad - 1] + orden[mitad]) / 2
    raise VistaError(f"Agregación no soportada: {name}")


def select_items(select: Any) -> list[dict[str, Any]]:
    if not select:
        return []
    items: list[dict[str, Any]] = []
    for item in select:
        if isinstance(item, str):
            items.append({"kind": "field", "field": item, "alias": item})
        elif _is_plain(item):
            alias = next(iter(item))
            spec = item[alias]
            if _is_plain(spec) and spec.get("fn"):
                items.append({
                    "kind": "aggregate",
                    "alias": alias,
                    "fn": spec["fn"],
                    "field": spec.get("field") or "*",
                })
            else:
                items.append({"kind": "field", "field": alias, "alias": alias})
        else:
            raise VistaError(f"Select inválido: {item!r}")
    return items


def project_row(row: dict[str, Any], items: list[dict[str, Any]]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for it in items:
        if it["kind"] == "field":
            out[it["alias"]] = row.get(it["field"], MISSING)
        else:
            out[it["alias"]] = aggregate_fn(it["fn"], [row.get(it["field"], MISSING)])
    return out


def aggregate_rows(rows: list[dict[str, Any]], group_by: list[str] | None,
                   items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    keys = group_by or []
    groups: dict[str, dict[str, Any]] = {}
    orden: list[str] = []
    for row in rows:
        k = stable_stringify([row.get(f, MISSING) for f in keys])
        if k not in groups:
            groups[k] = {"row": row, "list": []}
            orden.append(k)
        groups[k]["list"].append(row)
    out: list[dict[str, Any]] = []
    for k in orden:
        g = groups[k]
        o: dict[str, Any] = {}
        for f in keys:
            o[f] = g["row"].get(f, MISSING)
        for it in items:
            if it["kind"] == "field":
                if it["field"] not in keys:
                    raise VistaError(
                        f"En una vista agrupada, el campo '{it['field']}' debe estar en groupBy."
                    )
                o[it["alias"]] = g["row"].get(it["field"], MISSING)
            else:
                if it["field"] == "*":
                    values = [1] * len(g["list"])
                else:
                    values = [r.get(it["field"], MISSING) for r in g["list"]]
                o[it["alias"]] = aggregate_fn(it["fn"], values)
        out.append(o)
    return out


def dedupe_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    vistos: set[str] = set()
    out = []
    for r in rows:
        k = stable_stringify(r)
        if k in vistos:
            continue
        vistos.add(k)
        out.append(r)
    return out


def order_by_rows(rows: list[dict[str, Any]], order_by: Any) -> list[dict[str, Any]]:
    if not order_by:
        return rows
    lista = []
    for o in order_by:
        if isinstance(o, str):
            lista.append({"field": o, "dir": "asc"})
        else:
            lista.append({"field": o["field"], "dir": o.get("dir") or "asc"})

    def cmp(a: dict[str, Any], b: dict[str, Any]) -> int:
        for spec in lista:
            av = a.get(spec["field"], MISSING)
            bv = b.get(spec["field"], MISSING)
            if js_strict_eq(av, bv):
                continue
            # Los nulos van siempre al final, también en orden descendente.
            if av is None or av is MISSING:
                return 1
            if bv is None or bv is MISSING:
                return -1
            direccion = -1 if spec["dir"] == "desc" else 1
            return direccion if js_gt(av, bv) else -direccion
        return 0

    # ``sorted`` es estable, igual que ``Array.prototype.sort`` moderno.
    return sorted(rows, key=cmp_to_key(cmp))


# --------------------------------------------------------------------------
# Gobernanza
# --------------------------------------------------------------------------

def _type_check(name: str, v: Any) -> bool:
    if name == "string":
        return isinstance(v, str)
    if name == "number":
        return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
    if name == "integer":
        return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and float(v).is_integer()
    if name == "boolean":
        return isinstance(v, bool)
    if name == "date":
        return isinstance(v, str) and _parse_date(v) is not None
    if name == "array":
        return isinstance(v, list)
    if name == "object":
        return isinstance(v, dict)
    return True


def _parse_date(v: str) -> float | None:
    s = v.strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%d", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M:%SZ",
                "%Y-%m-%dT%H:%M:%S.%f", "%Y-%m-%dT%H:%M:%S.%fZ"):
        try:
            dt = datetime.strptime(s, fmt)
            return dt.replace(tzinfo=timezone.utc).timestamp() * 1000
        except ValueError:
            continue
    try:
        return float(s)
    except ValueError:
        return None


def normalize_policies(p: Any) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    if not _is_plain(p):
        return out
    for name, pol in p.items():
        if not _is_plain(pol):
            continue
        ret = pol.get("retention")
        out[name] = {
            "readOnly": bool(pol.get("readOnly")),
            "immutable": bool(pol.get("immutable")),
            "required": list(pol["required"]) if isinstance(pol.get("required"), list) else [],
            "types": dict(pol["types"]) if _is_plain(pol.get("types")) else {},
            "unique": list(pol["unique"]) if isinstance(pol.get("unique"), list) else [],
            "maxRows": pol["maxRows"] if isinstance(pol.get("maxRows"), (int, float)) and pol["maxRows"] > 0 else None,
            "crdt": bool(pol.get("crdt")),
            "retention": {
                "field": ret.get("field") or None if _is_plain(ret) else None,
                "maxDays": ret.get("maxDays") if _is_plain(ret) and isinstance(ret.get("maxDays"), (int, float)) else None,
                "before": ret.get("before") or None if _is_plain(ret) else None,
            } if _is_plain(ret) else None,
            "noExport": bool(pol.get("noExport")),
        }
    return out


def check_row_types(pol: dict[str, Any], row: dict[str, Any]) -> list[dict[str, Any]]:
    violations = []
    for field, expected in (pol.get("types") or {}).items():
        v = row.get(field, MISSING)
        if v is MISSING or v is None:
            continue
        if not _type_check(expected, v):
            violations.append({"code": "type", "field": field, "expected": expected, "value": v})
    return violations


def check_required(pol: dict[str, Any], row: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {"code": "required", "field": field}
        for field in (pol.get("required") or [])
        if row.get(field, MISSING) is None or row.get(field, MISSING) is MISSING
    ]


def apply_retention(rows: list[dict[str, Any]], pol: dict[str, Any] | None) -> list[dict[str, Any]]:
    r = pol.get("retention") if pol else None
    if not r or not r.get("field"):
        return rows
    cutoff = None
    if r.get("before"):
        cutoff = _parse_date(r["before"])
    elif r.get("maxDays") is not None:
        cutoff = _now_ms() - r["maxDays"] * 86400000
    if cutoff is None:
        return rows
    out = []
    for row in rows:
        t = _parse_date(row.get(r["field"], "") or "")
        out.append(row if t is None else (row if t >= cutoff else None))
    return [r for r in out if r is not None]


def _now_ms() -> float:
    return datetime.now(timezone.utc).timestamp() * 1000


# --------------------------------------------------------------------------
# Documento
# --------------------------------------------------------------------------

def parse_semver(v: Any) -> list[int]:
    p = [int(x) if x.isdigit() else 0 for x in str("" if v is None else v).split(".")]
    while len(p) < 3:
        p.append(0)
    return p[:3]


def version_menor_o_igual(a: Any, b: Any) -> bool:
    x, y = parse_semver(a), parse_semver(b)
    for i in range(3):
        if x[i] != y[i]:
            return x[i] < y[i]
    return True


class Document:
    """Documento LiveWebDoc: datos, vistas, gobernanza y consultas."""

    def __init__(self, input_: dict[str, Any] | None = None, options: dict[str, Any] | None = None):
        input_ = input_ or {}
        options = options or {}
        self.format = FORMAT
        self.version = input_.get("version") or VERSION
        if not version_menor_o_igual(self.version, VERSION):
            raise VistaError(
                f"LiveWebDoc: el documento declara la versión {self.version} "
                f"y este runtime sólo garantiza hasta la {VERSION}."
            )
        self.schema = input_.get("schema") if _is_plain(input_.get("schema")) else {"collections": {}}
        self.data: dict[str, list[dict[str, Any]]] = (
            {k: [dict(r) for r in v] for k, v in input_["data"].items()}
            if _is_plain(input_.get("data")) else {}
        )
        self.provenance = dict(input_["provenance"]) if _is_plain(input_.get("provenance")) else {}
        self.meta = dict(input_["meta"]) if _is_plain(input_.get("meta")) else {}
        self.policies_map = normalize_policies(input_.get("policies") or self.meta.get("policies") or {})
        self.views: dict[str, dict[str, Any]] = {}
        self._dirty: set[str] = set()
        self._cache: dict[str, dict[str, Any]] = {}
        self._computing: set[str] = set()
        self._revision = 0
        for v in input_.get("views") or []:
            self.register_view(v)
        for name, pol in self.policies_map.items():
            if pol.get("retention") and name in self.data:
                self.data[name] = apply_retention(self.data[name], pol)

    # ---------------- vistas ----------------

    def register_view(self, def_: dict[str, Any]) -> "Document":
        if not def_ or not def_.get("name"):
            raise VistaError("La vista requiere 'name'.")
        d = dict(def_)
        if d.get("definition") and not d.get("from"):
            merged = dict(d["definition"])
            merged.update({k: v for k, v in d.items() if k != "definition"})
            d = merged
        if not d.get("from") and not d.get("fromView"):
            raise VistaError(f"La vista '{d['name']}' requiere 'from' o 'fromView'.")
        self.views[d["name"]] = d
        self._dirty.add(d["name"])
        return self

    def view_names(self) -> list[str]:
        return list(self.views.keys())

    def view(self, name: str) -> dict[str, Any]:
        if name not in self.views:
            raise VistaError(f"Vista no registrada: {name}")
        if name in self._dirty:
            self._compute(name)
        r = self._cache.get(name)
        if r is None:
            raise VistaError(f"Vista no registrada: {name}")
        return {"columns": r["columns"], "rows": [dict(x) for x in r["rows"]]}

    def _compute(self, name: str) -> None:
        if name in self._computing:
            raise VistaError(f"Vista circular: '{name}' depende de sí misma.")
        self._computing.add(name)
        try:
            result = self._evaluate(self.views[name])
        finally:
            self._computing.discard(name)
        prev = self._cache.get(name)
        if prev is None or not _json_equal(prev, result):
            self._cache[name] = result
            for other_name, other in self.views.items():
                if other_name != name and other.get("fromView") == name:
                    self._dirty.add(other_name)
        self._dirty.discard(name)

    def _evaluate(self, def_: dict[str, Any]) -> dict[str, Any]:
        if def_.get("fromView"):
            base = self.view(def_["fromView"])
            rows = [dict(r) for r in base["rows"]]
        else:
            rows = [dict(r) for r in self.data.get(def_.get("from") or "", [])]
        if def_.get("where"):
            rows = [r for r in rows if match_where(r, def_["where"])]
        items = select_items(def_.get("select"))
        has_agg = any(it["kind"] == "aggregate" for it in items)
        has_group = isinstance(def_.get("groupBy"), list) and len(def_["groupBy"]) > 0
        if has_agg or has_group:
            rows = aggregate_rows(rows, def_.get("groupBy"), items)
        elif def_.get("select"):
            rows = [project_row(r, items) for r in rows]
        if def_.get("distinct"):
            rows = dedupe_rows(rows)
        if def_.get("orderBy"):
            rows = order_by_rows(rows, def_["orderBy"])
        if def_.get("offset") is not None:
            rows = rows[max(0, int(def_["offset"])):]
        if def_.get("limit") is not None:
            rows = rows[:max(0, int(def_["limit"]))]
        return {"columns": [it["alias"] for it in items] if def_.get("select") else None, "rows": rows}

    # ---------------- consultas ----------------

    def query(self, name_or_def: Any, opts: dict[str, Any] | None = None) -> Any:
        if isinstance(name_or_def, dict):
            return self._evaluate(name_or_def)
        opts = opts or {}
        rows = [dict(r) for r in self.data.get(name_or_def, [])]
        if opts.get("where"):
            rows = [r for r in rows if match_where(r, opts["where"])]
        if opts.get("orderBy"):
            rows = order_by_rows(rows, opts["orderBy"])
        if opts.get("offset") is not None:
            rows = rows[max(0, int(opts["offset"])):]
        if opts.get("limit") is not None:
            rows = rows[:max(0, int(opts["limit"]))]
        if opts.get("select"):
            items = select_items(opts["select"])
            rows = [project_row(r, items) for r in rows]
        if opts.get("distinct"):
            rows = dedupe_rows(rows)
        return rows

    # ---------------- linaje ----------------

    def provenance_for(self, collection: str) -> Any:
        return self.provenance.get(collection)

    def view_provenance(self, name: str) -> dict[str, Any]:
        if name not in self.views:
            raise VistaError(f"Vista no registrada: {name}")
        chain = []
        current = self.views[name]
        visitadas: set[str] = set()
        guard = 0
        while current is not None and guard < 50:
            guard += 1
            if current["name"] in visitadas:
                raise VistaError(f"Vista circular en el linaje: '{current['name']}' aparece dos veces.")
            visitadas.add(current["name"])
            chain.append({
                "view": current["name"],
                "from": current.get("from") or current.get("fromView"),
                "source": self.provenance.get(current["from"]) if current.get("from") else None,
            })
            if not current.get("fromView"):
                break
            current = self.views.get(current["fromView"])
        return {
            "view": name,
            "chain": chain,
            "computedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "revision": self._revision,
        }

    # ---------------- contrato de agente ----------------

    def agent_contract(self) -> dict[str, Any]:
        agent = self.meta.get("agent") if _is_plain(self.meta.get("agent")) else {}
        policies = self.meta.get("policies") if _is_plain(self.meta.get("policies")) else {}
        interaction = self.meta.get("interaction") if _is_plain(self.meta.get("interaction")) else None
        collections = []
        for name in self.data.keys():
            c = (self.schema.get("collections") or {}).get(name) or {}
            collections.append({
                "name": name,
                "key": c.get("key") or "id",
                "fields": c.get("fields") or {},
                "count": len(self.data.get(name) or []),
                "provenance": self.provenance.get(name),
            })
        views = []
        for v in self.views.values():
            views.append({
                "name": v["name"],
                "description": v.get("description") or "",
                "from": v.get("from") or v.get("fromView"),
                "parameters": v.get("parameters") or [],
                "returns": v.get("returns"),
            })
        return {
            "format": FORMAT,
            "version": self.version,
            "dataFormat": self.meta.get("dataFormat") or "json",
            "encoding": self.meta.get("dataEncoding"),
            "name": agent.get("name") or self.meta.get("name") or "untitled",
            "description": agent.get("description") or self.meta.get("description") or "",
            "author": agent.get("author"),
            "license": agent.get("license"),
            "collections": collections,
            "views": views,
            "provenance": self.provenance,
            "policies": policies,
            "interaction": interaction or {
                "queryable": True,
                "cite": "Cita el documento completo y su procedencia.",
                "avoid": ["No infieras datos que no estén explícitos en las vistas."],
            },
        }

    def capabilities(self) -> dict[str, Any]:
        return {
            "format": FORMAT,
            "specVersion": VERSION,
            "codecVersion": 2,
            "language": "python",
            "modules": ["schema", "data", "view", "query", "provenance", "governance", "codec"],
        }

    # ---------------- gobernanza ----------------

    def policies(self) -> dict[str, Any]:
        return {k: dict(v) for k, v in self.policies_map.items()}

    def policy_for(self, name: str) -> dict[str, Any] | None:
        return self.policies_map.get(name)

    def check_row(self, name: str, row: dict[str, Any]) -> dict[str, Any]:
        pol = self.policies_map.get(name)
        if not pol:
            return {"ok": True, "violations": []}
        violations = check_required(pol, row) + check_row_types(pol, row)
        return {"ok": not violations, "violations": violations}

    def validate(self, name: str) -> dict[str, Any]:
        pol = self.policies_map.get(name)
        rows = self.data.get(name) or []
        if not pol:
            return {"ok": True, "violations": []}
        violations: list[dict[str, Any]] = []
        for i, row in enumerate(rows):
            r = self.check_row(name, row)
            for v in r["violations"]:
                violations.append({"row": i, "violation": v})
        for field in pol.get("unique") or []:
            seen: set[str] = set()
            for i, row in enumerate(rows):
                k = stable_stringify(row.get(field, MISSING))
                if k in seen:
                    violations.append({"row": i, "violation": {"code": "unique", "field": field, "value": row.get(field)}})
                else:
                    seen.add(k)
        if pol.get("maxRows") is not None and len(rows) > pol["maxRows"]:
            violations.append({"code": "maxRows", "count": len(rows), "limit": pol["maxRows"]})
        return {"ok": not violations, "violations": violations}

    def _assert_writable(self, name: str, op: str) -> None:
        pol = self.policies_map.get(name)
        if not pol:
            return
        if pol["readOnly"]:
            raise PolicyError("readOnly", name, f"la colección es de solo lectura (operación: {op})")
        if pol["immutable"] and op != "insert":
            raise PolicyError("immutable", name, f"la colección es inmutable (operación: {op})")

    def _assert_row(self, name: str, row: dict[str, Any], existing: list[dict[str, Any]] | None = None) -> None:
        pol = self.policies_map.get(name)
        if not pol:
            return
        rows = existing if existing is not None else (self.data.get(name) or [])
        r = self.check_row(name, row)
        if not r["ok"]:
            v = r["violations"][0]
            raise PolicyError(v["code"], name, f"campo '{v.get('field') or '?'}' no cumple la política")
        for field in pol.get("unique") or []:
            clash = any(
                other.get(field, MISSING) is not MISSING
                and stable_stringify(other.get(field, MISSING)) == stable_stringify(row.get(field, MISSING))
                for other in rows
            )
            if clash:
                raise PolicyError("unique", name, f"el valor de '{field}' ya existe")
        if pol.get("maxRows") is not None and len(rows) + 1 > pol["maxRows"]:
            raise PolicyError("maxRows", name, f"se supera el máximo de {pol['maxRows']} filas")

    # ---------------- escrituras ----------------

    def insert(self, name: str, row: dict[str, Any]) -> "Document":
        self._assert_writable(name, "insert")
        self._assert_row(name, row)
        self.data.setdefault(name, []).append(dict(row))
        self._invalidate([name])
        return self

    def update(self, name: str, key: Any, patch: dict[str, Any]) -> "Document":
        self._assert_writable(name, "update")
        rows = self.data.get(name) or []
        kp = ((self.schema.get("collections") or {}).get(name) or {}).get("key") or "id"
        next_row = None
        for r in rows:
            if r.get(kp) == key:
                next_row = dict(r)
                next_row.update(patch)
                break
        if next_row is not None:
            keep = [r for r in rows if r.get(kp) != key]
            self._assert_row(name, next_row, keep)
            for i, r in enumerate(rows):
                if r.get(kp) == key:
                    rows[i] = next_row
                    break
        self._invalidate([name])
        return self

    def remove(self, name: str, key: Any) -> "Document":
        self._assert_writable(name, "remove")
        rows = self.data.get(name) or []
        kp = ((self.schema.get("collections") or {}).get(name) or {}).get("key") or "id"
        self.data[name] = [r for r in rows if r.get(kp) != key]
        self._invalidate([name])
        return self

    def _invalidate(self, collections: list[str] | None) -> None:
        self._revision += 1
        afectadas = collections if collections else list(self.data.keys())
        for vname, def_ in self.views.items():
            deps = []
            if def_.get("from"):
                deps.append(def_["from"])
            if def_.get("fromView"):
                deps.append(def_["fromView"])
            touched = any(d in afectadas for d in deps)
            if not touched and def_.get("fromView") and def_["fromView"] in self._dirty:
                touched = True
            if touched:
                self._dirty.add(vname)

    # ---------------- exportación e intercambio ----------------

    def export(self) -> dict[str, Any]:
        data: dict[str, Any] = {}
        excluded: list[str] = []
        for name in self.data.keys():
            pol = self.policies_map.get(name)
            if pol and pol.get("noExport"):
                excluded.append(name)
                continue
            data[name] = self.data[name]
        out = {
            "format": self.format,
            "version": self.version,
            "meta": self.meta,
            "schema": self.schema,
            "data": data,
            "policies": self.policies_map,
            "provenance": self.provenance,
            "views": list(self.views.values()),
        }
        if excluded:
            out["excludedFromExport"] = excluded
        return out

    def serialize(self) -> str:
        return _dumps(self.export())

    # ---------------- identidad del estado replicado ----------------

    def state_signature(self, otro: Any = None) -> str:
        """Firma canónica del estado (LWD-AUD-006).

        Identifica el contenido de los datos (colecciones, filas, valores) y el
        protocolo; excluye las estampas CRDT, el ``nodeId`` y la revisión local,
        que dependen del historial de cada réplica. Dos copias del mismo estado
        firman igual sea cual sea el orden de las propiedades.
        """
        fuente = self if otro is None else otro
        policies = getattr(fuente, "policies_map", {}) or {}
        data: dict[str, Any] = {}
        for name in sorted(fuente.data.keys(), key=_utf16_key):
            pol = policies.get(name) or {}
            excluir = bool(pol.get("noExport"))
            filas = []
            for fila in fuente.data.get(name) or []:
                if not isinstance(fila, dict):
                    filas.append(fila)
                    continue
                fila_c = {}
                for k in sorted(fila.keys(), key=_utf16_key):
                    fila_c[k] = fila[k]
                filas.append(fila_c)
            # El orden del array no es parte del contenido: se ordena por la
            # forma canónica de cada fila (unidades de UTF-16, como JS).
            filas.sort(key=lambda f: _utf16_key(stable_stringify(f)))
            data[name] = {"excluida": excluir, "filas": filas}
        sobre = {"protocolo": 1, "data": data}
        return stable_stringify(sobre)

    def state_revision(self) -> int:
        """Revisión local: metadata aparte de la identidad del estado."""
        return int(getattr(self, "_revision", 0) or 0)

    def to_csv(self, name: str) -> str:
        rows = self.data.get(name) or []
        fields = list(((self.schema.get("collections") or {}).get(name) or {}).get("fields", {}).keys())
        if not fields and rows:
            fields = list(rows[0].keys())
        lineas = [",".join(fields)]
        for row in rows:
            lineas.append(",".join(_csv_cell(row.get(f, MISSING)) for f in fields))
        return "\n".join(lineas)

    # ---------------- construcción ----------------

    @classmethod
    def from_json(cls, text: str) -> "Document":
        return cls(json.loads(text))


def _dumps(v: Any) -> str:
    """``JSON.stringify`` de JavaScript: compacto, sin espacios."""
    return json.dumps(json_ready(v), ensure_ascii=False, separators=(",", ":"))


def _csv_cell(v: Any) -> str:
    if v is MISSING or v is None:
        return ""
    s = v if isinstance(v, str) else _dumps(v)
    if re.search(r'["\n\r,]', s):
        return '"' + s.replace('"', '""') + '"'
    return s


def _json_equal(a: Any, b: Any) -> bool:
    return json.dumps(json_ready(a), sort_keys=True) == json.dumps(json_ready(b), sort_keys=True)
