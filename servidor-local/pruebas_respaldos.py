"""Pruebas de los puntos de restauración (respaldos incrementales con deduplicación), contra el servidor REAL:
se crean datos por su API, se respalda, se pierde un vehículo y se restaura, comparando el contenido byte a byte.

  .venv\\Scripts\\python pruebas_respaldos.py
"""
import asyncio
import hashlib
import json
import os
import sqlite3
import tarfile
import tempfile
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

from aiohttp.test_utils import AioHTTPTestCase

import respaldos as rp
import servidor as s

JPEG = bytes.fromhex("ffd8ffe000104a46494600010100000100010000ffc0001108000a001403012200021101031101ffd9")  # 20×10
sha = lambda b: hashlib.sha256(b).hexdigest()  # noqa: E731


class Respaldos(AioHTTPTestCase):
    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        raiz = Path(self.tmp.name)
        self.datos = raiz / "datos"
        app = s.crear_app(self.datos)
        self.clave = app[s.CLAVE_ACCESO]
        self.r = rp.Rutas(datos=self.datos, base=raiz, respaldos=raiz / "respaldos")
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def h(self, **extra):
        return {"X-Clave": self.clave, "X-Dispositivo": "telefono-de-prueba-1", **extra}

    async def sembrar(self):
        """2 vehículos y 3 fotos (dos de PRB0123, una de TST4567), por la API como lo hace la app."""
        for placa, precio in (("PRB0123", 5000), ("TST4567", 4200)):
            u = {"placa": placa, "precio": precio, "agregado": "2026-11-29T00:00:00Z", "version": "", "kilometraje": "150000", "color": "Azul",
                 "transmision": "", "combustible": "", "destacados": "", "deudas": "aparte", "negociable": True, "estado": "disponible",
                 "precioAnterior": precio + 300}
            self.assertEqual((await self.client.put(f"/catalogo/{placa}", json=u, headers=self.h())).status, 200)
        self.fotos = {"PRB0123": [JPEG, JPEG + b"\x01"], "TST4567": [JPEG + b"\x02"]}
        for placa, lista in self.fotos.items():
            for b in lista:
                self.assertEqual((await self.client.post(f"/fotos/{placa}", data=b, headers=self.h())).status, 201)

    def objetos(self):
        return sorted(p for p in self.r.objetos.glob("*/*") if not p.name.endswith(".parcial"))

    async def test_deduplica_y_verifica(self):
        await self.sembrar()
        p1 = rp.crear(self.r)
        self.assertEqual((p1["unidades"], p1["fotos"]), (2, 3))
        n1 = len(self.objetos())
        p2 = rp.crear(self.r)  # nada cambió: no se guarda ninguna foto otra vez
        self.assertLessEqual(p2["objetosNuevos"], 1)  # a lo sumo la base, si SQLite reescribió algo
        self.assertLessEqual(len(self.objetos()), n1 + 1)
        self.assertEqual(sum(1 for p in self.objetos() if not p.name.endswith(".gz")), 3)  # 3 fotos, una vez cada una
        self.assertNotEqual(p1["id"], p2["id"])
        self.assertTrue(rp.verificar(self.r, p2["id"])["ok"])
        # Una foto respaldada que se daña en el disco se detecta (y no se restauraría en silencio)
        foto = next(p for p in self.objetos() if not p.name.endswith(".gz"))
        foto.write_bytes(b"danada")
        v = rp.verificar(self.r, p2["id"])
        self.assertFalse(v["ok"])
        self.assertTrue(any("contenido distinto" in x for x in v["problemas"]))
        with self.assertRaises(rp.ErrorRespaldo):
            rp.extraer(self.r, p2["id"], Path(self.tmp.name) / "salida")

    async def test_extraer_es_identico(self):
        await self.sembrar()
        p = rp.crear(self.r)
        destino = Path(self.tmp.name) / "restaurado"
        rp.extraer(self.r, p["id"], destino)
        originales = {f.relative_to(self.datos).as_posix(): sha(f.read_bytes()) for f in (self.datos / "fotos").glob("*/*.jpg")}
        copias = {f.relative_to(destino).as_posix(): sha(f.read_bytes()) for f in (destino / "fotos").glob("*/*.jpg")}
        self.assertEqual(originales, copias)
        self.assertEqual((destino / "clave.txt").read_text().strip(), self.clave)
        consulta = "SELECT placa, datos FROM unidades ORDER BY placa"
        a, b = sqlite3.connect(self.datos / "autopublicador.db"), sqlite3.connect(destino / "autopublicador.db")
        try:
            self.assertEqual(a.execute(consulta).fetchall(), b.execute(consulta).fetchall())
            self.assertEqual(b.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        finally:
            a.close()
            b.close()
        with self.assertRaises(rp.ErrorRespaldo):  # nunca sobre una carpeta con cosas
            rp.extraer(self.r, p["id"], destino)

    async def test_restaurar_un_vehiculo_perdido(self):
        """Prueba real de restauración: se borra un vehículo con sus fotos y vuelve igual desde el punto."""
        await self.sembrar()
        antes = await (await self.client.get("/catalogo", headers=self.h())).json()
        p = rp.crear(self.r)
        self.assertEqual((await self.client.delete("/catalogo/PRB0123", headers=self.h())).status, 200)
        cat = await (await self.client.get("/catalogo", headers=self.h())).json()
        self.assertNotIn("PRB0123", [u["placa"] for u in cat["unidades"]])
        url = str(self.server.make_url("")).rstrip("/")
        inf = await asyncio.to_thread(rp.restaurar_vehiculo, self.r, p["id"], "prb0123", url, self.clave)
        self.assertEqual(inf["fotos"], {"restauradas": 2, "yaEstaban": 0, "parecidas": 0, "fallidas": 0, "ordenadas": True})
        despues = await (await self.client.get("/catalogo", headers=self.h())).json()
        # Mismo orden que en el punto (la primera es la foto principal del PDF y de Marketplace)
        self.assertEqual([f["sha256"] for f in despues["fotos"]["PRB0123"]], [f["sha256"] for f in antes["fotos"]["PRB0123"]])
        u_antes = next(u for u in antes["unidades"] if u["placa"] == "PRB0123")
        u_despues = next(u for u in despues["unidades"] if u["placa"] == "PRB0123")
        self.assertEqual({k: u_antes[k] for k in ("precio", "precioAnterior", "kilometraje", "color")},
                         {k: u_despues[k] for k in ("precio", "precioAnterior", "kilometraje", "color")})
        self.assertEqual(sorted(f["sha256"] for f in despues["fotos"]["PRB0123"]), sorted(sha(b) for b in self.fotos["PRB0123"]))
        self.assertIn(inf["puntoPrevio"], [x["id"] for x in rp.listar(self.r)])  # se puede deshacer
        cambios = await (await self.client.get("/cambios?placa=PRB0123", headers=self.h())).json()
        self.assertTrue(any(c["origen"] == rp.DISPOSITIVO for c in cambios))
        otra = await asyncio.to_thread(rp.restaurar_vehiculo, self.r, p["id"], "PRB0123", url, self.clave)  # repetir no duplica
        self.assertEqual((otra["fotos"]["restauradas"], otra["fotos"]["yaEstaban"]), (0, 2))
        self.assertEqual(len((await (await self.client.get("/fotos/PRB0123", headers=self.h())).json())), 2)
        with self.assertRaises(rp.ErrorRespaldo):
            await asyncio.to_thread(rp.restaurar_vehiculo, self.r, p["id"], "XYZ9999", url, self.clave)
        with self.assertRaises(rp.ErrorRespaldo):  # con una clave equivocada no toca nada
            await asyncio.to_thread(rp.restaurar_vehiculo, self.r, p["id"], "PRB0123", url, "otra-clave")
        self.assertEqual([v["placa"] for v in rp.contenido(self.r, p["id"])], ["PRB0123", "TST4567"])

    async def test_restaurar_vehiculo_recupera_la_foto_principal_y_el_orden(self):
        """Se quitó la foto principal y se agregó otra: al restaurar, vuelve la principal PRIMERO (no al final)."""
        await self.sembrar()
        en_punto = [f["sha256"] for f in (await (await self.client.get("/fotos/PRB0123", headers=self.h())).json())]
        p = rp.crear(self.r)
        principal = (await (await self.client.get("/fotos/PRB0123", headers=self.h())).json())[0]
        await self.client.delete(f"/fotos/PRB0123/{principal['id']}", headers=self.h())
        nueva = await (await self.client.post("/fotos/PRB0123", data=self.fotos["TST4567"][0], headers=self.h())).json()
        url = str(self.server.make_url("")).rstrip("/")
        inf = await asyncio.to_thread(rp.restaurar_vehiculo, self.r, p["id"], "PRB0123", url, self.clave)
        self.assertTrue(inf["fotos"]["ordenadas"])
        ahora = [f["sha256"] for f in (await (await self.client.get("/fotos/PRB0123", headers=self.h())).json())]
        self.assertEqual(ahora, en_punto + [nueva["sha256"]])  # como en el punto; lo agregado después, al final

    async def test_podar_libera_lo_que_nadie_usa(self):
        await self.sembrar()
        viejo = rp.crear(self.r, ahora=datetime(2025, 1, 1, 3, 0))
        self.assertEqual((await self.client.delete("/catalogo/TST4567", headers=self.h())).status, 200)
        nuevo = rp.crear(self.r)
        with mock.patch.dict(os.environ, {"AP_RET_SEMANAS": "0", "AP_RET_MESES": "0"}):
            poda = rp.podar(self.r)
        self.assertEqual(poda["puntosBorrados"], [viejo["id"]])
        self.assertGreaterEqual(poda["objetosBorrados"], 1)  # la foto de TST4567 ya no la usa ningún punto
        self.assertEqual(sum(1 for p in self.objetos() if not p.name.endswith(".gz")), 2)
        self.assertTrue(rp.verificar(self.r, nuevo["id"])["ok"])
        m = rp.metricas(self.r)
        self.assertEqual(m["puntos"], 1)
        self.assertGreater(m["ocupado"], 0)

    async def test_manifiesto_alterado_no_se_usa(self):
        await self.sembrar()
        p = rp.crear(self.r)
        ruta = self.r.puntos / f"{p['id']}.json"
        m = json.loads(ruta.read_text(encoding="utf-8"))
        m["archivos"][0]["ruta"] = "../../fuera.txt"
        ruta.write_text(json.dumps(m), encoding="utf-8")
        with self.assertRaises(rp.ErrorRespaldo):  # la suma de control ya no coincide
            rp.leer_punto(self.r, p["id"])
        m["control"] = rp.suma_control(m)
        ruta.write_text(json.dumps(m), encoding="utf-8")
        with self.assertRaises(rp.ErrorRespaldo):  # aun recalculada: esa ruta no se acepta
            rp.leer_punto(self.r, p["id"])
        self.assertEqual(rp.listar(self.r), [])
        with self.assertRaises(rp.ErrorRespaldo):
            rp.leer_punto(self.r, "../otro")

    async def test_un_respaldo_a_la_vez(self):
        await self.sembrar()
        self.r.preparar()
        self.r.cerrojo.write_text("123")
        with self.assertRaises(rp.ErrorRespaldo):
            rp.crear(self.r)
        viejo = time.time() - 7200  # quedó de un corte de luz: se libera solo
        os.utime(self.r.cerrojo, (viejo, viejo))
        self.assertEqual(rp.crear(self.r)["fotos"], 3)
        self.assertFalse(self.r.cerrojo.exists())

    async def test_extraer_sin_clave_conserva_la_actual(self):
        """Restaurar un punto viejo no revierte una clave del negocio cambiada después: la clave queda fuera."""
        await self.sembrar()
        p = rp.crear(self.r)
        sin = Path(self.tmp.name) / "sin-clave"
        x = rp.extraer(self.r, p["id"], sin, con_clave=False)
        self.assertFalse((sin / "clave.txt").exists())
        self.assertFalse(x["conClave"])
        self.assertTrue((sin / "autopublicador.db").exists())
        con = Path(self.tmp.name) / "con-clave"  # «con» a secas es un nombre reservado de Windows
        self.assertTrue(rp.extraer(self.r, p["id"], con)["conClave"])
        self.assertEqual((con / "clave.txt").read_text().strip(), self.clave)

    async def test_ensayo_de_restauracion_real(self):
        """El punto se restaura de verdad en un servidor aparte (otro puerto, carpeta temporal) sin tocar el actual."""
        await self.sembrar()
        p = rp.crear(self.r)
        e = await asyncio.to_thread(rp.ensayo, self.r)
        self.assertTrue(e["ok"], e["problemas"])
        self.assertEqual((e["id"], e["unidades"], e["fotos"], e["fotosVerificadas"]), (p["id"], 2, 3, 3))
        self.assertEqual(rp.ultimo_ensayo(self.r)["id"], p["id"])          # el panel y «revisar» lo leen
        self.assertEqual(list(self.r.raiz.glob("ensayo-*")), [])           # no deja la carpeta temporal
        cat = await (await self.client.get("/catalogo", headers=self.h())).json()
        self.assertEqual(len(cat["unidades"]), 2)                          # producción intacta
        self.assertEqual(rp.metricas(self.r)["ultimoEnsayo"]["ok"], True)

    async def test_ensayo_detecta_un_objeto_danado(self):
        await self.sembrar()
        p = rp.crear(self.r)
        m = rp.leer_punto(self.r, p["id"])
        foto = next(a for a in m["archivos"] if a["ruta"].startswith("fotos/"))
        self.r.objeto(foto["sha256"], False).write_bytes(b"danada")
        e = await asyncio.to_thread(rp.ensayo, self.r, p["id"])
        self.assertFalse(e["ok"])
        self.assertTrue(e["problemas"])
        self.assertEqual(list(self.r.raiz.glob("ensayo-*")), [])

    async def test_la_poda_no_borra_si_el_ultimo_punto_esta_danado(self):
        """Nunca se borra un punto viejo si el más reciente no se podría restaurar (podría ser la única copia buena)."""
        await self.sembrar()
        ahora = datetime.now()
        viejo = rp.crear(self.r, ahora=ahora - timedelta(days=100))
        nuevo = rp.crear(self.r, ahora=ahora)
        m = rp.leer_punto(self.r, nuevo["id"])
        foto = next(a for a in m["archivos"] if a["ruta"].startswith("fotos/"))
        self.r.objeto(foto["sha256"], False).write_bytes(b"danada")
        with mock.patch.dict(os.environ, {"AP_RET_DIAS": "7", "AP_RET_SEMANAS": "0", "AP_RET_MESES": "0"}):
            self.assertEqual(rp.metricas(self.r, ahora)["vencidos"], 1)
            x = rp.podar(self.r, ahora)
        self.assertEqual(x["puntosBorrados"], [])
        self.assertIn("no está íntegro", x["aviso"])
        self.assertTrue((self.r.puntos / f"{viejo['id']}.json").exists())

    async def test_copia_visible_en_el_telefono(self):
        """La copia que la persona ve en el administrador de archivos: fotos por vehículo en el orden del catálogo, copias
        completas restaurables y lista; lo quitado del catálogo pasa a «quitados» (nunca se borra solo)."""
        await self.sembrar()
        destino = Path(self.tmp.name) / "visible"
        resp = Path(self.tmp.name) / "respaldos"
        resp.mkdir(exist_ok=True)
        # Copias completas como las del comando diario: base, clave, fotos y config (con las contraseñas del panel)
        fuente = Path(self.tmp.name) / "fuente"
        (fuente / "config").mkdir(parents=True)
        (fuente / "fotos" / "PRB0123").mkdir(parents=True)
        (fuente / "autopublicador.db").write_bytes(b"base")
        (fuente / "clave.txt").write_text("clave-secreta")
        (fuente / "config" / "usuarios.json").write_text('{"admin": "hash"}')
        (fuente / "config" / "ajustes.conf").write_text("PUBLICO=1\n")
        (fuente / "fotos" / "PRB0123" / "a.jpg").write_bytes(b"jpg")
        for dia in ("26", "27", "28", "29"):
            with tarfile.open(resp / f"autopublicador-2026-11-{dia}_030000.tar.gz", "w:gz") as t:
                t.add(fuente, arcname=".")
        (resp / "autopublicador-2026-11-25_030000.tar.gz").write_bytes(b"no es una copia")  # más vieja: no se copia
        x = rp.copia_visible(self.r, destino)
        self.assertEqual((x["vehiculos"], x["fotos"], x["copiadas"]), (2, 3, 3))
        with tarfile.open(destino / "respaldos" / "autopublicador-2026-11-29_030000.tar.gz") as t:
            nombres = {n.removeprefix("./") for n in t.getnames()}
        self.assertIn("autopublicador.db", nombres)
        self.assertIn("fotos/PRB0123/a.jpg", nombres)
        self.assertIn("config/ajustes.conf", nombres)
        self.assertFalse(nombres & {"clave.txt", "config/usuarios.json"}, "la carpeta compartida no lleva secretos")
        self.assertEqual(x["respaldosConProblemas"], [])
        carpetas = sorted(d.name.split(" ")[0] for d in (destino / "fotos").iterdir() if d.name != "quitados")
        self.assertEqual(carpetas, ["PRB0123", "TST4567"])
        prb = next((destino / "fotos").glob("PRB0123*"))
        self.assertEqual([f.name[:3] for f in sorted(prb.glob("*.jpg"))], ["01-", "02-"])
        self.assertEqual(sorted(a.name for a in (destino / "respaldos").glob("*.tar.gz")),
                         [f"autopublicador-2026-11-{d}_030000.tar.gz" for d in ("27", "28", "29")])
        self.assertEqual((destino / "vehiculos.csv").read_text(encoding="utf-8-sig").count("\n"), 3)
        self.assertTrue((destino / "LEEME.txt").exists())
        # Otro orden en el catálogo: se renombran, no se copian de nuevo
        ids = [f["id"] for f in await (await self.client.get("/fotos/PRB0123", headers=self.h())).json()]
        await self.client.put("/fotos/PRB0123/orden", json={"ids": list(reversed(ids))}, headers=self.h())
        x = rp.copia_visible(self.r, destino)
        self.assertEqual((x["copiadas"], x["renombradas"] >= 2), (0, True))
        self.assertTrue(sorted(prb.glob("*.jpg"))[0].name.endswith(f"{ids[1][:8]}.jpg"))
        # Vehículo quitado del catálogo: su carpeta pasa a «quitados» con sus fotos
        await self.client.delete("/catalogo/TST4567", headers=self.h())
        rp.copia_visible(self.r, destino)
        self.assertFalse(any(d.name.startswith("TST4567") for d in (destino / "fotos").iterdir()))
        self.assertEqual(len(list((destino / "fotos" / "quitados").glob("TST4567*/*.jpg"))), 1)

    async def test_metricas_con_tamanos_reales(self):
        await self.sembrar()
        rp.crear(self.r)
        x = rp.metricas(self.r)
        self.assertEqual(x["fotosOriginales"]["cantidad"], 3)
        self.assertEqual(x["fotosOriginales"]["bytes"], sum(len(b) for lista in self.fotos.values() for b in lista))
        self.assertGreater(x["baseDatos"], 0)
        self.assertGreater(x["crecimientoDiario"], 0)
        self.assertIsNone(x["ultimoEnsayo"])


class Retencion(unittest.TestCase):
    def test_7_dias_4_semanas_6_meses(self):
        ahora = datetime(2026, 11, 30, 20, 0)  # lunes
        puntos, d = [], datetime(2025, 10, 1)
        while d.date() <= ahora.date():
            for hh in (3, 13, 20):
                f = d.replace(hour=hh)
                puntos.append({"id": f.strftime("%Y-%m-%d_%H%M%S"), "fecha": f.isoformat()})
            d += timedelta(days=1)
        q = rp.a_conservar(puntos, ahora)
        semana = {p["id"] for p in puntos if datetime.fromisoformat(p["fecha"]) >= ahora - timedelta(days=7)}
        self.assertTrue(semana <= q)
        self.assertEqual(len(semana), 22)
        semanales = {"2026-11-22_200000", "2026-11-15_200000"}  # (la del 29 ya está en los 7 días)
        mensuales = {"2026-10-31_200000", "2026-09-30_200000", "2026-08-31_200000", "2026-07-31_200000", "2026-06-30_200000"}
        self.assertEqual(q - semana, semanales | mensuales)
        self.assertNotIn("2026-05-31_200000", q)
        self.assertEqual(rp.a_conservar(puntos[:1], ahora), {puntos[0]["id"]})  # el último nunca se borra
        self.assertEqual(rp.a_conservar([], ahora), set())


if __name__ == "__main__":
    unittest.main(verbosity=1)
