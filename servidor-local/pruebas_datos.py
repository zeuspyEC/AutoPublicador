"""Pruebas de la bitácora de auditoría, los indicadores y la exportación (datos.py y sus rutas en servidor.py)."""
import csv
import io
import json
import sqlite3
import tempfile
import unittest
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from xml.etree import ElementTree

from aiohttp.test_utils import AioHTTPTestCase

import datos
import servidor as s

HOY = datetime.now(datos.ZONA).date()


def unidad(placa, precio=9500, estado="disponible", agregado=None, **campos):
    return {"placa": placa, "precio": precio, "agregado": agregado or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "version": "", "kilometraje": "", "color": "", "transmision": "", "combustible": "", "destacados": "", "deudas": "aparte",
            "negociable": True, "estado": estado,
            "consulta": {"consultado": "2026-11-28T10:00:00Z", "sri": {"encontrada": True, "base": {"descripcionMarca": "CHEVROLET",
                                                                                                   "descripcionModelo": "AVEO", "anioAuto": 2012}}},
            **campos}


class Utilidades(unittest.TestCase):
    def test_hora_de_ecuador(self):
        d = datos.a_local("2026-12-03T03:30:00.000Z")  # 03:30 UTC = 22:30 del día anterior en Ecuador
        self.assertEqual((d.date().isoformat(), d.hour), ("2026-12-02", 22))
        self.assertIsNone(datos.a_local("no es fecha"))

    def test_numeros_escritos_por_el_vendedor(self):
        for entrada, esperado in ((9500, 9500.0), ("9.500", 9500.0), ("120 000 km", 120000.0), ("$ 7500", 7500.0), ("1,5", 1.5),
                                  ("", None), ("sin dato", None), (True, None)):
            self.assertEqual(datos.numero(entrada), esperado, entrada)

    def test_ficha_con_la_misma_prioridad_que_la_app(self):
        u = unidad("ABC1234", manual={"marca": "Chevrolet", "anio": "2013"})
        self.assertEqual(datos.ficha(u), {"marca": "Chevrolet", "modelo": "Aveo", "anio": 2013, "tipo": "Carro"})
        self.assertEqual(datos.ficha({"placa": "IB123C"})["tipo"], "Moto")  # formato de placa de moto
        self.assertEqual(datos.ficha({"placa": "IB123C", "manual": {"carroceria": "Camioneta"}})["tipo"], "Carro")  # lo escrito manda

    def test_csv_sin_formulas_y_con_coma_decimal(self):
        cols = [("a", "A", "texto", ""), ("b", "B", "porcentaje", ""), ("c", "C", "dinero", ""), ("d", "D", "si_no", "")]
        texto = datos.a_csv(cols, [{"a": "=HYPERLINK(\"x\")", "b": 0.125, "c": 9500.5, "d": True}]).decode("utf-8")
        self.assertTrue(texto.startswith("﻿"))
        fila = list(csv.reader(io.StringIO(texto.lstrip("﻿")), delimiter=";"))[1]
        self.assertEqual(fila, ["'=HYPERLINK(\"x\")", "12,5", "9500,5", "Sí"])


class Bitacora(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.alm = s.Almacen(Path(self.tmp.name))

    def tearDown(self):
        self.alm.db.close()
        self.tmp.cleanup()

    def ev(self, **filtro):
        filas = datos._eventos(self.alm.db)
        return [e for e in filas if all(e[k] == v for k, v in filtro.items())]

    def test_cada_cambio_queda_con_antes_y_despues(self):
        self.alm.guardar_unidad(unidad("ABC1234"), "tel-1111")
        self.alm.guardar_unidad(unidad("ABC1234", precio=9000, color="Rojo"), "tel-1111")
        self.alm.guardar_unidad(unidad("ABC1234", precio=9000, color="Rojo", estado="vendido"), "tel-2222")
        alta, = self.ev(tipo="alta")
        self.assertEqual((alta["placa"], alta["valor"], alta["vehiculo"], alta["dispositivo"]), ("ABC1234", 9500, "CHEVROLET AVEO 2012", "tel-1111"))
        precio, = self.ev(tipo="precio")
        self.assertEqual((precio["antes"], precio["despues"], precio["valor"]), ("9500", "9000", 9000))
        self.assertEqual(self.ev(tipo="dato", campo="color")[0]["despues"], "Rojo")
        venta, = self.ev(tipo="estado")
        self.assertEqual((venta["antes"], venta["despues"], venta["dispositivo"]), ("disponible", "vendido", "tel-2222"))
        local = datetime.now(datos.ZONA)
        self.assertEqual(venta["fecha"], local.date().isoformat())

    def mover(self, dias, **filtro):
        """Lleva unos hechos «dias» atrás, como si hubieran pasado entonces."""
        for e in self.ev(**filtro):
            t = datetime.fromisoformat(e["momento"].replace("Z", "+00:00")) - timedelta(days=dias)
            self.alm.db.execute("UPDATE eventos SET momento=?, fecha=? WHERE id=?", (t.isoformat().replace("+00:00", "Z"), t.astimezone(datos.ZONA).date().isoformat(), e["id"]))

    def fila(self, placa):
        return next(a for a in datos.vehiculos(self.alm.db) if a["placa"] == placa)

    def test_dias_con_el_mismo_precio_y_su_curva(self):
        self.alm.guardar_unidad(unidad("ABC1234", precio=16500))
        self.mover(50, tipo="alta")
        self.assertEqual(self.fila("ABC1234")["dias_mismo_precio"], 50)  # sin cambios, desde el ingreso
        for p in (1, 139, 15900):  # lo que pasó de verdad: se guarda mientras se escribe
            self.alm.guardar_unidad(unidad("ABC1234", precio=p))
        self.mover(20, tipo="precio")
        self.assertEqual(self.fila("ABC1234")["dias_mismo_precio"], 20)
        self.alm.guardar_unidad(unidad("ABC1234", precio=15900, color="Rojo"))
        for p in (1, 15900):  # se escribió y se volvió al mismo: no es un cambio
            self.alm.guardar_unidad(unidad("ABC1234", precio=p, color="Rojo"))
        self.assertEqual(self.fila("ABC1234")["dias_mismo_precio"], 20)
        h = datos.historia(self.alm.db, "ABC1234")
        self.assertEqual([p["precio"] for p in h["precios"]], [16500, 15900])
        self.assertEqual((h["dias_en_catalogo"], h["total"]), (50, len(self.ev(placa="ABC1234"))))
        self.assertEqual(h["hechos"][-1]["tipo"], "alta")
        self.assertIsNone(datos.historia(self.alm.db, "XYZ0987"))
        self.alm.guardar_unidad(unidad("ABC1234", precio=15900, color="Rojo", estado="vendido"))
        self.assertIsNone(self.fila("ABC1234")["dias_mismo_precio"])  # ya no está en venta

    def test_precio_pendiente_no_cuenta_dias(self):
        self.alm.guardar_unidad(unidad("ABC1234", precio=0))
        self.mover(40, tipo="alta")
        self.assertIsNone(self.fila("ABC1234")["dias_mismo_precio"])
        self.alm.guardar_unidad(unidad("ABC1234", precio=7000))
        self.assertEqual(self.fila("ABC1234")["dias_mismo_precio"], 0)

    def disponibles(self):
        return [a for a in datos.vehiculos(self.alm.db) if a["en_catalogo"] and a["estado"] == "disponible"]

    def test_por_atender_estancados_con_rebaja_de_la_propia_historia(self):
        for i, dias in enumerate((95, 61, 31, 29)):
            self.alm.guardar_unidad(unidad(f"ABC100{i}", precio=10000))
            self.mover(dias, tipo="alta", placa=f"ABC100{i}")
        filas = datos.por_atender(self.alm.db, self.disponibles())
        self.assertEqual([(f["placa"], f["etapa"], f["sugerido"]) for f in filas], [("ABC1000", 90, None), ("ABC1001", 60, None), ("ABC1002", 30, None)])  # sin historia no se sugiere
        for i in range(datos.MIN_REBAJAS):  # rebajas del 5 % en vehículos ya vendidos
            self.alm.guardar_unidad(unidad(f"XYZ200{i}", precio=1000))
            self.alm.guardar_unidad(unidad(f"XYZ200{i}", precio=950, estado="vendido"))
        self.alm.guardar_minimo("ABC1001", 9800)
        filas = datos.por_atender(self.alm.db, self.disponibles())
        self.assertEqual([f["sugerido"] for f in filas], [9500, 9800, 9500])  # nunca por debajo de su mínimo
        self.alm.guardar_minimo("ABC1001", 10000)
        self.assertIsNone(datos.por_atender(self.alm.db, self.disponibles())[1]["sugerido"])
        self.alm.guardar_unidad(unidad("ABC1000", precio=9900))  # se acaba de rebajar: ya no pide otra
        self.assertNotIn("ABC1000", [f["placa"] for f in datos.por_atender(self.alm.db, self.disponibles())])

    def test_por_atender_anuncios_viejos_solo_si_se_sabe(self):
        for p in ("ABC1234", "XYZ0987", "PRB0123"):
            self.alm.guardar_unidad(unidad(p))
        datos.registrar(self.alm.db, "texto-copiado", placa="ABC1234", fuente="app")
        datos.registrar(self.alm.db, "publicacion-generada", placa="XYZ0987", fuente="app")
        self.mover(15, tipo="texto-copiado")
        self.mover(14, tipo="publicacion-generada")
        self.assertEqual([(f["placa"], f["texto_hace"], f["etapa"]) for f in datos.por_atender(self.alm.db, self.disponibles())], [("ABC1234", 15, None)])

    def test_niveles_del_tablero_en_sus_bordes(self):
        for clave, casos in {"antiguedad": ((29.9, "verde"), (30, "amarillo"), (45, "amarillo"), (45.1, "rojo")), "estancados_60": ((2, "verde"), (3, "amarillo"), (5, "amarillo"), (6, "rojo")),
                             "consultas": ((4, "verde"), (5, "amarillo"), (15, "amarillo"), (16, "rojo")), "fotos": ((10.1, "verde"), (10, "amarillo"), (8, "amarillo"), (7.9, "rojo")),
                             "revisar": ((4.9, "verde"), (5, "amarillo"), (15, "amarillo"), (15.1, "rojo")), "sin_minimo": ((0, "verde"), (1, "amarillo"), (5, "amarillo"), (6, "rojo"))}.items():
            for v, n in casos:
                self.assertEqual(datos.nivel(clave, v), n, (clave, v))
        self.assertIsNone(datos.nivel("revisar", None))

    def test_tablero_con_datos_y_su_lectura_de_la_semana_pasada(self):
        vacio = {f["regla"]: f for f in datos.tablero(self.alm.db, [])}
        self.assertEqual((vacio["antiguedad"]["nivel"], vacio["fotos"]["nivel"], vacio["sin_minimo"]["valor"]), (None, None, 0))
        for i in range(7):
            self.alm.guardar_unidad(unidad(f"ABC100{i}", precio=1000))
        self.alm.guardar_minimo("ABC1000", 900)
        self.alm.guardar_minimo("ABC1001", 1000)
        self.alm.guardar_unidad(unidad("ABC1001", precio=800))  # su mínimo quedó por encima del precio: no sirve
        self.mover(70, tipo="alta", placa="ABC1002")
        filas = datos.tablero(self.alm.db, self.disponibles(), (1, 10))
        t = {f["regla"]: f for f in filas}
        self.assertEqual((t["sin_minimo"]["valor"], t["sin_minimo"]["nivel"], "ABC1001" in t["sin_minimo"]["placas"]), (6, "rojo", True))
        self.assertEqual((t["estancados_60"]["valor"], t["revisar"]["valor"], t["revisar"]["nivel"], t["fotos"]["nivel"]), (1, 10.0, "amarillo", "rojo"))
        self.assertTrue(t["sin_minimo"]["accion"] and t["revisar"]["accion"] is None and t["antiguedad"]["antes"] is None)
        datos.anotar_tablero(self.alm.db, filas)
        self.assertIsNone(datos.tablero(self.alm.db, self.disponibles())[0]["antes"])  # la de esta semana no es «antes»
        pasada = datos._lunes(HOY - timedelta(days=7))
        self.alm.db.execute("UPDATE meta SET valor=? WHERE clave='tablero'", (json.dumps({pasada: {"sin_minimo": 9}}),))
        t = {f["regla"]: f for f in datos.tablero(self.alm.db, self.disponibles())}
        self.assertEqual(t["sin_minimo"]["antes"], {"semana": pasada, "valor": 9})

    def test_quien_cargo_y_que_tan_completo(self):
        marca = datos.USUARIO.set("Juan Pérez")
        self.addCleanup(datos.USUARIO.reset, marca)
        self.alm.guardar_unidad(unidad("ABC1234"))
        c, = datos.kpis(self.alm.db)["cargas"]
        self.assertEqual((c["quien"], c["vehiculos"], c["incompletos"]), ("Juan Pérez", 1, ["ABC1234"]))

    def test_quitar_guarda_lo_que_era_y_no_se_recorta(self):
        self.alm.guardar_unidad(unidad("ABC1234", estado="vendido"))
        self.alm.borrar_unidad("ABC1234", "tel-1111")
        baja, = self.ev(tipo="baja")
        detalle = json.loads(baja["detalle"])
        self.assertEqual((detalle["marca"], detalle["precio"], detalle["estado"], baja["vehiculo"]), ("Chevrolet", 9500, "vendido", "CHEVROLET AVEO 2012"))
        # El historial de sincronización se recorta (20 000), la bitácora no
        self.alm.db.execute("DELETE FROM cambios")
        self.assertEqual(len(self.ev(placa="ABC1234")), 2)

    def test_la_primera_vez_reconstruye_lo_que_ya_habia(self):
        db = sqlite3.connect(":memory:")
        db.executescript("""CREATE TABLE meta (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
            CREATE TABLE unidades (placa TEXT PRIMARY KEY, datos TEXT NOT NULL, actualizado TEXT NOT NULL);
            CREATE TABLE cambios (id INTEGER PRIMARY KEY AUTOINCREMENT, momento TEXT NOT NULL, placa TEXT, tipo TEXT NOT NULL, detalle TEXT, origen TEXT);
            CREATE TABLE fotos (id TEXT PRIMARY KEY, placa TEXT NOT NULL, orden INTEGER NOT NULL, ancho INTEGER, alto INTEGER, bytes INTEGER, creado TEXT NOT NULL);""")
        self.addCleanup(db.close)
        db.execute("INSERT INTO unidades VALUES ('ABC1234', ?, 'x')", (json.dumps(unidad("ABC1234", agregado="2026-10-01T15:00:00Z")),))
        db.execute("INSERT INTO unidades VALUES ('XYZ0987', ?, 'x')", (json.dumps(unidad("XYZ0987", precio=7000, agregado="2026-11-01T15:00:00Z")),))
        db.execute("INSERT INTO cambios (momento, placa, tipo, detalle, origen) VALUES ('2026-10-01T15:00:01Z', 'ABC1234', 'alta', '{\"precio\": 9800}', 'tel')")
        db.execute("INSERT INTO cambios (momento, placa, tipo, detalle, origen) VALUES ('2026-10-20T15:00:00Z', 'ABC1234', 'cambio', '{\"precio\": [9800, 9500]}', 'tel')")
        datos.crear(db)
        filas = {(t, p, f) for t, p, f in db.execute("SELECT tipo, placa, fuente FROM eventos")}
        self.assertEqual(filas, {("alta", "ABC1234", "reconstruido"), ("precio", "ABC1234", "reconstruido"), ("alta", "XYZ0987", "reconstruido")})
        datos.crear(db)  # una sola vez
        self.assertEqual(db.execute("SELECT COUNT(*) FROM eventos").fetchone()[0], 3)
        v = {a["placa"]: a for a in datos.vehiculos(db)}
        self.assertEqual((v["ABC1234"]["precio_inicial"], v["ABC1234"]["precio_actual"], v["ABC1234"]["rebajas"]), (9800, 9500, 1))
        self.assertEqual(v["ABC1234"]["ingreso"].date().isoformat(), "2026-10-01")

    def test_precio_escrito_de_a_poco_cuenta_como_un_cambio(self):
        # Caso real: al corregir 16 500 por 15 900 se guardó 16500 → 1 → 139 → 15900 en 6 segundos
        for p in (16500, 1, 139, 15900):
            self.alm.guardar_unidad(unidad("PDT0001", precio=p))
        self.assertEqual(len(self.ev(tipo="precio")), 3)  # la bitácora guarda todo tal cual
        neto, = datos.precios_netos(datos._eventos(self.alm.db))
        self.assertEqual((neto["antes"], neto["despues"], neto["pasos"]), ("16500", "15900", 3))
        v, = datos.vehiculos(self.alm.db)
        self.assertEqual((v["rebajas"], v["precio_inicial"], v["precio_actual"]), (1, 16500, 15900))
        self.assertEqual(datos.kpis(self.alm.db)["flujo"]["rebaja_promedio_pct"], 3.6)
        # Volver al mismo precio no es un cambio
        self.alm.guardar_unidad(unidad("PDT0002", precio=9000))
        self.alm.guardar_unidad(unidad("PDT0002", precio=900))
        self.alm.guardar_unidad(unidad("PDT0002", precio=9000))
        self.assertEqual([e["placa"] for e in datos.precios_netos(datos._eventos(self.alm.db))], ["PDT0001"])

    def test_consultas_anteriores_se_reconstruyen(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""CREATE TABLE meta (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
            CREATE TABLE unidades (placa TEXT PRIMARY KEY, datos TEXT NOT NULL, actualizado TEXT NOT NULL);
            CREATE TABLE cambios (id INTEGER PRIMARY KEY AUTOINCREMENT, momento TEXT NOT NULL, placa TEXT, tipo TEXT NOT NULL, detalle TEXT, origen TEXT);
            CREATE TABLE placas_vistas (placa TEXT PRIMARY KEY, vehiculo TEXT NOT NULL, primera TEXT NOT NULL, ultima TEXT NOT NULL, veces INTEGER NOT NULL, origen TEXT);""")
        hoy = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        db.execute("INSERT INTO placas_vistas VALUES ('ABC1234', 'KIA RIO 2015', ?, ?, 3, 'tel')", (hoy, hoy))
        datos.crear(db)
        self.assertEqual(db.execute("SELECT tipo, valor, fuente FROM eventos").fetchall(), [("consulta", 3.0, "reconstruido")])

    def test_uso_de_las_apps_validado_e_idempotente(self):
        lote = [{"id": "evento-0001", "tipo": "pdf-generado", "app": "catalogo", "valor": 12, "detalle": {"hojas": 25}},
                {"id": "evento-0002", "tipo": "apertura", "app": "placas"},
                {"id": "evento-0003", "tipo": "borrar-todo", "app": "catalogo"},  # tipo desconocido
                {"id": "x", "tipo": "apertura", "app": "catalogo"},  # identificador sin forma
                {"id": "evento-0004", "tipo": "apertura", "app": "otra"}]  # app desconocida
        self.assertEqual(datos.registrar_uso(self.alm.db, lote, "tel-1111"), (2, 3))
        self.assertEqual(datos.registrar_uso(self.alm.db, lote[:2], "tel-1111"), (0, 0))  # reintento de la cola: nada se duplica
        pdf, = self.ev(tipo="pdf-generado")
        self.assertEqual((pdf["valor"], pdf["app"], pdf["fuente"], json.loads(pdf["detalle"])), (12, "catalogo", "app", {"hojas": 25}))

    def test_errores_de_las_apps_completos_sin_clave_y_avisados_una_vez(self):
        mensaje = "No se pudo leer el catálogo: Failed to fetch https://x.workers.dev/catalogo#clave=SECRETO123 " + "x" * 300
        lote = [{"id": "evento-0101", "tipo": "error", "app": "catalogo", "detalle": {"origen": "aviso", "mensaje": mensaje}}]
        avisados = []
        self.assertEqual(datos.registrar_uso(self.alm.db, lote, "tel-1111", al_guardar=avisados.append), (1, 0))
        self.assertEqual(datos.registrar_uso(self.alm.db, lote, "tel-1111", al_guardar=avisados.append), (0, 0))  # reintento: no se avisa dos veces
        guardado = json.loads(self.ev(tipo="error")[0]["detalle"])["mensaje"]
        self.assertNotIn("SECRETO123", guardado)
        self.assertIn("#clave=••••", guardado)
        self.assertEqual(len(guardado), datos.MAX_MENSAJE_ERROR)  # más que los 80 de un dato de uso, con tope
        self.assertEqual([(a["tipo"], a["app"], a["dispositivo"]) for a in avisados], [("error", "catalogo", "tel-1111")])
        # Al descargar la bitácora (Excel, CSV o JSON) el mensaje se lee entero, sin la clave
        fila, = [f for f in json.loads(datos.exportar(self.alm.db, "json", "eventos")[0])["filas"] if f["tipo"] == "error"]
        self.assertTrue(fila["detalle"].startswith("origen: aviso · mensaje: No se pudo leer el catálogo"), fila["detalle"])
        self.assertNotIn("SECRETO123", fila["detalle"])

    def test_reloj_del_telefono_mal_puesto(self):
        futuro = (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()
        datos.registrar_uso(self.alm.db, [{"id": "evento-0009", "tipo": "apertura", "app": "catalogo", "momento": futuro}], None)
        self.assertEqual(self.ev(tipo="apertura")[0]["fecha"], HOY.isoformat())

    def test_indicadores(self):
        hace = lambda d: (datetime.now(timezone.utc) - timedelta(days=d)).isoformat().replace("+00:00", "Z")  # noqa: E731
        self.alm.guardar_unidad(unidad("AAA1111", precio=10000, agregado=hace(40)))
        self.alm.guardar_unidad(unidad("BBB2222", precio=8000, agregado=hace(10)))
        self.alm.guardar_unidad(unidad("CCC3333", precio=5000, agregado=hace(5), manual={"marca": "Kia"}))
        self.alm.guardar_unidad(unidad("AAA1111", precio=9000, agregado=hace(40)))
        self.alm.guardar_unidad(unidad("AAA1111", precio=9000, agregado=hace(40), estado="vendido"))
        self.alm.placa_vista("BBB2222", "CHEVROLET AVEO 2012", "tel-1")
        self.alm.placa_vista("ZZZ9999", "", "tel-1")
        for placa, dias in (("AAA1111", 40), ("BBB2222", 10), ("CCC3333", 5)):  # entraron al catálogo hace esos días
            local = datos.a_local(hace(dias))
            self.alm.db.execute("UPDATE eventos SET momento=?, fecha=?, hora=? WHERE placa=? AND tipo='alta'",
                                (hace(dias), local.date().isoformat(), local.hour, placa))
        k = datos.kpis(self.alm.db, (HOY - timedelta(days=60)).isoformat())
        self.assertEqual((k["inventario"]["disponibles"], k["inventario"]["valor_disponible"]), (2, 13000))
        self.assertEqual((k["flujo"]["ingresados"], k["flujo"]["vendidos"], k["flujo"]["conversion"]), (3, 1, 0.3333))
        self.assertEqual((k["flujo"]["dias_venta_promedio"], k["flujo"]["rebajas"], k["flujo"]["rebaja_promedio_pct"]), (40, 1, 10.0))
        self.assertEqual(k["flujo"]["vendidos_con_rebaja"], 1)
        self.assertEqual((k["consultas"]["placas"], k["consultas"]["al_catalogo"], k["consultas"]["conversion"]), (2, 1, 0.5))
        self.assertEqual(k["calidad"]["sin_fotos"], 2)
        marcas = {m["marca"]: m for m in k["marcas"]}
        self.assertEqual((marcas["Chevrolet"]["vendidos"], marcas["Kia"]["en_catalogo"]), (1, 1))
        dia = {d["fecha"]: d for d in k["diario"]}
        self.assertEqual(dia[HOY.isoformat()]["vendidos"], 1)
        self.assertEqual(dia[(HOY - timedelta(days=10)).isoformat()]["en_catalogo"], 2)  # AAA y BBB ya estaban ese día

    def test_libro_de_excel_valido(self):
        self.alm.guardar_unidad(unidad("ABC1234", destacados="<script>&\x01"))
        self.alm.guardar_unidad(unidad("ABC1234", precio=9000, destacados="<script>&\x01"))
        libro = datos.libro(self.alm.db)
        with zipfile.ZipFile(io.BytesIO(libro)) as z:
            self.assertIsNone(z.testzip())
            for nombre in z.namelist():
                if nombre.endswith(".xml") or nombre.endswith(".rels"):
                    ElementTree.fromstring(z.read(nombre))  # XML bien formado (tildes, «&», caracteres de control)
            hojas = ElementTree.fromstring(z.read("xl/workbook.xml"))
            nombres = [h.get("name") for h in hojas.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}sheet")]
        self.assertEqual(nombres, ["Resumen", "Diario", "Vehículos", "Ventas", "Precios", "Marcas", "Consultas", "Bitácora", "Diccionario", "Tipos"])

    def test_cada_columna_tiene_tipo_conocido(self):
        for nombre, (_, cols) in datos.CONJUNTOS.items():
            for c in cols:
                self.assertIn(c[2], datos.NOMBRE_TIPO, f"{nombre}.{c[0]}")
            _, _, filas = datos.conjunto(self.alm.db, nombre)
            self.assertIsInstance(filas, list)


class Rutas(AioHTTPTestCase):
    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        app = s.crear_app(Path(self.tmp.name))
        self.clave = app[s.CLAVE_ACCESO]
        self.alm = app[s.CLAVE_APP]
        return app

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    def h(self):
        return {"X-Clave": self.clave, "X-Dispositivo": "telefono-de-prueba-1"}

    async def test_sin_clave_no_hay_datos(self):
        for ruta in ("/catalogo/datos/indicadores", "/catalogo/datos/exportar"):
            self.assertEqual((await self.client.get(ruta)).status, 401)
        self.assertEqual((await self.client.post("/catalogo/uso", json={"eventos": []})).status, 401)

    async def test_uso_indicadores_y_exportacion(self):
        await self.client.put("/catalogo/ABC1234", json=unidad("ABC1234"), headers=self.h())
        r = await self.client.post("/catalogo/uso", json={"eventos": [{"id": "evento-0001", "tipo": "pdf-generado", "app": "catalogo", "valor": 3}]},
                                   headers=self.h())
        self.assertEqual(await r.json(), {"guardados": 1, "descartados": 0})
        k = await (await self.client.get("/catalogo/datos/indicadores", headers=self.h())).json()
        self.assertEqual((k["inventario"]["disponibles"], k["uso"]["pdf_generado"]), (1, 1))
        r = await self.client.get("/catalogo/datos/exportar?formato=xlsx", headers=self.h())
        self.assertEqual(r.status, 200)
        self.assertIn("spreadsheetml", r.headers["Content-Type"])
        self.assertIn(".xlsx", r.headers["Content-Disposition"])
        r = await self.client.get("/catalogo/datos/exportar?formato=csv&conjunto=vehiculos", headers=self.h())
        filas = list(csv.reader(io.StringIO((await r.text(encoding="utf-8")).lstrip("﻿")), delimiter=";"))
        self.assertEqual((filas[0][0], filas[1][0], len(filas)), ("Placa", "ABC1234", 2))
        r = await self.client.get("/catalogo/datos/exportar?formato=json&conjunto=eventos", headers=self.h())
        cuerpo = await r.json()
        self.assertEqual(cuerpo["filas"][0]["tipo"], "alta")
        self.assertIn("descripcion", {c["clave"] for c in cuerpo["columnas"]})
        # Cada exportación queda en la bitácora (quién y cuándo exportó)
        exp = datos._eventos(self.alm.db, tipos=("exportacion",))
        self.assertEqual([json.loads(e["detalle"])["formato"] for e in exp], ["xlsx", "csv", "json"])
        self.assertEqual(exp[0]["dispositivo"], "telefono-de-prueba-1")

    async def test_pedidos_mal_formados(self):
        for ruta in ("/catalogo/datos/indicadores?desde=ayer", "/catalogo/datos/exportar?formato=pdf", "/catalogo/datos/exportar?formato=csv&conjunto=claves"):
            self.assertEqual((await self.client.get(ruta, headers=self.h())).status, 400, ruta)
        self.assertEqual((await self.client.post("/catalogo/uso", data="{", headers=self.h())).status, 400)
        self.assertEqual((await self.client.post("/catalogo/uso", json={"eventos": [{}] * 201}, headers=self.h())).status, 400)


if __name__ == "__main__":
    unittest.main()
