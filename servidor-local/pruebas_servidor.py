"""Pruebas del servidor propio (sin red: las fuentes oficiales se prueban con sus lectores; el resto con un cliente real
de aiohttp contra la app en memoria).   .venv\\Scripts\\python -m unittest pruebas_servidor -v"""
import asyncio
import hashlib
import os
from urllib.parse import quote
import sqlite3
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from aiohttp.test_utils import AioHTTPTestCase

import servidor as s


def uuid_texto() -> str:
    import uuid
    return str(uuid.uuid4())

JPEG = bytes.fromhex("ffd8ffe000104a46494600010100000100010000ffc0001108000a001403012200021101031101ffd9")  # 20×10
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + (64).to_bytes(4, "big") + (48).to_bytes(4, "big") + b"\x08\x02\x00\x00\x00"


class ExcepcionDeSeguridad(unittest.TestCase):
    """El control de GitHub exceptúa CVE-2026-137940 (Pillow 13.0.0) porque solo afecta a quien usa ImageMath."""
    AQUI = Path(__file__).resolve().parent

    def test_el_servidor_no_usa_la_funcion_afectada(self):
        usan = [p.name for p in self.AQUI.glob("*.py") if p.name != Path(__file__).name and "ImageMath" in p.read_text(encoding="utf-8")]
        self.assertEqual(usan, [], "usa ImageMath: la excepción de CVE-2026-137940 ya no vale")

    def test_la_excepcion_se_quita_al_actualizar_pillow(self):
        flujos = "".join(p.read_text(encoding="utf-8") for p in (self.AQUI.parent / ".github" / "workflows").glob("*.yml"))
        if "--ignore-vuln CVE-2026-137940" in flujos:
            self.assertIn("pillow==13.0.0", (self.AQUI / "requisitos-fotos.txt").read_text(encoding="utf-8").splitlines(),
                          "Pillow cambió: quita la excepción de CVE-2026-137940 del flujo de GitHub")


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
        # RC-45: abrir la app o mirar /salud no es usarla; pedir fotos o guardar, sí
        self.assertGreater((await (await self.client.get("/salud")).json())["sinUso"], 3600)
        await self.client.get("/fotos/PBA1234")
        self.assertLess((await (await self.client.get("/salud")).json())["sinUso"], 5)
        r = await self.client.get("/salud", headers={"Origin": "https://otro-sitio.com"})
        self.assertNotIn("Access-Control-Allow-Origin", r.headers)
        self.assertEqual((await self.client.get("/consulta/AB12")).status, 400)

    async def test_catalogo_fotos_y_tiempo_real(self):
        ws = await self.client.ws_connect("/ws")  # la clave va en el primer mensaje, no en la dirección
        await ws.send_json({"tipo": "clave", "clave": self.clave})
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

    async def test_foto_bomba_rechazada(self):
        """Una imagen chica en bytes pero enorme en píxeles agotaría la memoria del teléfono al decodificarla."""
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-05"}, headers=self.h())
        bomba = PNG[:16] + (20000).to_bytes(4, "big") + (20000).to_bytes(4, "big") + PNG[24:]  # cabecera PNG de 20000×20000 px
        r = await self.client.post("/fotos/ABC1234", data=bomba, headers=self.h(**{"Content-Type": "image/png"}))
        self.assertEqual(r.status, 400)
        self.assertIn("megapíxeles", (await r.json())["error"])

    async def test_cuerpos_rotos_dan_400_no_500(self):
        """Fallas provocadas a propósito (auditoría 2026-12-05): «Sedán» en Latin-1 daba 500 al guardar un vehículo."""
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-05"}, headers=self.h())
        roto = '{"placa": "ABC1234", "precio": 1, "color": "Sedán"}'.encode("latin-1")
        for metodo, ruta, cuerpo in [("PUT", "/catalogo/ABC1234", roto), ("PUT", "/catalogo/ABC1234", b"{no es json"),
                                     ("PUT", "/fotos/ABC1234/orden", b"[1, 2]"), ("PUT", "/fotos/ABC1234/orden", b'{"ids": "abc"}'),
                                     ("POST", "/catalogo/unir", b"[]"), ("POST", "/catalogo/papelera/ABC1234", b"5")]:
            r = await self.client.request(metodo, ruta, data=cuerpo, headers=self.h(**{"Content-Type": "application/json", "X-Operacion": uuid_texto()}))
            self.assertEqual(r.status, 400, (metodo, ruta, cuerpo, await r.text()))

    async def test_cache_de_consultas(self):
        alm = self.app[s.CLAVE_APP]
        alm.cache_guardar("consulta/ABC1234", {"placa": "ABC1234", "sri": {"encontrada": True}, "atm": {"encontrada": False}})
        r = await self.client.get("/consulta/ABC1234")
        self.assertEqual((r.headers["X-Cache"], (await r.json())["placa"]), ("HIT", "ABC1234"))


class FotosReducidas(AioHTTPTestCase):
    """«?lado=N»: el PDF y las miniaturas piden solo los píxeles que muestran (una foto real de 1600 px).
    Las versiones reducidas van fuera de la carpeta de datos (no entran en respaldos) y se borran con su foto."""

    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.datos = Path(self.tmp.name) / "datos"  # como en el teléfono: ~/autopublicador/datos
        app = s.crear_app(self.datos)
        self.clave = app[s.CLAVE_ACCESO]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def test_lado_pedido(self):
        self.assertEqual([s.lado_pedido(x) for x in (None, "", "abc", "0", "-5", "1", "820", "840", "841", "9999")],
                         [0, 0, 0, 0, 0, 120, 840, 840, 960, 1560])

    @unittest.skipIf(s.Image is None, "sin Pillow")
    async def test_entrega_reducida_y_borra(self):
        import io
        from PIL import Image
        b = io.BytesIO()
        Image.new("RGB", (1600, 1200), (30, 90, 200)).save(b, "JPEG", quality=90)
        original = b.getvalue()
        h = {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io", "Content-Type": "image/jpeg"}
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-05"}, headers={k: v for k, v in h.items() if k != "Content-Type"})
        r0 = await self.client.post("/fotos/ABC1234", data=original, headers=h)
        f = await r0.json()
        self.assertEqual(r0.status, 201, f)

        r = await self.client.get(f["url"] + "?lado=820")
        cuerpo = await r.read()
        self.assertEqual(r.status, 200)
        self.assertEqual(Image.open(io.BytesIO(cuerpo)).size, (1120, 840))  # lado corto 840 (múltiplo de 120)
        self.assertLess(len(cuerpo), len(original))
        self.assertIn("immutable", r.headers["Cache-Control"])
        reducida = Path(self.tmp.name) / "fotos-reducidas" / "ABC1234" / f"{f['id']}.840.jpg"
        self.assertTrue(reducida.exists())
        self.assertFalse(list((self.datos / "fotos").rglob("*.840.jpg")))  # nada en la carpeta de datos

        self.assertEqual(await (await self.client.get(f["url"] + "?lado=820")).read(), cuerpo)  # la segunda, de la caché
        self.assertEqual(await (await self.client.get(f["url"] + "?lado=1560")).read(), original)  # no se agranda
        self.assertEqual(await (await self.client.get(f["url"])).read(), original)
        self.assertEqual(await (await self.client.get(f["url"] + "?lado=x")).read(), original)

        self.assertEqual((await self.client.delete(f"/fotos/ABC1234/{f['id']}", headers=h)).status, 200)
        self.assertFalse(reducida.exists())


class Encuadre(unittest.TestCase):
    """Cuál es el vehículo protagonista de la foto (criterio medido con las 302 fotos reales del catálogo, 2026-12-05)."""

    def test_protagonista(self):
        import encuadre as en
        D = en.Deteccion
        grande_centro = D(300, 250, 1300, 950, 0.9, 2)
        fondo = D(1350, 300, 1590, 420, 0.95, 2)  # carro de fondo, en el borde y pequeño
        self.assertIs(en.protagonista([fondo, grande_centro], 1600, 1200), grande_centro)
        # Interior con un carro que se ve por la ventana (puntaje bajo): sin encuadre, la foto va centrada como siempre
        self.assertIsNone(en.protagonista([D(1100, 100, 1500, 400, 0.44, 2)], 1600, 1200))
        self.assertIsNone(en.protagonista([D(0, 0, 60, 60, 0.99, 2)], 1600, 1200))  # diminuto
        self.assertIsNone(en.protagonista([], 1600, 1200))

    def test_fotos_reales_de_cerca_y_de_fondo(self):
        """Cajas tal cual las dio el detector en fotos reales del catálogo (fracciones de la foto, criterio 2)."""
        import encuadre as en
        D = lambda x1, y1, x2, y2, p: en.Deteccion(x1, y1, x2, y2, p, 2)
        # Interior con la puerta abierta (#9) y tablero (#41): «un carro» que llena la foto → completa, sin recorte
        self.assertIsNone(en.protagonista([D(0, 0, 1, 0.98, 0.78)], 1, 1))
        self.assertIsNone(en.protagonista([D(0, 0.23, 1, 0.99, 0.70)], 1, 1))
        # Interior (#231) tal como lo vio el teléfono: el parabrisas «llena» la foto (0,43) y por él se ve un carro (0,62)
        self.assertIsNone(en.protagonista([D(0, 0, 1, 1, 0.43), D(0.21, 0.08, 0.59, 0.38, 0.62)], 1, 1))
        # Motor (#75): el único «carro» es uno del fondo, cortado por el borde y lejos del centro → completa
        self.assertIsNone(en.protagonista([D(0, 0.18, 0.16, 0.51, 0.84)], 1, 1))
        # Exterior (#47): se elegía el carro azul de al lado; ahora el blanco del centro (0,56, grande, entero y central)
        blanco = D(0.10, 0.22, 0.89, 0.77, 0.56)
        self.assertIs(en.protagonista([D(0.05, 0.29, 0.23, 0.44, 0.88), D(0.57, 0.11, 1, 0.49, 0.68), blanco], 1, 1), blanco)
        # Exterior con la puerta abierta (#217): la puerta toca 3 bordes pero ocupa poco; el carro sigue siendo el elegido
        carro = D(0, 0.10, 0.79, 0.92, 0.86)
        self.assertIs(en.protagonista([carro, D(0.71, 0.01, 1, 0.99, 0.77)], 1, 1), carro)
        # Moto de frente en foto vertical (#60) y camioneta ancha (#101): tocan 2 bordes y se conservan
        moto = D(0.07, 0.08, 0.99, 0.98, 0.70)
        self.assertIs(en.protagonista([moto], 1, 1), moto)
        camioneta = D(0.01, 0.40, 0.99, 0.79, 0.94)
        self.assertIs(en.protagonista([camioneta], 1, 1), camioneta)

    def test_foco_con_margen_y_dentro_de_la_foto(self):
        import encuadre as en
        f = en.foco_de(en.Deteccion(0, 600, 800, 1200, 0.9, 3), 1600, 1200)
        self.assertEqual((f["x"], f["clase"], f["v"]), (0.0, "moto", en.VERSION_ENCUADRE))
        self.assertLessEqual(f["y"] + f["h"], 1.0)
        self.assertLess(f["y"], 0.5)  # margen arriba del vehículo
        self.assertGreater(f["w"], 0.5)  # margen a los lados

    def test_publico(self):
        self.assertIsNone(s.encuadre_publico(None))
        self.assertIsNone(s.encuadre_publico('{"v": 1, "ninguno": true}'))
        self.assertIsNone(s.encuadre_publico('{"manual": true, "ninguno": true}'))  # resto del ajuste a mano (ya no existe)
        self.assertEqual(s.encuadre_publico('{"x": 0.1, "y": 0.2, "w": 0.5, "h": 0.4, "clase": "carro", "puntaje": 0.9, "v": 1}'),
                         {"x": 0.1, "y": 0.2, "w": 0.5, "h": 0.4})


class ActualizacionDiaria(unittest.TestCase):
    """Las placas del catálogo se vuelven a consultar solas cada 24 h (la consulta real se probó en el teléfono)."""

    def test_deuda_y_recorte(self):
        from datetime import datetime, timezone
        c = {"placa": "PRB0647", "consultado": "2026-12-05T10:00:00.000Z",
             "sri": {"encontrada": True, "rubros": [{"valorRubro": 31.56}, {"valorRubro": "5.00"}, {"valorRubro": 0}, {"valorRubro": "x"}],
                     "pagos": [1], "detallesPago": [2], "planExcepcional": {}},
             "atm": {"encontrada": True, "revisiones": [1, 2, 3, 4, 5]}}
        self.assertEqual(s.pendientes_sri(c), 36.56)
        self.assertEqual(s.pendientes_sri(None), 0.0)
        r = s.recortar_consulta(c)
        self.assertNotIn("pagos", r["sri"]); self.assertEqual(len(r["atm"]["revisiones"]), 3)
        self.assertEqual(s.recortar_amt({"revisiones": [{"fecha": "x", "mediciones": [1]}]})["revisiones"], [{"fecha": "x"}])
        ahora = datetime(2026, 12, 6, 11, tzinfo=timezone.utc)
        self.assertTrue(s.toca_actualizar({"placa": "PRB0647", "consulta": c}, ahora))  # 25 h
        self.assertFalse(s.toca_actualizar({"placa": "PRB0647", "consulta": {**c, "consultado": "2026-12-06T09:00:00.000Z"}}, ahora))
        self.assertFalse(s.toca_actualizar({"placa": "PRB0647", "consulta": c, "estado": "vendido"}, ahora))
        self.assertTrue(s.toca_actualizar({"placa": "PRB0647"}, ahora))  # nunca consultada

    def test_espera_a_que_abra_la_amt(self):
        """AUD-38: la AMT atiende de lunes a viernes de 7:00 a 22:00 (hora de Ecuador); fuera de eso la vuelta espera."""
        from datetime import datetime, timedelta, timezone
        ec = lambda d, h, m=0: datetime(2026, 12, d, h, m, tzinfo=timezone.utc) + timedelta(hours=5)  # hora de Ecuador → UTC (diciembre 2026: lunes 14)
        self.assertTrue(s.amt_abierta(ec(14, 7)))          # lunes 7:00
        self.assertTrue(s.amt_abierta(ec(18, 21, 59)))     # viernes 21:59
        self.assertFalse(s.amt_abierta(ec(14, 6, 59)))     # lunes 6:59
        self.assertFalse(s.amt_abierta(ec(18, 22)))        # viernes 22:00
        self.assertFalse(s.amt_abierta(ec(19, 12)))        # sábado
        self.assertFalse(s.amt_abierta(ec(20, 12)))        # domingo
        u = lambda iso: {"placa": "PRB0647", "consulta": {"consultado": iso}}
        self.assertFalse(s.esperar_amt(u("2026-12-15T10:00:00.000Z"), ec(16, 10)))  # abierta: no espera
        self.assertTrue(s.esperar_amt(u("2026-12-15T23:00:00.000Z"), ec(16, 23)))   # cerrada, consulta de hace 24 h: espera a las 7:00
        self.assertTrue(s.esperar_amt(u("2026-12-18T15:00:00.000Z"), ec(20, 12)))   # domingo, consulta del viernes: espera al lunes
        self.assertFalse(s.esperar_amt(u("2026-12-17T10:00:00.000Z"), ec(20, 12)))  # más de 72 h: el SRI se actualiza ya
        self.assertFalse(s.esperar_amt({"placa": "PRB0647"}, ec(20, 12)))           # nunca consultada: no espera

    def test_sin_amt_conserva_la_anterior(self):
        """Si la AMT está cerrada no se le pregunta y la unidad conserva su AMT anterior."""
        import asyncio
        from unittest import mock
        consulta = {"placa": "PRB0647", "consultado": "2026-12-20T10:00:00.000Z", "sri": {"encontrada": True, "rubros": []}, "atm": {"encontrada": True}}
        anterior = {"encontrada": True, "revisiones": [{"fecha": "2026-01-01"}]}
        guardadas = []

        class Alm:
            def unidad(self, placa): return {"placa": placa, "estado": "disponible", "amt": anterior}
            def guardar_unidad(self, u, quien): guardadas.append(u); return u
        app = {s.CLAVE_APP: Alm()}
        amt = mock.AsyncMock(return_value={"amt": {"encontrada": True, "revisiones": []}})
        with mock.patch.object(s, "consultar_sri_atm", mock.AsyncMock(return_value=consulta)), mock.patch.object(s, "consultar_amt", amt), \
                mock.patch.object(s, "avisar", mock.AsyncMock()):
            asyncio.run(s.actualizar_una(app, "PRB0647", con_amt=False))
            amt.assert_not_called()
            self.assertEqual(guardadas[-1]["amt"], anterior)
            asyncio.run(s.actualizar_una(app, "PRB0647"))
            amt.assert_called_once()
            self.assertEqual(guardadas[-1]["amt"], {"encontrada": True, "revisiones": []})


def foto_de_prueba(ancho=1200, alto=900, gps=False, orientacion=None) -> bytes:
    """JPEG real (Pillow) con un «vehículo» gris en el centro; opcionalmente con ubicación GPS y orientación EXIF."""
    import io
    from PIL import Image
    im = Image.new("RGB", (ancho, alto), (90, 140, 200))
    im.paste((120, 120, 120), (ancho // 4, alto // 3, ancho * 3 // 4, alto * 3 // 4))
    exif = Image.Exif()
    if gps:
        exif[0x8825] = {1: "S", 2: (0.0, 8.0, 30.0), 3: "W", 4: (78.0, 29.0, 10.0)}
    if orientacion:
        exif[0x0112] = orientacion
    salida = io.BytesIO()
    im.save(salida, "JPEG", quality=90, exif=exif.tobytes() if (gps or orientacion) else b"")
    return salida.getvalue()


class DetectorDePrueba:
    """Hace de YOLOX: un vehículo en el centro (la caja gris de foto_de_prueba) y, si se pide, una persona a un lado."""
    lado = 416

    def __init__(self, persona=None):
        self.persona = persona

    def detectar_todo(self, img, minimo=0.25, minimo_personas=0.35):
        import encuadre as en
        w, h = img.size
        v = [en.Deteccion(w / 4, h / 3, w * 3 / 4, h * 3 / 4, 0.9, 2)]
        p = [en.Deteccion(*(c * (w if i % 2 == 0 else h) for i, c in enumerate(self.persona)), 0.8, 0)] if self.persona else []
        return v, p

    def detectar_escena(self, img, minimo=0.25, minimo_personas=0.35):
        v, p = self.detectar_todo(img, minimo, minimo_personas)
        return v, p, v


def contexto_de_prueba(persona=None):
    import procesado as pr
    ctx = pr.Contexto(None, None)
    ctx.ruta_detector = Path("detector-de-prueba")  # «hay detector» (cambia la firma como el real)
    ctx._detector = DetectorDePrueba(persona)
    ctx.residentes = True  # el detector de prueba no se puede volver a cargar de un archivo
    return ctx


class Procesado(unittest.TestCase):
    """Cadena de fotos para Marketplace (procesado.py). El detector y el relleno reales se midieron con las 317 fotos reales
    del catálogo (bitácora v0.35.0); aquí se prueba el comportamiento con un detector de prueba."""

    def setUp(self):
        import procesado as pr
        if not pr.disponible():
            self.skipTest("sin Pillow/numpy")
        self.pr = pr

    def test_recorte_contiene_el_vehiculo_en_4_3_y_deja_fuera_a_la_persona(self):
        pr = self.pr
        foco = (500.0, 400.0, 1100.0, 800.0)
        r = pr.recorte_inteligente(1600, 1200, foco, [], 4 / 3)
        self.assertAlmostEqual((r[2] - r[0]) / (r[3] - r[1]), 4 / 3, places=3)
        self.assertTrue(r[0] <= foco[0] and r[1] <= foco[1] and r[2] >= foco[2] and r[3] >= foco[3], "nunca corta el vehículo")
        self.assertTrue(r[0] >= 0 and r[1] >= 0 and r[2] <= 1600 and r[3] <= 1200)
        self.assertGreaterEqual(r[2] - r[0], 1600 / pr.ACERCAMIENTO_MAXIMO)  # no acerca de más
        persona = (1150.0, 450.0, 1250.0, 750.0)  # a la derecha del vehículo, dentro del recorte centrado
        self.assertGreater(pr.area(pr.interseccion(persona, r)), 0)
        r2 = pr.recorte_inteligente(1600, 1200, foco, [persona], 4 / 3)
        self.assertEqual(pr.area(pr.interseccion(persona, r2)), 0, "se corre el recorte para dejarla fuera")
        self.assertTrue(r2[0] <= foco[0] and r2[2] >= foco[2])
        # Foto vertical con un vehículo alto: no cabe en 4:3 → la proporción más cercana, sin cortar nada
        r3 = pr.recorte_inteligente(900, 1600, (50.0, 100.0, 850.0, 1500.0), [], 4 / 3)
        self.assertTrue(r3[1] <= 100 and r3[3] >= 1500 and r3[2] - r3[0] <= 900)

    def test_cadena_con_vehiculo_sin_vehiculo_y_persona(self):
        from PIL import Image
        pr = self.pr
        with tempfile.TemporaryDirectory() as d:
            origen = Path(d) / "o.jpg"
            origen.write_bytes(foto_de_prueba(1200, 1600, gps=True))  # vertical, como salen del teléfono
            r = pr.procesar(origen, Path(d) / "p.jpg", pr.pasos_activos({}), contexto_de_prueba())
            with Image.open(Path(d) / "p.jpg") as im:
                self.assertAlmostEqual(im.width / im.height, 4 / 3, delta=0.01)
                self.assertNotIn(0x8825, im.getexif(), "la foto para Marketplace no lleva la ubicación")
            self.assertEqual([p["paso"] for p in r["pasos"]], ["analisis", "encuadre", "personas", "tamano"])
            self.assertEqual(origen.read_bytes(), foto_de_prueba(1200, 1600, gps=True), "la original no se toca")
            # Sin vehículo (interior, motor): foto completa, aunque el detector vea «personas» (en interiores son los asientos)
            ctx = contexto_de_prueba()
            ctx._detector.detectar_escena = lambda img, *a, **k: ([], [__import__("encuadre").Deteccion(10, 10, 100, 300, 0.9, 0)], [])
            r = pr.procesar(origen, Path(d) / "q.jpg", pr.pasos_activos({}), ctx)
            self.assertEqual((r["ancho"], r["alto"]), (1200, 1600))
            self.assertEqual(r["pasos"][2]["visibles"], 0)
            # Persona en el recorte sin modelos para borrarla: no se toca y queda anotada («Revisar»)
            ctx = contexto_de_prueba(persona=(0.40, 0.40, 0.55, 0.70))
            r = pr.procesar(origen, Path(d) / "s.jpg", pr.pasos_activos({}), ctx)
            self.assertEqual((r["pasos"][2]["candidatas"], r["pasos"][2]["quitadas"], r["pasos"][2]["visibles"]), (1, 0, 1))
            # Paso apagado por configuración: deja de correr y la firma cambia (las fotos se rehacen solas)
            ctx = contexto_de_prueba()
            sin_personas = pr.pasos_activos({"pasos": {"personas": False, "analisis": False}})
            self.assertEqual([p.nombre for p in sin_personas], ["analisis", "encuadre", "tamano"])  # «analisis» no se apaga
            self.assertNotEqual(pr.firma(sin_personas, ctx), pr.firma(pr.pasos_activos({}), ctx))
            con_relleno = contexto_de_prueba()
            con_relleno.ruta_relleno = Path("relleno")
            self.assertNotEqual(pr.firma(pr.pasos_activos({}), con_relleno), pr.firma(pr.pasos_activos({}), ctx), "instalar el modelo rehace las fotos")
            self.assertIn("sin modelo de relleno", pr.describir(pr.pasos_activos({}), ctx)[2]["aviso"])
            # Ajustes por paso: otra proporción u otro tamaño cambian la foto y la firma; un ajuste absurdo se ignora
            cuadrada = pr.pasos_activos({"ajustes": {"encuadre": {"proporcion": [1, 1]}, "tamano": {"ladoMaximo": 400}}})
            r = pr.procesar(origen, Path(d) / "c.jpg", cuadrada, ctx)
            self.assertEqual(r["ancho"], r["alto"])
            self.assertLessEqual(r["ancho"], 400)
            self.assertNotEqual(pr.firma(cuadrada, ctx), pr.firma(pr.pasos_activos({}), ctx))
            raro = pr.pasos_activos({"ajustes": {"encuadre": {"proporcion": [0, "x"]}, "tamano": {"ladoMaximo": 5}}})
            self.assertEqual(pr.firma(raro, ctx), pr.firma(pr.pasos_activos({}), ctx))

    def test_sin_ubicacion_no_recomprime_y_conserva_la_orientacion(self):
        import io
        from PIL import Image
        pr = self.pr
        con = foto_de_prueba(400, 300, gps=True, orientacion=6)
        limpia = pr.sin_ubicacion(con)
        with Image.open(io.BytesIO(limpia)) as im:
            self.assertNotIn(0x8825, im.getexif())
            self.assertEqual(im.getexif().get(0x0112), 6)
        inicio = lambda b: b.index(b"\xff\xda")  # los datos comprimidos de la imagen quedan byte a byte iguales
        self.assertEqual(limpia[inicio(limpia):], con[inicio(con):])
        sin = foto_de_prueba(400, 300)
        self.assertIs(pr.sin_ubicacion(sin), sin)
        self.assertEqual(pr.sin_ubicacion(PNG), PNG)


ROJO, ROJO2, VERDE, AMARILLO, GRIS = (220, 20, 20), (180, 20, 60), (20, 200, 20), (200, 200, 20), (128, 128, 128)


class DetectorPorColor:
    """Hace de YOLOX mirando colores (en la foto entera o en una zona recortada, como el real): gris = carro, rojo = persona;
    verde = moto que DE LEJOS (foto entera) es moto y a la vez parece persona (como YOLOX en las fotos reales) y de cerca es
    solo moto; amarillo = algo que de lejos parece persona y
    de cerca no es nada. Cada mancha de color separada por columnas vacías es un objeto."""
    lado = 416

    def __init__(self, entera=800, sin_protegidos_si=None, fantasma_de_cerca=False):
        self.entera, self.sin_protegidos_si, self.fantasma = entera, sin_protegidos_si, fantasma_de_cerca

    @staticmethod
    def manchas(x, color):
        import numpy as np
        m = (x == color).all(axis=2)
        cols = np.nonzero(m.any(axis=0))[0]
        if not len(cols):
            return []
        grupos, inicio = [], cols[0]
        for a, b in zip(cols, cols[1:]):
            if b != a + 1:
                grupos.append((inicio, a)); inicio = b
        grupos.append((inicio, cols[-1]))
        salida = []
        for x1, x2 in grupos:
            filas = np.nonzero(m[:, x1:x2 + 1].any(axis=1))[0]
            salida.append((float(x1), float(filas[0]), float(x2 + 1), float(filas[-1] + 1)))
        return salida

    def detectar_escena(self, im, *a, **k):
        import numpy as np
        import encuadre as en
        x = np.asarray(im)
        de_lejos = im.width >= self.entera
        D = lambda c, p, k: en.Deteccion(*c, p, k)
        personas = [D(c, 0.9, 0) for c in self.manchas(x, ROJO) + self.manchas(x, ROJO2)]
        if de_lejos:
            personas += [D(c, 0.46, 0) for c in self.manchas(x, VERDE) + self.manchas(x, AMARILLO)]
        vehiculos = [D(c, 0.9, 2) for c in self.manchas(x, GRIS)] + [D(c, 0.8, 3) for c in self.manchas(x, VERDE)]
        protegidos = list(vehiculos)
        if self.fantasma and not de_lejos:  # de cerca, un «objeto» que envuelve a cada persona (como el muro tomado por «tren»)
            protegidos += [D((c[0] - 4, c[1] - 4, c[2] + 4, c[3] + 4), 0.6, 6) for c in self.manchas(x, ROJO)]
        if self.sin_protegidos_si is not None and (x == self.sin_protegidos_si).all(axis=2).any():
            protegidos = []  # simula que el borrado «se comió» un vehículo
        return vehiculos, personas, protegidos


class PersonasConMascaras(unittest.TestCase):
    """Paso «personas» v3 con el código real, etapa por etapa. Solo los MODELOS se reemplazan (CI no los tiene): YOLOX por un
    detector de colores, SAM por máscaras dibujadas y LaMa por un relleno de un color. Con los modelos reales se evaluó en
    fotos reales y en COCO (bitácora v0.37.0)."""

    def setUp(self):
        import procesado as pr
        if not pr.disponible():
            self.skipTest("sin Pillow/numpy")
        self.pr = pr

    def escena(self, pareja=False, al_lado=(250, 450, 610, 650)):
        import numpy as np
        from PIL import Image
        a = np.zeros((600, 800, 3), np.uint8); a[:] = (40, 120, 200)          # fondo
        a[200:450, 200:600] = GRIS                                             # vehículo
        y1, y2, x1, x2 = al_lado
        a[y1:y2, x1:x2] = ROJO                                                 # persona AL LADO (toca la carrocería)
        a[300:450, 380:420] = ROJO                                             # persona DELANTE del vehículo
        a[380:450, 50:110] = VERDE                                             # moto: de lejos «persona»
        a[60:120, 700:740] = AMARILLO                                          # de lejos «persona», de cerca nada
        if pareja:                                                             # otra persona medio detrás de la de al lado
            a[230:300, 645:690] = ROJO2
            a[300:450, 650:690] = ROJO2
        return Image.fromarray(a)

    def correr(self, relleno=(0.2, 0.2, 0.2), calidad=0.95, detector=None, pareja=False, **escena):
        import numpy as np
        pr = self.pr

        class Seg:  # SAM: la máscara de cada objeto es su color (el que más hay en la caja, sin el fondo): el carro, sin quien lo tapa
            def codificar(self, im):
                self.im = np.asarray(im)

            def mascara_y_calidad(self, c):
                m = np.zeros(self.im.shape[:2], bool)
                y1, y2, x1, x2 = int(c[1]), int(c[3]), int(c[0]), int(c[2])
                caja = self.im[y1:y2, x1:x2].reshape(-1, 3)
                colores, cuantos = np.unique(caja[(caja != (40, 120, 200)).any(axis=1)], axis=0, return_counts=True)
                m[y1:y2, x1:x2] = (self.im[y1:y2, x1:x2] == colores[cuantos.argmax()]).all(axis=2)
                return m, calidad

            def mascara(self, c):
                return self.mascara_y_calidad(c)[0]

            def soltar(self):
                self.im = None

        class Sesion:  # LaMa: rellena con un solo valor (lo que importa es qué píxeles cambian)
            def run(self, _, entradas):
                return [np.broadcast_to(np.array(relleno, np.float32).reshape(1, 3, 1, 1), (1, 3, 512, 512)).copy()]

        rell = pr.Relleno.__new__(pr.Relleno); rell.sesion = Sesion()
        ctx = pr.Contexto(None, None)
        ctx.ruta_relleno, ctx._relleno, ctx.ruta_segmentador, ctx._segmentador = Path("r"), rell, Path("s"), Seg()
        ctx.ruta_detector, ctx._detector = Path("d"), detector or DetectorPorColor()
        t = pr.Trabajo(imagen=self.escena(pareja, **escena))
        pr.Analisis().aplicar(t, ctx)
        t.foco = t.vehiculo  # el encuadre no importa aquí: toda la foto es la zona
        antes = np.asarray(t.imagen).copy()
        pr.QuitarPersonas().aplicar(t, ctx)
        return t, ctx, antes, np.asarray(t.imagen)

    def test_etapas_borra_solo_a_la_persona_confirmada_y_separable(self):
        import numpy as np
        t, ctx, antes, despues = self.correr()
        r = t.registro[-1]
        self.assertEqual((r["candidatas"], r["vehiculos"], r["noConfirmadas"], r["tapanVehiculo"], r["quitadas"], r["visibles"]),
                         (4, 1, 1, 1, 1, 2), r)
        vehiculo = (antes == GRIS).all(axis=2)
        self.assertEqual(r["metodo"], "mascaras")
        self.assertTrue(np.array_equal(antes[vehiculo], despues[vehiculo]), "ni un píxel del vehículo cambia")
        self.assertFalse((despues[250:450, 610:650] == ROJO).all(axis=2).any(), "la persona de al lado ya no está")
        self.assertTrue((despues[300:450, 380:420] == ROJO).all(), "la de delante no se toca: borrarla inventaría el carro")
        self.assertTrue(np.array_equal(antes[380:450, 50:110], despues[380:450, 50:110]), "la moto (de cerca, moto) no se borra")
        self.assertTrue((despues[60:120, 700:740] == AMARILLO).all(), "lo que no se confirma no se borra")
        self.assertIsNone(ctx._segmentador, "SAM se suelta después de las máscaras (memoria del teléfono)")
        self.assertIsNone(ctx._relleno, "LaMa se suelta después de borrar")

    def test_todo_o_nada_si_una_parte_esta_pegada_al_vehiculo(self):
        """Lo pegado a la carrocería no se borra: si eso deja un pedazo de persona, no se toca a ninguna parte (foto real)."""
        import numpy as np
        t, _, antes, despues = self.correr(al_lado=(250, 450, 600, 630))
        r = t.registro[-1]
        self.assertEqual((r["quitadas"], r["dudosas"]), (0, 1), r)
        self.assertTrue(np.array_equal(antes, despues), "ni un píxel cambia: la persona queda entera y la foto, para revisar")

    def test_persona_chica_se_borra_con_su_contorno(self):
        """El borde que se borra nunca es menor que una celda de la máscara de SAM (quedaba la sombra de la cabeza en una foto real)."""
        t, _, antes, despues = self.correr(al_lado=(405, 450, 640, 660))
        self.assertEqual(t.registro[-1]["quitadas"], 1, t.registro[-1])
        # 45 px de alto: el 7 % son 3 px; la celda (800/256) son 4. Con 4, la segunda columna tras la persona queda reemplazada
        # entera por el relleno (51); con 3 ya sería mezcla con lo que había
        self.assertTrue((abs(despues[415:440, 661].astype(int) - 51) <= 3).all(), despues[427, 658:666].tolist())

    def test_dos_personas_superpuestas_se_borran_juntas(self):
        t, _, antes, despues = self.correr(pareja=True)
        r = t.registro[-1]
        self.assertEqual((r["candidatas"], r["quitadas"], r.get("personaSigue", 0)), (5, 2, 0), r)
        self.assertFalse(((despues == ROJO2).all(axis=2)).any(), "ni rastro de la segunda persona")

    def test_el_protagonista_que_no_se_ve_de_cerca_no_deshace_el_borrado(self):
        from PIL import Image
        import numpy as np
        # Escena chica: la persona junto al borde del carro; de cerca solo entra una franja del carro (que el detector de
        # colores no encuentra si se la tapa con fondo): el protagonista se protege igual, pero no se exige «volver a verlo»
        det = DetectorPorColor()
        original = det.detectar_escena
        det.detectar_escena = lambda im, *a, **k: (lambda v, p, o: (v, p, o if im.width >= det.entera else []))(*original(im))
        t, _, antes, despues = self.correr(detector=det)
        r = t.registro[-1]
        self.assertEqual((r["quitadas"], r.get("objetoPerdido", 0)), (1, 0), r)
        vehiculo = (antes == GRIS).all(axis=2)
        self.assertTrue(np.array_equal(antes[vehiculo], despues[vehiculo]))

    def test_un_objeto_que_solo_ve_una_mirada_no_cuenta(self):
        t, _, antes, despues = self.correr(detector=DetectorPorColor(fantasma_de_cerca=True))
        r = t.registro[-1]
        self.assertEqual((r["quitadas"], r["dudosas"]), (1, 0), r)  # el «objeto» fantasma no impide borrar a la de al lado

    def test_si_la_persona_sigue_ahi_el_borrado_se_deshace(self):
        import numpy as np
        t, _, antes, despues = self.correr(relleno=tuple(v / 255 for v in ROJO))  # «relleno» rojo: la persona no se fue
        r = t.registro[-1]
        self.assertEqual((r["quitadas"], r["sinVerificar"]), (0, 1))
        self.assertTrue(np.array_equal(antes, despues), "un borrado que no se pudo comprobar no deja rastro")

    def test_si_un_vehiculo_deja_de_verse_el_borrado_se_deshace(self):
        import numpy as np
        # el relleno pinta (51, 51, 51): cuando aparece, el detector de prueba deja de ver vehículos
        t, _, antes, despues = self.correr(detector=DetectorPorColor(sin_protegidos_si=(51, 51, 51)))
        r = t.registro[-1]
        self.assertEqual((r["quitadas"], r["sinVerificar"]), (0, 1))
        self.assertTrue(np.array_equal(antes, despues))

    def test_sin_fondo_alrededor_no_se_borra(self):
        import numpy as np
        pr = self.pr
        m = np.zeros((600, 800), bool)
        m[250:450, 610:650] = True
        self.assertTrue(pr.hay_fondo_alrededor(m))
        grande = np.zeros_like(m); grande[100:500, 300:500] = True  # 400 px × 2,2 no entra en 600
        borde = np.zeros_like(m); borde[300:400, 760:800] = True  # la foto la corta
        self.assertFalse(pr.hay_fondo_alrededor(grande))
        self.assertFalse(pr.hay_fondo_alrededor(borde))

    def test_mascara_poco_fiable_no_se_borra(self):
        import numpy as np
        t, _, antes, despues = self.correr(calidad=0.5)
        r = t.registro[-1]
        self.assertEqual((r["quitadas"], r["dudosas"]), (0, 2), r)  # las dos confirmadas: SAM no está seguro de sus máscaras
        self.assertTrue(np.array_equal(antes, despues))

    def test_modelo_esperado_se_comprueba_una_vez_y_de_nuevo_si_cambia(self):
        import hashlib
        import os
        pr = self.pr
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "m.onnx"
            f.write_bytes(b"modelo")
            bueno = hashlib.sha256(b"modelo").hexdigest()
            self.assertTrue(pr.modelo_esperado(f, bueno))
            self.assertTrue(pr.modelo_esperado(f, bueno))  # de la caché
            self.assertFalse(pr.modelo_esperado(f, "f" * 64), "la caché no vale para otro SHA")
            f.write_bytes(b"alterado")  # mismo tamaño: cuenta la fecha
            os.utime(f, ns=(f.stat().st_atime_ns, f.stat().st_mtime_ns + 10**9))
            self.assertFalse(pr.modelo_esperado(f, bueno), "un archivo cambiado se vuelve a comprobar")

    def test_modelo_optimizado_se_guarda_una_vez_y_se_repone_si_se_dana(self):
        import types
        from unittest import mock
        pr, d, abiertos = self.pr, Path(tempfile.mkdtemp()), []
        (d / "m.onnx").write_bytes(b"modelo")

        class Sesion:  # ONNX Runtime: guarda el optimizado donde le piden; uno dañado no abre
            def __init__(self, ruta, opciones, providers):
                if Path(ruta).read_bytes() not in (b"modelo", b"optimizado"):
                    raise RuntimeError("INVALID_PROTOBUF")
                abiertos.append(Path(ruta).name)
                if getattr(opciones, "optimized_model_filepath", ""):
                    Path(opciones.optimized_model_filepath).write_bytes(b"optimizado")
        ort = types.SimpleNamespace(InferenceSession=Sesion, __version__="1", GraphOptimizationLevel=types.SimpleNamespace(ORT_DISABLE_ALL=0))
        op = lambda: types.SimpleNamespace(graph_optimization_level=99)
        with mock.patch.dict("sys.modules", onnxruntime=ort), mock.patch.object(pr, "DISCO_OPTIMIZAR", 0):
            lista = pr.ruta_optimizada(d / "m.onnx", "abc")
            pr.sesion_de(d / "m.onnx", "abc", op())
            pr.sesion_de(d / "m.onnx", "abc", op())
            self.assertEqual(abiertos, ["m.onnx", lista.name])
            lista.write_bytes(b"opti")  # cortado por un apagón
            pr.sesion_de(d / "m.onnx", "abc", op())
            self.assertEqual((abiertos[-1], lista.read_bytes()), ("m.onnx", b"optimizado"))
            pr.sesion_de(d / "m.onnx", "abc", op())
            self.assertEqual(abiertos[-1], lista.name)
            lista.with_suffix(".sha256").unlink()  # sin su marca no se confía en él, aunque abra
            pr.sesion_de(d / "m.onnx", "abc", op())
            self.assertEqual(abiertos[-1], "m.onnx")
            self.assertNotEqual(pr.ruta_optimizada(d / "m.onnx", "otro"), lista, "otro modelo, otro archivo")
            pr.sesion_de(d / "m.onnx", "otro", op())
            self.assertFalse(lista.exists(), "el del modelo anterior no queda ocupando espacio")
        with mock.patch.dict("sys.modules", onnxruntime=ort), mock.patch.object(pr, "DISCO_OPTIMIZAR", 1 << 60):
            pr.sesion_de(d / "m.onnx", "sin-sitio", op())
            self.assertEqual((abiertos[-1], pr.ruta_optimizada(d / "m.onnx", "sin-sitio").exists()), ("m.onnx", False))
        self.assertEqual(list(d.rglob("*.parcial")), [])

    def test_reglas_de_mascaras(self):
        import numpy as np
        pr = self.pr
        v = np.zeros((50, 50), bool); v[10:40, 10:40] = True
        delante = np.zeros_like(v); delante[20:30, 20:30] = True; v2 = v & ~delante
        al_lado = np.zeros_like(v); al_lado[15:35, 40:48] = True
        self.assertEqual(int(pr.encerrados(delante, v2).sum()), 100)
        self.assertEqual(int(pr.encerrados(al_lado, v).sum()), 0)
        self.assertAlmostEqual(pr.iou((0, 0, 10, 10), (5, 0, 15, 10)), 1 / 3)
        sin_seg = pr.Contexto(None, None); sin_seg.ruta_relleno = Path("r")
        con_seg = pr.Contexto(None, None); con_seg.ruta_relleno, con_seg.ruta_segmentador = Path("r"), Path("s")
        self.assertNotEqual(pr.firma(pr.pasos_activos({}), sin_seg), pr.firma(pr.pasos_activos({}), con_seg), "instalar SAM rehace las fotos")
        self.assertIn("sin segmentación", pr.describir(pr.pasos_activos({}), sin_seg)[2]["aviso"])
        self.assertIn("D-FINE", pr.describir(pr.pasos_activos({}), con_seg)[2]["aviso"])
        completo = pr.Contexto(None, None); completo.ruta_relleno, completo.ruta_segmentador, completo.ruta_personas = Path("r"), Path("s"), Path("d")
        self.assertIsNone(pr.describir(pr.pasos_activos({}), completo)[2]["aviso"])
        self.assertNotEqual(pr.firma(pr.pasos_activos({}), completo), pr.firma(pr.pasos_activos({}), con_seg), "instalar D-FINE rehace las fotos")


class DFineDePrueba:
    """Hace de D-FINE: devuelve las cajas pedidas según el tamaño de lo que mira (foto entera o recorte)."""
    lado = 640

    def __init__(self, ver):
        self.ver, self.corridas = ver, 0

    def detectar_escena(self, im, *a, **k):
        import encuadre as en
        self.corridas += 1
        vehiculos, personas = self.ver(im)
        v = [en.Deteccion(*c, p, 2) for *c, p in vehiculos]
        return v, [en.Deteccion(*c, p, 0) for *c, p in personas], v


class NadieSeCalla(unittest.TestCase):
    """v0.38: toda persona candidata termina en un destino anotado, y lo dudoso llega a «Por revisar» con su lugar."""

    def setUp(self):
        import procesado as pr
        if not pr.disponible():
            self.skipTest("sin Pillow/numpy")
        self.pr = pr

    def correr(self, ver, foco=(300.0, 200.0, 700.0, 500.0), tam=(1000, 700), recorte=(100.0, 50.0, 900.0, 650.0)):
        import numpy as np
        from PIL import Image
        pr = self.pr

        class Yolox:
            lado = 416

            def detectar_escena(self, im, *a, **k):
                return [], [], []

        ctx = pr.Contexto(None, None)
        ctx.ruta_detector, ctx._detector, ctx.ruta_personas, ctx._personas = Path("d"), Yolox(), Path("p"), DFineDePrueba(ver)
        ctx.ruta_relleno = Path("r")
        t = pr.Trabajo(imagen=Image.fromarray(np.random.default_rng(1).integers(0, 255, (tam[1], tam[0], 3), np.uint8)))
        if foco:
            t.vehiculo = t.foco = foco
            t.recorte = recorte
            t.registro.append({"paso": "encuadre", "recorte": [round(recorte[0] / tam[0], 4), round(recorte[1] / tam[1], 4),
                                                              round((recorte[2] - recorte[0]) / tam[0], 4), round((recorte[3] - recorte[1]) / tam[1], 4)], "personasFuera": 0})
        pr.QuitarPersonas().aplicar(t, ctx)
        r = t.registro[-1]
        destinos = {d: sum(1 for x in r["detalle"] if x["destino"] == d) for d in ("borrada", "vehiculo", "descartada", "fuera", "visible")}
        self.assertEqual(sum(destinos.values()), r["candidatas"], "cada candidata tiene exactamente un destino")
        self.assertEqual(destinos["visible"], r["visibles"])
        self.assertEqual(destinos["borrada"], r["quitadas"])
        return t, r, ctx

    def ver(self, de_lejos, de_cerca=0.0, vehiculo_de_cerca=False):
        """De lejos, una persona en una caja fija de la foto (832 px de ancho); de cerca, en el centro de la zona."""
        def f(im):
            if im.width == 832:  # la foto entera, reducida
                return [], de_lejos
            if im.width > 300:  # una zona de la búsqueda
                return [], []
            w, h = im.size
            caja = (w / 2 - h / 8, h / 4, w / 2 + h / 8, h * 3 / 4)
            return ([(0, 0, w, h, 0.9)] if vehiculo_de_cerca else []), ([(*caja, de_cerca)] if de_cerca else [])
        return f

    PERSONA = (400.0, 200.0, 450.0, 300.0)  # en los 832 px; de cerca la zona es de 2 × su alto, centrada en ella

    def test_persona_real_detras_del_vehiculo_no_se_calla(self):
        _, r, _ = self.correr(self.ver([(*self.PERSONA, 0.8)], de_cerca=0.85, vehiculo_de_cerca=True))
        self.assertEqual([d.get("motivo") for d in r["detalle"]], ["juntoVehiculo"], r)

    def test_lo_dudoso_de_cerca_queda_para_revisar_y_lo_que_no_es_persona_no(self):
        _, r, _ = self.correr(self.ver([(*self.PERSONA, 0.6)], de_cerca=0.3))
        self.assertEqual([d.get("motivo") for d in r["detalle"]], ["noConfirmadas"], r)
        _, r, _ = self.correr(self.ver([(*self.PERSONA, 0.6)], de_cerca=0.1))
        self.assertEqual(([d["destino"] for d in r["detalle"]], r["visibles"]), (["descartada"], 0), r)
        _, r, _ = self.correr(self.ver([(*self.PERSONA, 0.6)], vehiculo_de_cerca=True))  # una moto, un asiento
        self.assertEqual([d["destino"] for d in r["detalle"]], ["vehiculo"], r)

    def test_interior_se_mira_pero_no_se_borra(self):
        _, r, _ = self.correr(self.ver([(*self.PERSONA, 0.8)], de_cerca=0.8), foco=None)
        self.assertEqual(([d.get("motivo") for d in r["detalle"]], r["quitadas"]), (["sinVehiculo"], 0))

    def test_otro_encuadre_saca_a_la_persona_del_borde(self):
        # Persona en el borde izquierdo del recorte (x 96-156 de la foto) y lugar a la derecha para correrlo
        t, r, _ = self.correr(self.ver([(80.0, 200.0, 130.0, 300.0, 0.8)], de_cerca=0.3))
        self.assertEqual(([d["destino"] for d in r["detalle"]], r["visibles"], r["sacadasPorEncuadre"]), (["fuera"], 0, 1), r)
        self.assertGreaterEqual(t.recorte[0], 130 * 1000 / 832)
        self.assertTrue(t.recorte[0] <= t.foco[0] and t.recorte[2] >= t.foco[2], "el vehículo sigue entero")
        self.assertAlmostEqual(t.registro[0]["recorte"][0], t.recorte[0] / 1000, places=3)
        self.assertEqual(t.registro[0]["personasFuera"], 1)

    def test_las_zonas_se_miran_solo_con_indicio(self):
        _, r, _ = self.correr(self.ver([]))
        self.assertEqual((r.get("zonasMiradas", 0), r["zonasSinIndicio"]), (0, 4), "nadie, ni débil: no se busca por zonas")
        _, r, _ = self.correr(self.ver([(130.0, 80.0, 160.0, 140.0, 0.06)]))  # sospecha débil arriba a la izquierda
        self.assertEqual((r["zonasMiradas"], r["zonasSinIndicio"]), (1, 3))

    def test_un_rastro_deshace_el_borrado_y_deja_de_contar_como_borrada(self):
        import numpy as np
        from PIL import Image
        pr = self.pr
        original = np.zeros((200, 200, 3), np.uint8)
        editada = original.copy(); editada[50:100, 50:80] = 9; editada[50:100, 150:170] = 9
        t = pr.Trabajo(imagen=Image.fromarray(editada))
        r = pr.QuitarPersonas._nuevo(t)
        pr.anotar(r, (50, 50, 80, 100), "borrada"); pr.anotar(r, (150, 50, 170, 100), "borrada")
        pr.QuitarPersonas._deshacer(t, r, original, (editada != original).any(axis=2), [(55, 60, 75, 90)])
        self.assertEqual((r["quitadas"], [d.get("motivo") for d in r["detalle"]]), (1, ["rastro", None]))
        fin = np.asarray(t.imagen)
        self.assertEqual((int(fin[50:100, 50:80].sum()), int(fin[60, 160, 0])), (0, 9), "solo vuelve el borrado con rastro")

    def test_motivos_con_el_lugar_en_la_foto_final(self):
        pr = self.pr
        pasos = [{"paso": "encuadre", "recorte": [0.5, 0.0, 0.5, 1.0]},
                 {"paso": "personas", "tamano": [1000, 500], "detalle": [
                     {"caja": [750, 100, 1000, 350], "destino": "visible", "motivo": "dudosas"}, {"caja": [0, 0, 9, 9], "destino": "borrada"},
                     {"caja": [600, 100, 610, 120], "destino": "visible", "motivo": "noConfirmadas"}]}]
        m = pr.motivos_para_revisar(pasos)
        self.assertEqual([x["caja"] for x in m], [[0.5, 0.2, 0.5, 0.5], [0.2, 0.2, 0.02, 0.04]])
        self.assertIn("al fondo", m[1]["texto"])
        self.assertNotIn("al fondo", m[0]["texto"])
        self.assertEqual(pr.motivos_para_revisar([{"paso": "personas", "visibles": 2}]), [], "registros viejos, sin detalle")
        fuente = Path(pr.__file__).read_text(encoding="utf-8")
        import re
        usados = set(re.findall(r'"visible", "(\w+)"', fuente)) | {"personaSigue", "objetoPerdido", "rastro"}
        self.assertEqual(usados, set(pr.MOTIVOS), "cada motivo tiene su texto y ninguno sobra")


class Cache(unittest.TestCase):
    """cache_fotos.py: nada que ya esté hecho se repite, y nada viejo se usa si algo cambió."""

    def setUp(self):
        import procesado as pr
        import cache_fotos as cf
        if not pr.disponible():
            self.skipTest("sin Pillow/numpy")
        self.pr, self.cf = pr, cf
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_segunda_vez_no_corre_ningun_modelo_y_da_lo_mismo(self):
        pr = self.pr
        corridas = []

        class Det(DetectorDePrueba):
            def detectar_escena(self, img, *a, **k):
                corridas.append(img.size)
                return super().detectar_escena(img, *a, **k)

        det = Det(persona=(0.40, 0.40, 0.55, 0.70))
        cache = self.cf.CacheFotos(self.d / "cache")

        def correr(salida, config=None):
            ctx = pr.Contexto(None, None, cache=cache); ctx.ruta_detector, ctx._detector = Path("d"), det
            corridas.clear()
            r = pr.procesar(self.d / "o.jpg", self.d / salida, pr.pasos_activos(config or {}), ctx)
            return r, len(corridas)
        (self.d / "o.jpg").write_bytes(foto_de_prueba(1200, 1600))
        r1, n1 = correr("a.jpg")
        r2, n2 = correr("b.jpg")
        self.assertTrue(n1 > 0 and n2 == 0, (n1, n2))
        self.assertEqual((self.d / "a.jpg").read_bytes(), (self.d / "b.jpg").read_bytes())
        self.assertEqual(r1["pasos"], r2["pasos"])
        self.assertEqual(r2["pasosReutilizados"], ["analisis", "encuadre", "personas"], "se sigue desde el último paso que vale")
        self.assertNotIn("deteccion", r2["reutilizado"], "ni siquiera hizo falta mirar la caché de los modelos")
        # Cambió un ajuste que no toca la detección (tamaño final): se rehace la foto sin correr el detector
        r3, n3 = correr("c.jpg", {"ajustes": {"tamano": {"ladoMaximo": 400}}})
        self.assertEqual((n3, max(r3["ancho"], r3["alto"]) <= 400), (0, True))
        # Otra foto, u otro modelo: se calcula
        (self.d / "o.jpg").write_bytes(foto_de_prueba(1000, 1600))
        self.assertGreater(correr("d.jpg")[1], 0)
        det = Det(persona=(0.40, 0.40, 0.55, 0.70))
        self.assertGreater(correr("e.jpg")[1], 0, "con otro modelo no vale lo guardado")
        cache.cerrar()

    def test_lo_guardado_que_se_dana_se_descarta_solo(self):
        """Un dato dañado (mismo tamaño, otros bytes) nunca se usa: ni en la base ni en la foto final. Y si la base se rompe
        con el servidor en marcha, se empieza otra sin reiniciar."""
        c = self.cf.CacheFotos(self.d / "cache")
        c.guardar("relleno", "k", b"bueno"); c.guardar("mascara", "m", b"intacto")
        otra = sqlite3.connect(self.d / "cache" / "cache.sqlite")
        otra.execute("UPDATE memo SET valor=CAST(substr(valor, 1, length(valor)-1) || x'00' AS BLOB) WHERE clave='k'"); otra.commit(); otra.close()
        self.assertIsNone(c.leer("relleno", "k"))
        self.assertEqual(c.leer("mascara", "m"), b"intacto")
        c.guardar("relleno", "k", b"bueno")
        self.assertEqual(c.leer("relleno", "k"), b"bueno", "lo recalculado reemplaza a lo dañado")
        (self.d / "f.jpg").write_bytes(b"final")
        c.guardar_final("s", "f", self.d / "f.jpg", {})
        c.ruta_final("s", "f").unlink(); c.ruta_final("s", "f").write_bytes(b"fimal")
        self.assertIsNone(c.usar_final("s", "f", self.d / "g.jpg"))
        self.assertFalse((self.d / "g.jpg").exists())
        c._fallo("leer", sqlite3.DatabaseError("database disk image is malformed"))
        self.assertIsNone(c.leer("mascara", "m"))
        c.guardar("mascara", "m", b"2")
        self.assertEqual(c.leer("mascara", "m"), b"2")
        c.cerrar()

    def test_cada_etapa_invalida_solo_lo_suyo(self):
        """Versiones independientes: una regla nueva vuelve a decidir sin correr modelos; una operación nueva corre solo ese
        modelo; un paso nuevo (p. ej. marcas de agua) no repite ni altera a los anteriores."""
        from unittest import mock
        pr = self.pr
        corridas = []

        class Det(DetectorDePrueba):
            def detectar_escena(self, img, *a, **k):
                corridas.append(1)
                return super().detectar_escena(img, *a, **k)
        ctx = pr.Contexto(None, None, cache=self.cf.CacheFotos(self.d / "cache"))
        ctx.ruta_detector, ctx._detector, ctx.residentes = Path("d"), Det(persona=(0.40, 0.40, 0.55, 0.70)), True
        (self.d / "o.jpg").write_bytes(foto_de_prueba(1200, 1600))

        def correr(pasos=None):
            corridas.clear()
            pasos = pasos or pr.pasos_activos({})
            r = pr.procesar(self.d / "o.jpg", self.d / "s.jpg", pasos, ctx)
            return pr.firma(pasos, ctx), r, len(corridas), (self.d / "s.jpg").read_bytes()
        firma, r, n, foto = correr()
        self.assertGreater(n, 0)
        self.assertEqual([p for p in r["pasos"] if p["paso"] == "personas"][0]["etapas"]["deteccion"]["v"], 1)
        for regla in pr.REGLAS:
            with mock.patch.dict(pr.REGLAS, {regla: 99}):
                f2, r2, n2, foto2 = correr()
            self.assertNotEqual(f2, firma, f"{regla}: las fotos se vuelven a decidir")
            self.assertEqual((n2, r2["pasosReutilizados"], foto2), (0, ["analisis", "encuadre"], foto), regla)
        for op, modelos in (("deteccion", True), ("mascara", False), ("relleno", False)):
            with mock.patch.dict(pr.OPERACIONES, {op: 99}):
                f2, _, n2, foto2 = correr()
            self.assertEqual((f2 != firma, n2 > 0, foto2), (True, modelos, foto), op)

        class Nuevo:  # un paso independiente, como el futuro de marcas de agua
            nombre, version, descripcion = "marcas", 1, ""

            def aplicar(self, t, ctx):
                t.registro.append({"paso": "marcas"})
        pasos = pr.pasos_activos({})
        f2, r2, n2, foto2 = correr([*pasos[:-1], Nuevo(), pasos[-1]])
        self.assertEqual((f2 != firma, n2, r2["pasosReutilizados"], foto2), (True, 0, ["analisis", "encuadre", "personas"], foto))
        ctx.cache.cerrar()

    def test_retomar_un_paso_devuelve_la_foto_editada_exacta(self):
        import numpy as np
        from PIL import Image
        pr = self.pr
        ctx = pr.Contexto(None, None, cache=self.cf.CacheFotos(self.d / "cache"))
        azar = np.random.default_rng(1).integers(0, 255, (90, 120, 3), np.uint8)
        original = Image.fromarray(azar)
        editada = azar.copy(); editada[20:40, 30:70] = 7
        t = pr.Trabajo(imagen=Image.fromarray(editada), vehiculo=(1.5, 2.0, 3.0, 4.0), personas=[((1.0, 2.0, 3.0, 4.0), 0.5)], registro=[{"paso": "x"}])
        pr.guardar_estado("k", t, original, ctx)
        o = pr.Trabajo(imagen=original)
        self.assertTrue(pr.retomar_estado("k", o, ctx))
        self.assertTrue(np.array_equal(np.asarray(o.imagen), editada))
        self.assertTrue(np.array_equal(np.asarray(original), azar), "la original en memoria no se toca")
        self.assertEqual((o.vehiculo, o.personas, o.registro), (t.vehiculo, t.personas, t.registro))
        ctx.cache.cerrar()

    def test_si_falta_uno_de_los_modelos_no_se_usa_un_metodo_peor(self):
        pr, d = self.pr, self.d
        (d / "sam").mkdir()
        rutas = [d / "lama.onnx", d / "sam" / "encoder.onnx", d / "sam" / "decoder.onnx", d / "dfine.onnx"]
        hacer = lambda: pr.Contexto(None, rutas[0], ruta_segmentador=d / "sam", ruta_personas=rutas[3], juntos=True)
        self.assertEqual((hacer().hay_relleno, hacer().hay_segmentador), (False, False), "sin ninguno: simplemente no están instalados")
        for r in rutas:
            r.write_bytes(b"x")
        completo = pr.firma(pr.pasos_activos({}), hacer())
        rutas[1].unlink()
        ctx = hacer()
        self.assertEqual(pr.firma(pr.pasos_activos({}), ctx), completo, "las fotos ya hechas siguen valiendo")
        with self.assertRaises(pr.enc.ErrorModelo):
            ctx.segmentador()
        with self.assertRaises(pr.enc.ErrorModelo):  # incompleto: no pasa la comprobación
            ctx.relleno()

    def test_lo_caro_queda_en_disco_aunque_se_corte_la_luz(self):
        c = self.cf.CacheFotos(self.d / "cache")
        c.guardar("mascara", "m", b"1"); c.guardar("relleno", "r", b"2")  # sin confirmar(): como un corte
        otra = sqlite3.connect(self.d / "cache" / "cache.sqlite")
        self.assertEqual(otra.execute("SELECT COUNT(*) FROM memo").fetchone()[0], 2)
        otra.close(); c.cerrar()

    def test_sin_enlaces_duros_como_en_android(self):
        import os
        from unittest import mock
        c = self.cf.CacheFotos(self.d / "cache")
        (self.d / "f.jpg").write_bytes(b"final")
        with mock.patch.object(os, "link", mock.Mock(side_effect=AttributeError("link")), create=True):  # en Android no existe
            c.guardar_final("s", "f", self.d / "f.jpg", {"n": 1})
            self.assertEqual(c.usar_final("s", "f", self.d / "otra.jpg"), {"n": 1})
        self.assertEqual((self.d / "otra.jpg").read_bytes(), b"final")
        self.assertEqual(list(self.d.rglob("*.parcial")), [])
        c.cerrar()

    def test_mismo_nombre_distinto_contenido_no_se_confunde(self):
        c = self.cf.CacheFotos(self.d / "cache")
        import hashlib
        for carpeta, contenido in (("a", b"uno"), ("b", b"dos")):
            (self.d / carpeta).mkdir(); f = self.d / carpeta / "IMG_1.jpg"; f.write_bytes(contenido)
            c.guardar_final(hashlib.sha256(contenido).hexdigest(), "f", f, {"n": carpeta})
        for carpeta, contenido in (("a", b"uno"), ("b", b"dos")):
            r = c.usar_final(hashlib.sha256(contenido).hexdigest(), "f", self.d / "s.jpg")
            self.assertEqual((r, (self.d / "s.jpg").read_bytes()), ({"n": carpeta}, contenido))
        c.cerrar()

    def test_biblioteca_limite_y_base_danada(self):
        cf = self.cf
        c = cf.CacheFotos(self.d / "cache", limite_bytes=1000)
        f = self.d / "final.jpg"; f.write_bytes(b"x" * 300)
        c.guardar_final("sha1", "f1", f, {"pasos": [1]})
        self.assertIsNone(c.usar_final("sha1", "f2", self.d / "n.jpg"), "con otra firma no vale")
        self.assertEqual(c.usar_final("sha1", "f1", self.d / "otro" / "n.jpg"), {"pasos": [1]})
        self.assertEqual((self.d / "otro" / "n.jpg").read_bytes(), b"x" * 300)
        # Rehacer una foto (archivo nuevo + reemplazo) no altera la copia de la biblioteca ni la del otro vehículo
        nuevo = self.d / "nuevo"; nuevo.write_bytes(b"y" * 10); nuevo.replace(self.d / "otro" / "n.jpg")
        self.assertEqual(c.ruta_final("sha1", "f1").read_bytes(), b"x" * 300)
        self.assertEqual(list((self.d / "otro").glob("*.parcial")) + list((self.d / "cache" / "biblioteca").glob("*.parcial")), [])
        for i in range(8):
            c.guardar("deteccion", f"k{i}", b"z" * 200)
            c.confirmar()
        t = c.tamano()
        self.assertLessEqual(t["bytesOperaciones"] + t["bytesFotos"], 1000)
        self.assertIsNotNone(c.leer("deteccion", "k7"), "se va lo más viejo, no lo último")
        c.guardar_final("sha2", "f1", f, {"pasos": []}); c.guardar_final("sha3", "f1", f, {"pasos": []})
        self.assertGreaterEqual(c.conservar({"sha3"}), 1)
        self.assertFalse(c.ruta_final("sha2", "f1").exists(), "una foto quitada para siempre no queda en la caché")
        self.assertTrue(c.ruta_final("sha3", "f1").exists())
        c.ruta_final("sha3", "f1").write_bytes(b"cortado")
        self.assertIsNone(c.usar_final("sha3", "f1", self.d / "m.jpg"), "un archivo incompleto no se entrega")
        c.cerrar()
        self.assertIsNone(c.leer("deteccion", "k7"), "cerrada: no falla, se calcula")
        for x in ("cache.sqlite-wal", "cache.sqlite-shm"):
            (self.d / "cache" / x).unlink(missing_ok=True)
        (self.d / "cache" / "cache.sqlite").write_bytes(b"esto no es una base" * 100)
        c = cf.CacheFotos(self.d / "cache")  # dañada: empieza otra
        c.guardar("deteccion", "k", b"1"); c.confirmar()
        self.assertEqual(c.leer("deteccion", "k"), b"1")
        c.cerrar()

    def _con_algo_guardado(self) -> Path:
        c = self.cf.CacheFotos(self.d / "cache")
        (self.d / "f.jpg").write_bytes(b"final")
        c.guardar("relleno", "k", b"caro"); c.guardar_final("s", "f", self.d / "f.jpg", {"n": 1})
        c.cerrar()
        return self.d / "cache" / "cache.sqlite"

    def test_ocupada_no_es_danada(self):
        """RC-10: con la base bloqueada por otra conexión se borraba entera. Ahora no se toca, se trabaja en memoria y, cuando
        se desocupa, se vuelve a usar con todo lo que tenía."""
        from unittest import mock
        base = self._con_algo_guardado()
        otra = sqlite3.connect(base)
        otra.execute("PRAGMA locking_mode=EXCLUSIVE"); otra.execute("BEGIN EXCLUSIVE")
        abrir = sqlite3.connect
        try:
            with mock.patch.object(self.cf.sqlite3, "connect", lambda *a, **k: abrir(*a, **{**k, "timeout": 0.1})), \
                 mock.patch.object(self.cf.CacheFotos, "_empezar_otra", side_effect=AssertionError("no se puede borrar una base ocupada")):
                c = self.cf.CacheFotos(self.d / "cache")
                self.assertIsNone(c.db)
                self.assertIsNone(c.leer("relleno", "k"), "por ahora se calcula")
                c.guardar("relleno", "nuevo", b"1")
                self.assertEqual(c.leer("relleno", "nuevo"), b"1", "lo de esta foto no se repite: queda en memoria")
                self.assertIsNone(c.usar_final("s", "f", self.d / "g.jpg"))
                self.assertEqual(c.tamano()["operaciones"], 1)
        finally:
            otra.rollback(); otra.close()
        self.assertIsNone(c.leer("relleno", "k"), "no insiste en cada operación")
        c._reintentar = 0  # pasó el minuto
        self.assertEqual(c.leer("relleno", "k"), b"caro")
        self.assertEqual(c.usar_final("s", "f", self.d / "g.jpg"), {"n": 1})
        c.cerrar()
        self.assertIsNone(c.leer("relleno", "k"), "cerrada no se vuelve a abrir sola")

    def test_se_ocupa_en_marcha(self):
        self._con_algo_guardado()
        c = self.cf.CacheFotos(self.d / "cache")
        c.db.execute("PRAGMA busy_timeout=100")
        otra = sqlite3.connect(self.d / "cache" / "cache.sqlite")
        otra.execute("BEGIN IMMEDIATE")
        c.guardar("mascara", "m", b"2")  # no falla
        otra.rollback(); otra.close()
        c._reintentar = 0
        self.assertEqual(c.leer("relleno", "k"), b"caro")
        c.cerrar()

    def test_solo_lo_danado_se_borra(self):
        def error(texto, codigo=None):
            ex = sqlite3.OperationalError(texto)
            if codigo is not None:
                ex.sqlite_errorcode = codigo
            return ex
        for texto, codigo, esperado in (("database is locked", sqlite3.SQLITE_BUSY, False), ("readonly", sqlite3.SQLITE_READONLY, False),
                                        ("unable to open database file", sqlite3.SQLITE_CANTOPEN, False), ("database or disk is full", sqlite3.SQLITE_FULL, False),
                                        ("disk I/O error", sqlite3.SQLITE_IOERR, False), ("not a database", sqlite3.SQLITE_NOTADB, True),
                                        ("malformed", sqlite3.SQLITE_CORRUPT, True), ("corrupt", sqlite3.SQLITE_CORRUPT | (1 << 8), True)):
            self.assertEqual(self.cf.danada(error(texto, codigo)), esperado, texto)
        self.assertFalse(self.cf.danada(PermissionError("acceso denegado")))

    def test_si_no_se_puede_abrir_no_se_borra(self):
        base = self._con_algo_guardado()
        base.rename(base.with_suffix(".aparte")); base.mkdir()  # SQLite responde «unable to open database file»
        c = self.cf.CacheFotos(self.d / "cache")
        self.assertIsNone(c.db)
        self.assertTrue(base.is_dir())
        base.rmdir(); base.with_suffix(".aparte").rename(base)
        c._reintentar = 0
        self.assertEqual(c.leer("relleno", "k"), b"caro")
        c.cerrar()

    def test_base_nueva_no_deja_fotos_que_nadie_controla(self):
        """Al empezar otra base, los JPEG de la anterior quedaban para siempre: sin fila no cuentan en el límite ni se van con
        la foto quitada del catálogo."""
        base = self._con_algo_guardado()
        otra = sqlite3.connect(base); otra.execute("PRAGMA user_version=1"); otra.close()
        c = self.cf.CacheFotos(self.d / "cache")  # de otra forma: empieza otra
        self.assertEqual(list((self.d / "cache" / "biblioteca").glob("*.jpg")), [])
        self.assertEqual((self.d / "f.jpg").read_bytes(), b"final", "la foto del vehículo no se toca")
        c.guardar_final("s2", "f", self.d / "f.jpg", {}); c.cerrar()
        c = self.cf.CacheFotos(self.d / "cache")
        self.assertTrue(c.ruta_final("s2", "f").exists(), "las que sí tienen fila se quedan")
        c.cerrar()


class Entrada(unittest.TestCase):
    def test_placa_de_la_carpeta(self):
        import entrada as en
        casos = {"PBA1234": "PBA1234", "pba-1234 corolla rojo": "PBA1234", "Corolla PBA 1234": "PBA1234", "IA123B moto": "IA123B",
                 "fotos sueltas": None, "PB1234": None, "XPBA12345": None}
        self.assertEqual({k: en.placa_de_carpeta(k, s.placa_valida) for k in casos}, casos)
        # Con un espacio la placa no es segura: «Kia Rio 5800» tiene la forma de RIO5800 y es un modelo con su precio
        self.assertEqual(en.placa_de_nombre("Kia Rio 5800", s.placa_valida), ("RIO5800", False))
        self.assertEqual(en.placa_de_nombre("pba-1234 corolla", s.placa_valida), ("PBA1234", True))

    def test_precio_en_el_nombre_de_la_carpeta(self):
        import entrada as en
        casos = {("Toyota Corolla 8500", None): 8500, ("Kia Rio $5.800", None): 5800, ("Aveo 2012 4500 usd", None): 4500,
                 ("PBA-1234 Corolla 8.500", "PBA1234"): 8500, ("Kia Rio 5800", "PDT0571"): 5800, ("$12,500 Sportage", None): 12500,
                 ("Mazda 3 2016 $9.900", None): 9900, ("Corolla PBA 1234", "PBA1234"): None, ("Spark PRB 220 6200", "PRB0220"): 6200,
                 ("Corolla 2015", None): None, ("Rio 5 puertas", None): None, ("PBA1234", "PBA1234"): None,
                 ("Hilux 2014 28500 negociable 27000", None): None}  # dos posibles precios: no se adivina
        self.assertEqual({k: en.precio_de_carpeta(k[0], s.PRECIO_MAXIMO, k[1]) for k in casos}, casos)

    def test_decidir_la_placa_por_varias_fotos(self):
        import placas_foto as pf
        def lec(texto, conf=0.99, area=4.0, mayor=True):
            return {"texto": texto, "confianza": conf, "area": area, "mayor": mayor}
        self.assertEqual(pf.decidir({"a": [lec("PBA1234")], "b": [lec("PBA1234")], "c": []})[0], "PBA1234")
        self.assertEqual(pf.decidir({"a": [lec("PBA1234")], "b": []}), (None, "la placa se leyó en 1 foto de 2 (hacen falta 2, o una foto de cerca)"))
        # Otro carro del patio: placa chica o que no es la mayor de su foto, no cuenta
        self.assertEqual(pf.decidir({"a": [lec("PBA1234"), lec("MRB0327", area=0.5, mayor=False)], "b": [lec("PBA1234")],
                                     "c": [lec("MRB0327", area=0.6)], "d": [lec("MRB0327", area=0.9)]})[0], "PBA1234")
        # Empate entre dos placas que sí cuentan: no se adivina
        self.assertIsNone(pf.decidir({"a": [lec("PBA1234")], "b": [lec("PBA1234")], "c": [lec("MRB0327")], "d": [lec("MRB0327")]})[0])
        # Lectura dudosa (algún carácter con poca confianza) o con otro formato: no cuenta
        self.assertIsNone(pf.decidir({"a": [lec("PBA1234", conf=0.7)], "b": [lec("PBA1234")]})[0])
        # RC-39: una lectura segura se confirma con otra de 0,8 o más; dos dudosas, o una rival en tantas fotos, no bastan
        self.assertEqual(pf.decidir({"a": [lec("PBA123", conf=0.999)], "b": [lec("PBA123", conf=0.852)], "c": [lec("PBA123", conf=0.66)]}),
                         ("PBA0123", "leída en 2 de 3 fotos"))
        self.assertIsNone(pf.decidir({"a": [lec("PBA1234", conf=0.85)], "b": [lec("PBA1234", conf=0.85)]})[0])
        self.assertIsNone(pf.decidir({"a": [lec("PBA1234")], "b": [lec("PBA1234", conf=0.85)],
                                      "c": [lec("MRB0327", conf=0.85)], "d": [lec("MRB0327", conf=0.85)]})[0])
        self.assertIsNone(pf.decidir({"a": [lec("ECUADOR")], "b": [lec("ECUADOR")]})[0])
        # Placa antigua de 3 números: «PRB220» y «PRB0220» son la misma; motos también
        self.assertEqual(pf.decidir({"a": [lec("PRB220")], "b": [lec("PRB0220")]})[0], "PRB0220")
        self.assertEqual(pf.decidir({"a": [lec("IA123B")], "b": [lec("IA123B")]})[0], "IA123B")

    def test_una_sola_foto_basta_si_es_la_de_la_placa(self):
        """RC-44: una moto con 17 fotos y la placa en una, de cerca; al fondo de otra, la de un carro."""
        import placas_foto as pf
        def lec(texto="IA123B", **cambio):
            return {"texto": texto, "confianza": 0.995, "area": 26.0, "mayor": True, "centro": 0.51, "firme": 0.98, **cambio}
        fondo = lec("PBA1234", area=2.0, centro=0.1, confianza=1.0)
        fondo.pop("firme")
        nada = {f"n{i}": [] for i in range(15)}
        self.assertEqual(pf.decidir({**nada, "a": [fondo], "b": [lec()]}), ("IA123B", "leída en 1 foto de 17, de cerca y muy clara"))
        for por_que, mala in {"de lejos": lec(area=9.0), "en la orilla: el carro de al lado": lec(centro=0.13), "titubea al releerla": lec(firme=0.87),
                              "se lee distinto al releerla": lec(firme=0.0), "una letra dudosa": lec(confianza=0.93), "no es la mayor": lec(mayor=False)}.items():
            with self.subTest(por_que):
                self.assertIsNone(pf.decidir({"a": [mala], "b": []})[0])
        sin_comprobar = lec()
        sin_comprobar.pop("firme")
        self.assertIsNone(pf.decidir({"a": [sin_comprobar]})[0])
        # Otra placa que se ve casi igual de grande, aunque se lea mal: no se adivina
        self.assertIsNone(pf.decidir({"a": [lec()], "b": [lec("PBA1234", area=12.0, confianza=0.6)]})[0])
        self.assertIsNone(pf.decidir({"a": [lec()], "b": [lec("PBA1234")]})[0])
        # Dos fotos o más siguen mandando sobre una sola de cerca
        dos = {"texto": "PBA1234", "confianza": 0.99, "area": 4.0, "mayor": True}
        self.assertEqual(pf.decidir({"a": [dos], "b": [dos], "c": [lec()]})[0], "PBA1234")

    def test_solo_entrega_lo_que_termino_de_copiarse(self):
        import entrada as en
        import os
        import time
        with tempfile.TemporaryDirectory() as d:
            db = sqlite3.connect(":memory:")
            en.crear(db)
            base = Path(d)
            (base / "PBA1234").mkdir()
            (base / ".stversions").mkdir()
            foto = base / "PBA1234" / "IMG_1.jpg"
            foto.write_bytes(b"x" * 10)
            for temporal in (".syncthing.IMG_2.jpg.tmp", "IMG_3.jpg.part", "~IMG_4.jpg", "nota.txt"):
                (base / "PBA1234" / temporal).write_bytes(b"x")
            (base / ".stversions" / "vieja.jpg").write_bytes(b"x")
            v = en.Vigilante(base)
            self.assertEqual(v.listos(db), [], "la primera vez solo se mira")
            self.assertEqual(v.listos(db), [], "recién escrita: puede seguir copiándose")
            viejo = time.time() - 60
            os.utime(foto, (viejo, viejo))
            v.listos(db)
            listos = v.listos(db)
            self.assertEqual([a.relativa for a in listos], ["PBA1234/IMG_1.jpg"])
            en.anotar(db, listos[0], "recibida", "PBA1234", "sha", "f" * 32)
            self.assertEqual(v.listos(db), [], "lo recibido no se vuelve a entregar")
            foto.write_bytes(b"y" * 20)  # la misma ruta con otro contenido: se vuelve a mirar
            os.utime(foto, (viejo + 1, viejo + 1))
            v.listos(db)
            self.assertEqual(len(v.listos(db)), 1)
            db.close()


class MismosModelos(unittest.TestCase):
    def test_el_comando_baja_los_modelos_que_el_servidor_espera(self):
        import re
        import encuadre
        import procesado as pr
        import placas_foto as pf
        texto = (Path(s.__file__).parent / "android" / "autopublicador").read_text(encoding="utf-8")
        baja = dict(re.findall(r'^MODELO_(\w+)_SHA256="([0-9a-f]{64})"', texto, re.M))
        self.assertEqual(baja, {"ENCUADRE": encuadre.MODELO_SHA256, "RELLENO": pr.RELLENO_SHA256, "PERSONAS": pr.DETECTOR_PERSONAS_SHA256,
                                "SAM_ENCODER": pr.SEGMENTADOR_SHA256["encoder.onnx"], "SAM_DECODER": pr.SEGMENTADOR_SHA256["decoder.onnx"],
                                "PLACAS_DETECTOR": pf.DETECTOR_SHA256, "PLACAS_LECTOR": pf.LECTOR_SHA256})
        for nombre, url in ((pf.DETECTOR, pf.DETECTOR_URL), (pf.LECTOR, pf.LECTOR_URL)):  # el mismo archivo, de la misma dirección
            self.assertRegex(texto, re.escape(url) + r'"\n(?:.*\n){0,8}.*' + re.escape(f"$BASE/modelos/{nombre}"))


class NadaQuedaCortado(unittest.TestCase):
    """Un disco que acepta solo una parte no puede dejar una imagen cortada con su nombre final (encontrado en el S7, 2026-12-10)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)

    def test_pillow_nunca_escribe_directo_a_un_archivo(self):
        import io
        from unittest import mock
        from PIL import Image
        import procesado as pr
        real, destinos = Image.Image.save, []

        def save(im, fp, *a, **k):
            destinos.append(type(fp))
            return real(im, fp, *a, **k)
        origen = self.d / "o.jpg"
        origen.write_bytes(foto_de_prueba(1000, 750))
        with mock.patch.object(Image.Image, "save", save):
            r = pr.procesar(origen, self.d / "final.jpg", pr.pasos_activos({}), contexto_de_prueba())
            self.assertTrue(s.reducir_foto(origen, self.d / "chica.jpg", 360))
        self.assertEqual(set(destinos), {io.BytesIO})
        self.assertEqual((r["suma"], r["bytes"]), (s.sha256_archivo(self.d / "final.jpg"), (self.d / "final.jpg").stat().st_size))

    def test_si_el_disco_acepta_solo_una_parte_no_queda_nada(self):
        import comun
        destino = self.d / "x.jpg"
        destino.write_bytes(b"la anterior")
        try:
            import resource  # Linux y Android: el límite es del sistema, de verdad
            blando, duro = resource.getrlimit(resource.RLIMIT_FSIZE)
            resource.setrlimit(resource.RLIMIT_FSIZE, (1000, duro))
            try:
                with self.assertRaises(OSError):
                    comun.guardar_entero(destino, b"z" * 50_000)
            finally:
                resource.setrlimit(resource.RLIMIT_FSIZE, (blando, duro))
        except ImportError:  # Windows no tiene ese límite: se provoca el mismo error al bajar al disco
            from unittest import mock
            with mock.patch.object(comun.os, "fsync", side_effect=OSError(28, "No space left on device")), self.assertRaises(OSError):
                comun.guardar_entero(destino, b"z" * 50_000)
        self.assertEqual((destino.read_bytes(), [f.name for f in self.d.iterdir()]), (b"la anterior", ["x.jpg"]))


class VigilanteDeTareas(unittest.IsolatedAsyncioTestCase):
    """tareas.py: una tarea nunca muere callada, nunca corre dos veces a la vez y dice por qué falló."""

    def setUp(self):
        from unittest import mock
        import tareas
        self.t = tareas
        p = mock.patch.multiple(tareas, ESPERAS_S=(0.01, 0.01, 0.01), SIN_SENALES_S=0.3, GRACIA_S=0.2, REVISAR_S=0.02)
        p.start()
        self.addCleanup(p.stop)
        self.atascos = 0
        self.vistos = []

    def tarea(self, trabajo, **mas):
        async def cambio():
            self.vistos.append(t.estado)

        async def atasco(_):
            self.atascos += 1
        t = self.t.TareaDeFondo("prueba", trabajo, al_cambiar=cambio, al_atascarse=atasco, **mas)
        self.addAsyncCleanup(t.apagar)
        return t

    async def hasta(self, f, s=5):
        import asyncio
        for _ in range(int(s / 0.01)):
            if f():
                return
            await asyncio.sleep(0.01)
        self.fail(f"no llegó: {self.vistos}")

    async def test_si_falla_o_termina_sola_se_anota_se_avisa_y_sigue(self):
        import asyncio
        for final, causa in ((OSError(28, "No space left on device"), "espacio"), (MemoryError(), "memoria"), (KeyError("x"), "inesperado"), (None, "inesperado")):
            self.vistos.clear()

            async def trabajo(t):
                if t.encendidas == 1:
                    if final:
                        raise final
                    return
                await t.avanza()
                await asyncio.sleep(0.1)
                t.sigue(60)
                await asyncio.sleep(60)
            t = self.tarea(trabajo)
            t.encender()
            with self.assertRaises(RuntimeError, msg="una sola ejecución por tarea"):
                t.encender()
            await self.hasta(lambda: t.estado == "activa" and t.encendidas == 2)
            self.assertEqual([x["causa"] for x in t.sucesos], [causa, "recuperada"])
            self.assertEqual(self.vistos, ["activa", "recuperando", "activa"])

    async def test_si_falla_siempre_lo_dice_y_lo_sigue_intentando(self):
        async def trabajo(t):
            raise sqlite3.OperationalError("database is locked")
        t = self.tarea(trabajo)
        t.encender()
        await self.hasta(lambda: t.encendidas > 4)
        self.assertEqual((t.estado, t.causa, self.vistos[:4]), ("fallida", "base", ["activa", "recuperando", "recuperando", "fallida"]))

    async def test_bloqueada_esperando_se_corta_y_sigue_sin_reiniciar_nada(self):
        import asyncio

        async def trabajo(t):
            if t.encendidas == 1:
                await asyncio.Event().wait()
            await t.avanza()
            t.sigue(60)
            await asyncio.sleep(60)
        t = self.tarea(trabajo)
        t.encender()
        await self.hasta(lambda: t.encendidas == 2 and t.estado == "activa")
        self.assertEqual(([x["causa"] for x in t.sucesos], self.atascos), (["bloqueo", "recuperada"], 0))

    async def test_hilo_atascado_nunca_hay_dos_a_la_vez(self):
        import asyncio
        import threading
        suelta, a_la_vez, maximo = threading.Event(), [0], [0]

        def operacion():
            a_la_vez[0] += 1
            maximo[0] = max(maximo[0], a_la_vez[0])
            suelta.wait(10)
            a_la_vez[0] -= 1

        async def trabajo(t):
            await t.en_hilo(operacion)
            await t.avanza()
            t.sigue(60)
            await asyncio.sleep(60)
        self.addCleanup(suelta.set)
        t = self.tarea(trabajo)
        t.encender()
        await self.hasta(lambda: t.estado == "bloqueada")
        await asyncio.sleep(0.5)
        self.assertEqual((t.encendidas, self.atascos, maximo[0]), (1, 1, 1), "con el hilo ocupado no se enciende otra")
        suelta.set()
        await self.hasta(lambda: t.estado == "activa" and t.encendidas == 2)
        self.assertEqual(maximo[0], 1)

    def test_un_hilo_atascado_no_deja_el_proceso_vivo_al_apagar(self):
        import subprocess
        import sys
        codigo = """
import asyncio, threading, tareas
async def nada(*_): pass
async def trabajo(t): await t.en_hilo(threading.Event().wait)
async def main():
    t = tareas.TareaDeFondo("prueba", trabajo, al_cambiar=nada, al_atascarse=nada)
    t.encender(); await asyncio.sleep(0.3); await t.apagar(); return t
t = asyncio.run(main()); tareas.cerrar_hilos([t], 0.5); print("no llega")
"""
        r = subprocess.run([sys.executable, "-X", "utf8", "-c", codigo], cwd=Path(s.__file__).parent, capture_output=True, text=True, encoding="utf-8", timeout=20)
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "Tarea «prueba»: su hilo no suelta; el proceso se cierra igual."), r.stderr)

    def test_la_causa_mira_el_error_de_origen(self):
        import encuadre
        try:
            try:
                raise RuntimeError("[ONNXRuntimeError] : Failed to allocate memory for requested buffer of size 1")
            except RuntimeError as ex:
                raise encuadre.ErrorModelo("relleno") from ex
        except encuadre.ErrorModelo as ex:
            self.assertEqual(self.t.causa_de(ex), "memoria")
        self.assertEqual(self.t.causa_de(encuadre.ErrorModelo("no es el modelo esperado")), "modelo")
        self.assertEqual(self.t.causa_de(sqlite3.OperationalError("database or disk is full")), "espacio")
        self.assertEqual(self.t.causa_de(ValueError("x")), "inesperado")


class LasCuatroTareas(AioHTTPTestCase):
    """Las cuatro tareas reales del servidor: se caen, se sabe por qué, la app se entera y vuelven solas sin repetir nada."""

    async def get_application(self):
        from unittest import mock
        import cache_fotos
        import procesado as pr
        import tareas
        if not pr.disponible():
            self.skipTest("sin Pillow/numpy")
        for p in (mock.patch.multiple(tareas, ESPERAS_S=(0.05, 0.05, 0.05), SIN_SENALES_S=1.0, GRACIA_S=0.3, REVISAR_S=0.02),
                  mock.patch.multiple(s, ESPERA_PLACAS_S=0, PAUSA_ENTRE_PLACAS_S=0), mock.patch.object(s, "actualizar_una", mock.AsyncMock(return_value=True))):
            p.start()
            self.addCleanup(p.stop)
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        (base / "entrada").mkdir()
        ctx = contexto_de_prueba()
        ctx.cache = cache_fotos.CacheFotos(base / "cache-procesado")
        self.fallo_encuadre = []

        def analizar(_):
            if self.fallo_encuadre:
                raise self.fallo_encuadre.pop()
            return None
        self.fallos = {"fotos": ("limpiar_parciales", FileNotFoundError("a.parcial")), "placas": ("unidades", sqlite3.OperationalError("database is locked"))}
        for n, (metodo, ex) in self.fallos.items():  # solo la primera vez
            real = getattr(s.Almacen, metodo)
            quedan = [ex]

            def con_fallo(alm, *a, _real=real, _quedan=quedan, **k):
                if _quedan:
                    raise _quedan.pop()
                return _real(alm, *a, **k)
            p = mock.patch.object(s.Almacen, metodo, con_fallo)
            p.start()
            self.addCleanup(p.stop)
        app = s.crear_app(base / "datos", encuadrador=analizar, actualizar_diario=True, cadena=(pr.pasos_activos({}), ctx), entrada=base / "entrada")
        listos, quedan = app[s.CLAVE_VIGILANTE].listos, [OSError(28, "No space left on device")]

        def listos_con_fallo(*a):
            if quedan:
                raise quedan.pop()
            return listos(*a)
        app[s.CLAVE_VIGILANTE].listos = listos_con_fallo
        self.clave = app[s.CLAVE_ACCESO]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def h(self):
        return {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}

    async def hasta(self, f, s=10):
        import asyncio
        for _ in range(int(s / 0.02)):
            if f():
                return
            await asyncio.sleep(0.02)
        self.fail(json.dumps({n: t.resumen() for n, t in self.app[globals()["s"].CLAVE_TAREAS].items()}, ensure_ascii=False))

    async def test_caen_las_cuatro_y_vuelven(self):
        t, alm = self.app[s.CLAVE_TAREAS], self.app[s.CLAVE_APP]
        self.assertEqual(sorted(t), ["carpeta", "encuadre", "fotos", "placas"])
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-06"}, headers=self.h())
        self.fallo_encuadre.append(MemoryError("bad allocation"))
        f = alm.agregar_foto("ABC1234", foto_de_prueba(1000, 750), 1000, 750)
        self.app[s.CLAVE_AVISO_ENCUADRE].set()
        self.app[s.CLAVE_AVISO_PROCESADO].set()
        await self.hasta(lambda: all(x.estado == "activa" and x.encendidas == 2 for x in t.values()))
        self.assertEqual({n: [y["causa"] for y in x.sucesos] for n, x in t.items()}, {"fotos": ["inesperado", "recuperada"], "placas": ["base", "recuperada"],
                                                                                    "encuadre": ["memoria", "recuperada"], "carpeta": ["espacio", "recuperada"]})
        await self.hasta(lambda: alm.procesado_de("ABC1234", f["id"]).get("estado") == "lista")
        e = alm.db.execute("SELECT encuadre FROM fotos").fetchone()[0]
        self.assertNotIn("error", json.loads(e), "sin memoria no es culpa de la foto: se volvió a analizar")

    async def test_el_servidor_responde_pero_dice_la_verdad_de_las_fotos(self):
        import asyncio
        t, alm = self.app[s.CLAVE_TAREAS]["fotos"], self.app[s.CLAVE_APP]
        await self.hasta(lambda: t.estado == "activa" and t.encendidas == 2)

        async def salud():
            j = await (await self.client.get("/salud")).json()
            return j["ok"], j["procesamiento"]["estado"], j["tareas"]["fotos"]
        await self.hasta(lambda: s.procesamiento(self.app)["estado"] == "alDia")
        self.assertEqual(await salud(), (True, "alDia", "activa"))
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"tipo": "clave", "clave": self.clave})
        self.assertEqual((await ws.receive_json(timeout=5))["procesamiento"]["estado"], "alDia")
        real, quedan = alm.fotos_por_procesar, [1, 1, 1, 1]

        def rota(*a):
            if quedan:
                quedan.pop()
                raise RuntimeError("algo raro")
            return real(*a)
        alm.fotos_por_procesar = rota
        self.app[s.CLAVE_AVISO_PROCESADO].set()
        await self.hasta(lambda: t.estado == "fallida")
        self.assertEqual(await salud(), (True, "fallido", "fallida"), "el servidor atiende; las fotos no avanzan")
        await self.hasta(lambda: t.estado == "activa")
        estados = []
        while "alDia" not in estados:
            estados.append((await ws.receive_json(timeout=5)).get("procesamiento", {}).get("estado"))
        self.assertEqual([x for x in estados if x], ["recuperando", "fallido", "alDia"], "la app se entera de cada cambio sin preguntar")
        await ws.close()
        await asyncio.sleep(0)

    async def test_sin_memoria_la_foto_espera_y_no_gasta_intentos(self):
        import procesado as pr
        alm = self.app[s.CLAVE_APP]
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-06"}, headers=self.h())
        real, sin = pr.procesar, [True]
        pr.procesar = lambda *a, **k: (_ for _ in ()).throw(MemoryError()) if sin[0] else real(*a, **k)
        try:
            f = alm.agregar_foto("ABC1234", foto_de_prueba(1000, 750), 1000, 750)
            self.app[s.CLAVE_AVISO_PROCESADO].set()
            await self.hasta(lambda: s.procesamiento(self.app)["estado"] == "pausado")
            self.assertEqual((alm.procesado_de("ABC1234", f["id"]), s.procesamiento(self.app)["texto"]), ({}, s.SIN_RECURSO["memoria"]))
            for n in range(2, s.MAX_SIN_RECURSO + 1):  # siempre la misma foto: al final es un fallo de ella, no una espera eterna
                alm.esperan[f["id"]] = (0, *alm.esperan[f["id"]][1:])
                self.app[s.CLAVE_AVISO_PROCESADO].set()
                await self.hasta(lambda: alm.esperan.get(f["id"], (0, n))[1] == n)
            await self.hasta(lambda: alm.procesado_de("ABC1234", f["id"]).get("intentos") == 1)
        finally:
            pr.procesar = real

    async def test_una_foto_que_bloquea_el_hilo(self):
        """Se detecta, no corre otra encima, cuenta como fallo de esa foto y al soltarse termina bien, con la original intacta."""
        import threading
        import procesado as pr
        alm, t = self.app[s.CLAVE_APP], self.app[s.CLAVE_TAREAS]["fotos"]
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-06"}, headers=self.h())
        real, suelta, corridas, dentro = pr.procesar, threading.Event(), [], [0]
        self.addCleanup(suelta.set)

        def procesar(*a, **k):
            dentro[0] += 1
            corridas.append(dentro[0])
            try:
                if len(corridas) == 1:
                    suelta.wait(20)
                return real(*a, **k)
            finally:
                dentro[0] -= 1
        pr.procesar = procesar
        try:
            f = alm.agregar_foto("ABC1234", foto_de_prueba(1000, 750), 1000, 750)
            self.app[s.CLAVE_AVISO_PROCESADO].set()
            await self.hasta(lambda: t.estado == "bloqueada")
            d = alm.procesado_de("ABC1234", f["id"])
            self.assertEqual((d["error"], d["intentos"], len(corridas)), ("se quedó sin responder", 1, 1))
            p = s.procesamiento(self.app)
            self.assertEqual((p["estado"], p["causa"]), ("fallido", "bloqueo"))
            suelta.set()
            alm.guardar_procesado("ABC1234", f["id"], {**d, "cuando": 0})  # sin esperar el minuto entre intentos
            await self.hasta(lambda: alm.procesado_de("ABC1234", f["id"]).get("estado") == "lista")
            self.assertEqual(corridas, [1, 1], "nunca dos a la vez, y solo una repetición")
            self.assertEqual(s.sha256_archivo(alm.ruta_foto("ABC1234", f["id"])), f["sha256"])
        finally:
            pr.procesar = real

    async def test_reinicio_por_atasco_con_tope(self):
        from unittest import mock
        t = self.app[s.CLAVE_TAREAS]["fotos"]
        with mock.patch.object(s.os, "_exit") as salir:
            await s.reiniciar_por_atasco(self.app, t)
            self.assertEqual(salir.call_count, 0, "sin vigilante que lo vuelva a encender no se apaga")
            with mock.patch.dict(s.os.environ, {"AP_VIGILADO": "1"}):
                for _ in range(5):
                    await s.reiniciar_por_atasco(self.app, t)
        self.assertEqual([c.args for c in salir.call_args_list], [(s.SALIDA_POR_ATASCO,)] * s.MAX_REINICIOS_DIA)

    async def test_tras_un_corte_se_dice_recuperando_hasta_terminar_la_primera(self):
        from unittest import mock
        import procesado as pr
        alm = self.app[s.CLAVE_APP]
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-06"}, headers=self.h())
        await self.app[s.CLAVE_TAREAS]["fotos"].apagar()
        f = alm.agregar_foto("ABC1234", foto_de_prueba(1000, 750), 1000, 750)
        alm.guardar_procesado("ABC1234", f["id"], {"firma": alm.firma_procesado, "estado": "error", "error": s.INTERRUMPIDA, "intentos": 1, "cuando": 0})
        estados = []

        async def cambio():
            estados.append(s.procesamiento(self.app)["estado"])
        import tareas
        ctx = self.app[s.CLAVE_CADENA][1]
        t = tareas.TareaDeFondo("fotos", lambda t: s.procesar_fotos(self.app, t), al_cambiar=cambio, al_atascarse=mock.AsyncMock(), soltar=ctx.detener.set)
        self.app[s.CLAVE_TAREAS]["fotos"] = t
        with mock.patch.dict(s.os.environ, {"AP_SALIDA_ANTERIOR": "137"}):
            t.encender()
            await self.hasta(lambda: alm.procesado_de("ABC1234", f["id"]).get("estado") == "lista" and t.estado == "activa")
        self.assertEqual(estados[1:], ["recuperando", "alDia"], "terminada la única foto ya no dice «activo · 0 por preparar»")
        self.assertIn("código 137", t.sucesos[0]["detalle"])
        self.assertTrue(pr)


class LectorDePrueba:
    """Hace las veces de placas_foto.Lector: lo que «se lee» en cada foto se decide por sus bytes. Cuenta las lecturas."""

    def __init__(self):
        self.placas: dict[bytes, list[dict]] = {}
        self.leidas = 0
        self.activo = True

    def foto(self, ancho, *placas) -> bytes:
        datos = foto_de_prueba(ancho, 900)
        self.placas[datos] = [{"texto": t, "confianza": 0.99, "area": a, "mayor": i == 0} for i, (t, a) in enumerate(placas)]
        return datos

    def disponible(self):
        return self.activo

    def leer(self, datos):
        self.leidas += 1
        return self.placas.get(datos, [])


class CarpetaSinPlaca(AioHTTPTestCase):
    """v0.44: carpetas sin placa en el nombre («Toyota Corolla 8500»): la placa se lee en sus fotos y el precio en el nombre."""

    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.entrada = Path(self.tmp.name) / "entrada"
        self.entrada.mkdir()
        self.lector = LectorDePrueba()
        app = s.crear_app(Path(self.tmp.name) / "datos", encuadrador=None, entrada=self.entrada, lector_placas=self.lector)
        self.clave = app[s.CLAVE_ACCESO]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    async def recibir_todo(self):
        return await Automatizacion.recibir_todo(self)

    def poner(self, carpeta, nombre, datos):
        (self.entrada / carpeta).mkdir(exist_ok=True)
        (self.entrada / carpeta / nombre).write_bytes(datos)

    async def test_la_placa_se_lee_en_dos_fotos_y_entran_todas_en_orden_con_el_precio(self):
        L, alm = self.lector, self.app[s.CLAVE_APP]
        self.poner("Toyota Corolla 8500", "IMG_1.jpg", L.foto(1201, ("MRB0327", 0.6)))  # solo otro carro, al fondo
        self.poner("Toyota Corolla 8500", "IMG_2.jpg", L.foto(1202, ("PBA1234", 4.0), ("MRB0327", 0.5)))
        self.poner("Toyota Corolla 8500", "IMG_3.jpg", L.foto(1203, ("PBA1234", 5.0)))
        self.assertEqual(await self.recibir_todo(), ["buscando"] * 3)
        self.assertIsNone(alm.unidad("PBA1234"), "todavía nada en el catálogo")
        self.assertEqual(await self.recibir_todo(), ["recibida"] * 3, "decidida: entran todas en la siguiente revisión")
        u = alm.unidad("PBA1234")
        self.assertEqual((u["precio"], u["estado"]), (8500, "disponible"))
        self.assertEqual([f["ancho"] for f in alm.fotos("PBA1234")], [1201, 1202, 1203], "la portada sigue siendo la primera foto")
        self.assertEqual(L.leidas, 3, "cada foto se lee una sola vez")
        # Una foto nueva en la misma carpeta entra directo, sin volver a leer placas
        self.poner("Toyota Corolla 8500", "IMG_4.jpg", L.foto(1204))
        self.assertEqual(await self.recibir_todo(), ["recibida"])
        self.assertEqual(L.leidas, 3)
        self.assertEqual(await self.recibir_todo(), [])

    async def test_si_no_se_lee_en_dos_fotos_espera_y_lo_dice(self):
        L, alm = self.lector, self.app[s.CLAVE_APP]
        self.poner("Kia Rio 5800", "a.jpg", L.foto(1301, ("PDT0571", 4.0)))
        self.poner("Kia Rio 5800", "b.jpg", L.foto(1302))
        self.assertEqual(await self.recibir_todo(), ["buscando", "buscando"])
        self.assertIsNone(alm.unidad("RIO5800"), "«Rio 5800» no se toma como placa")
        e = await (await self.client.get("/catalogo/automatizacion", headers={"X-Clave": self.clave})).json()
        problema = next(p for p in e["entrada"]["problemas"] if p["estado"] == "buscando")
        self.assertIn("la placa se leyó en 1 foto de 2", problema["detalle"])
        self.assertIn("¿Es «RIO5800»? Escríbela junta", problema["detalle"])
        self.assertEqual(await self.recibir_todo(), [], "lo que espera no se vuelve a leer en cada revisión")
        # Llega otra foto con la placa: se decide y entran las tres
        self.poner("Kia Rio 5800", "c.jpg", L.foto(1303, ("PDT0571", 3.0)))
        self.assertEqual(await self.recibir_todo(), ["buscando"])
        self.assertEqual(await self.recibir_todo(), ["recibida"] * 3)
        self.assertEqual(alm.unidad("PDT0571")["precio"], 5800)
        self.assertEqual(L.leidas, 3)

    async def test_al_arrancar_se_vuelve_a_decidir_lo_que_esperaba(self):
        import entrada as en
        import placas_foto as pf
        L, alm = self.lector, self.app[s.CLAVE_APP]
        reevaluar = lambda: en.reevaluar_en_espera(alm.db, self.entrada, pf.VERSION, pf.decidir)
        self.poner("camioneta", "a.jpg", L.foto(1601))
        self.poner("camioneta", "b.jpg", L.foto(1602, ("PBA1234", 4.0)))
        self.assertEqual(await self.recibir_todo(), ["buscando"] * 2)
        self.assertEqual(reevaluar(), [], "sigue sin saberse: sigue esperando")
        self.assertEqual(await self.recibir_todo(), [])
        # Como si la versión nueva diera por buena la otra foto
        alm.db.execute("UPDATE lecturas_placa SET lecturas=? WHERE ruta='camioneta/a.jpg'",
                       (json.dumps([{"texto": "PBA1234", "confianza": 0.85, "area": 4.0, "mayor": True}]),))
        self.assertEqual(reevaluar(), ["camioneta"])
        self.assertEqual(await self.recibir_todo(), ["recibida"] * 2)
        self.assertEqual([f["ancho"] for f in alm.fotos("PBA1234")], [1601, 1602], "en orden: la portada es la primera")
        self.assertEqual(L.leidas, 2, "sin volver a leer las fotos")
        self.assertEqual(reevaluar(), [], "lo ya recibido no se toca")

    async def test_con_una_foto_de_cerca_entra_sola_y_lo_que_esperaba_se_relee(self):
        """RC-44, de punta a punta: esperaba con la versión anterior; al arrancar la nueva se relee, se decide y entra con su precio."""
        import entrada as en
        import placas_foto as pf
        L, alm, carpeta = self.lector, self.app[s.CLAVE_APP], "2014 marca aventura 1000cc $9900"
        fotos = [L.foto(1701, ("PBA1234", 2.0)), L.foto(1702), L.foto(1703, ("IA123B", 26.0))]
        for i, f in enumerate(fotos):
            self.poner(carpeta, f"{i}.jpg", f)
        self.assertEqual(await self.recibir_todo(), ["buscando"] * 3)
        self.assertEqual(alm.unidades(), [])
        alm.db.execute("UPDATE lecturas_placa SET version=?", (pf.VERSION - 1,))
        L.placas[fotos[2]][0].update(centro=0.5, firme=0.98)
        self.assertEqual(en.reevaluar_en_espera(alm.db, self.entrada, pf.VERSION, pf.decidir), [], "primero hay que releerlas")
        self.assertEqual(await self.recibir_todo(), ["buscando"] * 3)
        self.assertEqual(await self.recibir_todo(), ["recibida"] * 3)
        self.assertEqual([(u["placa"], u["precio"]) for u in alm.unidades()], [("IA123B", 9900)], "y nada del carro del fondo")
        self.assertEqual([f["ancho"] for f in alm.fotos("IA123B")], [1701, 1702, 1703], "la portada sigue siendo la primera")

    async def test_empate_entre_dos_placas_no_adivina(self):
        L, alm = self.lector, self.app[s.CLAVE_APP]
        for i, p in enumerate(["PBA1234", "PBA1234", "MRB0327", "MRB0327"]):
            self.poner("dos carros", f"{i}.jpg", L.foto(1400 + i, (p, 4.0)))
        self.assertEqual(await self.recibir_todo(), ["buscando"] * 4)
        self.assertEqual(await self.recibir_todo(), [])
        self.assertEqual(alm.unidades(), [])

    async def test_precio_solo_si_faltaba_y_sin_lector_como_antes(self):
        L, alm = self.lector, self.app[s.CLAVE_APP]
        h = {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}
        await self.client.put("/catalogo/PBA1234", json={"placa": "PBA1234", "precio": 0, "agregado": "2026-12-20"}, headers=h)
        await self.client.put("/catalogo/PCD5678", json={"placa": "PCD5678", "precio": 9000, "agregado": "2026-12-20"}, headers=h)
        self.poner("PBA-1234 corolla 7500", "a.jpg", L.foto(1501))
        self.poner("PCD5678 6000", "a.jpg", L.foto(1502))
        self.assertEqual(sorted(await self.recibir_todo()), ["recibida", "recibida"])
        self.assertEqual((alm.unidad("PBA1234")["precio"], alm.unidad("PCD5678")["precio"]), (7500, 9000), "no pisa un precio puesto")
        self.assertEqual(L.leidas, 0, "con la placa bien escrita en el nombre no se lee nada")
        L.activo = False  # sin el lector instalado: como antes de v0.44
        self.poner("Toyota Corolla 8500", "a.jpg", L.foto(1503, ("PXY9876", 4.0)))
        self.assertEqual(await self.recibir_todo(), ["sin-placa"])


class Automatizacion(AioHTTPTestCase):
    """De punta a punta en el servidor: carpeta compartida → vehículo y fotos → cadena en segundo plano → ZIP."""

    async def get_application(self):
        import procesado as pr
        if not pr.disponible():
            self.skipTest("sin Pillow/numpy")
        self.tmp = tempfile.TemporaryDirectory()
        self.entrada = Path(self.tmp.name) / "entrada"
        self.entrada.mkdir()
        import cache_fotos
        ctx = contexto_de_prueba()
        ctx.cache = cache_fotos.CacheFotos(Path(self.tmp.name) / "cache-procesado")
        app = s.crear_app(Path(self.tmp.name) / "datos", encuadrador=None, cadena=(pr.pasos_activos({}), ctx), entrada=self.entrada)
        self.clave = app[s.CLAVE_ACCESO]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def h(self):
        return {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}

    async def recibir_todo(self):
        import os
        import time
        vig = self.app[s.CLAVE_VIGILANTE]
        viejo = time.time() - 60
        for f in self.entrada.rglob("*"):
            if f.is_file() and f.stat().st_mtime > viejo + 30:  # solo los recién puestos (como si ya hubieran terminado de copiarse)
                os.utime(f, (viejo, viejo))
        vig.listos(self.app[s.CLAVE_APP].db)
        return [await s.recibir_archivo(self.app, a) for a in vig.listos(self.app[s.CLAVE_APP].db)]

    async def esperar_listas(self, placa):
        import asyncio
        alm = self.app[s.CLAVE_APP]
        for _ in range(300):
            if all((f.get("procesada") or {}).get("estado") == "lista" for f in alm.fotos(placa)):
                return alm.fotos(placa)
            await asyncio.sleep(0.05)
        return alm.fotos(placa)

    async def test_de_la_carpeta_al_zip(self):
        import io
        import zipfile
        from PIL import Image
        (self.entrada / "pba-1234 corolla").mkdir()
        (self.entrada / "pba-1234 corolla" / "IMG_1.jpg").write_bytes(foto_de_prueba(1200, 1600, gps=True))
        (self.entrada / "pba-1234 corolla" / "IMG_2.jpg").write_bytes(foto_de_prueba(1600, 1200))
        (self.entrada / "pba-1234 corolla" / "IMG_3.HEIC").write_bytes(b"heic")
        (self.entrada / "fotos sin placa").mkdir()
        (self.entrada / "fotos sin placa" / "a.jpg").write_bytes(foto_de_prueba())
        self.assertEqual(sorted(await self.recibir_todo()), ["formato", "recibida", "recibida", "sin-placa"])
        alm = self.app[s.CLAVE_APP]
        u = alm.unidad("PBA1234")
        self.assertEqual((u["precio"], u["estado"], u["deudas"]), (0, "disponible", "aparte"), "vehículo nuevo: sin precio (la app lo avisa)")
        fotos = alm.fotos("PBA1234")
        self.assertEqual(len(fotos), 2)
        with Image.open(alm.ruta_foto("PBA1234", fotos[0]["id"])) as im:
            self.assertNotIn(0x8825, im.getexif(), "la foto del catálogo no lleva la ubicación del patio")
        # Volver a revisar la carpeta (o reiniciar) no duplica nada; la misma foto con otro nombre tampoco
        self.assertEqual(await self.recibir_todo(), [])
        (self.entrada / "pba-1234 corolla" / "copia.jpg").write_bytes(foto_de_prueba(1200, 1600, gps=True))
        self.assertEqual(await self.recibir_todo(), ["repetida"])
        self.assertEqual(len(alm.fotos("PBA1234")), 2)

        # La cadena trabaja sola en segundo plano
        listas = await self.esperar_listas("PBA1234")
        self.assertEqual([f["procesada"]["estado"] for f in listas], ["lista", "lista"])
        self.assertTrue(listas[0]["procesada"]["recortada"])
        r = await self.client.get(listas[0]["procesada"]["url"])
        self.assertEqual((r.status, r.headers["Content-Type"]), (200, "image/jpeg"))

        # ZIP: solo con la clave, solo las listas, con nombres ordenados
        self.assertEqual((await self.client.get("/fotos/PBA1234/marketplace.zip")).status, 401)
        r = await self.client.get("/fotos/PBA1234/marketplace.zip", headers=self.h())
        self.assertEqual((r.status, r.headers["X-Fotos-Listas"], r.headers["X-Fotos-Pendientes"]), (200, "2", "0"))
        with zipfile.ZipFile(io.BytesIO(await r.read())) as z:
            self.assertEqual(z.namelist(), ["PBA1234-01.jpg", "PBA1234-02.jpg"])
            with Image.open(io.BytesIO(z.read("PBA1234-01.jpg"))) as im:
                self.assertAlmostEqual(im.width / im.height, 4 / 3, delta=0.01)
        # Una foto que vuelve a «pendiente» (p. ej. cambió la cadena) no sale en el ZIP como si estuviera lista
        alm.firma_procesado = "otra-cadena"
        self.assertEqual({f["procesada"]["estado"] for f in alm.fotos("PBA1234")}, {"pendiente"})
        r = await self.client.get("/fotos/PBA1234/marketplace.zip", headers=self.h())
        self.assertEqual((r.status, (await r.json())["pendientes"]), (409, 2))
        self.assertEqual((await self.client.get("/fotos/ABC1234/marketplace.zip", headers=self.h())).status, 409)
        self.app[s.CLAVE_AVISO_PROCESADO].set()  # la cadena las rehace sola con la firma nueva
        self.assertEqual([f["procesada"]["estado"] for f in await self.esperar_listas("PBA1234")], ["lista", "lista"])

        # Estado para la app: cadena, cuentas y lo que necesita atención en la recepción
        e = await (await self.client.get("/catalogo/automatizacion", headers=self.h())).json()
        self.assertTrue(e["cadena"]["activa"] and e["entrada"]["activa"])
        self.assertEqual([p["nombre"] for p in e["cadena"]["pasos"]], ["analisis", "encuadre", "personas", "tamano"])
        self.assertEqual(sorted(p["estado"] for p in e["entrada"]["problemas"]), ["formato", "sin-placa"])
        self.assertEqual((e["entrada"]["cuentas"]["recibida"], e["fotos"]["listas"]), (2, 2))

        # Borrar la foto borra su versión para Marketplace
        procesada = alm.ruta_procesada("PBA1234", listas[0]["id"])
        self.assertTrue(procesada.exists())
        await self.client.delete(f"/fotos/PBA1234/{listas[0]['id']}", headers=self.h())
        self.assertFalse(procesada.exists())

        # Un vehículo quitado del catálogo no lo resucitan sus fotos que llegan tarde
        await self.client.delete("/catalogo/PBA1234", headers=self.h())
        (self.entrada / "PBA1234").mkdir()
        (self.entrada / "PBA1234" / "tarde.jpg").write_bytes(foto_de_prueba(800, 600))
        self.assertEqual(await self.recibir_todo(), ["quitado"])
        self.assertIsNone(alm.unidad("PBA1234"))

    async def test_la_misma_foto_en_otro_vehiculo_se_reutiliza_y_el_progreso_es_real(self):
        import procesado as pr
        alm = self.app[s.CLAVE_APP]
        hechas = []
        real = pr.procesar

        def contado(origen, *a, **k):
            hechas.append(Path(origen).stem)
            return real(origen, *a, **k)
        pr.procesar = contado
        try:
            for p in ("ABC1234", "ABD1234"):
                await self.client.put(f"/catalogo/{p}", json={"placa": p, "precio": 3990, "agregado": "2026-12-06"}, headers=self.h())
            ws = await self.client.ws_connect("/ws")
            await ws.send_json({"tipo": "clave", "clave": self.clave})
            f = alm.agregar_foto("ABC1234", foto_de_prueba(), 1200, 900)
            self.app[s.CLAVE_AVISO_PROCESADO].set()
            await self.esperar_listas("ABC1234")
            etapas, revision = [], None
            while True:
                m = await ws.receive_json(timeout=5)
                if m.get("tipo") == "progreso":
                    self.assertEqual((m["placa"], m["id"], m["progreso"]["texto"]), ("ABC1234", f["id"], pr.ETAPAS[m["progreso"]["etapa"]]))
                    self.assertNotIn("revision", m, "el progreso no es un cambio de datos")
                    etapas.append(m["progreso"]["etapa"])
                if m.get("tipo") == "fotos" and m["fotos"][0]["procesada"]["estado"] == "lista":
                    break
            self.assertEqual(etapas, ["abriendo", "detectando", "encuadrando", "guardando"], "las operaciones que de verdad corrieron, en orden")
            await ws.close()
            # El mismo archivo en otro vehículo: no vuelve a correr la cadena; cada vehículo conserva su foto
            g = alm.agregar_foto("ABD1234", foto_de_prueba(), 1200, 900)
            self.app[s.CLAVE_AVISO_PROCESADO].set()
            await self.esperar_listas("ABD1234")
            self.assertEqual(hechas, [f["id"]])
            self.assertEqual(alm.ruta_procesada("ABD1234", g["id"]).read_bytes(), alm.ruta_procesada("ABC1234", f["id"]).read_bytes())
            self.assertEqual(alm.progreso, {})
            # Unir los dos registros (antes obligaba a rehacer las fotos movidas) tampoco procesa nada
            otra = alm.agregar_foto("ABD1234", foto_de_prueba(1600, 1200), 1600, 1200)
            self.app[s.CLAVE_AVISO_PROCESADO].set()
            await self.esperar_listas("ABD1234")
            alm.unir("ABD1234", "ABC1234")
            self.app[s.CLAVE_AVISO_PROCESADO].set()
            listas = await self.esperar_listas("ABC1234")
            self.assertEqual({x["procesada"]["estado"] for x in listas}, {"lista"})
            self.assertEqual(hechas, [f["id"], otra["id"]])
            e = await (await self.client.get("/catalogo/automatizacion", headers=self.h())).json()
            self.assertEqual((e["cache"]["fotos"], e["cache"]["reutilizadas"]["fotos"]), (2, 1))
        finally:
            pr.procesar = real

    async def test_cortes_apagones_y_disco_lleno(self):
        """Lo que le pasa a un teléfono: un archivo cortado se rehace, la basura de un corte se limpia, apagar el servidor a
        mitad de una foto no cuenta como fallo, el disco lleno no rompe nada y con calor o sin espacio la cadena espera."""
        import asyncio
        import os
        import threading
        import procesado as pr
        alm, ctx = self.app[s.CLAVE_APP], self.app[s.CLAVE_CADENA][1]
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-06"}, headers=self.h())
        f = alm.agregar_foto("ABC1234", foto_de_prueba(), 1200, 900)
        self.app[s.CLAVE_AVISO_PROCESADO].set()
        await self.esperar_listas("ABC1234")
        final = alm.ruta_procesada("ABC1234", f["id"])
        bueno = final.read_bytes()
        final.unlink(); final.write_bytes(bueno[:100])  # apagón: el archivo quedó cortado
        self.assertIn((f["id"], "ABC1234"), alm.fotos_por_procesar())
        self.app[s.CLAVE_AVISO_PROCESADO].set()
        for _ in range(100):
            try:
                if final.read_bytes() == bueno:
                    break
            except OSError:  # Windows no deja leerla justo mientras se reemplaza
                pass
            await asyncio.sleep(0.05)
        else:
            self.fail("no se rehizo el archivo cortado")
        viejo, nuevo = final.with_suffix(".jpg.x.parcial"), alm.ruta_foto("ABC1234", f["id"]).with_suffix(".parcial")
        viejo.write_bytes(b"x"); nuevo.write_bytes(b"x"); os.utime(viejo, (1, 1))
        self.assertEqual(alm.limpiar_parciales(), 1)
        self.assertTrue(nuevo.exists() and final.exists(), "una subida en curso no se toca")
        nuevo.unlink()

        # Que Android cierre el servidor varias veces no condena a la foto; que falle ella, sí
        base = {"firma": alm.firma_procesado, "estado": "error", "cuando": 1}
        for n, error, sigue_viva in ((3, s.INTERRUMPIDA, True), (7, s.INTERRUMPIDA, True), (8, s.INTERRUMPIDA, False), (2, "x", True), (3, "x", False)):
            self.assertEqual(not s.agotada({**base, "error": error, "intentos": n}), sigue_viva, (n, error))

        # Disco lleno al guardar la foto final: error anotado, sin restos; la original y la versión anterior siguen
        real = os.fsync

        def lleno(_):
            raise OSError(28, "No space left on device")
        os.fsync = lleno
        try:
            with self.assertRaises(OSError):
                pr.procesar(alm.ruta_foto("ABC1234", f["id"]), final, pr.pasos_activos({}), ctx)
            with self.assertRaises(OSError):
                alm.agregar_foto("ABC1234", foto_de_prueba(800, 600), 800, 600)
        finally:
            os.fsync = real
        self.assertEqual(final.read_bytes(), bueno)
        self.assertEqual([x for c in (final.parent, alm.ruta_foto("ABC1234", f["id"]).parent) for x in c.glob("*.parcial")], [])
        self.assertEqual(len(alm.fotos("ABC1234")), 1)

        # Con calor o sin espacio: la foto espera (no falla) y la app sabe por qué; después sigue sola
        freno, dormir = pr.freno, asyncio.sleep
        caliente = ["El servidor está caliente"]
        pr.freno = lambda *_: caliente[0]
        s.asyncio.sleep = lambda t, *a: dormir(min(t, 0.05), *a)
        try:
            g = alm.agregar_foto("ABC1234", foto_de_prueba(1000, 750), 1000, 750)
            self.app[s.CLAVE_AVISO_PROCESADO].set()
            await dormir(0.5)
            e = await (await self.client.get("/catalogo/automatizacion", headers=self.h())).json()
            self.assertEqual((e["procesamiento"]["estado"], e["procesamiento"]["texto"], alm.procesado_de("ABC1234", g["id"])), ("pausado", "El servidor está caliente", {}))
            caliente[0] = None
            await self.esperar_listas("ABC1234")
            self.assertIsNone(alm.pausa_procesado)
        finally:
            pr.freno, s.asyncio.sleep = freno, dormir

        # Apagar a mitad de una foto: se corta en la siguiente operación y la foto queda «por hacer», sin gastar un intento
        entro, sigue = threading.Event(), threading.Event()
        escena = ctx._detector.detectar_escena

        def lenta(*a, **k):
            entro.set(); sigue.wait(5)
            return escena(*a, **k)
        ctx._detector.detectar_escena = lenta
        h = alm.agregar_foto("ABC1234", foto_de_prueba(1400, 1050), 1400, 1050)
        self.app[s.CLAVE_AVISO_PROCESADO].set()
        await asyncio.to_thread(entro.wait, 5)
        await self.app[s.CLAVE_TAREAS]["fotos"].apagar()
        sigue.set()
        self.assertEqual(alm.procesado_de("ABC1234", h["id"]), {})
        self.assertFalse(alm.ruta_procesada("ABC1234", h["id"]).exists())

    async def test_un_modelo_danado_no_frena_a_las_demas_y_un_final_danado_se_rehace(self):
        import asyncio
        import procesado as pr
        alm = self.app[s.CLAVE_APP]
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-06"}, headers=self.h())
        otra = alm.agregar_foto("ABC1234", foto_de_prueba(1000, 750), 1000, 750)
        con_persona = alm.agregar_foto("ABC1234", foto_de_prueba(), 1200, 900)  # la más nueva: va primero en la cola
        real, roto = pr.procesar, [True]

        def procesar(origen, *a, **k):
            if roto[0] and Path(origen).stem == con_persona["id"]:
                raise pr.enc.ErrorModelo("relleno: no es el modelo esperado")
            return real(origen, *a, **k)
        pr.procesar = procesar
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"tipo": "clave", "clave": self.clave})
        self.assertEqual((await ws.receive_json(timeout=5))["procesamiento"]["pendientes"], 2, "al conectarse, la app ya sabe cómo van las fotos")
        try:
            self.app[s.CLAVE_AVISO_PROCESADO].set()
            estado = lambda: {f["id"]: f["procesada"]["estado"] for f in alm.fotos("ABC1234")}
            for _ in range(100):
                if estado()[otra["id"]] == "lista":
                    break
                await asyncio.sleep(0.05)
            self.assertEqual(estado(), {otra["id"]: "lista", con_persona["id"]: "pendiente"})
            avisos = []
            while "pausado" not in avisos:
                avisos.append(((await ws.receive_json(timeout=5)).get("procesamiento") or {}).get("estado"))
            e = await (await self.client.get("/catalogo/automatizacion", headers=self.h())).json()
            self.assertEqual(e["procesamiento"]["texto"], s.MODELO_DANADO)
            roto[0] = False  # se reparó: sigue sola al cumplirse la espera, sin reiniciar
            alm.esperan[con_persona["id"]] = (0, 1, s.MODELO_DANADO)
            self.app[s.CLAVE_AVISO_PROCESADO].set()
            await self.esperar_listas("ABC1234")
            for _ in range(100):
                if alm.pausa_procesado is None:
                    break
                await asyncio.sleep(0.05)
            self.assertIsNone(alm.pausa_procesado)
        finally:
            pr.procesar = real
            await ws.close()
        final = alm.ruta_procesada("ABC1234", otra["id"])
        self.assertEqual(s.finales_danadas(alm.sumas_procesadas()), [])
        b = final.read_bytes(); final.unlink(); final.write_bytes(b[:-1] + b"x")  # mismo tamaño, otro contenido
        self.assertEqual(s.finales_danadas(alm.sumas_procesadas()), [(otra["id"], "ABC1234")])
        url = next(f for f in alm.fotos("ABC1234") if f["id"] == con_persona["id"])["procesada"]["url"]
        r = await self.client.get(url + "&lado=120")
        self.assertEqual(r.status, 200)
        self.assertLess(len(await r.read()), alm.ruta_procesada("ABC1234", con_persona["id"]).stat().st_size)
        # Solo la versión vigente se puede guardar sin volver a preguntar; sin versión o con otra, nunca
        self.assertIn("immutable", r.headers["Cache-Control"])
        for otra_version in (url.split("?")[0], url.split("?")[0] + "?v=000000000000", url.split("?")[0] + "?v="):
            self.assertEqual((await self.client.get(otra_version)).headers["Cache-Control"], "no-cache")

    async def test_memoria_del_telefono(self):
        """Sin trabajo se sueltan todos los modelos; con poca memoria no se empieza una foto; en la PC no cambia nada."""
        from unittest import mock
        import procesado as pr
        ctx = pr.Contexto(None, None)
        ctx._detector = ctx._personas = ctx._segmentador = ctx._relleno = object()
        ctx.residentes = True
        ctx.liberar_todo()
        self.assertTrue(ctx._detector and ctx._segmentador)
        self.assertEqual(ctx.memoria_minima(), 0)
        with mock.patch.dict("os.environ", AP_MODELOS_RESIDENTES="0"), mock.patch.object(pr.os, "cpu_count", lambda: 8):
            self.assertEqual(pr.hilos_de_modelos(), 4)
            with mock.patch.dict("os.environ", AP_HILOS="1"):
                self.assertEqual(pr.hilos_de_modelos(), 1)
            with mock.patch.dict("os.environ", AP_MODELOS_RESIDENTES="1"):
                self.assertEqual(pr.hilos_de_modelos(), 2)
        ctx.residentes = False
        self.assertEqual(ctx.memoria_minima(), pr.MEMORIA_SIMPLE)
        ctx.ruta_segmentador = ctx.ruta_relleno = Path("m")
        self.assertEqual(ctx.memoria_minima(), pr.MEMORIA_BORRADO)
        ctx.liberar_todo()
        self.assertEqual([ctx._detector, ctx._personas, ctx._segmentador, ctx._relleno], [None] * 4)
        with mock.patch.object(pr, "memoria_disponible", lambda: 500 * 1024 ** 2), mock.patch.object(pr, "temperatura_bateria", lambda: 25.0), \
                mock.patch.object(pr, "DISCO_MINIMO", 0):
            self.assertIn("500 MB", pr.freno(Path("."), memoria=ctx.memoria_minima()))
            self.assertIsNone(pr.freno(Path("."), memoria=pr.MEMORIA_SIMPLE))
        with mock.patch.object(pr, "temperatura_bateria", lambda: 41.0), mock.patch.object(pr, "DISCO_MINIMO", 0):
            self.assertIsNone(pr.freno(Path(".")))  # todavía no llega al límite…
            self.assertIn("41", pr.freno(Path("."), pausado=True))  # …pero si ya estaba en pausa, espera a enfriarse

    async def test_recupera_lo_pendiente_y_reintenta_lo_fallido(self):
        """Tras un reinicio la cadena retoma sola (el estado vive en la base); un archivo perdido se rehace; una foto que no
        se puede procesar se intenta 3 veces y queda en «error» con el motivo (no en bucle)."""
        alm = self.app[s.CLAVE_APP]
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-06"}, headers=self.h())
        f = alm.agregar_foto("ABC1234", foto_de_prueba(), 1200, 900)  # entra sin aviso: como si el servidor se hubiera reiniciado
        self.app[s.CLAVE_AVISO_PROCESADO].set()
        self.assertEqual((await self.esperar_listas("ABC1234"))[0]["procesada"]["estado"], "lista")
        alm.ruta_procesada("ABC1234", f["id"]).unlink()
        self.assertIn((f["id"], "ABC1234"), alm.fotos_por_procesar())
        mala = alm.agregar_foto("ABC1234", b"\xff\xd8\xff no es una foto", 10, 10)
        alm.guardar_procesado("ABC1234", mala["id"], {"firma": alm.firma_procesado, "estado": "error", "error": "x", "intentos": 3, "cuando": 0})
        self.assertEqual(next(x for x in alm.fotos("ABC1234") if x["id"] == mala["id"])["procesada"]["estado"], "error")
        self.assertNotIn((mala["id"], "ABC1234"), alm.fotos_por_procesar())


class Defensas(unittest.TestCase):
    """Hallazgos de la revisión de seguridad del 2026-12-05."""

    def test_lado_con_digitos_raros(self):
        self.assertEqual([s.lado_pedido(x) for x in ("²", "①", "1" * 6000, "840")], [0, 0, 0, 840])

    def test_modelo_alterado_no_se_usa(self):
        import encuadre as en
        if not en.disponible():
            self.skipTest("sin numpy/onnxruntime")
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "modelos").mkdir()
            (Path(d) / "modelos" / "yolox_tiny.onnx").write_bytes(b"no es el modelo")
            self.assertIsNone(s.encuadrador_del_telefono(Path(d) / "datos"))


class EncuadreEnElServidor(AioHTTPTestCase):
    """Análisis en segundo plano al subir (aquí con un analizador de prueba para medir el flujo; el detector real se prueba
    con las fotos reales: ver Encuadre y docs/MEJORAS)."""

    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.analizadas: list[str] = []

        def analizar(ruta):
            self.analizadas.append(Path(ruta).stem)
            return {"x": 0.2, "y": 0.3, "w": 0.5, "h": 0.4, "clase": "carro", "puntaje": 0.9, "v": __import__("encuadre").VERSION_ENCUADRE}
        app = s.crear_app(Path(self.tmp.name) / "datos", encuadrador=analizar)
        self.clave = app[s.CLAVE_ACCESO]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def h(self, **extra):
        return {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io", **extra}

    async def esperar(self, condicion, segundos=5.0):
        import asyncio
        for _ in range(int(segundos / 0.05)):
            if await condicion():
                return True
            await asyncio.sleep(0.05)
        return False

    async def test_analiza_sola_al_subir(self):
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"tipo": "clave", "clave": self.clave})
        await ws.receive_json()
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-05"}, headers=self.h())
        await ws.receive_json()
        f = await (await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h(**{"Content-Type": "image/jpeg"}))).json()
        self.assertIsNone(f.get("encuadre"))  # recién subida: aún sin analizar
        lista = lambda: self.client.get("/fotos/ABC1234", headers=self.h())

        async def con_encuadre():
            return (await (await lista()).json())[0].get("encuadre") is not None
        self.assertTrue(await self.esperar(con_encuadre))
        self.assertEqual((await (await lista()).json())[0]["encuadre"], {"x": 0.2, "y": 0.3, "w": 0.5, "h": 0.4})
        tipos = [(await ws.receive_json())["tipo"] for _ in range(2)]
        self.assertEqual(tipos, ["fotos", "fotos"])  # la subida y el encuadre llegan en tiempo real

        # Ya no hay ajuste a mano: la ruta no existe y lo que quedó de uno (v0.31-0.32) se vuelve a analizar solo
        self.assertIn((await self.client.put(f"/fotos/ABC1234/{f['id']}/encuadre", json={"auto": True}, headers=self.h())).status, (404, 405))
        alm = self.app[s.CLAVE_APP]
        alm.db.execute("UPDATE fotos SET encuadre=? WHERE id=?", ('{"manual": true, "ninguno": true}', f["id"]))
        alm.db.commit()
        self.assertIn((f["id"], "ABC1234"), alm.fotos_por_encuadrar())
        await ws.close()

    async def test_devuelta_de_quitados_se_analiza_sola(self):
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-05"}, headers=self.h())
        await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h(**{"Content-Type": "image/jpeg"}))
        alm = self.app[s.CLAVE_APP]

        async def analizada():
            return not alm.fotos_por_encuadrar()
        self.assertTrue(await self.esperar(analizada))
        await self.client.delete("/catalogo/ABC1234", headers=self.h())
        quitado = (await (await self.client.get("/catalogo/papelera", headers=self.h())).json())[0]["quitado"]
        antes = len(self.analizadas)
        r = await self.client.post("/catalogo/papelera/ABC1234", json={"quitado": quitado}, headers=self.h())
        self.assertEqual(r.status, 200)
        self.assertTrue(await self.esperar(analizada, 3))  # sin esperar la vuelta de 10 minutos
        self.assertEqual(len(self.analizadas), antes + 1)

    async def test_criterio_nuevo_reanaliza(self):
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 3990, "agregado": "2026-12-05"}, headers=self.h())
        f = await (await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h(**{"Content-Type": "image/jpeg"}))).json()
        alm = self.app[s.CLAVE_APP]

        async def analizada():
            return not alm.fotos_por_encuadrar()
        self.assertTrue(await self.esperar(analizada))
        alm.guardar_encuadre("ABC1234", f["id"], {"x": 0, "y": 0, "w": 1, "h": 1, "v": -1})  # de otro criterio
        self.assertIn((f["id"], "ABC1234"), alm.fotos_por_encuadrar())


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
        # Con la clave correcta se entra igual: otro teléfono con la misma IP (datos móviles) no queda frenado
        self.assertEqual((await self.client.get("/catalogo", headers=self.h())).status, 200)
        self.assertEqual((await self.client.get("/catalogo", headers={"X-Clave": "otra-mas"})).status, 429)
        # Por el túnel cuenta la IP real que informa Cloudflare: otro visitante no queda bloqueado
        otra = {"X-Clave": self.clave, "Cf-Connecting-Ip": "203.0.113.7"}
        self.assertEqual((await self.client.get("/catalogo", headers=otra)).status, 200)
        s.FALLOS_CLAVE.clear()

    async def test_borrar_foto_no_sale_de_su_carpeta(self):
        """Un identificador de foto con «../» no puede borrar archivos de otras carpetas."""
        await self.client.put("/catalogo/PRB0123", json={"placa": "PRB0123", "precio": 1000}, headers=self.h())
        victima = Path(self.tmp.name) / "fotos" / "importante.jpg"
        victima.parent.mkdir(parents=True, exist_ok=True)
        victima.write_bytes(b"no borrar")
        for ident in ("..%2Fimportante", "..%2F..%2Ffotos%2Fimportante", "%2E%2E%2Fimportante"):
            r = await self.client.delete(f"/fotos/PRB0123/{ident}", headers=self.h())
            self.assertIn(r.status, (400, 404))
        self.assertTrue(victima.exists())

    async def test_pedidos_mal_formados_responden_400(self):
        r = await self.client.put("/catalogo/PRB0123", data="{no es json", headers={**self.h(), "Content-Type": "application/json"})
        self.assertEqual(r.status, 400)
        self.assertIn("error", await r.json())
        self.assertEqual((await self.client.get("/cambios?limite=muchos", headers=self.h())).status, 400)
        r = await self.client.get("/catalogo", headers=self.h())
        self.assertEqual(r.headers.get("Cache-Control"), "no-store")

    async def test_placa_rara_no_crea_otro_vehiculo(self):
        """Auditoría de software seguro 2026-12-16: «PRB0123' --» pasaba la comparación normalizada y se guardaba tal cual."""
        r = await self.client.put("/catalogo/PRB0123", json={"placa": "PRB0123' --", "precio": 1000}, headers=self.h())
        self.assertEqual(r.status, 200)
        cat = await (await self.client.get("/catalogo", headers=self.h())).json()
        self.assertEqual([u["placa"] for u in cat["unidades"]], ["PRB0123"])
        for p in ("' OR '1'='1", "1 UNION SELECT"):  # inyección en la ruta: placa no válida, nada se toca
            self.assertEqual((await self.client.put(f"/catalogo/{quote(p)}", json={"placa": p, "precio": 1}, headers=self.h())).status, 400)
        # «OR 1=1» en el historial no trae el de todos: la placa se normaliza y no coincide con ninguna
        self.assertEqual(await (await self.client.get("/cambios?placa=PRB0123'%20OR%201=1--", headers=self.h())).json(), [])

    async def test_datos_del_vehiculo_dentro_de_los_limites(self):
        """Auditoría 2026-12-16 (validación de entradas): se aceptaban 1 MB de texto, un precio de 1e300 y un estado inventado."""
        malos = [{"precio": 1e300}, {"precio": s.PRECIO_MAXIMO + 1}, {"destacados": "A" * (s.CARACTERES_DESTACADOS + 1)},
                 {"version": "A" * (s.CARACTERES_POR_DATO + 1)}, {"kilometraje": "-50"}, {"estado": "regalado"}, {"deudas": "nunca"},
                 {"negociable": "si"}, {"precioAnterior": -1}, {"manual": {"marca": "A" * 500}}, {"color": ["rojo"]}]
        for extra in malos:
            r = await self.client.put("/catalogo/PRB0123", json={"placa": "PRB0123", "precio": 1000, **extra}, headers=self.h())
            self.assertEqual(r.status, 400, extra)
            self.assertIn("Datos del vehículo no válidos", (await r.json())["error"])
        self.assertEqual((await (await self.client.get("/catalogo", headers=self.h())).json())["unidades"], [])
        # Lo que manda la app de verdad sigue entrando, incluidos los máximos exactos
        bueno = {"placa": "PRB0123", "precio": s.PRECIO_MAXIMO, "kilometraje": "150000", "estado": "reservado", "deudas": "incluidas",
                 "negociable": False, "destacados": "Llantas nuevas\nRecién afinado", "version": "A" * s.CARACTERES_POR_DATO, "manual": {"marca": "Kia"}}
        self.assertEqual((await self.client.put("/catalogo/PRB0123", json=bueno, headers=self.h())).status, 200)
        # Caracteres de control y de dirección del texto se quitan (no se rechaza: el dato no se pierde)
        r = await self.client.put("/catalogo/PRB0123", json={**bueno, "color": "Ro\u0000jo\u202e"}, headers=self.h())
        self.assertEqual((await r.json())["color"], "Rojo")

    async def test_cabeceras_de_seguridad(self):
        """Auditoría 2026-12-16: sin nosniff, sin protección contra marcos y la cabecera Server con versiones exactas."""
        for ruta, cab in (("/salud", {}), ("/catalogo", self.h())):
            r = await self.client.get(ruta, headers=cab)
            self.assertEqual(r.headers.get("X-Content-Type-Options"), "nosniff")
            self.assertEqual(r.headers.get("X-Frame-Options"), "DENY")
            self.assertEqual(r.headers.get("Referrer-Policy"), "no-referrer")
            self.assertNotRegex(r.headers.get("Server", ""), r"Python|aiohttp")

    async def test_clave_en_la_direccion_solo_para_ws(self):
        s.FALLOS_CLAVE.clear()
        self.assertEqual((await self.client.get(f"/catalogo?clave={self.clave}")).status, 401)
        ws = await self.client.ws_connect(f"/ws?clave={self.clave}")
        await ws.close()
        s.FALLOS_CLAVE.clear()

    async def test_tiempo_real_con_clave_en_el_primer_mensaje(self):
        s.FALLOS_CLAVE.clear()
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"tipo": "clave", "clave": "otra"})
        r = await ws.receive_json()
        self.assertEqual((r["tipo"], r["estado"]), ("error", 401))
        await ws.receive()
        self.assertEqual(ws.close_code, 4401)
        ws = await self.client.ws_connect("/ws")  # sin decir la clave: se cierra solo
        await ws.send_str("hola")
        self.assertEqual((await ws.receive_json())["estado"], 401)
        s.FALLOS_CLAVE.clear()

    async def test_tiempo_real_si_el_telefono_se_va_antes_de_leer(self):
        """La app se cierra justo cuando el servidor le contesta: ni un error en el registro ni un «conectado» que ya no está (con uno, la
        actualización sola espera hasta 12 h a que nadie use la app)."""
        from unittest import mock
        s.FALLOS_CLAVE.clear()

        async def ya_se_fue(*_a, **_k):
            raise ConnectionResetError("Cannot write to closing transport")  # aiohttp lanza una hija de esta
        for clave in ("otra", self.clave):
            with mock.patch.object(s.web.WebSocketResponse, "send_json", ya_se_fue), self.assertNoLogs("aiohttp.server", "ERROR"):
                ws = await self.client.ws_connect("/ws")
                await ws.send_json({"tipo": "clave", "clave": clave})
                await ws.receive(timeout=5)
                await ws.close()
            self.assertEqual((await (await self.client.get("/salud")).json())["conectados"], 0)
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
            # La puerta nueva manda una marca DERIVADA del secreto (HMAC), no el secreto: también entra
            r = await self.client.get("/catalogo", headers={**self.h(), **tunel, "X-AP-Puerta": s.marca_puerta("secreto-de-prueba")})
            self.assertEqual(r.status, 200)
            self.assertEqual((await self.client.get("/catalogo", headers={**tunel, "X-AP-Puerta": "mala"})).status, 403)
            for _ in range(10):
                await self.client.get("/catalogo", headers={**puerta, "X-Clave": f"mala{_}"})
            self.assertEqual((await self.client.get("/catalogo", headers={**puerta, "X-Clave": "mala-otra"})).status, 429)
            self.assertEqual((await self.client.get("/catalogo", headers={**self.h(), **puerta})).status, 200)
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


class CspDeLaApp(Api):
    """La app servida por el teléfono lleva CSP con el sha256 de su script en línea (sin «unsafe-inline») y no se deja enmarcar."""

    async def get_application(self):
        self.app_tmp = tempfile.TemporaryDirectory()
        (Path(self.app_tmp.name) / "index.html").write_text("<html><head><script>var tema=1</script></head><body></body></html>", encoding="utf-8")
        antes = os.environ.get("AP_APP")
        os.environ["AP_APP"] = self.app_tmp.name
        try:
            return await super().get_application()
        finally:
            os.environ.pop("AP_APP") if antes is None else os.environ.__setitem__("AP_APP", antes)

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.app_tmp.cleanup()

    async def test_csp_con_huella_del_script(self):
        import base64
        r = await self.client.get("/AutoPublicador/")
        self.assertEqual(r.status, 200)
        csp = r.headers.get("Content-Security-Policy", "")
        huella = base64.b64encode(hashlib.sha256(b"var tema=1").digest()).decode()
        self.assertIn(f"'sha256-{huella}'", csp)
        for d in ("default-src 'self'", "object-src 'none'", "frame-ancestors 'self'", "base-uri 'self'"):
            self.assertIn(d, csp)
        self.assertNotIn("unsafe-inline", csp.split("script-src")[1].split(";")[0])
        # La app lee con fetch las fotos de la cola (blob:) para el PDF: sin esto falla «Failed to fetch» (fotos-subiendo)
        conectar = csp.split("connect-src")[1].split(";")[0].split()
        for origen in ("'self'", "https:", "blob:", "data:"):
            self.assertIn(origen, conectar)
        # Solo la propia app se enmarca a sí misma (la página oculta que arma los PDF); otro sitio, no (RC-41)
        self.assertEqual(r.headers.get("X-Frame-Options"), "SAMEORIGIN")
        # Las fotos conservan su propia CSP (sandbox): la general no la pisa
        self.assertEqual(r.headers.get("X-Content-Type-Options"), "nosniff")


class Integridad(AioHTTPTestCase):
    """v0.22: nada se pierde ni se duplica al pasar datos de los teléfonos al servidor."""

    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        app = s.crear_app(Path(self.tmp.name))
        self.clave = app[s.CLAVE_ACCESO]
        self.alm = app[s.CLAVE_APP]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def h(self, **extra):
        return {"X-Clave": self.clave, "X-Dispositivo": "telefono-de-prueba-1", **extra}

    def existe(self, placa="ABC1234", **campos):
        """El vehículo ya está en el catálogo (las fotos solo se aceptan para vehículos que existen)."""
        return self.alm.guardar_unidad(self.unidad(placa, **campos))

    def unidad(self, placa, **campos):
        base = {"placa": placa, "precio": 3000, "agregado": "2026-11-29T00:00:00Z", "version": "", "kilometraje": "", "color": "", "transmision": "",
                "combustible": "", "destacados": "", "deudas": "aparte", "negociable": True, "estado": "disponible",
                "consulta": {"consultado": "2026-11-28T10:00:00Z", "sri": {"base": {"descripcionMarca": "TOYOTA", "descripcionModelo": "CROWN", "anioAuto": 1985}}}}
        return {**base, **campos}

    async def test_precio_anterior_y_correcciones_ya_no_se_pierden(self):
        u = self.unidad("ABC1234", precioAnterior=3650, manual={"anio": "1995", "cilindraje": "1.6"})
        self.assertEqual((await self.client.put("/catalogo/ABC1234", json=u, headers=self.h())).status, 200)
        guardada = (await (await self.client.get("/catalogo", headers=self.h())).json())["unidades"][0]
        self.assertEqual((guardada["precioAnterior"], guardada["manual"]), (3650, {"anio": "1995", "cilindraje": "1.6"}))

    async def test_completar_no_sobrescribe_y_reporta_conflictos(self):
        await self.client.put("/catalogo/ABC1234", json=self.unidad("ABC1234", kilometraje="100000", destacados="Llantas nuevas"), headers=self.h())
        llega = self.unidad("ABC1234", precio=3500, kilometraje="", color="Rojo", destacados="Llantas nuevas\nRecién afinado", manual={"anio": "1995"})
        j = await (await self.client.put("/catalogo/ABC1234?modo=completar", json=llega, headers=self.h())).json()
        u = j["unidad"]
        self.assertFalse(j["creada"])
        self.assertEqual(u["kilometraje"], "100000")  # lo del servidor no se borra con un campo vacío
        self.assertEqual(u["color"], "Rojo")  # lo que faltaba se completa
        self.assertEqual(u["destacados"], "Llantas nuevas\nRecién afinado")  # los puntos a favor se suman sin repetir
        self.assertEqual(u["precio"], 3000)  # dato distinto: se conserva el del servidor…
        self.assertIn({"campo": "precio", "servidor": 3000, "recibido": 3500}, j["conflictos"])  # …y se informa
        self.assertEqual(u["manual"], {"anio": "1995"})
        # Repetirlo no cambia nada (idempotente)
        j2 = await (await self.client.put("/catalogo/ABC1234?modo=completar", json=llega, headers=self.h())).json()
        self.assertEqual((j2["unidad"]["color"], j2["completados"]), ("Rojo", []))
        nueva = await (await self.client.put("/catalogo/PBB1234?modo=completar", json=self.unidad("PBB1234"), headers=self.h())).json()
        self.assertTrue(nueva["creada"])

    async def test_un_dato_danado_se_rechaza_y_no_rompe_lo_de_los_demas(self):
        """RC-33: «consulta: -1» se guardaba y desde ahí fallaban con 500 los indicadores, la exportación y las uniones."""
        await self.client.put("/catalogo/ABC1234", json=self.unidad("ABC1234"), headers=self.h())
        for campo, valor in (("consulta", -1), ("amt", "x"), ("deudaAnterior", [1]), ("agregado", -1), ("error", {"a": 1})):
            for modo in ("", "?modo=completar"):
                r = await self.client.put(f"/catalogo/ABC1234{modo}", json=self.unidad("ABC1234", **{campo: valor}), headers=self.h())
                self.assertEqual(r.status, 400, (campo, modo))
        anidado = await self.client.put("/catalogo/ABC1234", data="[" * 100000, headers=self.h(**{"Content-Type": "application/json"}))
        self.assertEqual(anidado.status, 400)
        for ruta in ("/catalogo/datos/indicadores", "/catalogo/datos/exportar?formato=csv"):
            self.assertEqual((await self.client.get(ruta, headers=self.h())).status, 200, ruta)

    async def test_completar_no_devuelve_avisos_viejos(self):
        """RC-31: un error de consulta o un aviso de deuda que el servidor ya quitó no vuelven con la copia de un teléfono."""
        await self.client.put("/catalogo/ABC1234", json=self.unidad("ABC1234"), headers=self.h())
        llega = self.unidad("ABC1234", color="Rojo", error="sin respuesta", deudaAnterior={"total": 40, "hasta": "2026-12-01"})
        j = await (await self.client.put("/catalogo/ABC1234?modo=completar", json=llega, headers=self.h())).json()
        self.assertEqual(j["completados"], ["color"])
        self.assertFalse({"error", "deudaAnterior"} & set(j["unidad"]))

    async def test_la_misma_foto_no_se_guarda_dos_veces(self):
        await self.client.put("/catalogo/ABC1234", json=self.unidad("ABC1234"), headers=self.h())
        r1 = await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h())
        r2 = await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h())
        f1, f2 = await r1.json(), await r2.json()
        self.assertEqual((r1.status, f1["estado"], r2.status, f2["estado"]), (201, "nueva", 200, "duplicada"))
        self.assertEqual(f1["id"], f2["id"])
        self.assertEqual(len(self.alm.fotos("ABC1234")), 1)
        self.assertEqual(f1["sha256"], hashlib.sha256(JPEG).hexdigest())
        self.assertEqual(f1["origen"], "telefono-de-prueba-1")

    async def test_foto_incompleta_se_rechaza(self):
        self.existe()
        r = await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h(**{"X-Sha256": hashlib.sha256(JPEG + b"x").hexdigest()}))
        self.assertEqual(r.status, 400)
        self.assertEqual(self.alm.fotos("ABC1234"), [])
        ok = await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h(**{"X-Sha256": hashlib.sha256(JPEG).hexdigest()}))
        self.assertEqual(ok.status, 201)

    async def test_foto_parecida_se_omite_solo_al_pasar_datos(self):
        self.existe()
        otra = JPEG + b"\x00" * 7  # misma imagen recomprimida: bytes distintos, huella visual casi igual
        await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h(**{"X-Huella": "f0f0f0f0f0f0f0f0"}))
        r = await self.client.post("/fotos/ABC1234", data=otra, headers=self.h(**{"X-Huella": "f0f0f0f0f0f0f0f3", "X-Omitir-Parecidas": "1"}))
        self.assertEqual((r.status, (await r.json())["estado"]), (200, "parecida"))
        self.assertEqual(len(self.alm.fotos("ABC1234")), 1)
        r = await self.client.post("/fotos/ABC1234", data=otra, headers=self.h(**{"X-Huella": "f0f0f0f0f0f0f0f3"}))  # subida a mano: se guarda
        self.assertEqual(r.status, 201)
        rev = await (await self.client.get("/catalogo/revision", headers=self.h())).json()
        self.assertEqual(len(rev["fotosParecidas"]), 1)  # y la revisión la muestra para decidir

    async def test_revision_y_union_de_placa_escrita_de_dos_formas(self):
        await self.client.put("/catalogo/PRB0123", json=self.unidad("PRB0123", precio=3000), headers=self.h())
        await self.client.put("/catalogo/PRB123", json=self.unidad("PRB123", precio=3000, color="Azul"), headers=self.h())
        await self.client.post("/fotos/PRB123", data=JPEG, headers=self.h())
        await self.client.post("/fotos/PRB123", data=JPEG + b"\x00", headers=self.h())
        await self.client.post("/fotos/PRB0123", data=JPEG, headers=self.h())  # la misma foto ya está en el otro registro
        rev = await (await self.client.get("/catalogo/revision", headers=self.h())).json()
        self.assertEqual([d["placas"] for d in rev["duplicados"]], [["PRB0123", "PRB123"]])
        self.assertTrue(rev["duplicados"][0]["mismoVehiculo"])
        self.assertEqual(len(self.alm.unidades()), 2)  # revisar no une nada solo
        sin_confirmar = await self.client.post("/catalogo/unir", json={"de": "PRB123", "a": "PRB0123"}, headers=self.h())
        self.assertEqual(sin_confirmar.status, 400)
        inf = await (await self.client.post("/catalogo/unir", json={"de": "PRB123", "a": "PRB0123", "confirmado": True}, headers=self.h())).json()
        self.assertEqual((inf["fotosMovidas"], inf["fotosRepetidas"], inf["fotosEnPapelera"]), (1, 1, 1))
        self.assertEqual(self.alm.unidad("PRB0123")["edicion"], 2)  # sube la edición: una copia vieja recibe conflicto
        self.assertEqual([p["placa"] for p in self.alm.papelera_lista()], ["PRB123"])  # lo que no se movió no se pierde
        self.assertIn("color", inf["completados"])
        self.assertEqual([u["placa"] for u in self.alm.unidades()], ["PRB0123"])
        self.assertEqual(len(self.alm.fotos("PRB0123")), 2)
        for f in self.alm.fotos("PRB0123"):
            self.assertTrue(self.alm.ruta_foto("PRB0123", f["id"]).exists())
        self.assertTrue((Path(self.tmp.name) / "seguridad" / inf["copiaPrevia"]).exists())  # copia previa de la base
        tipos = [c["tipo"] for c in await (await self.client.get("/cambios?placa=PRB0123", headers=self.h())).json()]
        self.assertIn("union", tipos)

    async def test_historial_de_precio(self):
        await self.client.put("/catalogo/ABC1234", json=self.unidad("ABC1234"), headers=self.h())
        await self.client.put("/catalogo/ABC1234", json=self.unidad("ABC1234", precio=2800, precioAnterior=3000), headers=self.h())
        cambios = await (await self.client.get("/cambios?placa=ABC1234", headers=self.h())).json()
        self.assertEqual(cambios[0]["tipo"], "cambio")
        self.assertEqual(cambios[0]["detalle"]["precio"], [3000, 2800])
        self.assertEqual(cambios[0]["origen"], "telefono-de-prueba-1")
        self.assertEqual(cambios[-1]["tipo"], "alta")
        self.assertEqual((await self.client.get("/cambios")).status, 401)  # con clave


class HuellaFaltante(Integridad):
    """Solo la prueba de la huella (las de Integridad no se repiten aquí)."""
    test_precio_anterior_y_correcciones_ya_no_se_pierden = test_completar_no_sobrescribe_y_reporta_conflictos = None
    test_la_misma_foto_no_se_guarda_dos_veces = test_foto_incompleta_se_rechaza = test_foto_parecida_se_omite_solo_al_pasar_datos = None
    test_revision_y_union_de_placa_escrita_de_dos_formas = test_historial_de_precio = None

    async def test_huella_solo_se_completa_nunca_se_reemplaza(self):
        self.existe()
        f = await (await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h())).json()
        self.assertIsNone(f["huella"])
        r = await (await self.client.put(f"/fotos/ABC1234/{f['id']}/huella", json={"huella": "00ff00ff00ff00ff"}, headers=self.h())).json()
        self.assertTrue(r["guardada"])
        r = await (await self.client.put(f"/fotos/ABC1234/{f['id']}/huella", json={"huella": "ffffffffffffffff"}, headers=self.h())).json()
        self.assertFalse(r["guardada"])
        self.assertEqual(self.alm.fotos("ABC1234")[0]["huella"], "00ff00ff00ff00ff")
        self.assertEqual((await self.client.put(f"/fotos/ABC1234/{f['id']}/huella", json={"huella": "no"}, headers=self.h())).status, 400)


class SinConexion(Integridad):
    """v0.23: la cola de los teléfonos sin conexión. Versión por vehículo (nunca gana «el último»), operaciones idempotentes
    y sincronización incremental. Sin las cabeceras nuevas todo sigue como antes (apps viejas)."""
    test_precio_anterior_y_correcciones_ya_no_se_pierden = test_completar_no_sobrescribe_y_reporta_conflictos = None
    test_la_misma_foto_no_se_guarda_dos_veces = test_foto_incompleta_se_rechaza = test_foto_parecida_se_omite_solo_al_pasar_datos = None
    test_revision_y_union_de_placa_escrita_de_dos_formas = test_historial_de_precio = None

    async def poner(self, u, **cab):
        r = await self.client.put(f"/catalogo/{u['placa']}", json=u, headers=self.h(**cab))
        return r.status, await r.json()

    async def test_edicion_y_conflicto_en_vez_de_pisar(self):
        _, u1 = await self.poner(self.unidad("ABC1234"))
        self.assertEqual(u1["edicion"], 1)
        _, u2 = await self.poner(self.unidad("ABC1234", precio=2900), **{"X-Edicion-Base": "1"})
        self.assertEqual((u2["edicion"], u2["precio"]), (2, 2900))
        # Otro teléfono, que todavía tenía la edición 1, cambia el color: conflicto con lo del servidor, nada se pisa
        estado, r = await self.poner(self.unidad("ABC1234", color="Rojo"), **{"X-Edicion-Base": "1"})
        self.assertEqual(estado, 409)
        self.assertTrue(r["conflicto"])
        self.assertEqual((r["actual"]["edicion"], r["actual"]["precio"]), (2, 2900))
        self.assertIn("color", r["campos"])
        self.assertEqual(self.alm.unidad("ABC1234")["color"], "")
        tipos = [c["tipo"] for c in self.alm.cambios("ABC1234")]
        self.assertEqual(tipos[0], "conflicto")
        # Reintento de lo que ya llegó (la respuesta se perdió): mismo contenido con la base vieja → sin conflicto ni edición nueva
        estado, r = await self.poner(self.unidad("ABC1234", precio=2900), **{"X-Edicion-Base": "1"})
        self.assertEqual((estado, r["edicion"]), (200, 2))
        # Sin cabecera (una app anterior): como siempre
        estado, r = await self.poner(self.unidad("ABC1234", precio=2800))
        self.assertEqual((estado, r["edicion"]), (200, 3))

    async def test_misma_placa_registrada_en_dos_telefonos(self):
        await self.poner(self.unidad("ABC1234", kilometraje="120000"))
        estado, r = await self.poner(self.unidad("ABC1234", color="Azul", kilometraje="99000"), **{"X-Edicion-Base": "0"})
        # El teléfono la creía nueva y otro ya la registró: nada se pisa ni se descarta; el teléfono combina o la persona elige
        self.assertEqual(estado, 409)
        self.assertEqual(sorted(r["campos"]), ["color", "kilometraje"])
        self.assertEqual((r["actual"]["kilometraje"], r["actual"]["color"]), ("120000", ""))
        self.assertEqual(len(self.alm.unidades()), 1)

    async def test_vehiculo_anterior_sin_edicion_se_actualiza(self):
        """Un vehículo guardado antes de v1.2.0 no tiene «edicion»: el teléfono manda base 0 y el cambio SE GUARDA
        (antes el servidor «completaba» y respondía 200 dejando el precio y el estado viejos)."""
        import json as _json
        viejo = self.unidad("PRB0123", precio=5000)
        self.alm.db.execute("INSERT INTO unidades VALUES (?, ?, ?)", ("PRB0123", _json.dumps(viejo), "2026-11-20T00:00:00Z"))
        self.alm.db.commit()
        estado, r = await self.poner(self.unidad("PRB0123", precio=4500, estado="vendido", negociable=False), **{"X-Edicion-Base": "0"})
        self.assertEqual(estado, 200)
        guardado = self.alm.unidad("PRB0123")
        self.assertEqual((guardado["precio"], guardado["estado"], guardado["negociable"], guardado["edicion"]), (4500, "vendido", False, 1))
        # Otro teléfono que aún tenía la copia sin edición cambia otro dato: conflicto (409) para combinar, no se pierde nada
        estado, r = await self.poner(self.unidad("PRB0123", precio=5000, color="Gris"), **{"X-Edicion-Base": "0"})
        self.assertEqual(estado, 409)
        self.assertEqual(self.alm.unidad("PRB0123")["precio"], 4500)

    async def test_quitar_va_a_la_papelera_y_se_devuelve(self):
        await self.poner(self.unidad("ABC1234", precio=4100))
        f = await (await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h())).json()
        self.assertEqual((await self.client.delete("/catalogo/ABC1234", headers=self.h())).status, 200)
        self.assertIsNone(self.alm.unidad("ABC1234"))
        self.assertFalse(self.alm.ruta_foto("ABC1234", f["id"]).exists())
        pap = await (await self.client.get("/catalogo/papelera", headers=self.h())).json()
        self.assertEqual((pap[0]["placa"], pap[0]["fotos"], pap[0]["unidad"]["precio"]), ("ABC1234", 1, 4100))
        r = await self.client.post("/catalogo/papelera/ABC1234", json={"quitado": pap[0]["quitado"]}, headers=self.h())
        self.assertEqual(r.status, 200)
        self.assertEqual(self.alm.unidad("ABC1234")["precio"], 4100)
        self.assertEqual([x["id"] for x in self.alm.fotos("ABC1234")], [f["id"]])
        self.assertEqual((await (await self.client.get(f"/fotos/ABC1234/{f['id']}.jpg")).read()), JPEG)
        self.assertEqual(self.alm.papelera_lista(), [])
        r = await self.client.post("/catalogo/papelera/ABC1234", json={"quitado": pap[0]["quitado"]}, headers=self.h())
        self.assertEqual(r.status, 404)

    async def test_quitar_tarde_no_se_lleva_cambios_de_otro_telefono(self):
        await self.poner(self.unidad("ABC1234"))
        f1 = await (await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h())).json()
        # El teléfono A (sin señal) lo quitó cuando tenía la edición 1 y una foto; B luego cambió el precio
        await self.poner(self.unidad("ABC1234", precio=2500), **{"X-Edicion-Base": "1"})
        r = await self.client.delete("/catalogo/ABC1234", headers=self.h(**{"X-Edicion-Base": "1", "X-Fotos-Base": f1["id"]}))
        self.assertEqual(r.status, 409)
        self.assertIn("los datos", (await r.json())["error"])
        # B subió otra foto: aunque A tenga la edición al día, tampoco se quita
        f2 = await (await self.client.post("/fotos/ABC1234", data=JPEG + b"\x01", headers=self.h())).json()
        r = await self.client.delete("/catalogo/ABC1234", headers=self.h(**{"X-Edicion-Base": "2", "X-Fotos-Base": f1["id"]}))
        self.assertEqual(r.status, 409)
        self.assertIn("las fotos", (await r.json())["error"])
        self.assertIsNotNone(self.alm.unidad("ABC1234"))
        r = await self.client.delete("/catalogo/ABC1234", headers=self.h(**{"X-Edicion-Base": "2", "X-Fotos-Base": f"{f1['id']},{f2['id']}"}))
        self.assertEqual(r.status, 200)

    async def test_pase_no_resucita_lo_quitado_y_fotos_sin_vehiculo(self):
        await self.poner(self.unidad("ABC1234"))
        await self.client.delete("/catalogo/ABC1234", headers=self.h())
        r = await self.client.put("/catalogo/ABC1234?modo=completar", json=self.unidad("ABC1234"), headers=self.h())
        self.assertEqual(r.status, 409)
        self.assertTrue((await r.json())["quitado"])
        self.assertIsNone(self.alm.unidad("ABC1234"))
        r = await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h())
        self.assertEqual((r.status, (await r.json()).get("sinVehiculo")), (409, True))
        # Volver a agregarlo a propósito (no el pase) sí se puede
        estado, _ = await self.poner(self.unidad("ABC1234"))
        self.assertEqual(estado, 200)

    async def test_generacion_y_union_en_la_sincronizacion(self):
        await self.poner(self.unidad("PRB0123"))
        await self.poner(self.unidad("PRB123", color="Azul"))
        d = await (await self.client.get("/catalogo", headers=self.h())).json()
        self.assertRegex(d["generacion"], r"^[0-9a-f]{32}$")
        await self.client.post("/catalogo/unir", json={"de": "PRB123", "a": "PRB0123", "confirmado": True}, headers=self.h())
        c = await (await self.client.get(f"/catalogo/cambios?desde={d['hasta']}", headers=self.h())).json()
        self.assertEqual(c["borradas"], ["PRB123"])  # los teléfonos se enteran de que el duplicado se quitó
        self.assertEqual(c["generacion"], d["generacion"])

    def test_paridad_con_la_app_y_la_puerta(self):
        """Los mismos casos de src/contrato.json que comprueba src/contrato.test.ts para la app y la puerta."""
        import json as _json
        P = _json.loads((Path(__file__).resolve().parent.parent / "src" / "contrato.json").read_text(encoding="utf-8"))["paridad"]
        for p, ok in P["placaValida"].items():
            self.assertEqual(s.placa_valida(p), ok, p)
        for p, v in P["variantesPlaca"].items():
            self.assertEqual(s.variantes_placa(p), v, p)
        for p, v in P["placaCanonica"].items():
            self.assertEqual(s.placa_canonica(p), v, p)
        for c in P["decirVendido"]:
            self.assertIs(s.con_decir_vendido(c["unidad"])["decirVendido"], c["vale"], c)
        for c in P["general"]["casos"]:
            self.assertIs(s.sale_en_general(c["unidad"]), c["sale"], c)
            self.alm.db.execute("INSERT INTO unidades VALUES (?, ?, ?)", (c["unidad"]["placa"], _json.dumps(c["unidad"]), "2026-12-24"))
        self.assertEqual(self.alm.firma_pdf(), P["general"]["firma"])
        for a, b, d in P["distanciaHuellas"]:
            self.assertEqual(s.distancia_huellas(a, b), d, (a, b))
        self.assertEqual(s.marca_puerta(P["marcaPuerta"]["secreto"]), P["marcaPuerta"]["marca"])
        self.assertEqual(s.sin_datos_personales(P["sinDatosPersonales"]["entrada"]), P["sinDatosPersonales"]["salida"])

    async def test_precio_que_no_es_un_monto_no_entra(self):
        for malo in (-5, True, "4500"):
            r = await self.client.put("/catalogo/PRB0123", json={"placa": "PRB0123", "precio": malo}, headers=self.h())
            self.assertEqual(r.status, 400, malo)
        r = await self.client.put("/catalogo/PRB0123", data='{"placa": "PRB0123", "precio": Infinity}', headers={**self.h(), "Content-Type": "application/json"})
        self.assertEqual(r.status, 400)

    async def test_historial_de_placas_del_equipo_sin_duplicados(self):
        """Cada placa consultada por cualquiera del equipo queda UNA vez, con primera y última fecha, veces y procedencia."""
        for v in ("Toyota Crown 1985", "", "Toyota Crown 1985 · Blanco"):
            r = await self.client.put("/catalogo/placas/PRB0123", json={"vehiculo": v}, headers=self.h())
            self.assertEqual(r.status, 200)
        await self.client.put("/catalogo/placas/tst-4567", json={"vehiculo": "Kia Rio 2016"}, headers=self.h())
        lista = await (await self.client.get("/catalogo/placas", headers=self.h())).json()
        self.assertEqual([x["placa"] for x in lista], ["TST4567", "PRB0123"])  # la más reciente primero, sin duplicados
        prb = lista[1]
        self.assertEqual((prb["veces"], prb["vehiculo"]), (3, "Toyota Crown 1985 · Blanco"))
        self.assertLessEqual(prb["primera"], prb["ultima"])
        self.assertEqual(self.alm.placa_vista("PRB0123", "")["vehiculo"], "Toyota Crown 1985 · Blanco")  # sin datos no borra
        self.assertEqual((await self.client.get("/catalogo/placas")).status, 401)

    async def test_quitado_en_otro_telefono(self):
        estado, r = await self.poner(self.unidad("ABC1234"), **{"X-Edicion-Base": "4"})
        self.assertEqual((estado, r["actual"]), (409, None))

    async def test_operacion_repetida_no_duplica(self):
        self.existe(precio=2500)
        cab = self.h(**{"X-Operacion": "op-foto-0001"})
        r1 = await self.client.post("/fotos/ABC1234", data=JPEG, headers=cab)
        r2 = await self.client.post("/fotos/ABC1234", data=JPEG + b"\x09", headers=cab)  # el mismo cambio reintentado
        self.assertEqual((r1.status, r2.status), (201, 201))
        self.assertEqual(r2.headers.get("X-Repetida"), "1")
        self.assertEqual((await r1.json())["id"], (await r2.json())["id"])
        self.assertEqual(len(self.alm.fotos("ABC1234")), 1)
        cab = {"X-Operacion": "op-precio-0001"}
        await self.poner(self.unidad("ABC1234", precio=2500), **cab)
        await self.poner(self.unidad("ABC1234", precio=2500), **cab)
        self.assertEqual(self.alm.unidad("ABC1234")["edicion"], 1)
        borrar = self.h(**{"X-Operacion": "op-borrar-0001"})
        self.assertEqual((await self.client.delete("/catalogo/ABC1234", headers=borrar)).status, 200)
        self.assertEqual((await self.client.delete("/catalogo/ABC1234", headers=borrar)).status, 200)

    async def test_sincronizacion_incremental(self):
        for p in ("ABC1234", "PRB0123", "TST4567"):
            await self.poner(self.unidad(p))
        hasta = (await (await self.client.get("/catalogo", headers=self.h())).json())["hasta"]
        await self.poner(self.unidad("ABC1234", precio=2700))
        await self.client.post("/fotos/PRB0123", data=JPEG, headers=self.h())
        await self.client.delete("/catalogo/TST4567", headers=self.h())
        d = await (await self.client.get(f"/catalogo/cambios?desde={hasta}", headers=self.h())).json()
        self.assertEqual(sorted(u["placa"] for u in d["unidades"]), ["ABC1234", "PRB0123"])
        self.assertEqual(d["borradas"], ["TST4567"])
        self.assertEqual(len(d["fotos"]["PRB0123"]), 1)
        self.assertGreater(d["hasta"], hasta)
        nada = await (await self.client.get(f"/catalogo/cambios?desde={d['hasta']}", headers=self.h())).json()
        self.assertEqual((nada["unidades"], nada["borradas"]), ([], []))
        self.assertTrue((await (await self.client.get(f"/catalogo/cambios?desde={d['hasta'] + 50}", headers=self.h())).json())["completo"])
        self.assertEqual((await self.client.get("/catalogo/cambios?desde=0")).status, 401)

    async def catalogo(self, desde=None):
        """Un vehículo por placa, como lo lee Órbita: el catálogo entero o solo lo que cambió desde «desde»."""
        d = await (await self.client.get("/catalogo" if desde is None else f"/catalogo/cambios?desde={desde}", headers=self.h())).json()
        return {u["placa"]: u for u in d["unidades"]}, d["hasta"]

    async def test_decir_vendido_nace_en_no_y_sale_en_el_catalogo_y_en_los_cambios(self):
        """decirVendido (contrato 12): Órbita solo puede decir que se vendió con el casillero marcado."""
        self.assertIs(s.unidad_nueva("ABC1234")["decirVendido"], False)
        await self.poner(self.unidad("ABC1234"))
        await self.poner(self.unidad("ABC1234", estado="vendido"))
        todos, hasta = await self.catalogo()
        self.assertIs(todos["ABC1234"]["decirVendido"], False)  # venderlo no lo marca solo
        estado, r = await self.poner(self.unidad("ABC1234", estado="vendido", decirVendido=True), **{"X-Edicion-Base": "2"})
        self.assertEqual((estado, r["decirVendido"], r["edicion"]), (200, True, 3))
        self.assertIs((await self.catalogo())[0]["ABC1234"]["decirVendido"], True)
        cambio, hasta2 = await self.catalogo(hasta)
        self.assertGreater(hasta2, hasta)
        self.assertIs(cambio["ABC1234"]["decirVendido"], True)
        # Mandarlo igual no es un cambio; desmarcarlo sí
        await self.poner(self.unidad("ABC1234", estado="vendido", decirVendido=True), **{"X-Edicion-Base": "3"})
        self.assertEqual((await self.catalogo())[1], hasta2)
        await self.poner(self.unidad("ABC1234", estado="vendido", decirVendido=False), **{"X-Edicion-Base": "3"})
        cambio, hasta3 = await self.catalogo(hasta2)
        self.assertGreater(hasta3, hasta2)
        self.assertIs(cambio["ABC1234"]["decirVendido"], False)
        # Cada marca queda en el historial de cambios y en la bitácora, con el antes y el después
        detalles = [c["detalle"]["decirVendido"] for c in self.alm.cambios("ABC1234") if "decirVendido" in (c["detalle"] or {})]
        self.assertEqual(detalles, [[True, False], [False, True]])
        filas = self.alm.db.execute("SELECT antes, despues, dispositivo FROM eventos WHERE campo='decirVendido' ORDER BY id").fetchall()
        self.assertEqual(filas, [("no", "sí", "telefono-de-prueba-1"), ("sí", "no", "telefono-de-prueba-1")])

    async def test_decir_vendido_se_borra_si_deja_de_estar_vendido(self):
        for otro in ("disponible", "reservado"):
            await self.poner(self.unidad("ABC1234", estado="vendido", decirVendido=True))
            hasta = (await self.catalogo())[1]
            # Aunque el teléfono lo mande marcado, un vehículo que no está vendido no lo lleva
            _, r = await self.poner(self.unidad("ABC1234", estado=otro, decirVendido=True))
            self.assertEqual((r["estado"], r["decirVendido"]), (otro, False))
            self.assertIs((await self.catalogo(hasta))[0]["ABC1234"]["decirVendido"], False)
            self.assertEqual(self.alm.cambios("ABC1234")[0]["detalle"], {"estado": ["vendido", otro], "decirVendido": [True, False]})
            # Volver a venderlo no hereda la marca de antes, tampoco si lo guarda una app que no conoce el dato
            _, r = await self.poner(self.unidad("ABC1234", estado="vendido"))
            self.assertIs(r["decirVendido"], False)

    async def test_decir_vendido_solo_acepta_si_o_no(self):
        await self.poner(self.unidad("ABC1234", estado="vendido", decirVendido=True))
        antes = self.alm.unidad("ABC1234")
        for malo in ("si", "true", 1, 0, None, [], {}):
            for modo in ("", "?modo=completar"):
                r = await self.client.put(f"/catalogo/ABC1234{modo}", json=self.unidad("ABC1234", estado="vendido", decirVendido=malo), headers=self.h())
                self.assertEqual(r.status, 400, (malo, modo))
                self.assertIn("decirVendido", (await r.json())["error"])
        self.assertEqual(self.alm.unidad("ABC1234"), antes)

    async def test_decir_vendido_no_se_pierde_con_una_app_anterior(self):
        """Una app de antes del contrato 12 guarda el vehículo entero sin este dato: se conserva el que estaba."""
        await self.poner(self.unidad("ABC1234", estado="vendido", decirVendido=True))
        _, r = await self.poner(self.unidad("ABC1234", estado="vendido", precio=2900))
        self.assertEqual((r["precio"], r["decirVendido"], r["edicion"]), (2900, True, 2))
        _, r = await self.poner(self.unidad("ABC1234", estado="vendido", precio=2800), **{"X-Edicion-Base": "2"})
        self.assertEqual((r["precio"], r["decirVendido"], r["edicion"]), (2800, True, 3))
        # Lo mismo que ya tiene el servidor, reintentado con la versión vieja: que falte el dato no es un conflicto
        estado, r = await self.poner(self.unidad("ABC1234", estado="vendido", precio=2800), **{"X-Edicion-Base": "2"})
        self.assertEqual((estado, r["edicion"]), (200, 3))
        # El pase de un teléfono tampoco lo cambia ni lo cuenta como conflicto: el servidor conserva el suyo
        for extra in ({}, {"decirVendido": False}):
            r = await self.client.put("/catalogo/ABC1234?modo=completar", json=self.unidad("ABC1234", estado="vendido", precio=2800, **extra), headers=self.h())
            j = await r.json()
            self.assertEqual((j["unidad"]["decirVendido"], j["completados"], j["conflictos"]), (True, [], []))

    async def test_decir_vendido_vale_no_en_lo_guardado_antes(self):
        for placa, extra in (("PRB0123", {}), ("TST4567", {"decirVendido": "si"})):
            self.alm.db.execute("INSERT INTO unidades VALUES (?, ?, ?)", (placa, json.dumps(self.unidad(placa, estado="vendido", edicion=4, **extra)), "2026-12-01T00:00:00Z"))
        self.alm.db.commit()
        todos, hasta = await self.catalogo()
        self.assertEqual([u["decirVendido"] for u in todos.values()], [False, False])
        # Guardarlo sin cambios no crea una versión ni avisa a nadie: solo falta el dato, y vale no
        _, r = await self.poner(self.unidad("PRB0123", estado="vendido", decirVendido=False), **{"X-Edicion-Base": "4"})
        self.assertEqual((r["edicion"], (await self.catalogo())[1]), (4, hasta))

    async def test_decir_vendido_con_dos_telefonos_a_la_vez(self):
        """La regla de siempre: el segundo recibe un conflicto con lo del servidor y nada se pisa."""
        await self.poner(self.unidad("ABC1234", estado="vendido"))
        await self.poner(self.unidad("ABC1234", estado="vendido", decirVendido=True), **{"X-Edicion-Base": "1"})
        estado, r = await self.poner(self.unidad("ABC1234", estado="vendido", decirVendido=False, color="Rojo"), **{"X-Edicion-Base": "1"})
        self.assertEqual((estado, r["campos"], r["actual"]["decirVendido"]), (409, ["color", "decirVendido"], True))
        self.assertIs(self.alm.unidad("ABC1234")["decirVendido"], True)
        # Una app anterior en el mismo caso: solo choca lo que ella cambió
        estado, r = await self.poner(self.unidad("ABC1234", estado="vendido", color="Rojo"), **{"X-Edicion-Base": "1"})
        self.assertEqual((estado, r["campos"]), (409, ["color"]))
        # Uno lo devuelve a la venta y el otro, sin saberlo, lo marca: combinado queda sin marca
        await self.poner(self.unidad("ABC1234"), **{"X-Edicion-Base": "2"})
        estado, r = await self.poner(self.unidad("ABC1234", estado="vendido", decirVendido=True), **{"X-Edicion-Base": "2"})
        self.assertEqual((estado, r["actual"]["estado"]), (409, "disponible"))
        _, r = await self.poner({**r["actual"], "decirVendido": True}, **{"X-Edicion-Base": "3"})
        self.assertEqual((r["estado"], r["decirVendido"], r["edicion"]), ("disponible", False, 3))

    async def test_decir_vendido_vuelve_de_la_papelera_como_estaba(self):
        await self.poner(self.unidad("ABC1234", estado="vendido", decirVendido=True))
        await self.client.delete("/catalogo/ABC1234", headers=self.h())
        q = (await (await self.client.get("/catalogo/papelera", headers=self.h())).json())[0]["quitado"]
        await self.client.post("/catalogo/papelera/ABC1234", json={"quitado": q}, headers=self.h())
        self.assertIs((await self.catalogo())[0]["ABC1234"]["decirVendido"], True)

    async def test_orden_de_fotos_queda_en_el_historial(self):
        self.existe()
        f1 = await (await self.client.post("/fotos/ABC1234", data=JPEG, headers=self.h())).json()
        f2 = await (await self.client.post("/fotos/ABC1234", data=JPEG + b"\x01", headers=self.h())).json()
        await self.client.put("/fotos/ABC1234/orden", json={"ids": [f2["id"], f1["id"]]}, headers=self.h())
        self.assertEqual(self.alm.cambios("ABC1234")[0]["tipo"], "fotos-ordenadas")


class EsquemaAnterior(unittest.TestCase):
    def test_base_de_v0_21_se_actualiza_sin_perder_nada(self):
        with tempfile.TemporaryDirectory() as t:
            carpeta = Path(t)
            (carpeta / "fotos" / "ABC1234").mkdir(parents=True)
            (carpeta / "fotos" / "ABC1234" / ("a" * 32 + ".jpg")).write_bytes(JPEG)
            db = sqlite3.connect(carpeta / "autopublicador.db")
            db.executescript("""CREATE TABLE unidades (placa TEXT PRIMARY KEY, datos TEXT NOT NULL, actualizado TEXT NOT NULL);
                CREATE TABLE fotos (id TEXT PRIMARY KEY, placa TEXT NOT NULL, orden INTEGER NOT NULL, ancho INTEGER, alto INTEGER, bytes INTEGER, creado TEXT NOT NULL);""")
            db.execute("INSERT INTO fotos VALUES (?, 'ABC1234', 0, 20, 10, ?, '2026-11-29')", ("a" * 32, len(JPEG)))
            db.commit()
            db.close()
            alm = s.Almacen(carpeta)
            f = alm.fotos("ABC1234")[0]
            self.assertEqual(f["sha256"], hashlib.sha256(JPEG).hexdigest())
            self.assertIsNone(f["huella"])
            alm.db.close()


if __name__ == "__main__":
    unittest.main()


class FotosConPrecio(AioHTTPTestCase):
    """v0.45 (pedido de Órbita, autorizado por el dueño el 2026-12-20): la app sube la foto con precio que dibuja en «General»;
    el servidor guarda la última de cada vehículo, la entrega pública por su dirección (con y sin «?lado=») y la anuncia en
    /catalogo y /catalogo/cambios. Una dirección vieja da 404."""

    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.datos = Path(self.tmp.name) / "datos"
        app = s.crear_app(self.datos)
        self.clave = app[s.CLAVE_ACCESO]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def jpeg(self, color):
        import io
        from PIL import Image
        b = io.BytesIO()
        Image.new("RGB", (1080, 1350), color).save(b, "JPEG", quality=85)
        return b.getvalue()

    def h(self, huella="12:abc", precio="2100", clave=None, foto=None):
        return {"X-Clave": clave if clave is not None else self.clave, "Origin": "https://zeuspyec.github.io", "Content-Type": "image/jpeg",
                "X-Huella": huella, "X-Precio": precio, "X-Foto": foto or getattr(self, "principal", "")}

    async def vehiculo(self, precio=2100):
        hc = {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": precio, "agregado": "2026-12-20"}, headers=hc)
        f = await (await self.client.post("/fotos/ABC1234", data=self.jpeg("gray"), headers={**hc, "Content-Type": "image/jpeg"})).json()
        self.principal = f["id"]
        return hc

    @unittest.skipIf(s.Image is None, "sin Pillow")
    async def test_subir_reemplazar_entregar_y_anunciar(self):
        import io
        from PIL import Image
        hc = await self.vehiculo()
        antes = await (await self.client.get("/catalogo", headers=hc)).json()
        self.assertEqual(antes["tarjetas"], {})  # sin foto con precio, nada
        hasta = antes["hasta"]

        # Sin clave → 401; no JPEG → 400; sin precio → 400; vehículo que no existe → 409
        self.assertEqual((await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("red"), headers=self.h(clave=""))).status, 401)
        self.assertEqual((await self.client.put("/fotos/ABC1234/tarjeta", data=b"<html>no</html>", headers=self.h())).status, 400)
        png = io.BytesIO(); Image.new("RGB", (10, 10)).save(png, "PNG")
        self.assertEqual((await self.client.put("/fotos/ABC1234/tarjeta", data=png.getvalue(), headers=self.h())).status, 400)
        self.assertEqual((await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("red"), headers=self.h(precio="x"))).status, 400)
        self.assertEqual((await self.client.put("/fotos/PBX9999/tarjeta", data=self.jpeg("red"), headers=self.h())).status, 409)

        primera = self.jpeg("red")
        r = await self.client.put("/fotos/ABC1234/tarjeta", data=primera, headers=self.h())
        t1 = await r.json()
        self.assertEqual(r.status, 201, t1)
        self.assertRegex(t1["url"], r"^/fotos/ABC1234/tarjeta-[0-9a-f]{12}\.jpg$")
        self.assertEqual((t1["precio"], t1["huella"]), (2100, "12:abc"))
        # La misma otra vez: no cambia nada (200)
        self.assertEqual((await self.client.put("/fotos/ABC1234/tarjeta", data=primera, headers=self.h())).status, 200)

        # Descargar: pública (sin clave), para siempre en caché, con y sin «?lado=»
        r = await self.client.get(t1["url"])
        self.assertEqual((r.status, await r.read()), (200, primera))
        self.assertIn("immutable", r.headers["Cache-Control"])
        r = await self.client.get(t1["url"] + "?lado=600")
        self.assertEqual(Image.open(io.BytesIO(await r.read())).size, (600, 750))
        self.assertFalse(list(self.datos.rglob("tarjeta-*")))  # fuera de la carpeta de datos (no entra en respaldos)

        # /catalogo la anuncia con la forma acordada; /catalogo/cambios marca el cambio y la trae
        cat = await (await self.client.get("/catalogo", headers=hc)).json()
        self.assertEqual(set(cat["tarjetas"]["ABC1234"]), {"url", "precio", "hecha"})
        self.assertEqual(cat["tarjetas"]["ABC1234"]["url"], t1["url"])
        self.assertEqual(set(cat) - {"tarjetas"}, set(antes) - {"tarjetas"})  # lo existente no cambia
        cambios = await (await self.client.get(f"/catalogo/cambios?desde={hasta}", headers=hc)).json()
        self.assertEqual([u["placa"] for u in cambios["unidades"]], ["ABC1234"])
        self.assertEqual(cambios["tarjetas"]["ABC1234"]["url"], t1["url"])
        propias = await (await self.client.get("/catalogo/tarjetas", headers=hc)).json()
        self.assertEqual(propias["tarjetas"]["ABC1234"]["huella"], "12:abc")
        self.assertEqual((await self.client.get("/catalogo/tarjetas")).status, 401)

        # Cambia el precio en el catálogo: la de 2100 deja de anunciarse y de entregarse al instante (nunca una referencia
        # vieja), y una dibujada con el precio anterior se rechaza
        u = (await (await self.client.get("/catalogo", headers=hc)).json())["unidades"][0]
        await self.client.put("/catalogo/ABC1234", json={**u, "precio": 1990}, headers=hc)
        self.assertEqual((await (await self.client.get("/catalogo", headers=hc)).json())["tarjetas"], {})
        self.assertEqual((await self.client.get(t1["url"])).status, 404)
        r = await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("green"), headers=self.h("13:viej", "2100"))
        self.assertEqual((r.status, (await r.json()).get("vieja")), (409, True))
        # Reemplazar con el precio nuevo: la nueva queda, la vieja sigue en 404 (también su versión reducida)
        r = await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("blue"), headers=self.h("13:def", "1990"))
        t2 = await r.json()
        self.assertEqual((r.status, t2["precio"]), (201, 1990))
        self.assertNotEqual(t2["url"], t1["url"])
        self.assertEqual((await self.client.get(t1["url"])).status, 404)
        self.assertEqual((await self.client.get(t1["url"] + "?lado=600")).status, 404)
        self.assertEqual((await self.client.get(t2["url"])).status, 200)
        self.assertEqual(len(list((Path(self.tmp.name) / "fotos-tarjetas" / "ABC1234").iterdir())), 1)
        self.assertEqual((await self.client.get("/fotos/ABC1234/tarjeta-zzzzzzzzzzzz.jpg")).status, 404)

        # En la bitácora del vehículo
        self.assertIn("tarjeta", [c["tipo"] for c in self.app[s.CLAVE_APP].cambios("ABC1234")])
        # Quitar el vehículo se la lleva
        self.assertEqual((await self.client.delete("/catalogo/ABC1234", headers=hc)).status, 200)
        self.assertEqual((await self.client.get(t2["url"])).status, 404)
        self.assertNotIn("ABC1234", (await (await self.client.get("/catalogo", headers=hc)).json())["tarjetas"])

    @unittest.skipIf(s.Image is None, "sin Pillow")
    async def test_solo_la_vigente_reordenada_borrada_o_reservado(self):
        hc = await self.vehiculo()
        f = {"id": self.principal}
        otra = await (await self.client.post("/fotos/ABC1234", data=self.jpeg("white"), headers={**hc, "Content-Type": "image/jpeg"})).json()
        self.assertEqual((await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("red"), headers=self.h(foto="0" * 32))).status, 409)  # foto que no existe
        self.assertEqual((await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("red"), headers=self.h(foto=otra["id"]))).status, 409)  # no es la principal
        self.assertEqual((await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("red"), headers=self.h(foto="x"))).status, 400)
        t = await (await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("red"), headers=self.h())).json()
        self.assertIn("ABC1234", (await (await self.client.get("/catalogo", headers=hc)).json())["tarjetas"])
        # Otra foto pasa a ser la principal (se reordena): la anterior deja de valer al instante
        await self.client.put("/fotos/ABC1234/orden", json={"ids": [otra["id"], f["id"]]}, headers=hc)
        self.assertEqual((await (await self.client.get("/catalogo", headers=hc)).json())["tarjetas"], {})
        self.assertEqual((await self.client.get(t["url"])).status, 404)
        t = await (await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("pink"), headers=self.h(foto=otra["id"]))).json()
        self.assertIn("ABC1234", (await (await self.client.get("/catalogo", headers=hc)).json())["tarjetas"])
        # Se borra la principal: la otra queda primera, y la foto con precio ya no vale
        await self.client.delete(f"/fotos/ABC1234/{otra['id']}", headers=hc)
        self.assertEqual((await (await self.client.get("/catalogo", headers=hc)).json())["tarjetas"], {})
        self.assertEqual((await self.client.get(t["url"])).status, 404)
        # Reservado: tampoco (solo se ofrecen los disponibles)
        self.assertEqual((await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("olive"), headers=self.h(foto=f["id"]))).status, 201)
        self.assertIn("ABC1234", (await (await self.client.get("/catalogo", headers=hc)).json())["tarjetas"])
        u = (await (await self.client.get("/catalogo", headers=hc)).json())["unidades"][0]
        await self.client.put("/catalogo/ABC1234", json={**u, "estado": "reservado"}, headers=hc)
        self.assertEqual((await (await self.client.get("/catalogo", headers=hc)).json())["tarjetas"], {})

    @unittest.skipIf(s.Image is None, "sin Pillow")
    async def test_si_falta_el_archivo_no_se_anuncia(self):
        hc = await self.vehiculo()
        t = await (await self.client.put("/fotos/ABC1234/tarjeta", data=self.jpeg("red"), headers=self.h())).json()
        for f in (Path(self.tmp.name) / "fotos-tarjetas").rglob("*.jpg"):
            f.unlink()
        self.assertEqual((await (await self.client.get("/catalogo", headers=hc)).json())["tarjetas"], {})  # la app la vuelve a subir
        self.assertEqual((await self.client.get(t["url"])).status, 404)


class CatalogoEnPdf(AioHTTPTestCase):
    """v0.47 (pedido del dueño 2026-12-21 para Órbita): la app sube el catálogo general y la ficha de cada vehículo en PDF,
    dibujados con las hojas del catálogo. Solo valen con el inventario con que se dibujaron (firma placa:precio:estado)."""

    PDF = b"%PDF-1.4\n% prueba\n"

    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        app = s.crear_app(Path(self.tmp.name) / "datos")
        self.clave = app[s.CLAVE_ACCESO]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def h(self, firma, huella="12:abc", clave=None):
        return {"X-Clave": clave if clave is not None else self.clave, "Origin": "https://zeuspyec.github.io",
                "Content-Type": "application/pdf", "X-Huella": huella, "X-Firma": firma}

    async def test_general_y_ficha_vigentes_reemplazo_y_borrado(self):
        hc = {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}
        for placa, precio in (("ABC1234", 2100), ("PBX1234", 4990)):
            await self.client.put(f"/catalogo/{placa}", json={"placa": placa, "precio": precio, "agregado": "2026-12-21"}, headers=hc)
        firma = "ABC1234:2100:disponible,PBX1234:4990:disponible"
        self.assertEqual(self.app[s.CLAVE_APP].firma_pdf(), firma)
        self.assertEqual(await (await self.client.get("/catalogo/pdfs", headers=hc)).json(), {"general": None, "fichas": {}})
        self.assertEqual((await self.client.get("/catalogo/pdfs")).status, 401)
        # Sin clave → 401; no es PDF → 400; sin huella → 400; firma vieja → 409; vehículo que no existe → 409
        self.assertEqual((await self.client.put("/catalogo/pdf", data=self.PDF, headers=self.h(firma, clave=""))).status, 401)
        self.assertEqual((await self.client.put("/catalogo/pdf", data=b"<html>", headers=self.h(firma))).status, 400)
        self.assertEqual((await self.client.put("/catalogo/pdf", data=self.PDF, headers=self.h(firma, huella=""))).status, 400)
        self.assertEqual((await self.client.put("/catalogo/pdf", data=self.PDF, headers=self.h("ABC1234:2000:disponible"))).status, 409)
        self.assertEqual((await self.client.put("/fotos/PBA9999/ficha", data=self.PDF, headers=self.h("PBA9999:1:disponible"))).status, 409)
        # El general y una ficha
        self.assertEqual((await self.client.put("/catalogo/pdf", data=self.PDF, headers=self.h(firma))).status, 201)
        self.assertEqual((await self.client.put("/catalogo/pdf", data=self.PDF, headers=self.h(firma))).status, 200)  # el mismo
        self.assertEqual((await self.client.put("/fotos/ABC1234/ficha", data=self.PDF, headers=self.h("ABC1234:2100:disponible"))).status, 201)
        d = await (await self.client.get("/catalogo/pdfs", headers=hc)).json()
        self.assertRegex(d["general"]["url"], r"^/catalogo/pdf-[0-9a-f]{12}\.pdf$")
        self.assertRegex(d["fichas"]["ABC1234"]["url"], r"^/fotos/ABC1234/ficha-[0-9a-f]{12}\.pdf$")
        self.assertEqual(d["general"]["huella"], "12:abc")
        r = await self.client.get(d["general"]["url"])  # público por su dirección, como la foto con precio
        self.assertEqual((r.status, r.headers["Content-Type"], await r.read()), (200, "application/pdf", self.PDF))
        self.assertEqual((await self.client.get(d["fichas"]["ABC1234"]["url"])).status, 200)
        self.assertEqual((await self.client.get("/catalogo/pdf-zzzzzzzzzzzz.pdf")).status, 404)
        # Otro PDF reemplaza al anterior: la dirección vieja da 404
        otro = self.PDF + b"% otro\n"
        await self.client.put("/catalogo/pdf", data=otro, headers=self.h(firma, huella="13:def"))
        d2 = await (await self.client.get("/catalogo/pdfs", headers=hc)).json()
        self.assertNotEqual(d2["general"]["url"], d["general"]["url"])
        self.assertEqual((await self.client.get(d["general"]["url"])).status, 404)
        # Cambia un precio: el general deja de valer, y la ficha del otro vehículo sigue
        await self.client.put("/fotos/PBX1234/ficha", data=self.PDF, headers=self.h("PBX1234:4990:disponible"))
        u = next(x for x in (await (await self.client.get("/catalogo", headers=hc)).json())["unidades"] if x["placa"] == "ABC1234")
        await self.client.put("/catalogo/ABC1234", json={**u, "precio": 1990}, headers=hc)
        d3 = await (await self.client.get("/catalogo/pdfs", headers=hc)).json()
        self.assertEqual((d3["general"], sorted(d3["fichas"])), (None, ["PBX1234"]))
        # Vendido: su ficha no vale. Quitado: se borra su archivo
        u = next(x for x in (await (await self.client.get("/catalogo", headers=hc)).json())["unidades"] if x["placa"] == "PBX1234")
        await self.client.put("/catalogo/PBX1234", json={**u, "estado": "vendido"}, headers=hc)
        self.assertEqual((await (await self.client.get("/catalogo/pdfs", headers=hc)).json())["fichas"], {})
        self.assertEqual((await self.client.delete("/catalogo/PBX1234", headers=hc)).status, 200)
        self.assertFalse(list((Path(self.tmp.name) / "pdfs").glob("PBX1234-*")))

    async def estado(self, placa, **cambio):
        hc = {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}
        u = next(x for x in (await (await self.client.get("/catalogo", headers=hc)).json())["unidades"] if x["placa"] == placa)
        await self.client.put(f"/catalogo/{placa}", json={**u, **cambio}, headers=hc)

    async def test_el_general_de_verdad_pesa_mas_que_una_foto(self):
        """RC-38: el tope de una foto (6 MB) cortaba el catálogo general con 413 y nunca llegó al servidor."""
        hc = {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 2100, "agregado": "2026-12-21"}, headers=hc)
        firma, grande = "ABC1234:2100:disponible", self.PDF + b"x" * (s.MAX_FOTO_BYTES * 3)
        self.assertEqual((await self.client.put("/catalogo/pdf", data=grande, headers=self.h(firma))).status, 201)
        url = (await (await self.client.get("/catalogo/pdfs", headers=hc)).json())["general"]["url"]
        self.assertEqual(await (await self.client.get(url)).read(), grande)
        # Cada uno con su propio tope: una ficha de más de 8 MB no entra, y una foto sigue en 6 MB
        r = await self.client.put("/fotos/ABC1234/ficha", data=self.PDF + b"x" * s.MAX_PDF_FICHA, headers=self.h(firma))
        self.assertEqual((r.status, "8 MB" in (await r.json())["error"]), (400, True))
        r = await self.client.post("/fotos/ABC1234", data=b"x" * (s.MAX_FOTO_BYTES + 5000), headers={**hc, "Content-Type": "image/jpeg"})
        self.assertGreaterEqual(r.status, 400)

    async def test_el_general_anterior_solo_a_quien_lo_pide(self):
        hc = {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}
        for placa, precio, estado in (("ABC1234", 2100, "disponible"), ("PBX1234", 4990, "disponible"), ("PCY1234", 5000, "vendido")):
            await self.client.put(f"/catalogo/{placa}", json={"placa": placa, "precio": precio, "estado": estado, "agregado": "2026-12-21"}, headers=hc)

        async def general(ruta="/catalogo/pdfs?anterior=1"):
            return (await (await self.client.get(ruta, headers=hc)).json())["general"]
        self.assertIsNone(await general())  # nunca se armó: no hay nada que ofrecer
        await self.client.put("/catalogo/pdf", data=self.PDF, headers=self.h(self.app[s.CLAVE_APP].firma_pdf()))
        g = await general()
        self.assertEqual((g["vigente"], "cambios" in g), (True, False))
        self.assertEqual(await general("/catalogo/pdfs"), g)
        # Lo que no sale en el PDF no lo vence (RC-40): un vendido que cambia de precio o se puede decir que se vendió, una moto
        # nueva, su precio, y un carro que entra ya reservado
        await self.estado("PCY1234", precio=4800)
        await self.estado("PCY1234", decirVendido=True)
        for placa, precio, estado in (("IA123B", 900, "disponible"), ("IA123B", 950, "disponible"), ("PCZ1234", 6000, "reservado")):
            await self.client.put(f"/catalogo/{placa}", json={"placa": placa, "precio": precio, "estado": estado, "agregado": "2026-12-24"}, headers=hc)
        self.assertEqual(await general("/catalogo/pdfs"), g)
        # Se reserva un carro que sí sale: vence, y quien lo pide sabe cuál fue. Se cae la reserva: vuelve a valer sin rehacerlo
        await self.estado("ABC1234", estado="reservado")
        self.assertIsNone(await general("/catalogo/pdfs"))
        self.assertEqual((await general())["cambios"], ["ABC1234"])
        await self.estado("ABC1234", estado="disponible")
        self.assertEqual(await general("/catalogo/pdfs"), g)
        # Se vende uno y sube otro: quien no lo pide no lo ve; quien lo pide sabe cuáles cambiaron, y lo puede bajar
        await self.estado("ABC1234", estado="vendido")
        self.assertEqual((await general())["cambios"], ["ABC1234"])
        await self.estado("PBX1234", precio=5200)
        self.assertIsNone(await general("/catalogo/pdfs"))
        viejo = await general()
        self.assertEqual((viejo["vigente"], viejo["cambios"], viejo["url"]), (False, ["ABC1234", "PBX1234"], g["url"]))
        self.assertEqual((await self.client.get(viejo["url"])).status, 200)
        # Uno nuevo y uno quitado también cuentan
        await self.client.put("/catalogo/PDZ1234", json={"placa": "PDZ1234", "precio": 7000, "agregado": "2026-12-22"}, headers=hc)
        await self.client.delete("/catalogo/PBX1234", headers=hc)
        self.assertEqual((await general())["cambios"], ["ABC1234", "PBX1234", "PDZ1234"])
        # Llega el nuevo: vigente otra vez y el anterior desaparece
        await self.client.put("/catalogo/pdf", data=self.PDF + b"% nuevo\n", headers=self.h(self.app[s.CLAVE_APP].firma_pdf()))
        self.assertTrue((await general("/catalogo/pdfs"))["vigente"])
        self.assertEqual((await self.client.get(viejo["url"])).status, 404)

    async def test_actualizar_el_servidor_no_deja_sin_el_general_que_ya_estaba(self):
        """Hasta la 1.18.0 la firma traía todo el inventario: el PDF guardado con ella (y el de una app sin actualizar) vale mientras no
        cambie lo que sale en él. Uno que muestra un reservado, no."""
        hc = {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}
        alm = self.app[s.CLAVE_APP]
        for placa, precio, estado in (("ABC1234", 2100, "disponible"), ("PCY1234", 5000, "vendido"), ("IA123B", 900, "disponible")):
            await self.client.put(f"/catalogo/{placa}", json={"placa": placa, "precio": precio, "estado": estado, "agregado": "2026-12-21"}, headers=hc)
        vieja = "ABC1234:2100:disponible,IA123B:900:disponible,PCY1234:5000:vendido"
        self.assertEqual((await self.client.put("/catalogo/pdf", data=self.PDF, headers=self.h(vieja))).status, 201)  # app sin actualizar
        guardada = lambda: alm.db.execute("SELECT firma FROM pdfs WHERE clave='general'").fetchone()[0]  # noqa: E731
        self.assertEqual(guardada(), "ABC1234:2100:disponible")
        alm.db.execute("UPDATE pdfs SET firma=? WHERE clave='general'", (vieja,))  # como lo dejó el servidor anterior
        self.assertIsNone(alm.pdfs()["general"])
        alm._mantenimiento()  # lo que hace al encender
        self.assertEqual((guardada(), alm.pdfs()["general"]["vigente"]), ("ABC1234:2100:disponible", True))
        # Con un reservado (antes sí salía en el PDF): sigue vencido y dice cuál es
        await self.client.put("/catalogo/PCZ1234", json={"placa": "PCZ1234", "precio": 6000, "estado": "reservado", "agregado": "2026-12-24"}, headers=hc)
        alm.db.execute("UPDATE pdfs SET firma=? WHERE clave='general'", (vieja + ",PCZ1234:6000:reservado",))
        alm._mantenimiento()
        g = alm.pdfs(con_anterior=True)["general"]
        self.assertEqual((g["vigente"], g["cambios"]), (False, ["PCZ1234"]))
        self.assertEqual((await self.client.put("/catalogo/pdf", data=self.PDF, headers=self.h(vieja + ",PCZ1234:6000:reservado"))).status, 409)

    async def test_un_reservado_conserva_su_ficha(self):
        """A Órbita le sigue llegando el reservado con todo: sus datos, sus fotos y su ficha."""
        hc = {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 2100, "estado": "reservado", "color": "Azul", "agregado": "2026-12-24"}, headers=hc)
        self.assertEqual((await self.client.put("/fotos/ABC1234/ficha", data=self.PDF, headers=self.h("ABC1234:2100:reservado"))).status, 201)
        self.assertIn("ABC1234", (await (await self.client.get("/catalogo/pdfs", headers=hc)).json())["fichas"])
        u = (await (await self.client.get("/catalogo", headers=hc)).json())["unidades"][0]
        self.assertEqual((u["estado"], u["color"], u["precio"]), ("reservado", "Azul", 2100))

    async def test_si_la_subida_se_corta_no_queda_un_pdf_a_medias(self):
        import asyncio
        hc = {"X-Clave": self.clave, "Origin": "https://zeuspyec.github.io"}
        await self.client.put("/catalogo/ABC1234", json={"placa": "ABC1234", "precio": 2100, "agregado": "2026-12-21"}, headers=hc)
        firma = "ABC1234:2100:disponible"
        await self.client.put("/catalogo/pdf", data=self.PDF, headers=self.h(firma))
        antes = await (await self.client.get("/catalogo/pdfs", headers=hc)).json()
        lector, escritor = await asyncio.open_connection(self.server.host, self.server.port)
        cabeceras = "".join(f"{k}: {v}\r\n" for k, v in self.h(firma, huella="13:def").items())
        escritor.write(f"PUT /catalogo/pdf HTTP/1.1\r\nHost: x\r\n{cabeceras}Content-Length: 9000000\r\n\r\n".encode() + self.PDF + b"x" * 500000)
        await escritor.drain()
        escritor.close()  # se fue la señal a mitad de la subida
        await asyncio.sleep(0.5)
        self.assertEqual(await (await self.client.get("/catalogo/pdfs", headers=hc)).json(), antes)
        self.assertEqual([f.suffix for f in (Path(self.tmp.name) / "pdfs").iterdir()], [".pdf"])
        entero = self.PDF + b"x" * 9000000
        self.assertEqual((await self.client.put("/catalogo/pdf", data=entero, headers=self.h(firma, huella="13:def"))).status, 201)


class Roles(AioHTTPTestCase):
    """v0.43 (SEG-10 y CAT-09, decidido por el dueño el 2026-12-20): la clave de siempre es el administrador; cada vendedor
    tiene la suya, que el administrador crea y revoca. El vendedor agrega vehículos y fotos, cambia precios y marca
    reservado o vendido; lo demás (quitar, papelera, unir, datos, vendedores e ingresos) es solo del administrador."""

    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        app = s.crear_app(Path(self.tmp.name))
        self.clave = app[s.CLAVE_ACCESO]
        self.alm = app[s.CLAVE_APP]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def h(self, clave=None):
        return {"X-Clave": clave or self.clave, "Origin": "https://zeuspyec.github.io"}

    async def vendedor(self, nombre="Juan Pérez"):
        r = await self.client.post("/catalogo/vendedores", json={"nombre": nombre}, headers=self.h())
        self.assertEqual(r.status, 200, await r.text())
        d = await r.json()
        return d["vendedor"], d["clave"]

    async def test_quien_soy_y_la_clave_solo_se_guarda_como_huella(self):
        self.assertEqual(await (await self.client.get("/catalogo/yo", headers=self.h())).json(), {"rol": "admin", "nombre": "Administrador"})
        v, clave = await self.vendedor()
        self.assertTrue(clave.startswith("v-") and len(clave) > 20)
        self.assertEqual(await (await self.client.get("/catalogo/yo", headers=self.h(clave))).json(), {"rol": "vendedor", "nombre": "Juan Pérez"})
        guardado = self.alm.db.execute("SELECT * FROM vendedores").fetchall()
        self.assertNotIn(clave, json.dumps(guardado))  # la clave no queda en la base: solo su huella
        lista = await (await self.client.get("/catalogo/vendedores", headers=self.h())).json()
        self.assertEqual([(x["nombre"], x["revocado"]) for x in lista], [("Juan Pérez", None)])
        self.assertNotIn("huella", lista[0])
        # Nombre repetido (activo) o vacío: no
        self.assertEqual((await self.client.post("/catalogo/vendedores", json={"nombre": "juan  pérez"}, headers=self.h())).status, 409)
        for malo in ("", "1", "<script>", "x" * 41):
            self.assertEqual((await self.client.post("/catalogo/vendedores", json={"nombre": malo}, headers=self.h())).status, 400, malo)

    async def test_lo_que_puede_y_no_puede_un_vendedor(self):
        _, clave = await self.vendedor()
        hv = self.h(clave)
        # Puede: agregar, cambiar precio, marcar reservado y vendido
        r = await self.client.put("/catalogo/PRB0123", json={"placa": "PRB0123", "precio": 5000}, headers=hv)
        self.assertEqual(r.status, 200)
        for cambio in ({"precio": 4800}, {"estado": "reservado"}, {"estado": "vendido"}, {"decirVendido": True}):
            u = self.alm.unidad("PRB0123")
            r = await self.client.put("/catalogo/PRB0123", json={**u, **cambio}, headers=hv)
            self.assertEqual(r.status, 200, cambio)
        self.assertEqual((self.alm.unidad("PRB0123")["estado"], self.alm.unidad("PRB0123")["decirVendido"]), ("vendido", True))
        self.assertEqual(self.alm.db.execute("SELECT usuario FROM eventos WHERE campo='decirVendido'").fetchall(), [("Juan Pérez",)])
        self.assertEqual((await self.client.get("/catalogo", headers=hv)).status, 200)
        # No puede: quitar, papelera, unir, datos, vendedores, ingresos
        prohibidos = [("delete", "/catalogo/PRB0123", None), ("get", "/catalogo/papelera", None), ("post", "/catalogo/papelera/PRB0123", {"quitado": "x"}),
                      ("get", "/catalogo/revision", None), ("post", "/catalogo/unir", {"de": "PRB123", "a": "PRB0123", "confirmado": True}),
                      ("get", "/catalogo/datos/indicadores", None), ("get", "/catalogo/datos/exportar?formato=json", None),
                      ("get", "/catalogo/vendedores", None), ("post", "/catalogo/vendedores", {"nombre": "Otro"}),
                      ("delete", "/catalogo/vendedores/" + "a" * 32, None), ("get", "/catalogo/ingresos", None),
                      ("put", "/catalogo/ingresos/PRB0123", {"forma": "compra"})]
        for metodo, ruta, cuerpo in prohibidos:
            r = await getattr(self.client, metodo)(ruta, json=cuerpo, headers=hv)
            self.assertEqual(r.status, 403, ruta)
            self.assertEqual((await r.json())["error"], "Solo el administrador puede hacer esto.")
        self.assertIsNotNone(self.alm.unidad("PRB0123"))  # no se quitó
        # El administrador sí puede
        self.assertEqual((await self.client.get("/catalogo/datos/indicadores", headers=self.h())).status, 200)

    async def test_revocar_corta_al_instante_incluso_la_conexion_en_vivo(self):
        v, clave = await self.vendedor()
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"tipo": "clave", "clave": clave})
        self.assertEqual((await ws.receive_json())["tipo"], "hola")
        r = await self.client.delete(f"/catalogo/vendedores/{v['id']}", headers=self.h())
        self.assertEqual(r.status, 200)
        msg = await ws.receive(timeout=5)
        self.assertIn(msg.type.name, ("CLOSE", "CLOSED", "CLOSING"))
        self.assertEqual((await self.client.get("/catalogo", headers=self.h(clave))).status, 401)
        self.assertEqual((await self.client.delete(f"/catalogo/vendedores/{v['id']}", headers=self.h())).status, 404)  # ya revocado
        lista = await (await self.client.get("/catalogo/vendedores", headers=self.h())).json()
        self.assertTrue(lista[0]["revocado"])
        # Puede volver a crearse con el mismo nombre (otra clave); la vieja sigue sin servir
        _, nueva = await self.vendedor()
        self.assertNotEqual(nueva, clave)
        self.assertEqual((await self.client.get("/catalogo", headers=self.h(clave))).status, 401)

    async def test_la_bitacora_dice_quien_hizo_cada_cambio(self):
        _, clave = await self.vendedor("María")
        await self.client.put("/catalogo/PRB0123", json={"placa": "PRB0123", "precio": 5000}, headers=self.h(clave))
        await self.client.put("/catalogo/PRB0123", json={**self.alm.unidad("PRB0123"), "precio": 4500}, headers=self.h())
        filas = self.alm.db.execute("SELECT tipo, usuario FROM eventos WHERE placa='PRB0123' ORDER BY id").fetchall()
        self.assertIn(("alta", "María"), filas)
        self.assertIn(("precio", "Administrador"), filas)
        r = await self.client.get("/catalogo/datos/exportar?formato=json&conjunto=eventos", headers=self.h())
        self.assertIn("María", await r.text())

    async def test_ingresos_privados_y_pago_al_dueno_a_los_40_dias(self):
        from datetime import date, timedelta
        _, clave = await self.vendedor()
        await self.client.put("/catalogo/PRB0123", json={"placa": "PRB0123", "precio": 5000}, headers=self.h())
        ing = {"forma": "consignacion", "comision": 300, "adelanto": 500, "dueno": "Carlos", "telefonoDueno": "0991234567", "notas": "llaves en oficina"}
        r = await self.client.put("/catalogo/ingresos/PRB0123", json=ing, headers=self.h())
        self.assertEqual(r.status, 200, await r.text())
        # Reglas: comisión hasta $300, cada forma con sus datos, placa válida
        for malo in ({"forma": "regalo"}, {**ing, "comision": 301}, {"forma": "compra", "comision": 100},
                     {"forma": "parte-de-pago", "placaCambio": "X"}, {**ing, "adelanto": -1}, {**ing, "devolucion": "si"}):
            self.assertEqual((await self.client.put("/catalogo/ingresos/PRB0123", json=malo, headers=self.h())).status, 400, malo)
        self.assertEqual((await self.client.put("/catalogo/ingresos/NOE0000", json=ing, headers=self.h())).status, 404)
        # Nunca en el catálogo que ve el equipo (ni el vendedor ni el administrador lo reciben ahí)
        for clave_ in (clave, self.clave):
            self.assertNotIn("consignacion", await (await self.client.get("/catalogo", headers=self.h(clave_))).text())
        # Se vende: toca pagar al dueño a los 40 días, el precio menos la comisión y el adelanto
        await self.client.put("/catalogo/PRB0123", json={**self.alm.unidad("PRB0123"), "estado": "vendido"}, headers=self.h(clave))
        d = await (await self.client.get("/catalogo/ingresos", headers=self.h())).json()
        self.assertEqual(d["ingresos"]["PRB0123"]["dueno"], "Carlos")
        p = d["pagos"][0]
        hoy = date.fromisoformat(p["vendido"])
        self.assertEqual(p["pagarEl"], (hoy + timedelta(days=40)).isoformat())
        self.assertEqual((p["aPagar"], p["pagado"]), (4200, None))
        await self.client.put("/catalogo/ingresos/PRB0123", json={**ing, "pagadoAlDueno": hoy.isoformat()}, headers=self.h())
        self.assertEqual((await (await self.client.get("/catalogo/ingresos", headers=self.h())).json())["pagos"][0]["pagado"], hoy.isoformat())
        # Parte de pago: placa del recibido normalizada; la bitácora guarda cada cambio con quién lo hizo
        r = await self.client.put("/catalogo/ingresos/PRB0123", json={"forma": "parte-de-pago", "placaCambio": "abc-1234", "diferencia": 2000, "devolucion": True}, headers=self.h())
        self.assertEqual((await r.json())["ingreso"]["placaCambio"], "ABC1234")
        campos = {c for (c,) in self.alm.db.execute("SELECT campo FROM eventos WHERE tipo='ingreso' AND usuario='Administrador'")}
        self.assertTrue({"forma", "comision", "placaCambio", "devolucion"} <= campos)
        # Vacío: se quita
        self.assertIsNone((await (await self.client.put("/catalogo/ingresos/PRB0123", json={}, headers=self.h())).json())["ingreso"])
        self.assertEqual((await (await self.client.get("/catalogo/ingresos", headers=self.h())).json())["ingresos"], {})

    async def test_la_bitacora_de_antes_de_los_roles_se_actualiza_sin_perder_nada(self):
        """La base del teléfono-servidor ya tiene bitácora sin «usuario»: al arrancar la 1.12 se agrega la columna y lo
        anterior queda intacto (sin quién: entonces solo existía la clave del negocio)."""
        carpeta = Path(self.tmp.name) / "vieja"
        carpeta.mkdir()
        app = s.crear_app(carpeta)
        db = app[s.CLAVE_APP].db
        s.datos.registrar(db, "alta", placa="OLD0001", campo="precio", despues=1000)
        db.execute("ALTER TABLE eventos DROP COLUMN usuario")  # así era antes de los roles
        db.commit()
        antes = db.execute("SELECT COUNT(*) FROM eventos").fetchone()[0]
        db.close()
        app2 = s.crear_app(carpeta)
        db2 = app2[s.CLAVE_APP].db
        self.assertIn("usuario", {c[1] for c in db2.execute("PRAGMA table_info(eventos)")})
        self.assertEqual(db2.execute("SELECT COUNT(*) FROM eventos").fetchone()[0], antes)
        self.assertEqual(db2.execute("SELECT usuario FROM eventos WHERE placa='OLD0001'").fetchone(), (None,))
        db2.close()


class ParaElPatio(AioHTTPTestCase):
    """Contrato 15 (pedido del dueño, 2026-12-25): fecha de venta, precio mínimo privado y lo que un cliente pregunta antes de venir."""

    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        app = s.crear_app(Path(self.tmp.name))
        self.clave, self.alm = app[s.CLAVE_ACCESO], app[s.CLAVE_APP]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    async def pedir(self, metodo, ruta, cuerpo=None, clave=None, **cab):
        r = await self.client.request(metodo, ruta, json=cuerpo, headers={"X-Clave": clave or self.clave, **cab})
        return r.status, await r.json()

    async def poner(self, placa="PRB0123", clave=None, base=None, **campos):
        u = {"placa": placa, "precio": 5000, "estado": "disponible", "agregado": "2026-12-01", **campos}
        return await self.pedir("PUT", f"/catalogo/{placa}", u, clave, **({"X-Edicion-Base": str(base)} if base is not None else {}))

    async def vendedor(self):
        return (await self.pedir("POST", "/catalogo/vendedores", {"nombre": "Juan Pérez"}))[1]["clave"]

    # ── vendidoEl ──
    async def test_la_fecha_de_venta_se_sella_una_vez_y_se_quita_si_vuelve_a_la_venta(self):
        _, u = await self.poner()
        self.assertNotIn("vendidoEl", u)
        _, u = await self.poner(estado="reservado")
        self.assertNotIn("vendidoEl", u)
        _, u = await self.poner(estado="vendido")
        sello = u["vendidoEl"]
        self.assertLess(abs((datetime.now(timezone.utc) - datetime.fromisoformat(sello.replace("Z", "+00:00"))).total_seconds()), 30)
        await asyncio.sleep(0.02)
        _, u = await self.poner(estado="vendido", color="Rojo")
        self.assertEqual((u["vendidoEl"], u["color"]), (sello, "Rojo"))  # guardar otra cosa no la mueve
        _, u = await self.poner(estado="disponible", color="Rojo")
        self.assertNotIn("vendidoEl", u)
        _, u = await self.poner(estado="vendido", color="Rojo")
        self.assertGreater(u["vendidoEl"], sello)  # se vendió otra vez: fecha nueva

    async def test_la_fecha_no_la_pone_un_telefono_ni_se_inventa(self):
        falsa = "2020-01-01T00:00:00.000Z"
        _, u = await self.poner(vendidoEl=falsa)
        self.assertNotIn("vendidoEl", u)
        _, u = await self.poner(estado="vendido", vendidoEl=falsa)
        self.assertNotEqual(u["vendidoEl"], falsa)
        _, u = await self.poner("TST4567", estado="vendido", vendidoEl=falsa)  # entra ya vendido: no se sabe cuándo
        self.assertNotIn("vendidoEl", u)
        self.assertEqual((await self.pedir("GET", "/catalogo"))[1]["recienVendidos"], ["PRB0123"])

    async def test_un_telefono_que_no_conoce_la_fecha_no_crea_ediciones_ni_conflictos(self):
        await self.poner()
        _, u = await self.poner(estado="vendido", base=1)
        sin = {k: v for k, v in u.items() if k not in ("vendidoEl", "placa")}
        estado, r = await self.poner(**sin, base=1)  # reintenta con la edición vieja y sin la fecha: es lo mismo
        self.assertEqual((estado, r["edicion"], r["vendidoEl"]), (200, 2, u["vendidoEl"]))
        estado, r = await self.poner(**{**sin, "color": "Rojo"}, base=1)
        self.assertEqual((estado, r["campos"]), (409, ["color"]))

    async def test_ventana_de_recien_vendido_con_su_borde(self):
        await self.poner()
        _, u = await self.poner(estado="vendido")
        t = datetime.fromisoformat(u["vendidoEl"].replace("Z", "+00:00"))
        dentro, borde = t + timedelta(hours=48, seconds=-1), t + timedelta(hours=48)
        self.assertEqual(self.alm.recien_vendidos(dentro), {"recienVendidos": ["PRB0123"], "ventanaVendidoHoras": 48})
        self.assertEqual(self.alm.recien_vendidos(borde)["recienVendidos"], [])
        # Órbita lo recibe también cuando no hay ningún cambio que traer
        hasta = self.alm.ultimo_cambio()
        d = (await self.pedir("GET", f"/catalogo/cambios?desde={hasta}"))[1]
        self.assertEqual((d["unidades"], d["recienVendidos"]), ([], ["PRB0123"]))
        self.assertIs(self.alm.unidad("PRB0123")["decirVendido"], False)  # sigue mandando lo que el dueño deja decir

    async def test_quitar_y_devolver_conserva_la_fecha(self):
        await self.poner()
        _, u = await self.poner(estado="vendido")
        await self.pedir("DELETE", "/catalogo/PRB0123")
        quitado = (await self.pedir("GET", "/catalogo/papelera"))[1][0]["quitado"]
        self.assertEqual((await self.pedir("POST", "/catalogo/papelera/PRB0123", {"quitado": quitado}))[0], 200)
        self.assertEqual(self.alm.unidad("PRB0123")["vendidoEl"], u["vendidoEl"])

    async def test_los_vendidos_de_antes_toman_su_fecha_de_la_bitacora(self):
        await self.poner()
        await self.poner(estado="vendido")
        await self.poner("TST4567", estado="vendido")
        db = self.alm.db
        for placa, texto in db.execute("SELECT placa, datos FROM unidades").fetchall():  # como los guardaba la 1.20.0
            db.execute("UPDATE unidades SET datos=? WHERE placa=?", (json.dumps({k: v for k, v in json.loads(texto).items() if k != "vendidoEl"}), placa))
        db.execute("UPDATE eventos SET momento='2026-12-23T19:25:00.000Z' WHERE tipo='estado'")
        hasta, hechos = self.alm.ultimo_cambio(), db.execute("SELECT COUNT(*) FROM eventos").fetchone()
        db.commit()
        s.Almacen(Path(self.tmp.name)).db.close()  # como al encender el servidor con la versión nueva
        self.assertEqual(self.alm.unidad("PRB0123")["vendidoEl"], "2026-12-23T19:25:00.000Z")
        self.assertNotIn("vendidoEl", self.alm.unidad("TST4567"))  # la bitácora no sabe cuándo: queda sin fecha
        self.assertEqual([u["placa"] for u in self.alm.cambios_desde(hasta)["unidades"]], ["PRB0123"])
        self.assertEqual(db.execute("SELECT COUNT(*) FROM eventos").fetchone(), hechos)  # no es un hecho del negocio
        otra_vez = self.alm.ultimo_cambio()
        s.Almacen(Path(self.tmp.name)).db.close()
        self.assertEqual(self.alm.ultimo_cambio(), otra_vez)

    async def test_nada_de_esto_vence_el_catalogo_en_pdf(self):
        await self.poner()
        antes = s.lo_que_se_ve(self.alm.unidad("PRB0123"))
        await self.poner(visita="cita", pruebaManejo="si", soloContado="no", aire="mantenimiento", detalles=[{"tipo": "pintura", "texto": "Rayón en la puerta"}])
        self.assertEqual(s.lo_que_se_ve(self.alm.unidad("PRB0123")), antes)
        await self.poner(estado="vendido")
        self.assertEqual({k: v for k, v in s.lo_que_se_ve(self.alm.unidad("PRB0123")).items() if k != "estado"}, {k: v for k, v in antes.items() if k != "estado"})

    # ── Precio mínimo ──
    async def test_el_minimo_solo_lo_ve_el_administrador(self):
        clave = await self.vendedor()
        await self.poner()
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"tipo": "clave", "clave": clave})
        await ws.receive_json()
        hasta = self.alm.ultimo_cambio()
        self.assertEqual(await self.pedir("PUT", "/catalogo/minimos/PRB0123", {"precioMinimo": 4321}), (200, {"placa": "PRB0123", "precioMinimo": 4321}))
        await self.poner(precio=4900, clave=clave)
        self.assertNotIn("4321", json.dumps(await ws.receive_json(timeout=5)))
        for ruta in ("/catalogo", f"/catalogo/cambios?desde={hasta}"):
            self.assertEqual((await self.pedir("GET", ruta))[1]["minimos"], {"PRB0123": 4321}, ruta)
        for ruta in ("/catalogo", f"/catalogo/cambios?desde={hasta}", "/catalogo/cambios?desde=0", "/cambios?placa=PRB0123", "/cambios"):
            estado, d = await self.pedir("GET", ruta, clave=clave)
            self.assertEqual(estado, 200)
            self.assertNotIn("4321", json.dumps(d), ruta)
            self.assertNotIn("minimos", d, ruta)
        for metodo, ruta in (("PUT", "/catalogo/minimos/PRB0123"), ("GET", "/catalogo/ingresos"), ("GET", "/catalogo/datos/historia/PRB0123")):
            self.assertEqual((await self.pedir(metodo, ruta, {"precioMinimo": 1} if metodo == "PUT" else None, clave=clave))[0], 403, ruta)
        self.assertEqual((await self.pedir("GET", "/catalogo/ingresos"))[1]["minimos"], {"PRB0123": 4321})
        # Tampoco se cuela en el vehículo aunque alguien lo mande ahí
        await self.poner(precio=4900, precioMinimo=4321)
        self.assertNotIn("4321", json.dumps(self.alm.unidades()))

    async def test_el_minimo_se_valida_se_quita_y_deja_de_valer_si_el_precio_baja_mas(self):
        self.assertEqual((await self.pedir("PUT", "/catalogo/minimos/PRB0123", {"precioMinimo": 100}))[0], 404)
        await self.poner()
        for malo in (0, -1, 5001, "4000", True):
            self.assertEqual((await self.pedir("PUT", "/catalogo/minimos/PRB0123", {"precioMinimo": malo}))[0], 400, malo)
        await self.pedir("PUT", "/catalogo/minimos/PRB0123", {"precioMinimo": 5000})
        self.assertEqual(self.alm.minimos_vigentes(), {"PRB0123": 5000})
        await self.poner(precio=4500)
        self.assertEqual((self.alm.minimos_vigentes(), self.alm.minimos()), ({}, {"PRB0123": 5000}))
        await self.pedir("PUT", "/catalogo/minimos/PRB0123", {"precioMinimo": None})
        self.assertEqual(self.alm.minimos(), {})
        filas = self.alm.db.execute("SELECT antes, despues, usuario FROM eventos WHERE tipo='minimo' ORDER BY id").fetchall()
        self.assertEqual(filas, [(None, "5000", "Administrador"), ("5000", None, "Administrador")])

    # ── Detalles, visita, prueba de manejo y solo contado ──
    async def test_atencion_se_guarda_se_borra_y_una_app_anterior_no_la_pierde(self):
        datos_ = {"visita": "cita", "pruebaManejo": "no", "soloContado": "si", "aire": "mantenimiento", "detalles": [{"tipo": "golpe", "texto": "Parachoques trasero"}]}
        await self.poner(**datos_)
        _, u = await self.poner(precio=4800)  # app 0.53.1: no los manda
        self.assertEqual({k: u.get(k) for k in datos_}, datos_)
        edicion = u["edicion"]
        _, u = await self.poner(precio=4800, **{**datos_, "visita": "", "detalles": []})
        self.assertEqual(("visita" in u, "detalles" in u, u["pruebaManejo"], u["edicion"]), (False, False, "no", edicion + 1))
        _, u = await self.poner(precio=4800, visita="", detalles=[], pruebaManejo="no", soloContado="si", aire="mantenimiento")
        filas = self.alm.db.execute("SELECT antes, despues FROM eventos WHERE campo='detalles'").fetchall()
        self.assertEqual(filas, [("golpe: Parachoques trasero", None)])  # legible en la historia, no en JSON
        self.assertEqual(u["edicion"], edicion + 1)  # vacío y sin anotar es lo mismo: no es otro cambio

    async def test_atencion_rechaza_lo_que_no_es(self):
        bien = {"tipo": "motor", "texto": "Cambio de banda"}
        for malo in ({"visita": "mañana"}, {"pruebaManejo": True}, {"soloContado": "tal vez"}, {"aire": "si"}, {"aire": True}, {"detalles": "rayón"}, {"detalles": [{"tipo": "motor"}]},
                     {"detalles": [{**bien, "tipo": "x"}]}, {"detalles": [{**bien, "texto": "  "}]}, {"detalles": [{**bien, "texto": "x" * 201}]},
                     {"detalles": [{**bien, "otro": 1}]}, {"detalles": [bien] * 21}):
            self.assertEqual((await self.poner(**malo))[0], 400, malo)
        self.assertEqual((await self.poner(detalles=[bien] * 20))[0], 200)
        d = json.loads((Path(s.__file__).resolve().parent.parent / "src" / "contrato.json").read_text(encoding="utf-8"))["atencion"]
        self.assertEqual({k: tuple(d[k]) for k in s.ATENCION}, s.ATENCION)
        self.assertEqual((tuple(d["tiposDetalle"]), d["maximoDetalles"]), (s.TIPOS_DETALLE, s.MAX_DETALLES))

    async def test_historia_y_tablero_por_la_api(self):
        self.assertEqual((await self.pedir("GET", "/catalogo/datos/historia/PRB0123"))[0], 404)
        await self.poner()
        await self.poner(estado="vendido")
        h = (await self.pedir("GET", "/catalogo/datos/historia/PRB0123"))[1]
        self.assertEqual([(x["tipo"], x["despues"], x["quien"]) for x in h["hechos"]], [("estado", "vendido", "Administrador"), ("alta", "disponible", "Administrador")])
        k = (await self.pedir("GET", "/catalogo/datos/indicadores"))[1]
        self.assertEqual([t["regla"] for t in k["tablero"]], [r[0] for r in s.datos.REGLAS])
        self.assertEqual(len(s.datos._lecturas(self.alm.db)), 1)


class DatosDelNegocio(AioHTTPTestCase):
    """v0.46 (pedido de Órbita, autorizado por el dueño el 2026-12-21): la app del administrador sube los datos del negocio
    con que dibuja las fotos con precio y el PDF; /catalogo y /catalogo/cambios los muestran en «negocio». Un vendedor no
    puede cambiarlos y lo que falta va como null, sin inventarse."""

    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        app = s.crear_app(Path(self.tmp.name))
        self.clave = app[s.CLAVE_ACCESO]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def h(self, clave=None):
        return {"X-Clave": clave or self.clave, "Origin": "https://zeuspyec.github.io"}

    NEGOCIO = {"nombre": "Negocio de Prueba", "asesor": "Asesor Uno", "telefono": "098 765 4321", "ubicacion": "Sector de Prueba"}

    async def test_subir_aparece_en_catalogo_y_cambios_y_solo_si_cambia(self):
        cat = await (await self.client.get("/catalogo", headers=self.h())).json()
        self.assertNotIn("negocio", cat)  # si nadie lo subió, el campo no va
        hasta = cat["hasta"]
        self.assertEqual((await self.client.put("/catalogo/negocio", json=self.NEGOCIO)).status, 401)
        r = await self.client.put("/catalogo/negocio", json=self.NEGOCIO, headers=self.h())
        self.assertEqual(r.status, 200, await r.text())
        self.assertEqual(await r.json(), {"negocio": self.NEGOCIO, "cambio": True})
        cat = await (await self.client.get("/catalogo", headers=self.h())).json()
        self.assertEqual(cat["negocio"], self.NEGOCIO)
        self.assertGreater(cat["hasta"], hasta)  # el cambio sube el «hasta»: quien sincroniza se entera
        cambios = await (await self.client.get(f"/catalogo/cambios?desde={hasta}", headers=self.h())).json()
        self.assertEqual(cambios["negocio"], self.NEGOCIO)
        self.assertEqual(cambios["unidades"], [])
        # Lo mismo otra vez: no es un cambio (la app lo reenvía de vez en cuando)
        r = await self.client.put("/catalogo/negocio", json=self.NEGOCIO, headers=self.h())
        self.assertFalse((await r.json())["cambio"])
        self.assertEqual((await (await self.client.get("/catalogo", headers=self.h())).json())["hasta"], cat["hasta"])
        # Cambia el nombre del asesor en el perfil → aparece en /catalogo
        otro = {**self.NEGOCIO, "asesor": "Asesor  Dos "}
        r = await self.client.put("/catalogo/negocio", json=otro, headers=self.h())
        self.assertTrue((await r.json())["cambio"])
        self.assertEqual((await (await self.client.get("/catalogo", headers=self.h())).json())["negocio"]["asesor"], "Asesor Dos")
        # Queda en el historial de cambios del servidor
        self.assertEqual([c["detalle"]["asesor"] for c in self.app[s.CLAVE_APP].cambios() if c["tipo"] == "negocio"], ["Asesor Dos", "Asesor Uno"])

    async def test_lo_que_falta_va_null_y_lo_invalido_se_rechaza(self):
        r = await self.client.put("/catalogo/negocio", json={"nombre": "Negocio de Prueba", "asesor": "", "telefono": None}, headers=self.h())
        self.assertEqual(r.status, 200, await r.text())
        n = (await (await self.client.get("/catalogo", headers=self.h())).json())["negocio"]
        self.assertEqual(n, {"nombre": "Negocio de Prueba", "asesor": None, "telefono": None, "ubicacion": None})
        for malo in ({"nombre": "X"}, {"nombre": "a" * 81}, {"nombre": 5}, {"telefono": "12"}, {}, {"asesor": "   "}):
            self.assertEqual((await self.client.put("/catalogo/negocio", json=malo, headers=self.h())).status, 400, malo)
        self.assertEqual((await self.client.put("/catalogo/negocio", data="no es json", headers=self.h())).status, 400)
        # Caracteres de control fuera
        await self.client.put("/catalogo/negocio", json={"nombre": "Nego\u202ecio\x00 Real"}, headers=self.h())
        self.assertEqual((await (await self.client.get("/catalogo", headers=self.h())).json())["negocio"]["nombre"], "Negocio Real")

    async def test_un_vendedor_no_puede_cambiarlos_pero_si_leerlos(self):
        await self.client.put("/catalogo/negocio", json=self.NEGOCIO, headers=self.h())
        v = await (await self.client.post("/catalogo/vendedores", json={"nombre": "Juan Pérez"}, headers=self.h())).json()
        r = await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, "asesor": "Otro"}, headers=self.h(v["clave"]))
        self.assertEqual(r.status, 403)
        self.assertTrue((await r.json()).get("soloAdministrador"))
        cat = await (await self.client.get("/catalogo", headers=self.h(v["clave"]))).json()
        self.assertEqual(cat["negocio"], self.NEGOCIO)


class CatalogoSolo(AioHTTPTestCase):
    """v0.53 (FOT-40, pedido del dueño el 2026-12-24): el servidor rehace solo el catálogo, las fichas y las fotos con precio. Aquí, sus
    reglas y sus fallos, con un programa en lugar del navegador; con Chrome de verdad, pruebas/e2e/dibujante.cjs."""

    NEGOCIO = {"nombre": "Negocio de Prueba", "asesor": "Ana Prueba", "telefono": "098 765 4321", "ubicacion": "Sector de Prueba"}
    PDF = {"horario": "Todos los días", "ventajas": ["Garantía incluida"]}
    # Hace de página: toma su turno y cuenta su avance por HTTP, como src/catalogo/ParaOrbita.tsx
    PAGINA = """
import json, sys, time, urllib.request
url, modo = sys.argv[1].split('#turno='), sys.argv[2]
def pedir(ruta, cuerpo, clave=''):
    r = urllib.request.Request(url[0] + ruta, json.dumps(cuerpo).encode(), {'Content-Type': 'application/json', 'X-Clave': clave}, method='POST')
    return json.loads(urllib.request.urlopen(r, timeout=10).read())
if modo == 'se-cierra': sys.exit(7)
if modo == 'no-abre': time.sleep(60)
t = pedir('/catalogo/dibujante/turno', {'turno': url[1]})
contar = lambda **x: pedir('/catalogo/dibujante/avance', {'turno': url[1], 'hechos': 1, 'total': 2, **x}, t['clave'])
contar()
if modo == 'se-queda': time.sleep(60)
contar(hechos=2, fallos=['Alguna foto no cargó'] if modo == 'con-fallos' else [], fin=True)
time.sleep(60)
"""

    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.antes = {k: getattr(s.dib, k) for k in ("CALMA_S", "REVISAR_S", "ESPERAS_S", "SIN_AVANCE_S", "ARRANQUE_S", "orden")}
        self.memoria, self.grados = s.proc.memoria_disponible, s.proc.temperatura_bateria
        s.proc.memoria_disponible, s.proc.temperatura_bateria = (lambda: 3000 * s.dib.MB), (lambda: 30.0)
        s.dib.REVISAR_S = 3600  # la tarea de fondo mira una vez al encender y no vuelve a meterse en la prueba
        app = s.crear_app(Path(self.tmp.name) / "datos", navegador=Path(sys.executable))
        self.clave, self.alm, self.d = app[s.CLAVE_ACCESO], app[s.CLAVE_APP], app[s.CLAVE_DIBUJANTE]
        return app

    async def asyncSetUp(self):
        await super().asyncSetUp()
        # Se espera a esa única mirada (todavía sin datos del negocio): en GitHub tardó más que la prueba y se metía a mitad
        for _ in range(400):
            if self.d.estado == "sinDatos":
                break
            await asyncio.sleep(0.05)
        self.assertEqual(self.d.estado, "sinDatos")

    async def asyncTearDown(self):
        await super().asyncTearDown()
        for k, v in self.antes.items():
            setattr(s.dib, k, v)
        s.proc.memoria_disponible, s.proc.temperatura_bateria = self.memoria, self.grados
        self.tmp.cleanup()

    def h(self, clave=None):
        return {"X-Clave": self.clave if clave is None else clave}

    async def poner(self, placa="PRB0123", **cambios):
        antes = self.alm.unidad(placa) or {"placa": placa, "precio": 5000, "agregado": "2026-12-24"}
        self.assertEqual((await self.client.put(f"/catalogo/{placa}", json={**antes, **cambios}, headers=self.h())).status, 200)

    def visto(self):
        return self.alm.visto(s.version_app())

    async def test_que_se_ve_y_que_no(self):
        await self.poner(consulta={"consultado": "2026-12-23T15:00:00.000Z", "sri": {"encontrada": True, "rubros": [{"codigoRubro": 11, "valorRubro": 40}]}, "atm": {"encontrada": False}})
        await self.poner("PRB0777", estado="vendido")
        v = self.visto()
        # No se ve: el momento en que se guardó, el código que el SRI inventa en cada consulta, y lo que cambia en un vendido
        u = self.alm.unidad("PRB0123")
        u["consulta"]["sri"]["rubros"][0]["codigoRubro"] = 99
        await self.poner(consulta=u["consulta"], actualizado="2027-01-01T00:00:00.000Z")
        await self.poner("PRB0777", precio=1, decirVendido=True)
        self.assertEqual(self.visto(), v)
        # La fecha de consulta sí sale («Consultado el…»), pero puede esperar: va aparte
        u["consulta"]["consultado"] = "2026-12-24T15:00:00.000Z"
        await self.poner(consulta=u["consulta"])
        self.assertEqual((self.visto()[0], self.visto()[1] == v[1]), (v[0], False))
        # Se ve: precio, estado, color, modelo, lo que debe, los datos del negocio y la app que dibuja
        vistos = {v[0]}
        u["consulta"]["sri"]["rubros"][0]["valorRubro"] = 55
        for cambio in ({"precio": 4900}, {"color": "Azul"}, {"manual": {"modelo": "Aveo"}}, {"estado": "reservado"}, {"consulta": u["consulta"]}):
            await self.poner(**cambio)
            vistos.add(self.visto()[0])
        await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, **self.PDF}, headers=self.h())
        vistos |= {self.visto()[0], self.alm.visto("otra versión de la app")[0]}
        self.assertEqual(len(vistos), 8)

    async def test_su_clave_es_de_vendedor_y_quitarla_lo_apaga(self):
        clave = self.d.clave(self.alm)
        self.assertNotEqual(clave, self.clave)
        self.assertEqual((self.alm.vendedor_por_clave(clave)["nombre"], self.d.clave(self.alm)), ("PC catálogo", clave))  # la misma siempre
        self.assertEqual((await self.client.get("/catalogo/datos/indicadores", headers=self.h(clave))).status, 403)
        if os.name != "nt":
            self.assertEqual(self.d.guardada.stat().st_mode & 0o777, 0o600)
        self.assertNotIn(clave.encode(), (Path(self.tmp.name) / "datos" / "autopublicador.db").read_bytes())  # ni en la base ni en sus copias
        lista = await (await self.client.get("/catalogo/vendedores", headers=self.h())).json()
        self.assertTrue(lista[0]["delServidor"])
        await self.client.delete(f"/catalogo/vendedores/{lista[0]['id']}", headers=self.h())
        self.assertIsNone(self.d.clave(self.alm))
        self.assertEqual(s.por_que_no_ahora(self.app, self.visto(), 9999, 9999)[0], "apagado")
        # Solo el administrador lo vuelve a encender, y con otra clave
        otro = (await (await self.client.post("/catalogo/vendedores", json={"nombre": "Juan Pérez"}, headers=self.h())).json())["clave"]
        self.assertEqual((await self.client.post("/catalogo/dibujante/encender", headers=self.h(otro))).status, 403)
        self.assertIsNone(self.d.clave(self.alm))
        self.assertTrue((await (await self.client.post("/catalogo/dibujante/encender", headers=self.h())).json())["servidor"]["solo"])
        nueva = self.d.clave(self.alm)
        self.assertTrue(nueva and nueva != clave)
        # Si se pierde el archivo, la que quedó sin dueño se revoca y se hace otra: nunca dos activas
        self.d.guardada.unlink()
        self.assertNotIn(self.d.clave(self.alm), (nueva, None))
        self.assertEqual(sum(v["nombre"] == "PC catálogo" and not v["revocado"] for v in self.alm.vendedores()), 1)

    async def test_el_turno_se_usa_una_vez_y_nunca_por_internet(self):
        pedir = lambda codigo, **cab: self.client.post("/catalogo/dibujante/turno", json={"turno": codigo}, headers=cab)  # noqa: E731
        self.assertEqual((await pedir("x")).status, 403)  # nadie abrió nada
        t = self.d.turno = s.dib.Turno("v-clave")
        self.assertEqual([(await pedir(x)).status for x in ("", "x", t.codigo[:-1])], [403, 403, 403])
        self.assertEqual((await pedir(t.codigo, **{"Cf-Ray": "1"})).status, 403)
        avance = {"turno": t.codigo, "hechos": 1, "total": 3}
        self.assertEqual((await self.client.post("/catalogo/dibujante/avance", json=avance, headers=self.h())).status, 409)  # antes de tomarlo
        r = await pedir(t.codigo)
        self.assertEqual((r.status, (await r.json())["clave"], r.headers["Cache-Control"]), (200, "v-clave", "no-store"))
        self.assertEqual((await pedir(t.codigo)).status, 403)
        self.assertEqual((await self.client.post("/catalogo/dibujante/avance", json=avance)).status, 401)  # pide la clave
        self.assertEqual((await self.client.post("/catalogo/dibujante/avance", json={**avance, "hechos": "no"}, headers=self.h())).status, 400)
        self.assertEqual((await self.client.post("/catalogo/dibujante/avance", json=avance, headers=self.h())).status, 200)
        self.assertEqual((t.hechos, t.total, t.terminado.is_set()), (1, 3, False))
        self.d.turno = None

    async def test_cuando_toca_y_cuando_espera(self):
        await self.poner()
        por_que = lambda quieto=9999, pendiente=9999: (s.por_que_no_ahora(self.app, self.visto(), quieto, pendiente) or ("ahora",))[0]  # noqa: E731
        self.assertEqual((por_que(), self.d.estado, self.d.solo), ("sinDatos", "sinDatos", False))  # lo vio la tarea al encender: que lo haga la app
        await self.client.put("/catalogo/negocio", json=self.NEGOCIO, headers=self.h())  # una app anterior no manda lo del PDF
        self.assertEqual(por_que(), "sinDatos")
        await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, **self.PDF}, headers=self.h())
        self.d.pasa("pendiente", "")
        self.assertEqual((por_que(quieto=1, pendiente=1), por_que(quieto=1, pendiente=s.dib.CALMA_MAXIMA_S + 1), por_que()), ("pendiente", "ahora", "ahora"))
        # Poca memoria, calor o fotos preparándose: espera; si no se puede en horas, lo dice y la app toma el relevo
        s.proc.memoria_disponible = lambda: 900 * s.dib.MB
        self.assertEqual((por_que(pendiente=600), por_que()), ("esperando", "fallido"))
        s.proc.memoria_disponible = lambda: None  # donde no se sabe (la PC) no frena
        s.proc.temperatura_bateria = lambda: 45.0
        self.assertEqual(por_que(pendiente=600), "esperando")
        s.proc.temperatura_bateria = lambda: 30.0
        self.alm.trabajando = True
        self.assertEqual((por_que(pendiente=600), por_que(pendiente=s.ESPERA_FOTOS_S + 1)), ("esperando", "ahora"))
        self.alm.trabajando = False
        # Y al revés, de uno en uno: mientras dibuja no se prepara otra foto
        self.assertIsNone(s.rehaciendo(self.app))
        self.d.turno = s.dib.Turno("v-clave")
        self.assertIn("rehaciendo el catálogo", s.rehaciendo(self.app))
        self.d.turno = None
        # Tras un fallo espera cada vez más; al tercero deja de encargarse hasta que le salga bien
        for n, estado in ((1, "reintentando"), (2, "reintentando"), (3, "fallido")):
            self.d.fallo("dejó de avanzar")
            self.assertEqual((por_que(), self.d.solo), (estado, n < 3))
        self.d.proximo = 0
        self.assertEqual((por_que(), self.d.solo), ("ahora", False))
        self.d.bien()
        # Hecho: al día. Si solo cambian fechas de consulta, espera a que la actualización diaria pase por todos
        self.alm.guardar_dibujado(self.visto(), 40)
        self.assertEqual(por_que(), "alDia")
        await self.poner(consulta={"consultado": "2026-12-24T15:00:00.000Z", "sri": {"encontrada": False}, "atm": {"encontrada": False}})
        self.alm.guardar_dibujado(self.visto(), 40)
        await self.poner(consulta={"consultado": "2026-12-25T15:00:00.000Z", "sri": {"encontrada": False}, "atm": {"encontrada": False}})
        self.assertEqual((por_que(quieto=600, pendiente=600), por_que(quieto=s.CALMA_FECHAS_S + 1)), ("alDia", "ahora"))

    async def test_quitarle_el_acceso_a_mitad_de_un_dibujo_lo_cierra_ya(self):
        await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, **self.PDF}, headers=self.h())
        import asyncio
        vuelta = asyncio.ensure_future(self.una_vuelta("se-queda"))
        while not (self.d.turno and self.d.turno.entregado):
            await asyncio.sleep(0.05)
        ident = json.loads(self.d.guardada.read_text(encoding="utf-8"))["id"]
        await self.client.delete(f"/catalogo/vendedores/{ident}", headers=self.h())
        self.assertEqual(await asyncio.wait_for(vuelta, 10), "se le quitó el acceso")
        self.assertEqual(s.por_que_no_ahora(self.app, self.visto(), 9999, 9999)[0], "apagado")

    async def una_vuelta(self, modo):
        # El Python de verdad: el del entorno, en Windows, es un lanzador que deja a su hijo abierto cuando se lo cierra
        s.dib.orden = lambda nav, perfil, url: [getattr(sys, "_base_executable", sys.executable), "-c", self.PAGINA, url, modo]
        self.d.direccion = str(self.server.make_url("")).rstrip("/")
        procesos = []
        crear = s.dib.asyncio.create_subprocess_exec

        async def anotar(*a, **k):
            procesos.append(await crear(*a, **k))
            return procesos[-1]
        s.dib.asyncio.create_subprocess_exec = anotar
        try:
            await s.una_vuelta(self.app, self.visto())
        finally:
            s.dib.asyncio.create_subprocess_exec = crear
        self.assertIsNotNone(procesos[0].returncode, "el navegador quedó abierto")
        self.assertIsNone(self.d.turno)
        return self.d.motivo

    async def test_una_vuelta_que_termina_bien(self):
        await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, **self.PDF}, headers=self.h())
        visto = self.visto()
        self.d.fallo("algo de antes")
        self.assertEqual((await self.una_vuelta("bien"), self.d.fallos), ("", 0))
        self.assertEqual(self.alm.dibujado()["visto"], list(visto))
        self.assertEqual(s.por_que_no_ahora(self.app, self.visto(), 0, 0)[0], "alDia")

    async def test_cada_forma_de_fallar_se_dice_y_cierra_el_navegador(self):
        await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, **self.PDF}, headers=self.h())
        self.assertIn("se cerró solo (código 7)", await self.una_vuelta("se-cierra"))
        self.assertEqual(await self.una_vuelta("con-fallos"), "Alguna foto no cargó")
        # El reloj corto empieza con la primera pieza contada: arrancar el programa puede tardar con la PC ocupada (2026-12-25, más de 6 s)
        s.dib.SIN_AVANCE_S = 60
        vuelta = asyncio.ensure_future(self.una_vuelta("se-queda"))
        while not vuelta.done() and not (self.d.turno and self.d.turno.hechos):
            await asyncio.sleep(0.05)
        s.dib.SIN_AVANCE_S = 1
        self.assertIn("dejó de avanzar (1 de 2)", await vuelta)
        s.dib.SIN_AVANCE_S, s.dib.ARRANQUE_S = 60, 1
        self.assertIn("no llegó a abrirse", await self.una_vuelta("no-abre"))
        s.dib.ARRANQUE_S, s.proc.memoria_disponible = 60, lambda: 100 * s.dib.MB
        self.assertIn("sin memoria", await self.una_vuelta("se-queda"))
        self.assertEqual((self.d.fallos, self.alm.dibujado()), (5, {}))
        self.d.navegador = Path("no-existe")
        s.dib.orden = lambda nav, perfil, url: [str(nav)]
        await s.una_vuelta(self.app, self.visto())
        self.assertEqual(self.d.fallos, 6)

    async def test_no_se_da_por_hecho_lo_que_no_quedo(self):
        """La página dice que terminó, pero lo que cuenta es lo que hay guardado: así un rechazo callado no se repite sin que nadie lo sepa."""
        await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, **self.PDF}, headers=self.h())
        await self.poner()
        self.assertEqual(await self.una_vuelta("bien"), "falta el catálogo general, 1 ficha")
        self.assertEqual(self.alm.dibujado(), {})

    async def test_datos_del_negocio_para_el_pdf(self):
        r = await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, **self.PDF}, headers=self.h())
        self.assertEqual((r.status, (await r.json())["cambio"]), (200, True))
        cat = await (await self.client.get("/catalogo", headers=self.h())).json()
        self.assertEqual(cat["negocio"], self.NEGOCIO)  # Órbita recibe lo de siempre
        # Una app anterior manda solo lo suyo: el horario y las ventajas se conservan
        r = await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, "asesor": "Otra Persona"}, headers=self.h())
        self.assertEqual((await r.json())["cambio"], True)
        self.assertEqual((self.alm.negocio()["horario"], self.alm.negocio()["ventajas"]), (self.PDF["horario"], self.PDF["ventajas"]))
        # Escritas libres: una larga o vacía no deja sin actualizar el nombre ni el teléfono
        r = await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, "horario": None, "ventajas": ["x" * 400, ""]}, headers=self.h())
        self.assertEqual((r.status, self.alm.negocio()["horario"], len(self.alm.negocio()["ventajas"])), (200, "", 2))
        for malo in ({"horario": 7}, {"horario": "x" * 1001}, {"ventajas": "una"}, {"ventajas": ["x"] * 101}, {"ventajas": [1]}, {"ventajas": None}):
            self.assertEqual((await self.client.put("/catalogo/negocio", json={**self.NEGOCIO, **malo}, headers=self.h())).status, 400, malo)

    async def test_sin_navegador_no_se_ofrece(self):
        self.assertIn("servidor", await (await self.client.get("/catalogo/pdfs", headers=self.h())).json())
        self.app._state[s.CLAVE_DIBUJANTE] = None
        for ruta in ("/catalogo/pdfs", "/catalogo/tarjetas"):
            self.assertNotIn("servidor", await (await self.client.get(ruta, headers=self.h())).json())
        self.assertEqual((await self.client.post("/catalogo/dibujante/encender", headers=self.h())).status, 409)
        self.app._state[s.CLAVE_DIBUJANTE] = self.d

    def test_que_navegador_usa(self):
        antes = os.environ.pop("AP_NAVEGADOR", None)
        try:
            base = Path(self.tmp.name) if hasattr(self, "tmp") else Path(tempfile.gettempdir())
            self.assertIsNone(s.dib.buscar_navegador(base))
            (base / "navegador").mkdir(exist_ok=True)
            (base / "navegador" / "headless_shell").write_bytes(b"x")
            self.assertEqual(s.dib.buscar_navegador(base), base / "navegador" / "headless_shell")
            for valor, esperado in (("", None), ("/no/existe", None), (sys.executable, Path(sys.executable))):
                os.environ["AP_NAVEGADOR"] = valor
                self.assertEqual(s.dib.buscar_navegador(base), esperado)
        finally:
            os.environ.pop("AP_NAVEGADOR", None)
            if antes is not None:
                os.environ["AP_NAVEGADOR"] = antes
