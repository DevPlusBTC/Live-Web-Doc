"""Parser ``.lwd`` (HTML) de la implementación Python.

AUD-018 (P2): el parser debía leer el HTML como lo lee el runtime de referencia
(``src/lwd.js``). Estas pruebas fijan las tres divergencias reales encontradas
con un diferencial JS↔Python: atributos con comillas simples o sin comillas,
un ``>`` dentro de un atributo entrecomillado y comentarios dentro del bloque.
"""

from __future__ import annotations

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lwdpy.parser import load_file  # noqa: E402


def escribir(cuerpo: str) -> str:
    fd, ruta = tempfile.mkstemp(suffix=".lwd")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write("<!doctype html><html><body>" + cuerpo + "</body></html>")
    return ruta


class TestParserHTML(unittest.TestCase):
    def test_atributos_con_comillas_simples(self):
        ruta = escribir("<lwd-view name='v' description='x'></lwd-view>"
                        '<lwd-schema>{"collections":{}}</lwd-schema>')
        try:
            doc = load_file(ruta)
            self.assertEqual([v["name"] for v in doc["views"]], ["v"])
            self.assertEqual(doc["views"][0]["description"], "x")
        finally:
            os.unlink(ruta)

    def test_view_offset_limit_cero(self):
        """AUD-019-03: el 0 es un valor válido, no una ausencia."""
        ruta = escribir('<lwd-view name="v">{"offset":0,"limit":0}</lwd-view>'
                        '<lwd-schema>{"collections":{}}</lwd-schema>')
        try:
            doc = load_file(ruta)
            vista = doc["views"][0]
            self.assertEqual(vista["offset"], 0)
            self.assertEqual(vista["limit"], 0)
        finally:
            os.unlink(ruta)

    def test_view_sin_offset_limit_es_none(self):
        ruta = escribir('<lwd-view name="v"></lwd-view>'
                        '<lwd-schema>{"collections":{}}</lwd-schema>')
        try:
            doc = load_file(ruta)
            self.assertIsNone(doc["views"][0]["offset"])
            self.assertIsNone(doc["views"][0]["limit"])
        finally:
            os.unlink(ruta)

    def test_atributos_sin_comillas(self):
        ruta = escribir('<lwd-view name=v></lwd-view>'
                        '<lwd-schema>{"collections":{}}</lwd-schema>')
        try:
            doc = load_file(ruta)
            self.assertEqual([v["name"] for v in doc["views"]], ["v"])
        finally:
            os.unlink(ruta)

    def test_mayor_dentro_de_un_atributo(self):
        # La etiqueta no puede cortarse en el `>` del valor: el cuerpo sigue
        # siendo el JSON del bloque.
        ruta = escribir('<lwd-view name="v" title="a>b">{"from":"t"}</lwd-view>'
                        '<lwd-schema>{"collections":{}}</lwd-schema>')
        try:
            doc = load_file(ruta)
            self.assertEqual(doc["views"][0]["name"], "v")
            self.assertEqual(doc["views"][0]["from"], "t")
        finally:
            os.unlink(ruta)

    def test_comentario_dentro_del_bloque(self):
        # El runtime excluye los comentarios del `textContent`.
        ruta = escribir('<lwd-schema><!-- c -->{"collections":{"t":{"key":"id"}}}</lwd-schema>')
        try:
            doc = load_file(ruta)
            self.assertIn("t", doc["schema"]["collections"])
        finally:
            os.unlink(ruta)

    def test_meta_sin_comillas(self):
        ruta = escribir('<meta name=livewebdoc content=0.2>'
                        '<lwd-schema>{"collections":{}}</lwd-schema>')
        try:
            doc = load_file(ruta)
            self.assertEqual(doc["version"], "0.2")
        finally:
            os.unlink(ruta)

    def test_atributos_en_minuscula(self):
        # El DOM normaliza los nombres de atributo a minúscula.
        ruta = escribir('<lwd-view NAME="v" DESCRIPTION="t">{"from":"t"}</lwd-view>'
                        '<lwd-schema>{"collections":{}}</lwd-schema>')
        try:
            doc = load_file(ruta)
            self.assertEqual(doc["views"][0]["name"], "v")
            self.assertEqual(doc["views"][0]["description"], "t")
        finally:
            os.unlink(ruta)


if __name__ == "__main__":
    unittest.main()
