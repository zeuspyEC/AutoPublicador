"""Pruebas del servidor propio (sin red: las fuentes oficiales se prueban con sus lectores; el resto con un cliente real
de aiohttp contra la app en memoria).   .venv\\Scripts\\python -m unittest pruebas_servidor -v"""
import json
import tempfile
import unittest
from pathlib import Path

from aiohttp.test_utils import AioHTTPTestCase

import servidor as s

JPEG = bytes.fromhex("ffd8ffe000104a46494600010100000100010000ffc0001108000a001403012200021101031101ffd9")  # 20×10
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + (64).to_bytes(4, "big") + (48).to_bytes(4, "big") + b"\x08\x02\x00\x00\x00"


class Lectores(unittest.TestCase):
    def test_placas(self):
        self.assertEqual(s.variantes_placa("PJT512"), ["PJT0512", "PJT512"])
        self.assertTrue(s.placa_valida("IA123B") and s.placa_valida("ABC1234") and not s.placa_valida("AB12"))
        self.assertEqual(s.normalizar("abc-1234"), "ABC1234")

    def test_sin_datos_personales(self):
        d = s.sin_datos_personales({"descripcionMarca": "KIA", "nombrePropietario": "X", "cedula": "1", "lista": [{"direccion": "y", "anio": 2020}], "nombreClase": "AUTOMOVIL"})
        self.assertEqual(d, {"descripcionMarca": "KIA", "lista": [{"anio": 2020}], "nombreClase": "AUTOMOVIL"})

    def test_atm(self):
        html = ("<div>MARCA : CHEVROLET MODELO : CORSA 5P A/C 1. AÑO : 2002</div><table><tbody>"
                "<tr><td>RENOVACI&Oacute;N</td><td>21-08-2025</td><td>APROBADO</td><td>1</td></tr></tbody></table>")
        r = s.leer_atm(html)
        self.assertEqual((r["marca"], r["modelo"], r["anio"]), ("CHEVROLET", "CORSA 5P A/C 1.", "2002"))
        self.assertEqual(r["revisiones"][0], {"observacion": "RENOVACI&Oacute;N", "fecha": "2025-08-21", "estado": "APROBADO", "revision": 1})
        self.assertIsNone(s.leer_atm("<html>sin datos</html>"))

    def test_amt(self):
        det = {"revision": {"kilometraje": "175.729", "numCertificado": "C1", "fechaEmision": "2025-06-10T10:00"},
               "defectosVisuales": [{"descripcionMaquina": " PARABRISAS ", "descCausa": "Grave", "codigoCausa": "GRV", "unidadMedida": "***", "descripcion": "golpe"}],
               "defectosMedibles": [{"descripcionMaquina": "FRENO", "descCausa": "OK", "codigoCausa": "OK", "unidadMedida": "%", "valorMedido": "1234.5"}]}
        r = s.leer_detalle_amt(det)
        self.assertEqual((r["kilometraje"], r["pruebas"], r["emision"]), (175729, 2, "2025-06-10"))
        self.assertEqual(r["defectos"], [{"tipo": "Visual", "elemento": "PARABRISAS", "resultado": "Grave", "defecto": True, "valor": None, "nota": "golpe"}])
        self.assertEqual(r["mediciones"][1]["valor"], "1.234,5 %")

    def test_imagenes(self):
        self.assertEqual(s.medidas_imagen(JPEG), ("jpeg", 20, 10))
        self.assertEqual(s.medidas_imagen(PNG), ("png", 64, 48))
        self.assertEqual(s.medidas_imagen(b"GIF89a"), (None, None, None))

    def test_resumen_pagos(self):
        r = s.resumir_pagos([{"fechaDePago": "2020-01-02", "tipoDeuda": "TRANSFERENCIA"}, {"fechaDePago": "2024-05-06", "tipoDeuda": "MATRICULA"}])
        self.assertEqual(r, {"totalPagos": 2, "traspasos": 1, "ultimoTraspaso": "2020-01-02", "primerPago": "2020-01-02", "ultimoPago": "2024-05-06"})


class Api(AioHTTPTestCase):
    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        app = s.crear_app(Path(self.tmp.name))
        self.clave = app[s.CLAVE_ACCESO]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def h(self, **extra):
        return {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io", **extra}

    async def test_clave_y_cors(self):
        r = await self.client.get("/catalogo")
        self.assertEqual(r.status, 401)
        r = await self.client.options("/catalogo", headers={"Origin": "https://zeuspyec.github.io", "Access-Control-Request-Private-Network": "true"})
        self.assertEqual(r.headers.get("Access-Control-Allow-Origin"), "https://zeuspyec.github.io")
        self.assertEqual(r.headers.get("Access-Control-Allow-Private-Network"), "true")
        self.assertIn("X-Clave", r.headers.get("Access-Control-Allow-Headers"))
        r = await self.client.get("/salud", headers={"Origin": "https://otro-sitio.com"})
        self.assertNotIn("Access-Control-Allow-Origin", r.headers)
        self.assertEqual((await self.client.get("/consulta/AB12")).status, 400)

    async def test_catalogo_fotos_y_tiempo_real(self):
        ws = await self.client.ws_connect(f"/ws?clave={self.clave}")
        self.assertEqual((await ws.receive_json())["tipo"], "hola")
        u = {"placa": "ABC1234", "precio": 3990, "agregado": "2026-11-28", "kilometraje": "150000", "ajeno": "se descarta"}
        r = await self.client.put("/catalogo/ABC1234", json=u, headers=self.h(**{"X-Cliente": "tel-1"}))
        self.assertEqual(r.status, 200)
        ev = await ws.receive_json()
        self.assertEqual((ev["tipo"], ev["unidad"]["precio"], ev["origen"]), ("unidad", 3990, "tel-1"))
        self.assertNotIn("ajeno", ev["unidad"])
        self.assertEqual((await self.client.put("/catalogo/ABC1234", json={"placa": "OTRA123", "precio": 1}, headers=self.h())).status, 400)

        r = await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h(**{"Content-Type": "image/jpeg"}))
        f1 = await r.json()
        self.assertEqual((r.status, f1["ancho"], f1["alto"], f1["orden"]), (201, 20, 10, 0))
        self.assertEqual((await ws.receive_json())["tipo"], "fotos")
        f2 = await (await self.client.post("/fotos/ABC1234", data=PNG, headers=self.h())).json()
        await ws.receive_json()
        self.assertEqual((await self.client.post("/fotos/ABC1234", data=b"no es imagen", headers=self.h())).status, 400)

        r = await self.client.put("/fotos/ABC1234/orden", json={"ids": [f2["id"], f1["id"]]}, headers=self.h())
        self.assertEqual([f["id"] for f in await r.json()], [f2["id"], f1["id"]])
        self.assertEqual([f["id"] for f in (await ws.receive_json())["fotos"]], [f2["id"], f1["id"]])
        img = await self.client.get(f1["url"])
        self.assertEqual((img.status, await img.read()), (200, JPEG))
        self.assertEqual((await self.client.get("/fotos/ABC1234/" + "0" * 32 + ".jpg")).status, 404)

        cat = await (await self.client.get("/catalogo", headers=self.h())).json()
        self.assertEqual([u["placa"] for u in cat["unidades"]], ["ABC1234"])
        self.assertEqual(len(cat["fotos"]["ABC1234"]), 2)
        self.assertGreaterEqual(cat["revision"], 4)

        self.assertEqual((await self.client.delete(f"/fotos/ABC1234/{f1['id']}", headers=self.h())).status, 200)
        self.assertEqual(len((await ws.receive_json())["fotos"]), 1)
        self.assertEqual((await self.client.delete("/catalogo/ABC1234", headers=self.h())).status, 200)
        self.assertEqual(await ws.receive_json() | {"revision": 0}, {"tipo": "borrada", "placa": "ABC1234", "revision": 0, "origen": None})
        self.assertFalse(any((Path(self.tmp.name) / "fotos" / "ABC1234").glob("*.jpg")))
        await ws.close()

    async def test_cache_de_consultas(self):
        alm = self.app[s.CLAVE_APP]
        alm.cache_guardar("consulta/ABC1234", {"placa": "ABC1234", "sri": {"encontrada": True}, "atm": {"encontrada": False}})
        r = await self.client.get("/consulta/ABC1234")
        self.assertEqual((r.headers["X-Cache"], (await r.json())["placa"]), ("HIT", "ABC1234"))


class ApiConsultasConClave(Api):
    """Teléfono-servidor o abierto a internet: las consultas también piden la clave."""
    async def get_application(self):
        self._antes, s.CONSULTAS_CON_CLAVE = s.CONSULTAS_CON_CLAVE, True
        try:
            return await super().get_application()
        finally:
            s.CONSULTAS_CON_CLAVE = self._antes

    async def test_clave_y_cors(self):
        self.assertEqual((await self.client.get("/consulta/ABC1234")).status, 401)
        self.assertEqual((await self.client.get("/amt/ABC1234")).status, 401)
        self.assertEqual((await self.client.get("/placa/ABC1234")).status, 401)
        self.assertTrue((await (await self.client.get("/salud")).json())["consultasConClave"])

    async def test_cache_de_consultas(self):
        self.app[s.CLAVE_APP].cache_guardar("consulta/ABC1234", {"placa": "ABC1234", "sri": {"encontrada": True}, "atm": {"encontrada": False}})
        r = await self.client.get("/consulta/ABC1234", headers=self.h())
        self.assertEqual((r.status, (await r.json())["placa"]), (200, "ABC1234"))


class Redes(unittest.TestCase):
    """AP_SOLO_TAILSCALE=1: solo el propio equipo y Tailscale (cifrado); el Wi-Fi de casa queda fuera."""

    def test_solo_tailscale(self):
        import os
        os.environ["AP_SOLO_TAILSCALE"] = "1"
        try:
            for ip in ("127.0.0.1", "::1", "100.76.1.2", "::ffff:100.70.0.9", "fd7a:115c:a1e0::5"):
                self.assertTrue(s.cliente_permitido(ip), ip)
            for ip in ("192.168.1.20", "10.0.0.5", "172.20.0.3", "8.8.8.8", "", None, "basura"):
                self.assertFalse(s.cliente_permitido(ip), ip)
        finally:
            del os.environ["AP_SOLO_TAILSCALE"]
        self.assertTrue(s.cliente_permitido("192.168.1.20"))  # sin el ajuste: como antes


class Proteccion(Api):
    """Freno a la clave, clave en la dirección solo para /ws y salud discreta por el túnel."""

    async def test_freno_tras_10_fallos_por_cliente(self):
        s.FALLOS_CLAVE.clear()
        # La misma clave vieja muchas veces (una app reintentando) no bloquea
        for _ in range(30):
            self.assertEqual((await self.client.get("/catalogo", headers={"X-Clave": "vieja"})).status, 401)
        self.assertEqual((await self.client.get("/catalogo", headers=self.h())).status, 200)
        s.FALLOS_CLAVE.clear()
        for i in range(10):  # 10 claves distintas = alguien adivinando
            self.assertEqual((await self.client.get("/catalogo", headers={"X-Clave": f"mala{i}"})).status, 401)
        self.assertEqual((await self.client.get("/catalogo", headers={"X-Clave": "otra"})).status, 429)
        self.assertEqual((await self.client.get("/catalogo", headers=self.h())).status, 429)  # bloqueado aunque acierte
        # Por el túnel cuenta la IP real que informa Cloudflare: otro visitante no queda bloqueado
        otra = {"X-Clave": self.clave, "Cf-Connecting-Ip": "203.0.113.7"}
        self.assertEqual((await self.client.get("/catalogo", headers=otra)).status, 200)
        s.FALLOS_CLAVE.clear()

    async def test_clave_en_la_direccion_solo_para_ws(self):
        s.FALLOS_CLAVE.clear()
        self.assertEqual((await self.client.get(f"/catalogo?clave={self.clave}")).status, 401)
        ws = await self.client.ws_connect(f"/ws?clave={self.clave}")
        await ws.close()
        s.FALLOS_CLAVE.clear()

    async def test_puerta_fija(self):
        """Con AP_PUERTA_SECRETO: por el túnel solo entra la puerta (con su marca); la IP real cuenta para el freno."""
        import os
        os.environ["AP_PUERTA_SECRETO"] = "secreto-de-prueba"
        s.FALLOS_CLAVE.clear()
        try:
            tunel = {"Cf-Ray": "x", "Cf-Connecting-Ip": "198.51.100.1"}
            r = await self.client.get("/catalogo", headers={**self.h(), **tunel})
            self.assertEqual(r.status, 403)  # alguien que descubrió el túnel y entra sin la puerta
            puerta = {**tunel, "X-AP-Puerta": "secreto-de-prueba", "X-AP-Cliente": "203.0.113.50"}
            r = await self.client.get("/catalogo", headers={**self.h(), **puerta})
            self.assertEqual((r.status, r.headers.get("X-AP-Servidor")), (200, "1"))
            self.assertEqual((await self.client.get("/catalogo", headers={**tunel, "X-AP-Puerta": "mala"})).status, 403)
            for _ in range(10):
                await self.client.get("/catalogo", headers={**puerta, "X-Clave": f"mala{_}"})
            self.assertEqual((await self.client.get("/catalogo", headers={**self.h(), **puerta})).status, 429)
            otro = {**puerta, "X-AP-Cliente": "203.0.113.51"}  # otro cliente detrás de la misma puerta: no se bloquea
            self.assertEqual((await self.client.get("/catalogo", headers={**self.h(), **otro})).status, 200)
            # Sin túnel (Tailscale o el propio teléfono) todo sigue igual
            self.assertEqual((await self.client.get("/catalogo", headers=self.h())).status, 200)
        finally:
            del os.environ["AP_PUERTA_SECRETO"]
            s.FALLOS_CLAVE.clear()

    async def test_salud_por_el_tunel_sin_detalles_internos(self):
        j = await (await self.client.get("/salud", headers={"Cf-Ray": "x", "Cf-Connecting-Ip": "203.0.113.7"})).json()
        self.assertTrue(j["ok"])
        for k in ("red", "fuentes", "conectados"):
            self.assertNotIn(k, j)
        self.assertIn("red", await (await self.client.get("/salud")).json())  # en la red propia, completo


if __name__ == "__main__":
    unittest.main()
