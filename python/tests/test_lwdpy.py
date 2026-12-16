"""Suite propia de la implementación Python de LiveWebDoc.

Se ejecuta solo con la biblioteca estándar::

    cd python && python3 -m unittest discover -s tests

No depende de Node: verifica la semántica contra valores esperados y contra el
documento sintético (que cubre RLE, columnas JSON, nulos y payload legible).
"""

from __future__ import annotations

import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lwdpy import Document, PolicyError, VistaError  # noqa: E402
from lwdpy import codec  # noqa: E402
from lwdpy.parser import load_file  # noqa: E402

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FIXTURE = os.path.join(RAIZ, "tests", "fixtures")


def documento_prueba() -> Document:
    data = {"ventas": [
        {"id": 1, "region": "Norte", "monto": 100, "activo": True, "meta": {"a": 1}},
        {"id": 2, "region": "Sur", "monto": 50, "activo": False, "meta": None},
        {"id": 3, "region": "Norte", "monto": 200, "activo": True, "meta": {"a": 2}},
        {"id": 4, "region": None, "monto": 75, "activo": True, "meta": [1, 2]},
    ]}
    schema = {"collections": {"ventas": {
        "key": "id",
        "fields": {"id": "number", "region": "string", "monto": "number",
                   "activo": "boolean", "meta": "object"},
    }}}
    return Document({"version": "0.2", "schema": schema, "data": data, "views": [
        {"name": "por_region", "from": "ventas", "groupBy": ["region"],
         "select": ["region", {"total": {"fn": "sum", "field": "monto"}}, {"n": {"fn": "count"}}]},
        {"name": "grandes", "fromView": "por_region", "where": {"total": {">=": 150}}},
    ]})


class TestCodec(unittest.TestCase):
    def test_decodifica_columnas_y_advanced(self):
        doc = load_file(os.path.join(FIXTURE, "sintetico.lwd"))
        filas = doc["data"]["mixto"]
        self.assertEqual(len(filas), 40)
        self.assertEqual(filas[0]["id"], 1)
        self.assertIs(filas[0]["activo"], True)
        self.assertEqual(filas[0]["datos"], {"indice": 1, "cuadrado": 1})
        self.assertEqual(filas[0]["lista"], [1, 2])
        self.assertIsNone(filas[6]["nota"])          # nulo en columna de texto
        self.assertIsNone(filas[3]["mezcla"])        # nulo en columna JSON
        self.assertEqual(filas[4]["mezcla"], 5)     # mezcla preserva tipos
        self.assertEqual(filas[5]["mezcla"], "txt6")

    def test_cabecera_invalida(self):
        with self.assertRaises(codec.CodecError):
            codec.decode_columnar(b"XXXXX\x02\x00\x00\x00\x00")

    def test_version_mayor_rechazada(self):
        with self.assertRaises(codec.CodecError):
            codec.decode_columnar(b"LWD2C\x09\x00\x00\x00\x00")

    def test_rle_truncado(self):
        # tipo bool, enc rle, 4 filas sin nulos, 0 tramos
        cuerpo = b"LWD2C\x02\x01\x00\x00\x00\x01\x00\x04\x00\x00\x00\x01\x00\x03\x01\x03\x00\x00\x00\x00"
        with self.assertRaises(codec.CodecError):
            codec.decode_columnar(cuerpo)

    def test_diccionario_sobre_no_texto(self):
        # tipo int32 con enc dict
        cuerpo = (b"LWD2C\x02\x01\x00\x00\x00\x01\x00\x01\x00\x00\x00\x01\x00\x02\x02\x01"
                  b"\x00\x00\x00\x00")
        with self.assertRaises(codec.CodecError):
            codec.decode_columnar(cuerpo)

    # --- Entradas binarias hostiles: paridad con tests/codec.test.js ---
    CAB = b"LWD2C\x02"

    @staticmethod
    def _crudo(*partes: bytes) -> bytes:
        return b"".join(partes)

    @staticmethod
    def _u32(n: int) -> bytes:
        return n.to_bytes(4, "little")

    @staticmethod
    def _u16(n: int) -> bytes:
        return n.to_bytes(2, "little")

    @staticmethod
    def _u8(n: int) -> bytes:
        return bytes([n & 0xFF])

    def test_hostil_buffer_truncado(self):
        with self.assertRaisesRegex(codec.CodecError, "truncado"):
            codec.decode_columnar(self._crudo(self.CAB, self._u8(0), self._u8(0)))

    def test_hostil_filas_fuera_de_limite(self):
        cuerpo = self._crudo(self.CAB, self._u32(1), self._u16(1), b"t", self._u32(5_000_000),
                             self._u16(1), self._u16(1), b"v", self._u8(0))
        with self.assertRaisesRegex(codec.CodecError, "filas"):
            codec.decode_columnar(cuerpo)

    def test_hostil_colecciones_fuera_de_limite(self):
        with self.assertRaisesRegex(codec.CodecError, "colecciones"):
            codec.decode_columnar(self._crudo(self.CAB, self._u32(5000)))

    def test_hostil_diccionario_sobredimensionado(self):
        cuerpo = self._crudo(self.CAB, self._u32(1), self._u16(1), b"t", self._u32(1), self._u16(1),
                             self._u16(1), b"v", self._u8(4), self._u8(1), self._u8(0), self._u32(5_000_000))
        with self.assertRaisesRegex(codec.CodecError, "diccionario"):
            codec.decode_columnar(cuerpo)

    def test_hostil_bitmap_corto(self):
        cuerpo = self._crudo(self.CAB, self._u32(1), self._u16(1), b"t", self._u32(1000), self._u16(1),
                             self._u16(1), b"v", self._u8(4), self._u8(0), self._u8(1))
        with self.assertRaisesRegex(codec.CodecError, "bitmap|truncado"):
            codec.decode_columnar(cuerpo)

    def test_hostil_varint_largo(self):
        cuerpo = self._crudo(self.CAB, self._u32(1), self._u16(1), b"t", self._u32(1), self._u16(1),
                             self._u16(1), b"v", self._u8(4), self._u8(1), self._u8(0),
                             self._u32(1), self._u16(1), b"x",
                             self._u8(0x80), self._u8(0x80), self._u8(0x80),
                             self._u8(0x80), self._u8(0x80), self._u8(0x80))
        with self.assertRaisesRegex(codec.CodecError, "varint"):
            codec.decode_columnar(cuerpo)

    def test_hostil_rle_inconsistente(self):
        cuerpo = self._crudo(self.CAB, self._u32(1), self._u16(1), b"t", self._u32(4), self._u16(1),
                             self._u16(1), b"v", self._u8(1), self._u8(3), self._u8(0x0F),
                             self._u32(1), self._u8(1), self._u32(10))
        with self.assertRaisesRegex(codec.CodecError, "rle"):
            codec.decode_columnar(cuerpo)

    def test_hostil_bytes_sobrantes(self):
        valido = self._crudo(self.CAB, self._u32(1), self._u16(1), b"t", self._u32(1), self._u16(1),
                             self._u16(1), b"a", self._u8(0))
        self.assertEqual(codec.decode_columnar(valido), {"t": [{"a": None}]})
        with self.assertRaisesRegex(codec.CodecError, "sobrantes"):
            codec.decode_columnar(valido + b"\x00")

    def test_payload_json(self):
        doc = load_file(os.path.join(FIXTURE, "sintetico-json.lwd"))
        self.assertEqual(len(doc["data"]["mixto"]), 40)
        self.assertEqual(doc["dataFormat"], "json")


class TestMotor(unittest.TestCase):
    def setUp(self):
        self.doc = documento_prueba()

    def test_query_basica_y_proyeccion(self):
        filas = self.doc.query("ventas", {"where": {"region": "Norte"}, "orderBy": ["id"]})
        self.assertEqual([f["id"] for f in filas], [1, 3])
        proj = self.doc.query("ventas", {"select": ["region", "monto"], "limit": 2})
        self.assertEqual(proj, [{"region": "Norte", "monto": 100}, {"region": "Sur", "monto": 50}])

    def test_operadores(self):
        d = self.doc
        self.assertEqual(len(d.query("ventas", {"where": {"monto": {">=": 75}}})), 3)
        self.assertEqual(len(d.query("ventas", {"where": {"monto": {"<": 75}}})), 1)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"in": ["Norte"]}}})), 2)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"notIn": ["Norte"]}}})), 2)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"like": "N.rte"}}})), 0)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"like": "N_rte"}}})), 2)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"like": "%orte"}}})), 2)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"ieq": "norte"}}})), 2)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"isNull": True}}})), 1)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"isNotNull": True}}})), 3)
        self.assertEqual(len(d.query("ventas", {"where": {"monto": {"between": [75, 100]}}})), 2)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"startsWith": "N"}}})), 2)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"endsWith": "te"}}})), 2)
        self.assertEqual(len(d.query("ventas", {"where": {"region": {"contains": "or"}}})), 2)
        self.assertEqual(len(d.query("ventas", {"where": {"id": {"!=": 1}}})), 3)
        self.assertEqual(len(d.query("ventas", {"where": {"meta": {"==": None}}})), 1)

    def test_operadores_logicos(self):
        d = self.doc
        self.assertEqual(len(d.query("ventas", {"where": {"$and": [{"region": "Norte"}, {"monto": {">": 100}}]}})), 1)
        self.assertEqual(len(d.query("ventas", {"where": {"$or": [{"region": "Sur"}, {"monto": 200}]}})), 2)
        self.assertEqual(len(d.query("ventas", {"where": {"$nor": [{"region": "Sur"}]}})), 3)
        self.assertEqual(len(d.query("ventas", {"where": {"$not": {"region": "Sur"}}})), 3)

    def test_agregados(self):
        r = self.doc.query({"from": "ventas", "select": [
            {"suma": {"fn": "sum", "field": "monto"}},
            {"media": {"fn": "avg", "field": "monto"}},
            {"min": {"fn": "min", "field": "monto"}},
            {"max": {"fn": "max", "field": "monto"}},
            {"mediana": {"fn": "median", "field": "monto"}},
            {"n": {"fn": "count"}},
            {"distintos": {"fn": "countDistinct", "field": "region"}},
        ]})
        self.assertEqual(r["rows"][0]["suma"], 425)
        self.assertEqual(r["rows"][0]["media"], 106.25)
        self.assertEqual(r["rows"][0]["min"], 50)
        self.assertEqual(r["rows"][0]["max"], 200)
        self.assertEqual(r["rows"][0]["mediana"], 87.5)
        self.assertEqual(r["rows"][0]["n"], 4)
        # null cuenta como valor distinto: Norte, Sur, None
        self.assertEqual(r["rows"][0]["distintos"], 3)

    def test_mediana_par_e_impar(self):
        d = self.doc
        self.assertEqual(d.query({"from": "ventas", "select": [{"m": {"fn": "median", "field": "id"}}]})["rows"][0]["m"], 2.5)
        tres = Document({"data": {"x": [{"v": 1}, {"v": 2}, {"v": 3}]}})
        self.assertEqual(tres.query({"from": "x", "select": [{"m": {"fn": "median", "field": "v"}}]})["rows"][0]["m"], 2)

    def test_distinct_tras_proyeccion(self):
        filas = self.doc.query("ventas", {"select": ["region"], "distinct": True})
        self.assertEqual(sorted(str(f["region"]) for f in filas), ["None", "Norte", "Sur"])

    def test_orderby_nulos_al_final(self):
        filas = self.doc.query("ventas", {"orderBy": [{"field": "region", "dir": "desc"}], "select": ["id"]})
        self.assertEqual([f["id"] for f in filas], [2, 1, 3, 4])
        filas_asc = self.doc.query("ventas", {"orderBy": ["region"], "select": ["id"]})
        self.assertEqual([f["id"] for f in filas_asc], [1, 3, 2, 4])

    def test_vistas_encadenadas_y_ciclo(self):
        r = self.doc.view("grandes")
        self.assertEqual([f["region"] for f in r["rows"]], ["Norte"])
        self.assertEqual(self.doc.view("por_region")["rows"][0]["total"], 300)
        self.doc.register_view({"name": "a", "fromView": "b"})
        self.doc.register_view({"name": "b", "fromView": "a"})
        with self.assertRaises(VistaError):
            self.doc.view("a")

    def test_groupby_exige_campos(self):
        with self.assertRaises(VistaError):
            self.doc.query({"from": "ventas", "groupBy": ["region"], "select": ["monto"]})

    def test_provenance_y_contrato(self):
        self.doc.provenance = {"ventas": {"source": "prueba"}}
        self.assertEqual(self.doc.provenance_for("ventas")["source"], "prueba")
        contrato = self.doc.agent_contract()
        self.assertEqual(contrato["format"], "livewebdoc")
        self.assertEqual(contrato["version"], "0.2")
        self.assertEqual(contrato["collections"][0]["name"], "ventas")

    def test_version_mayor_rechazada(self):
        with self.assertRaises(VistaError):
            Document({"version": "0.3", "data": {}})

    def test_csv(self):
        csv = self.doc.to_csv("ventas")
        lineas = csv.split("\n")
        self.assertEqual(lineas[0], "id,region,monto,activo,meta")
        self.assertIn('"{""a"":1}"', lineas[1])


class TestGobernanza(unittest.TestCase):
    def _doc(self):
        return Document({
            "schema": {"collections": {"c": {"key": "id", "fields": {"id": "number", "n": "string"}}}},
            "data": {"c": [{"id": 1, "n": "a"}, {"id": 2, "n": "b"}]},
            "meta": {"policies": {"c": {
                "required": ["id", "n"], "types": {"id": "number"}, "unique": ["n"], "maxRows": 3,
            }}},
        })

    def test_check_row_y_validate(self):
        d = self._doc()
        self.assertTrue(d.check_row("c", {"id": 1, "n": "a"})["ok"])
        mal = d.check_row("c", {"id": "x", "n": None})
        self.assertFalse(mal["ok"])
        self.assertEqual({v["code"] for v in mal["violations"]}, {"required", "type"})
        self.assertTrue(d.validate("c")["ok"])

    def test_unique_y_maxrows_en_escritura(self):
        d = self._doc()
        with self.assertRaises(PolicyError) as ctx:
            d.insert("c", {"id": 3, "n": "a"})
        self.assertEqual(ctx.exception.code, "unique")
        d.insert("c", {"id": 3, "n": "c"})
        with self.assertRaises(PolicyError) as ctx2:
            d.insert("c", {"id": 4, "n": "d"})
        self.assertEqual(ctx2.exception.code, "maxRows")

    def test_readonly_e_inmutable(self):
        d = Document({"data": {"x": [{"id": 1}]},
                      "meta": {"policies": {"x": {"readOnly": True}}}})
        with self.assertRaises(PolicyError) as ctx:
            d.insert("x", {"id": 2})
        self.assertEqual(ctx.exception.code, "readOnly")
        d2 = Document({"data": {"x": [{"id": 1}]},
                       "meta": {"policies": {"x": {"immutable": True}}}})
        d2.insert("x", {"id": 2})
        with self.assertRaises(PolicyError) as ctx2:
            d2.update("x", 1, {"id": 9})
        self.assertEqual(ctx2.exception.code, "immutable")

    def test_no_export(self):
        d = Document({"data": {"a": [{"id": 1}], "b": [{"id": 2}]},
                      "meta": {"policies": {"b": {"noExport": True}}}})
        exp = d.export()
        self.assertIn("a", exp["data"])
        self.assertNotIn("b", exp["data"])
        self.assertEqual(exp["excludedFromExport"], ["b"])

    def test_state_signature_es_contenido_no_historial(self):
        a = Document({"data": {"v": [{"id": 1, "n": "a"}, {"id": 2, "n": "b"}]},
                      "meta": {"name": "firma"}})
        b = Document({"data": {"v": [{"n": "a", "id": 1}, {"n": "b", "id": 2}]},
                      "meta": {"name": "firma"}})
        self.assertEqual(a.state_signature(), b.state_signature())
        self.assertIn('"excluida":false', a.state_signature())
        self.assertNotIn("nodeId", a.state_signature())
        self.assertNotIn("revision", a.state_signature())

    def test_state_signature_cambia_con_el_contenido(self):
        a = Document({"data": {"v": [{"id": 1, "n": "a"}]}})
        b = Document({"data": {"v": [{"id": 1, "n": "b"}]}})
        self.assertNotEqual(a.state_signature(), b.state_signature())

    def test_state_signature_independiente_del_orden_de_filas(self):
        """Dos réplicas convergentes deben firmar igual sea cual sea el orden
        del array: el orden no es parte del contenido (LWD-AUD-006)."""
        a = Document({"data": {"v": [{"id": 1, "n": "a"}, {"id": 2, "n": "b"}]}})
        b = Document({"data": {"v": [{"id": 2, "n": "b"}, {"id": 1, "n": "a"}]}})
        self.assertEqual(a.state_signature(), b.state_signature())

    def test_state_signature_claves_no_ascii_igual_que_js(self):
        """`json.dumps` no debe escapar los no ASCII: si no, la firma de Python
        distaría de la de JavaScript para la misma clave."""
        d = Document({"data": {"á": [{"id": 1}], "b": [{"id": 2}]}})
        self.assertIn('{"b":{"excluida":false,"filas":[{"id":2}]},'
                      '"á":{"excluida":false,"filas":[{"id":1}]}}', d.state_signature())

    def test_state_signature_firma_un_campo_llamado_crdt(self):
        """Un campo de fila llamado `crdt` es un dato del usuario: eliminarlo
        haría que dos filas distintas firmaran igual."""
        a = Document({"data": {"v": [{"id": 1, "crdt": "x"}]}})
        b = Document({"data": {"v": [{"id": 1}]}})
        self.assertNotEqual(a.state_signature(), b.state_signature())
        self.assertIn("crdt", a.state_signature())

    def test_state_signature_noexport(self):
        d = Document({"data": {"v": [{"id": 1, "secreto": "xyz"}]},
                      "meta": {"policies": {"v": {"noExport": True}}}})
        firma = d.state_signature()
        self.assertIn('"excluida":true', firma)
        self.assertIn("xyz", firma)


if __name__ == "__main__":
    unittest.main()
