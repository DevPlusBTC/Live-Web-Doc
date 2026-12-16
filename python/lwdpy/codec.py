"""Decodificador del códec columnar v2 (``LWD2C``) de LiveWebDoc.

Segunda implementación del formato (spec-v0.md §11), escrita solo con la
biblioteca estándar de Python. Decodifica la forma binaria columnar comprimida
con gzip y embebida en base64 dentro de ``<lwd-data format="columnar"
encoding="gzip">`` y también la alternativa legible ``format="json"``.

Verificada por diferenciación contra la implementación de referencia en
JavaScript (``tools/cross-check.js``): los dos motores producen resultados
idénticos sobre las mismas consultas.
"""

from __future__ import annotations

import base64
import gzip
import json
import struct
import zlib
from typing import Any

MAGIC = "LWD2C"
VERSION = 2

T_NULL, T_BOOL, T_INT32, T_FLOAT64, T_STRING, T_JSON = range(6)
E_PLAIN, E_DICT, E_DELTA, E_RLE = range(4)

# Cotas de decodificación: el archivo declara cuántas filas, colecciones y
# campos tiene. Sin límites, un buffer pequeño puede ordenar reservar una
# lista enorme. Las mismas cotas que la implementación de referencia (src/codec.js).
LIMITES = {
    "colecciones": 4096,
    "filas": 2_000_000,
    "campos": 4096,
    "nombre": 4096,
    "diccionario": 1_000_000,
    "valor": 16 * 1024 * 1024,
    # Presupuesto agregado: celdas (filas × campos) por colección. Sin él, los
    # límites por campo no impiden la expansión. Se valida ANTES de reservar.
    "celdas": 5_000_000,
    # AUD-012 (H2): las cotas individuales no bastan. Un documento puede traer
    # 4096 colecciones y que cada una se corresponda con su propio presupuesto,
    # de modo que la suma ordena reservar mucho más de lo razonable. Estos
    # límites son por documento, se acumulan al leer cada cabecera y se
    # comprueban antes de reservar columnas; JavaScript aplica los mismos.
    #
    # Con `filas_total` y `celdas_total` la salida queda acotada: 4 M de filas
    # (objetos de fila) + 12 M de celdas (referencias) no pasan de unos 350 MB
    # en el peor caso. No se añade una tercera cota de memoria porque, con una
    # estimación lineal, o bien es redundante con estas dos o bien las
    # sustituye: no puede ser independiente de ellas.
    "filas_total": 4_000_000,       # filas decodificadas en todo el documento
    "celdas_total": 12_000_000,     # filas × campos acumulados
}


class CodecError(Exception):
    """El payload no es un documento columnar v2 válido."""


class _Reader:
    """Lector binario little-endian con comprobación de límites."""

    __slots__ = ("buf", "pos", "n")

    def __init__(self, buf: bytes) -> None:
        self.buf = buf
        self.pos = 0
        self.n = len(buf)

    def _need(self, k: int) -> None:
        if self.pos + k > self.n:
            raise CodecError("LWDCodec: buffer truncado")

    def u8(self) -> int:
        self._need(1)
        v = self.buf[self.pos]
        self.pos += 1
        return v

    def u16(self) -> int:
        self._need(2)
        v = self.buf[self.pos] | (self.buf[self.pos + 1] << 8)
        self.pos += 2
        return v

    def u32(self) -> int:
        self._need(4)
        v = int.from_bytes(self.buf[self.pos:self.pos + 4], "little")
        self.pos += 4
        return v

    def i32(self) -> int:
        self._need(4)
        v = int.from_bytes(self.buf[self.pos:self.pos + 4], "little", signed=True)
        self.pos += 4
        return v

    def f64(self) -> float:
        self._need(8)
        v = struct.unpack("<d", self.buf[self.pos:self.pos + 8])[0]
        self.pos += 8
        return v

    def bytes(self, k: int) -> bytes:
        self._need(k)
        b = self.buf[self.pos:self.pos + k]
        self.pos += k
        return b

    def ascii(self, k: int) -> str:
        b = self.bytes(k)
        try:
            return b.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise CodecError("LWDCodec: UTF-8 inválido") from exc

    def varint(self) -> int:
        """u32 empaquetado en como mucho 5 bytes (idéntico a la referencia JS).

        El rango válido es 0..0xFFFFFFFF: un quinto byte con bits por encima del
        rango se rechaza, **no** se trunca (antes se aplicaba ``& 0xFFFFFFFF`` y
        dos implementaciones discrepaban). La codificación no canónica de 5
        bytes con el bit alto a 0 se acepta: es la que produce el codificador.
        """
        result = 0
        shift = 0
        n = 0
        while True:
            b = self.u8()
            n += 1
            if n > 5:
                raise CodecError("LWDCodec: varint demasiado largo")
            result |= (b & 0x7F) << shift
            if not (b & 0x80):
                break
            shift += 7
        if result > 0xFFFFFFFF:
            raise CodecError("LWDCodec: varint fuera de rango")
        return result

    def svarint(self) -> int:
        # zigzag: 0→0, 1→-1, 2→1, 3→-2, …
        x = self.varint()
        return (x >> 1) ^ -(x & 1)


def _bits_count(n: int) -> int:
    return (n + 7) // 8


def _is_null_bit(bitmap: bytes, i: int) -> bool:
    return ((bitmap[i >> 3] >> (i & 7)) & 1) == 1


def _decode_dict(r: _Reader, values: list[Any], bitmap: bytes, n_rows: int) -> None:
    n_dict = r.u32()
    if n_dict > LIMITES["diccionario"]:
        raise CodecError(f"LWDCodec: diccionario demasiado grande ({n_dict})")
    dict_entries: list[str] = []
    for _ in range(n_dict):
        dl = r.u16()
        if dl > LIMITES["valor"]:
            raise CodecError("LWDCodec: valor de diccionario demasiado largo")
        dict_entries.append(r.ascii(dl))
    for i in range(n_rows):
        if _is_null_bit(bitmap, i):
            values[i] = None
            continue
        idx = r.varint()
        if idx >= n_dict:
            raise CodecError("LWDCodec: índice de diccionario fuera de rango")
        values[i] = dict_entries[idx]


def _decode_delta(r: _Reader, values: list[Any], bitmap: bytes, n_rows: int) -> None:
    # El tipo es int32: la suma acumulada no puede salirse del rango.
    prev = 0
    for i in range(n_rows):
        if _is_null_bit(bitmap, i):
            values[i] = None
            continue
        prev += r.svarint()
        if prev < -2147483648 or prev > 2147483647:
            raise CodecError("LWDCodec: delta fuera de rango int32")
        values[i] = prev


def _decode_rle(r: _Reader, values: list[Any], bitmap: bytes, n_rows: int) -> None:
    n_runs = r.u32()
    if n_runs > n_rows:
        raise CodecError(f"LWDCodec: demasiados tramos rle ({n_runs})")
    no_nulos = sum(1 for i in range(n_rows) if not _is_null_bit(bitmap, i))
    # Los tramos se validan antes de usarse: valores 0/1, longitud no nula y
    # suma exacta sobre los valores no nulos.
    runs: list[tuple[bool, int]] = []
    cubiertos = 0
    for _ in range(n_runs):
        rv = r.u8()
        if rv not in (0, 1):
            raise CodecError("LWDCodec: rle con valor distinto de 0/1")
        rl = r.varint()
        if rl == 0:
            raise CodecError("LWDCodec: rle con tramo de longitud 0")
        runs.append((rv == 1, rl))
        cubiertos += rl
    if cubiertos != no_nulos:
        raise CodecError("LWDCodec: rle no cubre exactamente los valores no nulos")
    ri = 0
    pending = 0
    run_val = False
    for i in range(n_rows):
        if _is_null_bit(bitmap, i):
            values[i] = None
            continue
        if pending == 0:
            run_val, pending = runs[ri]
            ri += 1
        values[i] = run_val
        pending -= 1


def _decode_plain(r: _Reader, typ: int, values: list[Any], bitmap: bytes, n_rows: int) -> None:
    if typ == T_BOOL:
        for i in range(n_rows):
            if _is_null_bit(bitmap, i):
                values[i] = None
                continue
            b = r.u8()
            if b not in (0, 1):
                raise CodecError("LWDCodec: booleano PLAIN inválido (byte %d)" % b)
            values[i] = b == 1
    elif typ == T_INT32:
        for i in range(n_rows):
            values[i] = None if _is_null_bit(bitmap, i) else r.i32()
    elif typ == T_FLOAT64:
        for i in range(n_rows):
            values[i] = None if _is_null_bit(bitmap, i) else r.f64()
    elif typ == T_JSON:
        for i in range(n_rows):
            if _is_null_bit(bitmap, i):
                values[i] = None
                continue
            jlen = r.u32()
            if jlen > LIMITES["valor"]:
                raise CodecError("LWDCodec: valor JSON demasiado largo")
            js = r.ascii(jlen)
            try:
                values[i] = json.loads(js)
            except json.JSONDecodeError:
                values[i] = js
    else:  # T_STRING
        for i in range(n_rows):
            if _is_null_bit(bitmap, i):
                values[i] = None
                continue
            slen = r.u32()
            if slen > LIMITES["valor"]:
                raise CodecError("LWDCodec: valor de texto demasiado largo")
            values[i] = r.ascii(slen)


def decode_columnar(buf: bytes) -> dict[str, list[dict[str, Any]]]:
    """Decodifica el binario columnar v2 a ``{colección: [filas]}``."""
    r = _Reader(buf)
    if r.ascii(5) != MAGIC:
        raise CodecError("LWDCodec: cabecera desconocida")
    version = r.u8()
    if version != VERSION:
        raise CodecError(f"LWDCodec: versión no soportada {version}")

    n_cols = r.u32()
    if n_cols > LIMITES["colecciones"]:
        raise CodecError(f"LWDCodec: demasiadas colecciones ({n_cols})")
    out: dict[str, list[dict[str, Any]]] = {}
    # Presupuestos globales del documento (AUD-012 H2). Se acumulan al leer cada
    # cabecera y se comprueban antes de reservar nada.
    filas_total = 0
    celdas_total = 0
    for _ in range(n_cols):
        name_len = r.u16()
        if name_len > LIMITES["nombre"]:
            raise CodecError("LWDCodec: nombre de colección demasiado largo")
        name = r.ascii(name_len)
        n_rows = r.u32()
        if n_rows > LIMITES["filas"]:
            raise CodecError(f"LWDCodec: demasiadas filas ({n_rows})")
        n_fields = r.u16()
        if n_fields > LIMITES["campos"]:
            raise CodecError(f"LWDCodec: demasiados campos ({n_fields})")
        # Presupuesto agregado filas×campos, antes de leer nombres ni reservar.
        if n_rows > 0 and n_fields > LIMITES["celdas"] // n_rows:
            raise CodecError("LWDCodec: colección supera el presupuesto de celdas")
        # Presupuestos globales del documento (AUD-012 H2), una vez por
        # colección y antes de reservar ninguna columna. El acumulador no puede
        # ir dentro del bucle de campos: sumaría `n_fields` veces la colección.
        celdas_coleccion = n_rows * n_fields
        if filas_total + n_rows > LIMITES["filas_total"]:
            raise CodecError(
                "LWDCodec: el documento supera el presupuesto global de filas "
                f"({LIMITES['filas_total']})"
            )
        if celdas_total + celdas_coleccion > LIMITES["celdas_total"]:
            raise CodecError(
                "LWDCodec: el documento supera el presupuesto global de celdas "
                f"({LIMITES['celdas_total']})"
            )
        filas_total += n_rows
        celdas_total += celdas_coleccion
        columns: list[tuple[str, list[Any]]] = []
        for _ in range(n_fields):
            field_len = r.u16()
            if field_len > LIMITES["nombre"]:
                raise CodecError("LWDCodec: nombre de campo demasiado largo")
            field = r.ascii(field_len)
            typ = r.u8()
            values: list[Any] = [None] * n_rows
            if typ != T_NULL:
                enc = r.u8()
                if _bits_count(n_rows) > r.n - r.pos:
                    raise CodecError("LWDCodec: bitmap no respaldado por el buffer")
                bitmap = r.bytes(_bits_count(n_rows))
                if enc == E_DICT:
                    if typ != T_STRING:
                        raise CodecError(f"LWDCodec: dictionary sobre tipo {typ}")
                    _decode_dict(r, values, bitmap, n_rows)
                elif enc == E_DELTA:
                    if typ != T_INT32:
                        raise CodecError(f"LWDCodec: delta sobre tipo {typ}")
                    _decode_delta(r, values, bitmap, n_rows)
                elif enc == E_RLE:
                    if typ != T_BOOL:
                        raise CodecError(f"LWDCodec: rle sobre tipo {typ}")
                    _decode_rle(r, values, bitmap, n_rows)
                elif enc == E_PLAIN:
                    _decode_plain(r, typ, values, bitmap, n_rows)
                else:
                    raise CodecError(f"LWDCodec: codificación no soportada {enc}")
            columns.append((field, values))
        out[name] = [{f: vals[i] for f, vals in columns} for i in range(n_rows)]
    if r.pos != r.n:
        raise CodecError("LWDCodec: bytes sobrantes")
    return out


# AUD-012 (H3): `gzip.decompress` no tiene cota propia de inflado; un gzip de
# 1 KB puede declarar gigabytes y el proceso los reserva antes de fallar. Es el
# mismo límite que aplica el inflador propio de JavaScript.
GZIP_MAX = 256 * 1024 * 1024


def _gunzip_limitado(raw: bytes) -> bytes:
    """Descomprime con un tope de salida, sin inflar más de `GZIP_MAX`."""
    d = zlib.decompressobj(16 + zlib.MAX_WBITS)
    try:
        out = d.decompress(raw, GZIP_MAX + 1)
    except zlib.error as exc:
        raise CodecError("LWDCodec: gzip inválido") from exc
    if len(out) > GZIP_MAX:
        raise CodecError("LWDCodec: salida inflada demasiado grande")
    if not d.eof:
        raise CodecError("LWDCodec: gzip inválido (stream incompleto)")
    return out


def decode_payload(text: str, encoding: str | None = "gzip") -> dict[str, list[dict[str, Any]]]:
    """Decodifica el contenido de ``<lwd-data>`` (base64 [+ gzip])."""
    clean = "".join(text.split())
    raw = base64.b64decode(clean, validate=False)
    if encoding == "gzip":
        raw = _gunzip_limitado(raw)
    return decode_columnar(raw)


def decode_json_payload(text: str) -> dict[str, list[dict[str, Any]]]:
    """Decodifica la alternativa legible ``format="json"`` (solo depuración)."""
    obj = json.loads(text)
    if not isinstance(obj, dict):
        raise CodecError("LWDCodec: el payload JSON no es un objeto")
    return obj


def probar_varint(data: bytes) -> int:
    """Decodifica un varint aislado: helper de conformidad JS↔Python."""
    return _Reader(bytes(data)).varint()
