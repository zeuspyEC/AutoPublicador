"""Consultas al SRI con respuestas simuladas: lo que no se pudo consultar nunca se informa como «no hay» ni se guarda en
caché, y un bloqueo (403/429) o una caída no se informan como «la placa no existe»."""
import asyncio
import tempfile
import unittest
from pathlib import Path

from aiohttp import ClientError

import servidor as s


class SriFalso(s.Fuentes):
    def __init__(self, respuestas):
        super().__init__(None)
        self.respuestas = respuestas  # fragmento de la URL → (estado, datos) o una excepción

    async def _json(self, metodo, url, ms, **kw):
        for fragmento, r in self.respuestas.items():
            if fragmento in url:
                if isinstance(r, Exception):
                    raise r
                return r
        return 404, None


BASE = (200, {"codigoVehiculo": 77, "descripcionMarca": "TOYOTA"})


class Sri(unittest.TestCase):
    def consultar(self, respuestas):
        return asyncio.run(SriFalso(respuestas).sri_directo("PRB0123"))

    def test_completo(self):
        r = self.consultar({"BaseVehiculo": BASE, "ConsultaRubros": (200, []), "consultaPagos": (200, []), "CuotasImpAmbiental": (200, [])})
        self.assertTrue(r["encontrada"])
        self.assertNotIn("incompleto", r)

    def test_rubros_que_fallan_no_son_sin_deudas(self):
        r = self.consultar({"BaseVehiculo": BASE, "ConsultaRubros": asyncio.TimeoutError(), "consultaPagos": (200, []), "CuotasImpAmbiental": (503, None)})
        self.assertTrue(r["encontrada"])
        self.assertEqual(sorted(r["incompleto"]), ["planExcepcional", "rubros"])

    def test_sin_contenido_es_una_respuesta_completa(self):
        """RC-29: el SRI contesta 204 cuando consultó y no hay nada. Tomarlo por falla frenaba la actualización diaria."""
        r = self.consultar({"BaseVehiculo": BASE, "ConsultaRubros": (204, None), "consultaPagos": (200, []), "CuotasImpAmbiental": (204, None)})
        self.assertNotIn("incompleto", r)
        self.assertEqual((r["rubros"], r["planExcepcional"]), ([], []))

    def test_bloqueo_no_es_placa_inexistente(self):
        for estado in (403, 429, 500):
            with self.assertRaises(ClientError):
                self.consultar({"BaseVehiculo": (estado, None)})

    def test_inexistente_de_verdad(self):
        r = self.consultar({"BaseVehiculo": (404, None)})
        self.assertFalse(r["encontrada"])
        self.assertIn("no tiene registrada", r["error"])


class CacheConsulta(unittest.TestCase):
    def test_cache_vieja_se_limpia_al_encender(self):
        with tempfile.TemporaryDirectory() as d:
            alm = s.Almacen(Path(d))
            self.assertIsNotNone(alm.generacion())
            alm.cache_guardar("consulta/PRB0123", {"viejo": True})
            alm.db.execute("UPDATE cache SET guardado = guardado - 8 * 86400")
            alm.db.commit()
            alm.db.close()
            alm = s.Almacen(Path(d))  # al encender se limpia la caché de más de 7 días
            self.assertIsNone(alm.db.execute("SELECT 1 FROM cache").fetchone())
            alm.db.close()


if __name__ == "__main__":
    unittest.main()
