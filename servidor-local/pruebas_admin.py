"""Pruebas del panel de administración (admin.py).   python -m unittest pruebas_admin

Las acciones usan un comando SUSTITUTO (no el «autopublicador» real de Termux): así se prueba la lógica del panel
(autenticación, permisos, tareas, configuración con reversión, respaldos, auditoría) en cualquier computadora.
"""
import asyncio
import json
import sqlite3
import sys
import tarfile
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest import mock

from aiohttp.test_utils import AioHTTPTestCase

import admin as a

SUSTITUTO = textwrap.dedent("""
    import sys, time, pathlib
    orden = sys.argv[1] if len(sys.argv) > 1 else ""
    pathlib.Path(sys.argv[0]).with_name("llamadas.txt").open("a").write(" ".join(sys.argv[1:]) + "\\n")
    if orden == "lento":
        time.sleep(3)
    print(f"✔ hecho: {orden}")
    falla_ssh = orden == "ssh-iniciar" and pathlib.Path(sys.argv[0]).with_name("falla-ssh").exists()
    sys.exit(1 if orden in ("falla", "reiniciar-falla") or falla_ssh else 0)
""")


class Base(AioHTTPTestCase):
    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        stub = self.base / "sustituto.py"
        stub.write_text(SUSTITUTO, encoding="utf-8")
        (self.base / "ajustes.conf").write_text("PUERTO=8796\nGUARDAR_RESPALDOS=14\nRESPALDOS=" + str(self.base / "resp") + "\n", encoding="utf-8")
        us = a.Usuarios(self.base / "admin" / "usuarios.json")
        us.poner("admin", "clave-segura-1", "admin")
        us.poner("lector", "clave-segura-2", "lector")
        return a.crear_app(self.base, [sys.executable, str(stub)], espera_salud=1)

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    async def entrar(self, usuario="admin", clave="clave-segura-1"):
        r = await self.client.post("/api/sesion", json={"usuario": usuario, "clave": clave})
        self.assertEqual(r.status, 200, await r.text())
        return (await r.json())["csrf"]

    def llamadas(self):
        f = self.base / "llamadas.txt"
        return f.read_text().split("\n")[:-1] if f.exists() else []

    async def esperar_tarea(self, ident):
        for _ in range(100):
            t = await (await self.client.get(f"/api/tareas/{ident}")).json()
            if t["estado"] != "en curso":
                return t
            await asyncio.sleep(0.1)
        self.fail("la tarea no terminó")


class Acceso(Base):
    async def test_redes_permitidas(self):
        for ip, solo_ts, esperado in [("127.0.0.1", True, True), ("192.168.1.20", False, True), ("192.168.1.20", True, False), ("10.0.0.5", False, True),
                                      ("172.20.1.1", False, True), ("100.101.102.103", True, True), ("8.8.8.8", False, False), ("200.1.2.3", False, False),
                                      ("fd7a:115c:a1e0::1", True, True), ("::ffff:192.168.1.3", False, True), ("2800:1::1", False, False), ("basura", False, False)]:
            self.assertEqual(a.ip_permitida(ip, solo_ts), esperado, ip)

    async def test_nada_sin_sesion_y_rechaza_proxies(self):
        self.assertEqual((await self.client.get("/api/estado")).status, 401)
        self.assertEqual((await self.client.post("/api/acciones/respaldo")).status, 401)
        self.assertEqual((await self.client.get("/api/ping")).status, 200)
        r = await self.client.get("/api/ping", headers={"X-Forwarded-For": "8.8.8.8"})
        self.assertEqual(r.status, 403)  # nunca a través de un túnel o proxy
        r = await self.client.get("/", headers={"Cf-Connecting-Ip": "1.2.3.4"})
        self.assertEqual(r.status, 403)

    async def test_cabeceras_de_seguridad(self):
        r = await self.client.get("/")
        self.assertEqual(r.status, 200)
        self.assertIn("script-src 'self'", r.headers["Content-Security-Policy"])
        self.assertEqual(r.headers["X-Frame-Options"], "DENY")
        self.assertEqual(r.headers["Cache-Control"], "no-store")

    async def test_limite_de_intentos(self):
        for _ in range(5):
            self.assertEqual((await self.client.post("/api/sesion", json={"usuario": "admin", "clave": "mala"})).status, 401)
        r = await self.client.post("/api/sesion", json={"usuario": "admin", "clave": "clave-segura-1"})
        self.assertEqual(r.status, 429)  # bloqueado aunque ahora la clave sea correcta
        self.assertIn("Retry-After", r.headers)
        auditoria = (self.base / "admin" / "auditoria.jsonl").read_text(encoding="utf-8")
        self.assertEqual(auditoria.count('"rechazado"'), 5)
        self.assertIn('"bloqueado"', auditoria)
        self.assertNotIn("clave-segura-1", auditoria)  # la auditoría nunca guarda contraseñas

    async def test_usuario_inexistente_igual_que_clave_mala(self):
        r1 = await self.client.post("/api/sesion", json={"usuario": "nadie", "clave": "x" * 12})
        r2 = await self.client.post("/api/sesion", json={"usuario": "admin", "clave": "x" * 12})
        self.assertEqual((r1.status, await r1.json()), (r2.status, await r2.json()))

    async def test_contrasenas_solo_como_hash(self):
        datos = json.loads((self.base / "admin" / "usuarios.json").read_text())
        self.assertNotIn("clave-segura-1", json.dumps(datos))
        self.assertEqual(len(datos["admin"]["hash"]), 64)

    async def test_csrf_origen_y_cookie(self):
        r = await self.client.post("/api/sesion", json={"usuario": "admin", "clave": "clave-segura-1"})
        cookie = r.headers["Set-Cookie"]
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Strict", cookie)
        csrf = (await r.json())["csrf"]
        self.assertEqual((await self.client.post("/api/acciones/respaldo")).status, 403)  # sin el código de la sesión
        self.assertEqual((await self.client.post("/api/acciones/respaldo", headers={"X-CSRF": "otro"})).status, 403)
        self.assertEqual((await self.client.post("/api/acciones/respaldo", headers={"X-CSRF": csrf, "Origin": "http://otro-sitio.com"})).status, 403)
        r = await self.client.post("/api/acciones/respaldo", headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 202)
        await self.esperar_tarea((await r.json())["id"])

    async def test_lector_solo_mira(self):
        csrf = await self.entrar("lector", "clave-segura-2")
        self.assertEqual((await self.client.get("/api/estado")).status, 200)
        self.assertEqual((await self.client.get("/api/registros/servidor")).status, 200)
        for metodo, ruta, cuerpo in [("POST", "/api/acciones/servidor-reiniciar", None), ("PUT", "/api/config", {"valores": {"HORA_RESPALDO": "4"}}),
                                     ("POST", "/api/config/revertir", None), ("DELETE", "/api/sesiones/xxx", None)]:
            r = await self.client.request(metodo, ruta, json=cuerpo, headers={"X-CSRF": csrf})
            self.assertEqual(r.status, 403, ruta)
        self.assertEqual(self.llamadas(), [])

    async def test_revocar_y_cambiar_clave_cierran_sesiones(self):
        await self.entrar()
        self.assertEqual((await self.client.get("/api/estado")).status, 200)
        await asyncio.sleep(0.01)
        a.Usuarios(self.base / "admin" / "usuarios.json").revocar("admin")
        self.assertEqual((await self.client.get("/api/estado")).status, 401)
        csrf = await self.entrar()
        r = await self.client.post("/api/mi-clave", json={"actual": "clave-segura-1", "nueva": "otra-clave-larga"}, headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 200)
        self.assertEqual((await self.client.get("/api/estado")).status, 401)
        await self.entrar("admin", "otra-clave-larga")
        a.Usuarios(self.base / "admin" / "usuarios.json").borrar("admin")
        self.assertEqual((await self.client.get("/api/estado")).status, 401)

    async def test_revocar_sesion_de_otro(self):
        csrf = await self.entrar()
        self.app[a.ENTORNO].sesiones["hash-de-otra"] = a.Sesion(id="abcd1234", usuario="lector", rol="lector", csrf="x", ip="10.0.0.9")
        lista = await (await self.client.get("/api/sesiones")).json()
        self.assertIn("abcd1234", {s["id"] for s in lista})
        r = await self.client.delete("/api/sesiones/abcd1234", headers={"X-CSRF": csrf})
        self.assertTrue((await r.json())["ok"])
        self.assertNotIn("hash-de-otra", self.app[a.ENTORNO].sesiones)


class Acciones(Base):
    async def test_accion_corre_el_comando_y_queda_auditada(self):
        csrf = await self.entrar()
        r = await self.client.post("/api/acciones/servidor-reiniciar", headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 202)
        t = await self.esperar_tarea((await r.json())["id"])
        self.assertEqual(t["estado"], "ok")
        self.assertIn("✔ hecho: reiniciar", t["salida"])
        self.assertEqual(self.llamadas(), ["reiniciar"])
        aud = await (await self.client.get("/api/auditoria")).json()
        self.assertEqual(aud[0]["accion"], "tarea: Reiniciar AutoPublicador")
        self.assertEqual(aud[0]["resultado"], "ok")
        self.assertTrue((self.base / "admin" / "tareas.json").exists())

    async def test_solo_acciones_de_la_lista(self):
        csrf = await self.entrar()
        for nombre in ("rm", "..%2F..%2Fetc", "bash", "importar"):
            self.assertEqual((await self.client.post(f"/api/acciones/{nombre}", headers={"X-CSRF": csrf})).status, 404, nombre)
        self.assertEqual(self.llamadas(), [])

    async def test_una_tarea_a_la_vez(self):
        csrf = await self.entrar()
        with mock.patch.dict(a.ACCIONES, {"respaldo": (["lento"], 30, "Lenta")}):
            r1 = await self.client.post("/api/acciones/respaldo", headers={"X-CSRF": csrf})
            await asyncio.sleep(0.3)
            r2 = await self.client.post("/api/acciones/verificar-base", headers={"X-CSRF": csrf})
            self.assertEqual((r1.status, r2.status), (202, 409))
            self.assertIn("Lenta", (await r2.json())["error"])
            await self.esperar_tarea((await r1.json())["id"])

    async def test_tiempo_maximo(self):
        csrf = await self.entrar()
        with mock.patch.dict(a.ACCIONES, {"respaldo": (["lento"], 1, "Lenta")}):
            t = await self.esperar_tarea((await (await self.client.post("/api/acciones/respaldo", headers={"X-CSRF": csrf})).json())["id"])
        self.assertEqual((t["estado"], t["codigo"]), ("error", 124))


class Configuracion(Base):
    async def test_valida_guarda_copia_y_aplica_solo_lo_necesario(self):
        csrf = await self.entrar()
        r = await self.client.put("/api/config", json={"valores": {"PUERTO": "80", "HORA_RESPALDO": "25", "RM": "x"}}, headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 400)
        self.assertEqual(set((await r.json())["errores"]), {"PUERTO", "HORA_RESPALDO", "RM"})
        r = await self.client.put("/api/config", json={"valores": {"HORA_RESPALDO": "4", "PUBLICO": "1"}}, headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 200, await r.text())
        conf = a.leer_config(self.base / "ajustes.conf")
        self.assertEqual((conf["HORA_RESPALDO"], conf["PUBLICO"]), ("4", "1"))
        self.assertIn("RESPALDOS=", (self.base / "ajustes.conf").read_text())  # lo que el panel no administra se conserva
        self.assertEqual(self.llamadas(), ["publico"])  # la hora no reinicia nada; PUBLICO abre el túnel
        historial = (await (await self.client.get("/api/config")).json())["historial"]
        self.assertEqual(len(historial), 1)

    async def test_si_el_servidor_no_vuelve_se_restaura(self):
        csrf = await self.entrar()
        r = await self.client.put("/api/config", json={"valores": {"PUERTO": "8795"}}, headers={"X-CSRF": csrf})
        cuerpo = await r.json()
        self.assertEqual(r.status, 500)  # en la prueba nadie responde en el puerto nuevo
        self.assertFalse(cuerpo["ok"])
        self.assertIn("↩ Se restauró la configuración anterior.", cuerpo["salida"])
        self.assertEqual(a.leer_config(self.base / "ajustes.conf")["PUERTO"], "8796")
        self.assertEqual(self.llamadas(), ["reiniciar", "reiniciar"])  # con el puerto nuevo y otra vez con el anterior
        aud = await (await self.client.get("/api/auditoria")).json()
        self.assertEqual(aud[0]["resultado"], "revertido")

    async def test_revertir_a_una_version(self):
        csrf = await self.entrar()
        await self.client.put("/api/config", json={"valores": {"GUARDAR_RESPALDOS": "30"}}, headers={"X-CSRF": csrf})
        await self.client.put("/api/config", json={"valores": {"GUARDAR_RESPALDOS": "7"}}, headers={"X-CSRF": csrf})
        r = await self.client.post("/api/config/revertir", headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 200)
        self.assertEqual(a.leer_config(self.base / "ajustes.conf")["GUARDAR_RESPALDOS"], "30")


class RespaldosYRegistros(Base):
    def crear_respaldo(self, nombre="autopublicador-2026-11-28_030000.tar.gz"):
        carpeta = self.base / "resp"
        carpeta.mkdir(exist_ok=True)
        f = self.base / "autopublicador.db"
        f.write_bytes(b"x")
        with tarfile.open(carpeta / nombre, "w:gz") as t:
            t.add(f, "autopublicador.db")
        return nombre

    async def test_lista_descarga_y_restaura_con_tarea(self):
        nombre = self.crear_respaldo()
        csrf = await self.entrar()
        lista = await (await self.client.get("/api/respaldos")).json()
        self.assertEqual(lista[0]["nombre"], nombre)
        r = await self.client.get(f"/api/respaldos/{nombre}")
        self.assertEqual(r.status, 200)
        self.assertIn("attachment", r.headers["Content-Disposition"])
        r = await self.client.post(f"/api/respaldos/{nombre}/restaurar", headers={"X-CSRF": csrf})
        await self.esperar_tarea((await r.json())["id"])
        self.assertEqual(self.llamadas(), [f"importar {self.base / 'resp' / nombre}"])

    async def test_no_sale_de_la_carpeta_de_respaldos(self):
        csrf = await self.entrar()
        for nombre in ("..%2Fajustes.conf", "autopublicador-..tar.gz", "otra-cosa.tar.gz", "autopublicador-2026.tar.gz"):
            r = await self.client.post(f"/api/respaldos/{nombre}/restaurar", headers={"X-CSRF": csrf})
            self.assertIn(r.status, (400, 404), nombre)
        self.assertEqual(self.llamadas(), [])

    async def test_registros(self):
        (self.base / "registro.log").write_text("\n".join(f"línea {i}" for i in range(500)) + "\n\x1b[32m✔\x1b[0m listo\n", encoding="utf-8")
        await self.entrar()
        r = await (await self.client.get("/api/registros/servidor?lineas=3")).json()
        self.assertEqual(r["lineas"], ["línea 498", "línea 499", "✔ listo"])
        self.assertEqual((await self.client.get("/api/registros/..%2F..%2Fetc%2Fpasswd")).status, 404)
        self.assertEqual((await self.client.get("/api/registros/otro")).status, 404)

    async def test_el_panel_nunca_muestra_la_clave_del_negocio(self):
        """El rol «lector» ve los registros, pero la clave (y el secreto de la puerta) salen tapados."""
        clave = "ClaveDelNegocio_123456789"
        (self.base / "datos").mkdir()
        (self.base / "datos" / "clave.txt").write_text(clave + "\n", encoding="utf-8")
        (self.base / "arranque.log").write_text(
            f"  Clave de la app:       {clave}\n"
            f"    Desde cualquier lugar: https://ejemplo.github.io/AutoPublicador/catalogo/#clave={clave}\n"
            "PUERTA_SECRETO=abcdefghijklmnopqrstuvwxyz0123456789\n"
            f"otra línea con la clave suelta {clave} en medio\n", encoding="utf-8")
        await self.entrar("lector", "clave-segura-2")
        lineas = (await (await self.client.get("/api/registros/arranque")).json())["lineas"]
        self.assertEqual(len(lineas), 4)
        texto = "\n".join(lineas)
        self.assertNotIn(clave, texto)
        self.assertNotIn("abcdefghijklmnopqrstuvwxyz", texto)
        self.assertIn("#clave=••••", texto)
        self.assertEqual(a.ocultar_secretos("Tarea vieja: #clave=" + clave), "Tarea vieja: #clave=••••")

    async def test_registro_en_vivo(self):
        ruta = self.base / "registro.log"
        ruta.write_text("vieja\n", encoding="utf-8")
        await self.entrar()
        r = await self.client.get("/api/registros/servidor/vivo")
        self.assertEqual(r.headers["Content-Type"].split(";")[0], "text/event-stream")
        with ruta.open("a", encoding="utf-8") as f:
            f.write("nueva línea\n")
        linea = await asyncio.wait_for(r.content.readline(), 5)
        self.assertEqual(json.loads(linea.decode().removeprefix("data: ")), "nueva línea")
        r.close()

    async def test_estado(self):
        await self.entrar()
        e = await (await self.client.get("/api/estado")).json()
        self.assertFalse(e["servidor"]["responde"])
        self.assertIn("AutoPublicador no responde.", [x["texto"] for x in e["avisos"]])
        self.assertEqual(e["red"]["puertoApp"], "8796")
        self.assertIn("discos", e["dispositivo"])


def llave_ed25519(semilla: int, comentario: str = "mi-pc") -> str:
    import base64
    import struct
    blob = struct.pack(">I", 11) + b"ssh-ed25519" + struct.pack(">I", 32) + bytes([semilla]) * 32
    return f"ssh-ed25519 {base64.b64encode(blob).decode()} {comentario}"


class PuntosDeRestauracion(Base):
    """Panel «Respaldos y recuperación»: puntos incrementales (respaldos.py), verificación y restauración."""

    def sembrar(self):
        datos = self.base / "datos"
        (datos / "fotos" / "PRB0123").mkdir(parents=True)
        db = sqlite3.connect(datos / "autopublicador.db")
        db.executescript("CREATE TABLE unidades (placa TEXT PRIMARY KEY, datos TEXT NOT NULL, actualizado TEXT NOT NULL);"
                         "CREATE TABLE fotos (id TEXT PRIMARY KEY, placa TEXT NOT NULL, orden INTEGER NOT NULL, creado TEXT NOT NULL);")
        db.execute("INSERT INTO unidades VALUES ('PRB0123', ?, 'x')", (json.dumps({"placa": "PRB0123", "precio": 5000}),))
        db.execute("INSERT INTO fotos VALUES ('f1', 'PRB0123', 0, 'x')")
        db.commit()
        db.close()
        (datos / "fotos" / "PRB0123" / "f1.jpg").write_bytes(b"foto de prueba")
        (datos / "clave.txt").write_text("clave-de-la-app")

    async def test_crear_listar_verificar_y_restaurar_todo(self):
        self.sembrar()
        csrf = await self.entrar()
        r = await self.client.post("/api/puntos", headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 201, await r.text())
        p = await r.json()
        lista = await (await self.client.get("/api/puntos")).json()
        self.assertEqual([x["id"] for x in lista["puntos"]], [p["id"]])
        self.assertEqual((lista["metricas"]["puntos"], lista["horas"]), (1, "3-13-20"))
        self.assertTrue((self.base / "resp" / "incremental" / "puntos" / f"{p['id']}.json").exists())  # en la carpeta de respaldos
        v = await (await self.client.post(f"/api/puntos/{p['id']}/verificar", headers={"X-CSRF": csrf})).json()
        self.assertTrue(v["ok"])
        c = await (await self.client.get(f"/api/puntos/{p['id']}/contenido")).json()
        self.assertEqual([(x["placa"], x["fotos"]) for x in c], [("PRB0123", 1)])
        estado = await (await self.client.get("/api/estado")).json()
        self.assertEqual(estado["respaldos"]["puntos"], 1)
        r = await self.client.post(f"/api/puntos/{p['id']}/restaurar", json={"conAjustes": True}, headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 202)
        await self.esperar_tarea((await r.json())["id"])
        self.assertEqual(self.llamadas(), [f"restaurar {p['id']} --con-ajustes"])

    async def test_rutas_invalidas_y_el_lector_no_restaura(self):
        self.sembrar()
        csrf = await self.entrar()
        p = await (await self.client.post("/api/puntos", headers={"X-CSRF": csrf})).json()
        for ident in ("..%2Fx", "2026-11-30", "abc", "2026-11-30_000000"):
            r = await self.client.post(f"/api/puntos/{ident}/restaurar", json={}, headers={"X-CSRF": csrf})
            self.assertIn(r.status, (400, 404), ident)
        r = await self.client.post(f"/api/puntos/{p['id']}/restaurar", json={"placa": "../x"}, headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 400)
        csrf2 = await self.entrar("lector", "clave-segura-2")
        self.assertEqual((await self.client.get("/api/puntos")).status, 200)
        self.assertEqual((await self.client.post(f"/api/puntos/{p['id']}/restaurar", json={}, headers={"X-CSRF": csrf2})).status, 403)
        self.assertEqual((await self.client.post("/api/puntos", headers={"X-CSRF": csrf2})).status, 403)
        self.assertEqual(self.llamadas(), [])


class LlavesSsh(Base):
    async def get_application(self):
        app = await super().get_application()
        self.archivo = self.base / ".ssh" / "authorized_keys"
        app[a.ENTORNO].llaves = self.archivo
        return app

    async def test_autorizar_listar_y_quitar(self):
        csrf = await self.entrar()
        self.assertEqual(await (await self.client.get("/api/ssh-llaves")).json(), [])
        r = await self.client.post("/api/ssh-llaves", json={"llave": llave_ed25519(7)}, headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 201, await r.text())
        llave = (await r.json())["llave"]
        self.assertTrue(llave["huella"].startswith("SHA256:"))
        self.assertEqual(llave["comentario"], "mi-pc")
        # repetida: no se duplica
        r = await self.client.post("/api/ssh-llaves", json={"llave": llave_ed25519(7, "otro-nombre")}, headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 200)
        await self.client.post("/api/ssh-llaves", json={"llave": llave_ed25519(9, "laptop")}, headers={"X-CSRF": csrf})
        lista = await (await self.client.get("/api/ssh-llaves")).json()
        self.assertEqual([x["comentario"] for x in lista], ["mi-pc", "laptop"])
        self.assertNotIn("linea", lista[0])
        self.assertEqual(len(self.archivo.read_text().splitlines()), 2)
        r = await self.client.delete(f"/api/ssh-llaves/{llave['id']}", headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 200)
        self.assertEqual([x["comentario"] for x in await (await self.client.get("/api/ssh-llaves")).json()], ["laptop"])
        self.assertEqual((await self.client.delete(f"/api/ssh-llaves/{llave['id']}", headers={"X-CSRF": csrf})).status, 404)
        acciones = [json.loads(x)["accion"] for x in (self.base / "admin" / "auditoria.jsonl").read_text(encoding="utf-8").splitlines()]
        self.assertIn("autorizar llave SSH", acciones)
        self.assertIn("quitar llave SSH", acciones)

    async def test_rechaza_lo_que_no_es_llave_y_conserva_lineas_ajenas(self):
        self.archivo.parent.mkdir(parents=True)
        self.archivo.write_text('command="x" ssh-ed25519 AAAA raro\n' + llave_ed25519(3, "vieja") + "\n", encoding="utf-8")
        csrf = await self.entrar()
        for mala in ["hola", "ssh-ed25519 corto", llave_ed25519(1) + "\nssh-rsa " + "A" * 60, "ssh-dss " + "A" * 60, 'command="rm -rf /" ' + llave_ed25519(1)]:
            r = await self.client.post("/api/ssh-llaves", json={"llave": mala}, headers={"X-CSRF": csrf})
            self.assertEqual(r.status, 400, mala)
        await self.client.post("/api/ssh-llaves", json={"llave": llave_ed25519(4, "nueva")}, headers={"X-CSRF": csrf})
        lineas = self.archivo.read_text().splitlines()
        self.assertEqual(lineas[0], 'command="x" ssh-ed25519 AAAA raro')  # lo que no entiende no lo toca
        self.assertEqual(len(lineas), 3)

    async def test_lector_no_puede_y_sin_csrf_no(self):
        csrf = await self.entrar("lector", "clave-segura-2")
        self.assertEqual((await self.client.get("/api/ssh-llaves")).status, 200)
        self.assertEqual((await self.client.post("/api/ssh-llaves", json={"llave": llave_ed25519(5)}, headers={"X-CSRF": csrf})).status, 403)
        await self.client.delete("/api/sesion", headers={"X-CSRF": csrf})
        await self.entrar()
        self.assertEqual((await self.client.post("/api/ssh-llaves", json={"llave": llave_ed25519(5)})).status, 403)
        self.assertFalse(self.archivo.exists())

    async def test_activar_ssh_que_falla_deja_la_config_como_estaba(self):
        csrf = await self.entrar()
        (self.base / "falla-ssh").touch()
        r = await self.client.put("/api/config", json={"valores": {"SSH": "1"}}, headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 500)
        self.assertNotIn("SSH=1", (self.base / "ajustes.conf").read_text())
        (self.base / "falla-ssh").unlink()
        r = await self.client.put("/api/config", json={"valores": {"SSH": "1"}}, headers={"X-CSRF": csrf})
        self.assertEqual(r.status, 200, await r.text())
        self.assertIn("SSH=1", (self.base / "ajustes.conf").read_text())

    def test_huella_igual_a_ssh_keygen(self):
        import shutil
        import subprocess
        if not shutil.which("ssh-keygen"):
            self.skipTest("sin ssh-keygen")
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "k.pub"
            f.write_text(llave_ed25519(7) + "\n")
            salida = subprocess.run(["ssh-keygen", "-lf", str(f)], capture_output=True, text=True).stdout
        self.assertIn(a.llaves_de_texto(llave_ed25519(7))[0]["huella"], salida)


class LineaDeComandos(unittest.TestCase):
    def test_crear_cambiar_y_borrar_usuarios(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.dict("os.environ", {"AP_BASE": d}):
            self.assertEqual(a.cli_usuario(["crear", "ana", "--rol", "lector", "--clave", "una-clave-larga"]), 0)
            us = a.Usuarios(Path(d) / "admin" / "usuarios.json")
            self.assertEqual(us.verificar("ana", "una-clave-larga"), "lector")
            self.assertEqual(a.cli_usuario(["crear", "X Malo", "--clave", "una-clave-larga"]), 1)
            self.assertEqual(a.cli_usuario(["crear", "corta", "--clave", "123"]), 1)
            self.assertEqual(a.cli_usuario(["crear", "otro", "--rol", "root", "--clave", "una-clave-larga"]), 1)
            self.assertEqual(a.cli_usuario(["clave", "ana"]), 0)  # genera una nueva
            self.assertIsNone(us.verificar("ana", "una-clave-larga"))
            self.assertEqual(a.cli_usuario(["borrar", "ana"]), 0)
            self.assertEqual(us.todos(), {})


if __name__ == "__main__":
    unittest.main()
