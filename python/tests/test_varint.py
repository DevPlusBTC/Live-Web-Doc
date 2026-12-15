"""Conformidad Python↔JS del varint, contra el corpus versionado.

El corpus (`tests/fixtures/codec-vectores.json.gz`) es la definición de
referencia: mismo resultado esperado en ambos runtimes. Sin él, el corpus
solo mediría la coherencia entre dos copias del mismo error.
"""
import gzip
import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "python"))
from lwdpy.codec import CodecError, probar_varint  # noqa: E402

FIXTURE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "tests"
    / "fixtures"
    / "codec-vectores.json.gz"
)


class TestVarintPython(unittest.TestCase):
    def test_corpus_completo(self) -> None:
        vectores = json.loads(gzip.decompress(FIXTURE.read_bytes()).decode("utf8"))
        self.assertGreater(len(vectores), 20000)
        for caso in vectores:
            data = bytes(caso["bytes"])
            if caso["ok"]:
                self.assertEqual(probar_varint(data), caso["valor"], caso["bytes"])
            else:
                with self.assertRaises(CodecError, msg=repr(caso["bytes"])):
                    probar_varint(data)

    def test_caso_limite_32_bits(self) -> None:
        self.assertEqual(probar_varint(bytes([0xFF, 0xFF, 0xFF, 0xFF, 0x0F])), 0xFFFFFFFF)
        with self.assertRaises(CodecError):
            probar_varint(bytes([0xFF, 0xFF, 0xFF, 0xFF, 0x10]))

    def test_no_trunca_ni_enmascara(self) -> None:
        # Regresión AUD-011: la variante truncante convertía >u32 en un valor
        # de 32 bits en lugar de rechazarlo.
        for bytes_ in ([0x80, 0x80, 0x80, 0x80, 0x10], [0xFF] * 6, [0x80]):
            with self.assertRaises(CodecError, msg=repr(bytes_)):
                probar_varint(bytes(bytes_))


if __name__ == "__main__":
    unittest.main(verbosity=2)
