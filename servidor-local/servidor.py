"""
Servidor propio de AutoPublicador (Python + aiohttp). Es el mismo que irá al servidor en Ecuador: para migrar solo se
copia esta carpeta y se cambia la dirección en la app. Hace tres cosas:

1. Consultas oficiales de placas, con las mismas rutas y respuestas que el servidor de Cloudflare:
   GET /consulta/ABC1234  → SRI + ATM Guayaquil      GET /amt/ABC1234 → AMT Quito (solo responde a IPs de Ecuador)
   GET /placa/ABC1234     → solo SRI (formato de la app principal)
   El SRI se consulta directo; si desde esta red no responde, se pide al servidor de Cloudflare (respaldo).
2. Catálogo y fotos de los vehículos en venta, guardados aquí (SQLite + archivos), sin servicios de pago:
   GET/PUT/DELETE /catalogo[/ABC1234] · GET/POST /fotos/ABC1234 · DELETE /fotos/ABC1234/ID · PUT /fotos/ABC1234/orden
3. Tiempo real: WebSocket /ws avisa a todos los teléfonos y pestañas conectados cada cambio del catálogo o las fotos.

Solo datos del VEHÍCULO: nunca se consultan ni se devuelven datos del propietario. No se saltan captchas ni se imita el
origen de ningún sitio. El catálogo y las fotos piden la clave de acceso (datos/clave.txt).

Uso:  .venv\\Scripts\\python servidor.py      (o iniciar.bat)     Variables: AP_PUERTO, AP_DATOS, AP_APP, AP_RESPALDO_SRI, AP_ORIGENES, AP_CONSULTAS_CON_CLAVE, AP_SOLO_TAILSCALE
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import hmac
import io
import ipaddress
import json
import math
import os
import re
import secrets
import shutil
import socket
import sqlite3
import time
import traceback
import uuid
from urllib.parse import quote
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from comun import ahora_iso, guardar_entero, ip_permitida, json_r, placa_canonica, resumen_vehiculo, sha256_archivo  # compartido con admin.py y respaldos.py
import encuadre as enc  # detecta el vehículo de cada foto (opcional: sin numpy/onnxruntime/modelo no se usa)
import entrada as ent  # recepción automática desde una carpeta compartida (v0.35)
import placas_foto as pf  # leer la placa en las fotos de una carpeta sin placa en el nombre (v0.44; opcional)
import cache_fotos
import procesado as proc  # cadena de procesamiento: fotos listas para Marketplace (v0.35)
import dibujante as dib  # abre la app sin ventana para que rehaga sola el catálogo en PDF (v0.53; opcional: sin navegador no se usa)

try:  # Reducir fotos al tamaño que se muestra (PDF y miniaturas). Opcional: sin Pillow se entrega la original.
    from PIL import Image, ImageOps
except ImportError:  # pragma: no cover - depende del teléfono
    Image = ImageOps = None  # type: ignore[assignment]
# Límite de píxeles por foto (auditoría de seguridad 2026-12-05): una imagen de 6 MB puede declarar 20000×20000 px y, al
# decodificarla, agotar la memoria del teléfono (Android cierra Termux). Las del catálogo se suben a 1600 px (~2 MP).
MAX_PIXELES_FOTO = 40_000_000
if Image is not None:
    Image.MAX_IMAGE_PIXELS = MAX_PIXELES_FOTO  # por encima, Pillow se niega a decodificar
import tareas  # vigila las tareas de fondo: ninguna muere callada (v0.38)
import datos  # bitácora de auditoría, indicadores y exportación (lo comparte el panel)
from aiohttp import ClientError, ClientSession, ClientTimeout, WSMsgType, web

VERSION = "1.22.0"
# Versión del contrato con la app (src/contrato.json → «version»): la app la lee en /salud y, si este servidor quedó atrás,
# avisa que hay que actualizarlo en vez de fallar. La prueba src/contrato.test.ts exige que coincidan.
CONTRATO = 16  # 16: «aire» en cada vehículo (funciona, mantenimiento o no) · 15: fecha de venta («vendidoEl», «recienVendidos»), precio mínimo privado (/catalogo/minimos, «minimos» solo al administrador), detalles, visita, prueba de manejo y solo contado en cada vehículo, e historia de un vehículo (/catalogo/datos/historia) · 14: el servidor rehace solo el catálogo, las fichas y las fotos con precio («servidor» en /catalogo/pdfs y /catalogo/tarjetas, /catalogo/dibujante/…, horario y ventajas en PUT /catalogo/negocio) · 13: el general en PDF vence solo por lo que sale en él (X-Firma: los carros disponibles) · 12: «decirVendido» en cada vehículo (¿Órbita les puede decir a los clientes que se vendió?) · 11: el PDF general llega entero (antes, más de 6 MB → 413) y GET /catalogo/pdfs?anterior=1 · 10: catálogo y fichas en PDF para Órbita (PUT /catalogo/pdf, PUT /fotos/{placa}/ficha, GET /catalogo/pdfs, cabecera X-Firma) · 9: datos del negocio en el servidor (PUT /catalogo/negocio, «negocio» en /catalogo y /catalogo/cambios) · 8: fotos con precio en el servidor (PUT /fotos/{placa}/tarjeta, /catalogo/tarjetas, «tarjetas» en /catalogo) · 7: roles (administrador y vendedores con clave propia: /catalogo/yo, /catalogo/vendedores) e ingresos privados (/catalogo/ingresos) · 6: fotos para Marketplace (campo «procesada», ZIP, /catalogo/automatizacion) y recepción desde carpeta · 5: encuadre automático de las fotos (campo «encuadre») · 4: bitácora, indicadores y exportación (/catalogo/uso, /catalogo/datos/…) · 3: historial de placas del equipo (/catalogo/placas) · 2: papelera, quitar con versión (X-Fotos-Base), fotos solo de vehículos que existen, generación
RAIZ = Path(__file__).resolve().parent
DATOS = Path(os.environ.get("AP_DATOS", RAIZ / "datos"))
PUERTO = int(os.environ.get("AP_PUERTO", "8790"))
RESPALDO_SRI = os.environ.get("AP_RESPALDO_SRI", "https://autopublicador-placas.tuprimercarro.workers.dev").rstrip("/")
CACHE_SEGUNDOS = 6 * 60 * 60
VENTANA_VENDIDO_H = float(os.environ.get("AP_VENTANA_VENDIDO_H") or 48)  # cuántas horas cuenta un vehículo como «recién vendido»
PAPELERA_DIAS = 30  # lo quitado del catálogo se puede devolver durante 30 días (vehículo y fotos)
AGENTE = "AutoPublicador/1.0 (consulta de placa)"
MAX_FOTOS = 15
MAX_FOTO_BYTES = 6 * 1024 * 1024
# Límites de los datos de un vehículo (src/contrato.json → «limites»; la app pone los mismos en sus campos). Auditoría de
# software seguro 2026-12-16: el servidor guardaba 1 MB en «destacados», un precio de 1e300 o un estado inventado
CARACTERES_POR_DATO = 200
CARACTERES_DESTACADOS = 4000
PRECIO_MAXIMO = 10000000
ID_FOTO = re.compile(r"[0-9a-f]{32}")  # identificador de foto que crea el servidor (uuid4 en hexadecimal)

ORIGENES = [re.compile(r"^https://zeuspyec\.github\.io$"), re.compile(r"^http://localhost(:\d+)?$"), re.compile(r"^http://127\.0\.0\.1(:\d+)?$"),
            re.compile(r"^http://192\.168\.\d+\.\d+(:\d+)?$"), re.compile(r"^http://10\.\d+\.\d+\.\d+(:\d+)?$"),
            re.compile(r"^http://172\.(1[6-9]|2\d|3[01])\.\d+\.\d+(:\d+)?$"),
            re.compile(r"^http://100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+(:\d+)?$")]  # Tailscale (100.64.0.0/10)
CONSULTAS_CON_CLAVE = os.environ.get("AP_CONSULTAS_CON_CLAVE", "") in ("1", "si", "sí", "true")
ORIGENES += [re.compile("^" + re.escape(o.strip()) + "$") for o in os.environ.get("AP_ORIGENES", "").split(",") if o.strip()]

SRI = "https://srienlinea.sri.gob.ec/sri-matriculacion-vehicular-recaudacion-servicio-internet/rest"
ATM = "https://consultas.atm.gob.ec/SVT/paginas/consultaCertificado.jsp"
ATM_DESDE = 2016
AMT = "https://apis.amt.gob.ec/api-gateway/public-api/rtvHistory"
AMT_MAX_DETALLES = 30
TIPOS_DEFECTO = {"defectosMecatronicos": "Mecatrónico", "defectosVisuales": "Visual", "defectosMedibles": "Medible"}

# Campos con datos personales que nunca se devuelven, vengan donde vengan
PERSONALES = re.compile(r"propietari|nombre(?!clase)|cedula|c[eé]dula|identificaci|ruc|direcci|telefon|correo|email|razonsocial|contribuyente", re.I)


def placa_valida(p: str) -> bool:
    return bool(re.fullmatch(r"[A-Z]{3}\d{3,4}", p) or re.fullmatch(r"[A-Z]{2}\d{3}[A-Z]", p))


def normalizar(p: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (p or "").upper())


def variantes_placa(placa: str) -> list[str]:
    """Placas antiguas de 3 números se registran con un 0: «PJT512» → «PJT0512»."""
    m = re.fullmatch(r"([A-Z]{3})(\d{3})", placa)
    return [f"{m[1]}0{m[2]}", placa] if m else [placa]


def sin_datos_personales(valor: Any) -> Any:
    if isinstance(valor, list):
        return [sin_datos_personales(v) for v in valor]
    if isinstance(valor, dict):
        return {k: sin_datos_personales(v) for k, v in valor.items() if not PERSONALES.search(k)}
    return valor


def lista(d: Any) -> list:
    if isinstance(d, list):
        return d
    if isinstance(d, dict) and isinstance(d.get("data"), list):
        return d["data"]
    return []


def fecha_valida(s: Any) -> str | None:
    s = str(s or "")
    return s[:10] if re.match(r"^\d{4}-\d{2}-\d{2}", s) else None


# ───────────────────────────── Fuentes oficiales ─────────────────────────────

class Fuentes:
    def __init__(self, sesion: ClientSession):
        self.s = sesion
        self.sri_sin_acceso_hasta = 0.0  # si el SRI no responde desde esta red, se usa el respaldo por 10 minutos
        self.estado: dict[str, dict] = {}

    def anotar(self, fuente: str, ok: bool, detalle: str = ""):
        self.estado[fuente] = {"ok": ok, "detalle": detalle, "fecha": ahora_iso()}

    async def _json(self, metodo: str, url: str, ms: int, **kw) -> tuple[int, Any]:
        async with self.s.request(metodo, url, timeout=ClientTimeout(total=ms / 1000), headers={"Accept": "application/json", "User-Agent": AGENTE, **kw.pop("headers", {})}, **kw) as r:
            if r.status != 200:
                return r.status, None
            try:
                return r.status, await r.json(content_type=None)
            except (ValueError, ClientError):
                return r.status, None

    # SRI ─────────────────────────────────────────
    async def sri(self, placa: str) -> dict:
        if time.time() >= self.sri_sin_acceso_hasta:
            try:
                r = await self.sri_directo(placa)
                self.anotar("sri", True, "directo")
                return r
            except (asyncio.TimeoutError, ClientError, OSError):
                self.sri_sin_acceso_hasta = time.time() + 600
        return await self.sri_respaldo(placa)

    async def sri_directo(self, placa: str) -> dict:
        base, registrada = None, placa
        estados: list[int] = []
        for v in variantes_placa(placa):
            estado, base = await self._json("GET", f"{SRI}/BaseVehiculo/obtenerPorNumeroPlacaOPorNumeroCampvOPorNumeroCpn?numeroPlacaCampvCpn={v}", 8000)
            estados.append(estado)
            if base and base.get("codigoVehiculo"):
                registrada = v
                break
        if not base or not base.get("codigoVehiculo"):
            # Solo es «no existe» si el SRI lo dijo (200/404). 403/429/5xx = bloqueo o caída: se prueba el respaldo
            if any(e not in (200, 404) for e in estados):
                raise ClientError(f"El SRI respondió {', '.join(map(str, sorted(set(estados))))}")
            return {"encontrada": False, "error": f"El SRI no tiene registrada la placa {placa}."}
        codigo = base["codigoVehiculo"]
        incompleto: list[str] = []  # lo que NO se pudo consultar: nunca se informa como «no hay»

        async def opcional(url: str, ms: int = 15000, nombre: str = "") -> list:
            try:
                estado, datos = await self._json("GET", url, ms)
            except (asyncio.TimeoutError, ClientError, OSError):
                estado, datos = 0, None
            if nombre and estado not in (200, 204, 404):  # 204: consultado y sin datos (RC-29)
                incompleto.append(nombre)
            return lista(datos)

        rubros, pagos, plan = await asyncio.gather(
            opcional(f"{SRI}/ConsultaRubros/obtenerPorCodigoVehiculo?codigoVehiculo={codigo}", nombre="rubros"),
            opcional(f"{SRI}/consultaPagos/obtenerPorPlacaCampvCpn?placaCampvCpn={registrada}", nombre="pagos"),
            opcional(f"{SRI}/CuotasImpAmbiental/obtenerDetallePlanExcepcionalPagosPorCodigoVehiculo?codigo={codigo}", nombre="planExcepcional"),
        )
        recientes = sorted(pagos, key=lambda p: str(p.get("fechaDePago") or ""), reverse=True)
        ambiental = [p for p in recientes if p.get("codigoRecaudacion") and re.match(r"^20(1[2-9]|20)", str(p.get("fechaDePago") or "")) and re.search("MATR", str(p.get("tipoDeuda") or ""), re.I)][:8]

        async def detalle(p: dict) -> dict:
            return {"fechaDePago": p.get("fechaDePago"), "detalle": await opcional(f"{SRI}/consultaPagos/obtenerDetallesPago?codigoRecaudacion={quote(str(p['codigoRecaudacion']), safe='')}", 12000)}

        async def componentes(r: dict) -> dict:
            return {"codigoRubro": r["codigoRubro"], "componentes": await opcional(f"{SRI}/ConsultaComponente/obtenerListaComponentesPorCodigoConsultaRubro?codigoConsultaRubro={r['codigoRubro']}", 12000)}

        # Se elige antes de crear las consultas: una creada y sin usar deja un aviso en el registro
        comps, detalles, ambientales = await asyncio.gather(
            asyncio.gather(*map(componentes, [r for r in rubros if r.get("codigoRubro")][:8])),
            asyncio.gather(*map(detalle, [p for p in recientes if p.get("codigoRecaudacion")][:3])),
            asyncio.gather(*map(detalle, ambiental)),
        )
        iacv = [{"anio": x.get("anio"), "componente": x.get("descripcionComponente"), "valor": x.get("valor")}
                for d in ambientales for x in d["detalle"] if re.search("AMBIENTAL|CONTAMINACI", str(x.get("descripcionRubro") or ""), re.I)]
        return {
            "encontrada": True, "registrada": registrada, "base": sin_datos_personales(base), "rubros": sin_datos_personales(rubros),
            "pagos": [{"fechaDePago": p.get("fechaDePago"), "tipoDeuda": p.get("tipoDeuda"), "monto": p.get("monto")} for p in recientes][:15],
            "componentes": sin_datos_personales(list(comps)), "detallesPago": sin_datos_personales(list(detalles)),
            "planExcepcional": sin_datos_personales(plan), "impuestoAmbiental": iacv, "resumenPagos": resumir_pagos(pagos),
            **({"incompleto": incompleto} if incompleto else {}),
        }

    async def sri_respaldo(self, placa: str) -> dict:
        """El SRI filtra algunas redes: se pide la misma consulta al servidor de Cloudflare (que sí lo alcanza)."""
        try:
            _, j = await self._json("GET", f"{RESPALDO_SRI}/consulta/{placa}", 70000)
            sri = (j or {}).get("sri")
            if not sri:
                raise ValueError("sin respuesta")
            self.anotar("sri", True, "respaldo (Cloudflare)")
            return {**sri, "via": "respaldo"}
        except (asyncio.TimeoutError, ClientError, OSError, ValueError):
            self.anotar("sri", False, "sin acceso directo ni respaldo")
            return {"encontrada": False, "error": "El SRI no respondió. Intenta de nuevo en unos minutos."}

    # ATM Guayaquil ────────────────────────────────
    async def _atm(self, placa: str, anio: int) -> dict | None:
        async with self.s.post(ATM, data={"ps_placa": placa, "ps_anio": str(anio)}, timeout=ClientTimeout(total=20), headers={"User-Agent": AGENTE}) as r:
            return leer_atm(await r.text(errors="replace")) if r.status == 200 else None

    async def atm(self, placa: str, hoy: datetime | None = None) -> dict:
        actual = (hoy or datetime.now(timezone.utc)).year
        try:
            for v in variantes_placa(placa):
                primero = await self._atm(v, actual)
                if not primero:
                    continue
                resto = await asyncio.gather(*[self._atm(v, a) for a in range(actual - 1, ATM_DESDE - 1, -1)], return_exceptions=True)
                vistas, revisiones = set(), []
                for x in [primero, *resto]:
                    for r in (x or {}).get("revisiones", []) if isinstance(x, dict) else []:
                        k = f"{r['fecha']}|{r['revision']}|{r['estado']}"
                        if k not in vistas:
                            vistas.add(k)
                            revisiones.append(r)
                revisiones.sort(key=lambda r: r["fecha"], reverse=True)
                self.anotar("atm", True)
                return {"encontrada": True, "registrada": v, "marca": primero["marca"], "modelo": primero["modelo"], "anio": primero["anio"], "revisiones": revisiones, "desde": ATM_DESDE, "hasta": actual}
            self.anotar("atm", True)
            return {"encontrada": False}
        except (asyncio.TimeoutError, ClientError, OSError):
            self.anotar("atm", False, "sin respuesta")
            return {"encontrada": False, "error": "ATM Guayaquil no respondió."}

    # AMT Quito ────────────────────────────────────
    async def _amt(self, ruta: str, cuerpo: dict, ms: int = 20000) -> dict | None:
        _, j = await self._json("POST", f"{AMT}/{ruta}", ms, json=cuerpo)
        return j.get("retorno") if isinstance(j, dict) and j.get("codRetorno") == "0001" else None

    async def amt(self, placa: str) -> dict:
        try:
            for v in variantes_placa(placa):
                datos = await self._amt("vehiculo/getData", {"dato": v, "tipo": "0"}, 12000)
                veh = (datos or {}).get("vehiculo")
                if not veh:
                    continue
                todas = [{**r, "fecha": fecha_valida(r.get("fechaPresentacion"))} for r in datos.get("revisiones") or []]
                presentadas = [r for r in todas if r["fecha"] and r.get("codRevision")][:AMT_MAX_DETALLES]
                detalles: dict = {}
                for i in range(0, len(presentadas), 6):  # de 6 en 6 para no saturar el servicio de la AMT
                    grupo = presentadas[i:i + 6]
                    res = await asyncio.gather(*[self._amt("revision/getCabecera", {"numVehiculo": veh["numVehiculo"], "codRevision": r["codRevision"]}) for r in grupo], return_exceptions=True)
                    for r, d in zip(grupo, res):
                        if isinstance(d, dict):
                            detalles[r["codRevision"]] = leer_detalle_amt(d)
                revisiones = []
                for r in todas:
                    d = detalles.get(r.get("codRevision")) or {}
                    revisiones.append({"fecha": r["fecha"], "vence": fecha_valida(r.get("fechaVencimiento")), "estado": str(r.get("estadoRevision") or "").strip(),
                                       "centro": str(r.get("centroRevision") or "").strip() or None, "intento": int(r.get("numRevision") or 0) or None,
                                       "kilometraje": d.get("kilometraje"), "certificado": d.get("certificado"), "pruebas": d.get("pruebas", 0),
                                       "defectos": d.get("defectos", []), "mediciones": d.get("mediciones", [])})
                ultima = next((i for i, r in enumerate(revisiones) if r["fecha"] and r["pruebas"]), -1)
                for i, r in enumerate(revisiones):
                    if i != ultima:
                        r.pop("mediciones", None)
                self.anotar("amt", True)
                return {"encontrada": True, "registrada": v, "vehiculo": {
                    "marca": veh.get("marca") or None, "modelo": veh.get("modelo") or None, "anio": veh.get("anio") or None, "tipo": veh.get("tipo") or None,
                    "subtipo": veh.get("subTipo") or None, "placaAnterior": veh.get("placaAnt") or None, "chasis": veh.get("chasis") or None, "motor": veh.get("motor") or None},
                    "revisiones": revisiones}
            self.anotar("amt", True)
            return {"encontrada": False}
        except (asyncio.TimeoutError, ClientError, OSError):
            self.anotar("amt", False, "sin respuesta (la AMT solo atiende conexiones desde Ecuador)")
            return {"encontrada": False, "error": "La AMT de Quito no respondió."}


def resumir_pagos(pagos: list) -> dict:
    fechas = sorted(str(p.get("fechaDePago") or "") for p in pagos if p.get("fechaDePago"))
    traspasos = sorted({str(p.get("fechaDePago") or "")[:10] for p in pagos if re.search("TRANSFER", str(p.get("tipoDeuda") or ""), re.I) and p.get("fechaDePago")})
    return {"totalPagos": len(pagos), "traspasos": len(traspasos), "ultimoTraspaso": traspasos[-1] if traspasos else None,
            "primerPago": fechas[0][:10] if fechas else None, "ultimoPago": fechas[-1][:10] if fechas else None}


def sin_etiquetas(s: str) -> str:
    s = re.sub(r"<[^>]*>", " ", s).replace("&nbsp;", " ").replace("&iacute;", "í").replace("&Ntilde;", "Ñ")
    return re.sub(r"\s+", " ", s).strip()


def leer_atm(html: str) -> dict | None:
    """Lee la página de ATM: datos del vehículo y filas de la tabla de revisiones (no abre reportes: traen datos del dueño)."""
    texto = sin_etiquetas(html)

    def dato(patron: str) -> str:
        m = re.search(patron, texto)
        return m[1].strip() if m else ""

    marca = dato(r"MARCA\s*:\s*(.+?)\s+MODELO\s*:")
    if not marca:
        return None
    revisiones = []
    partes = re.split(r"<tbody[^>]*>", html, flags=re.I)
    cuerpo = re.split(r"</tbody>", partes[1], flags=re.I)[0] if len(partes) > 1 else ""
    for fila in re.split(r"<tr[^>]*>", cuerpo, flags=re.I)[1:]:
        celdas = [sin_etiquetas(m) for m in re.findall(r"<td[^>]*>([\s\S]*?)</td>", fila, flags=re.I)]
        if len(celdas) >= 4 and re.search(r"\d{2}-\d{2}-\d{4}", celdas[1]):
            d, m, a = celdas[1].split("-")[:3]
            revisiones.append({"observacion": celdas[0], "fecha": f"{a}-{m}-{d}", "estado": celdas[2], "revision": int(celdas[3]) if celdas[3].isdigit() else None})
    return {"marca": marca, "modelo": dato(r"MODELO\s*:\s*(.+?)\s+AÑO\s*:"), "anio": dato(r"AÑO\s*:\s*(\d{4})"), "revisiones": revisiones}


def medicion_amt(d: dict, tipo: str) -> dict:
    unidad = d.get("unidadMedida")
    valor = None
    if unidad and unidad != "***":
        try:
            n = float(d.get("valorMedido"))
            valor = f"{n:,.3f}".rstrip("0").rstrip(".").replace(",", "X").replace(".", ",").replace("X", ".") + f" {unidad}"
        except (TypeError, ValueError):
            valor = f"{d.get('valorMedido')} {unidad}"
    return {"tipo": tipo, "elemento": str(d.get("descripcionMaquina") or "").strip(), "resultado": str(d.get("descCausa") or "").strip(),
            "defecto": d.get("codigoCausa") != "OK", "valor": valor, "nota": str(d.get("descripcion") or "").strip() or None}


def leer_detalle_amt(det: dict) -> dict | None:
    rev = (det or {}).get("revision")
    if not rev:
        return None
    mediciones = [medicion_amt(d, tipo) for k, tipo in TIPOS_DEFECTO.items() for d in det.get(k) or []]
    km = re.sub(r"\D", "", str(rev.get("kilometraje") or ""))
    return {"kilometraje": int(km) if km and int(km) > 0 else None, "certificado": rev.get("numCertificado") or None, "adhesivo": rev.get("numAdhesivo") or None,
            "emision": fecha_valida(rev.get("fechaEmision")), "pruebas": len(mediciones), "defectos": [m for m in mediciones if m["defecto"]], "mediciones": mediciones}


# ───────────────────────────── Almacenamiento ─────────────────────────────

# Campos cuyo historial se guarda (precio, precio anterior, datos que completa el vendedor y correcciones)
CAMPOS_HISTORIAL = ("precio", "precioAnterior", "deudaAnterior", "version", "kilometraje", "color", "transmision", "combustible", "destacados", "deudas",
                    "negociable", "estado", "decirVendido", "manual", "detalles", "visita", "pruebaManejo", "soloContado", "aire")
# Campos que la app llena con valores por defecto: si difieren no se tratan como conflicto (el servidor conserva el suyo)
CAMPOS_POR_DEFECTO = ("deudas", "negociable", "estado", "decirVendido")
UMBRAL_PARECIDA = 4  # bits de diferencia (de 64) entre huellas visuales: la misma foto con otro tamaño o compresión da 0–3


def distancia_huellas(a: str, b: str) -> int:
    try:
        return bin(int(a, 16) ^ int(b, 16)).count("1")
    except (TypeError, ValueError):
        return 64


def vacio(v: Any) -> bool:
    return v is None or v == "" or v == [] or v == {}


# Lo que el servidor pone solo: no cuenta para saber si un vehículo cambió de verdad («vendidoEl» solo cambia junto con «estado»)
IGNORAR_AL_COMPARAR = ("actualizado", "edicion", "vendidoEl")

# Lo que un cliente pregunta antes de venir (contrato 15). Lo lee Órbita; no sale en el PDF, las fichas ni las fotos. Sin anotar no
# se guarda: que falte significa «no se sabe», nunca «no». Los mismos valores están en src/contrato.json (atencion)
ATENCION = {"visita": ("patio", "cita", "no"), "pruebaManejo": ("si", "no"), "soloContado": ("si", "no"),
            "aire": ("funciona", "mantenimiento", "no")}
TIPOS_DETALLE = ("pintura", "golpe", "llantas", "motor", "mantenimiento", "interior", "otro")
MAX_DETALLES = 20
CAMPOS_ATENCION = ("detalles", *ATENCION)


def sin_anotar_fuera(u: dict) -> dict:
    """Los datos de atención vacíos no se guardan: así «sin anotar» se escribe de una sola forma."""
    return {k: v for k, v in u.items() if k not in CAMPOS_ATENCION or not vacio(v)}


def con_fecha_de_venta(antes: dict | None, u: dict) -> dict:
    """«vendidoEl»: cuándo pasó a vendido (UTC). La pone el servidor, nunca un teléfono: al venderse se sella, guardar otra vez no la
    mueve y si vuelve a la venta se quita. Un vehículo que entra ya vendido no tiene fecha: no se sabe, y no se inventa."""
    sello = (antes or {}).get("vendidoEl") or u.get("vendidoEl")
    u = {k: v for k, v in u.items() if k != "vendidoEl"}
    if u.get("estado") != "vendido":
        return u
    if antes is not None and antes.get("estado") != "vendido":
        sello = ahora_iso()
    return {**u, "vendidoEl": sello} if sello else u


def mismo_contenido(a: dict, b: dict) -> bool:
    quitar = lambda d: {k: v for k, v in d.items() if k not in IGNORAR_AL_COMPARAR}  # noqa: E731
    return quitar(a) == quitar(b)


def con_decir_vendido(u: dict) -> dict:
    """«decirVendido»: ¿Órbita les puede decir a los clientes que se vendió? Siempre sale como sí o no, y solo puede ser sí en
    un vendido: si deja de estarlo vuelve a no. Un vehículo guardado antes del contrato 12 no lo tiene y vale no."""
    return {**u, "decirVendido": u.get("estado") == "vendido" and u.get("decirVendido") is True}


# Lo que cambia sin que se note en el PDF, las fichas ni las fotos con precio: los momentos en que se guardó y los códigos que el SRI
# inventa en cada consulta. La misma lista está en src/contrato.json (noSeVeEnElPdf) y la usa la app para no rehacer en vano.
NO_SE_VE = ("actualizado", "edicion", "decirVendido", "vendidoEl", "detalles", "visita", "pruebaManejo", "soloContado", "aire", "codigoRubro", "codigoConsultaComponente")


def lo_que_se_ve(v: Any) -> Any:
    if isinstance(v, dict):
        return {k: lo_que_se_ve(x) for k, x in v.items() if k not in NO_SE_VE and k != "consultado"}
    return [lo_que_se_ve(x) for x in v] if isinstance(v, list) else v


def en_enteros(precio: Any) -> int:
    """El precio como lo redondea la app (Math.round). No round(): Python lleva 2100,5 a 2100 y la app a 2101, y nunca coincidirían."""
    return math.floor(float(precio or 0) + 0.5)


def sale_en_general(u: dict) -> bool:
    """¿Sale en el catálogo general en PDF? Solo los carros disponibles, lo que se ve al abrir el catálogo (= delGeneral() de
    src/catalogo/inventario.ts). Un reservado ya no se le vende a nadie más (pedido del dueño, 2026-12-24)."""
    return (u.get("estado") or "disponible") == "disponible" and not datos.es_moto(u)


# Avisos del momento, no datos del vehículo: el servidor los pone y los quita. La copia vieja de un teléfono no los devuelve
# (RC-31; la misma lista está en src/catalogo/migracion.ts)
AVISOS_TEMPORALES = ("error", "deudaAnterior")


def completar_unidad(actual: dict | None, nueva: dict) -> tuple[dict, list[str], list[dict]]:
    """Une lo que llega de un teléfono con lo que ya tiene el servidor SIN perder nada: lo vacío se completa, los puntos
    a favor se suman, la consulta oficial más reciente gana y, si un dato distinto ya existe, se conserva el del servidor y
    se informa como conflicto (para revisarlo; nunca gana «el último que sincronizó»)."""
    if actual is None:
        return dict(nueva), [k for k in nueva if not vacio(nueva.get(k)) and k not in ("placa", "actualizado")], []
    unida, completados, conflictos = dict(actual), [], []
    for k, v in nueva.items():
        if k in ("placa", "actualizado", "vendidoEl", *AVISOS_TEMPORALES) or vacio(v):
            continue
        a = actual.get(k)
        if k == "agregado":
            unida[k] = min(a, v) if a and v else (a or v)
        elif k in ("consulta", "amt"):
            if vacio(a) or str((v or {}).get("consultado", "")) > str((a or {}).get("consultado", "")):
                completados.append(f"{k} (más reciente)" if not vacio(a) else k)
                unida[k] = v
        elif k == "destacados":
            lineas = [x for x in str(a or "").splitlines() if x.strip()]
            nuevas = [x for x in str(v).splitlines() if x.strip() and x.strip() not in {y.strip() for y in lineas}]
            if nuevas:
                unida[k] = "\n".join(lineas + nuevas)
                completados.append(k)
        elif k == "manual" and isinstance(v, dict):
            m = dict(a or {})
            for campo, valor in v.items():
                if vacio(valor):
                    continue
                if vacio(m.get(campo)):
                    m[campo] = valor
                    completados.append(f"manual.{campo}")
                elif m[campo] != valor:
                    conflictos.append({"campo": f"manual.{campo}", "servidor": m[campo], "recibido": valor})
            unida[k] = m
        elif vacio(a):
            unida[k] = v
            completados.append(k)
        elif a != v and k not in CAMPOS_POR_DEFECTO:
            conflictos.append({"campo": k, "servidor": a, "recibido": v})
    return unida, completados, conflictos


class Almacen:
    """SQLite (caché de consultas, catálogo, fotos) + archivos de fotos. Un solo archivo de base: fácil de respaldar."""

    def __init__(self, carpeta: Path):
        carpeta.mkdir(parents=True, exist_ok=True)
        (carpeta / "fotos").mkdir(exist_ok=True)
        self.carpeta = carpeta
        self.db = sqlite3.connect(carpeta / "autopublicador.db", check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS cache (clave TEXT PRIMARY KEY, cuerpo TEXT NOT NULL, guardado REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS unidades (placa TEXT PRIMARY KEY, datos TEXT NOT NULL, actualizado TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS fotos (id TEXT PRIMARY KEY, placa TEXT NOT NULL, orden INTEGER NOT NULL, ancho INTEGER, alto INTEGER, bytes INTEGER, creado TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS meta (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS cambios (id INTEGER PRIMARY KEY AUTOINCREMENT, momento TEXT NOT NULL, placa TEXT, tipo TEXT NOT NULL,
                                                detalle TEXT, origen TEXT);
            CREATE INDEX IF NOT EXISTS cambios_placa ON cambios (placa, id);
            -- Operaciones ya hechas (X-Operacion): un reintento de la cola sin conexión recibe la misma respuesta y no repite nada
            CREATE TABLE IF NOT EXISTS operaciones (id TEXT PRIMARY KEY, momento TEXT NOT NULL, estado INTEGER NOT NULL, cuerpo TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS operaciones_momento ON operaciones (momento);
            -- Lo quitado del catálogo: el vehículo y la lista de sus fotos (los archivos van a papelera/), 30 días
            CREATE TABLE IF NOT EXISTS papelera (placa TEXT NOT NULL, quitado TEXT NOT NULL, datos TEXT NOT NULL, fotos TEXT NOT NULL,
                                                 origen TEXT, PRIMARY KEY (placa, quitado));
            -- Historial ACUMULADO de placas consultadas por el equipo: una fila por placa (consultarla otra vez no duplica)
            CREATE TABLE IF NOT EXISTS placas_vistas (placa TEXT PRIMARY KEY, vehiculo TEXT NOT NULL, primera TEXT NOT NULL,
                                                      ultima TEXT NOT NULL, veces INTEGER NOT NULL, origen TEXT);
            -- Vendedores (v0.43): cada uno con su clave. Solo se guarda la huella SHA-256 de la clave (se muestra una sola vez)
            CREATE TABLE IF NOT EXISTS vendedores (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, huella TEXT NOT NULL UNIQUE,
                                                   creado TEXT NOT NULL, revocado TEXT);
            -- Cómo ingresó cada vehículo (CAT-09): privado del administrador; nunca va en el catálogo, el PDF ni el anuncio
            CREATE TABLE IF NOT EXISTS ingresos (placa TEXT PRIMARY KEY, datos TEXT NOT NULL, actualizado TEXT NOT NULL);
            -- Precio mínimo (contrato 15): hasta dónde se puede bajar. Aparte del vehículo, que viaja a todos los teléfonos: así no hay
            -- forma de que llegue a un vendedor, al PDF ni a una foto
            CREATE TABLE IF NOT EXISTS minimos (placa TEXT PRIMARY KEY, precio NUMERIC NOT NULL, actualizado TEXT NOT NULL);
            -- Foto con precio de cada vehículo (v0.45): la dibuja la app en «General» y la sube; Órbita la manda por WhatsApp
            CREATE TABLE IF NOT EXISTS tarjetas (placa TEXT PRIMARY KEY, huella TEXT NOT NULL, archivo TEXT NOT NULL,
                                                 precio INTEGER NOT NULL, hecha TEXT NOT NULL, foto TEXT);
            -- Catálogo en PDF (v0.47): el general y la ficha de cada vehículo, dibujados por la app con las hojas del
            -- catálogo y subidos para que Órbita los mande tal cual. clave: «general» o la placa
            CREATE TABLE IF NOT EXISTS pdfs (clave TEXT PRIMARY KEY, huella TEXT NOT NULL, archivo TEXT NOT NULL,
                                             firma TEXT NOT NULL, hecho TEXT NOT NULL);
        """)
        self._migrar_esquema()
        datos.crear(self.db)  # bitácora permanente (la primera vez se reconstruye con lo que había)
        ent.crear(self.db)  # registro de lo recibido de la carpeta compartida
        self._sellar_vendidos()
        self.firma_procesado: str | None = None  # firma de la cadena de procesamiento en uso (None: no corre)
        self._visto: tuple = (None, ("", ""))  # la última huella de lo que se ve, para no calcularla si nada cambió
        self.pausa_procesado: str | None = None  # por qué la cadena está esperando (calor, espacio), o None
        self.esperan: dict[str, tuple[float, int, str]] = {}  # foto que espera un modelo, memoria o espacio → (cuándo reintentar, veces, motivo)
        self.trabajando = False  # la cadena está recorriendo fotos ahora (no dormida ni esperando)
        self.progreso: dict[str, dict] = {}  # foto que se está preparando ahora → etapa real (procesado.ETAPAS); solo en memoria
        self._mantenimiento()
        self.db.commit()

    def _mantenimiento(self):
        """Al encender: la «generación» de los datos (cambia en cada restauración: los teléfonos recargan todo), la caché de
        consultas de más de 7 días y lo que lleva más de 30 días en la papelera (con sus fotos)."""
        if not self.db.execute("SELECT 1 FROM meta WHERE clave='generacion'").fetchone():
            self.db.execute("INSERT INTO meta VALUES ('generacion', ?)", (uuid.uuid4().hex,))
        self.db.execute("DELETE FROM cache WHERE guardado < ?", (time.time() - 7 * 86400,))
        limite = (datetime.now(timezone.utc) - timedelta(days=PAPELERA_DIAS)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        for placa, quitado in self.db.execute("SELECT placa, quitado FROM papelera WHERE quitado < ?", (limite,)).fetchall():
            shutil.rmtree(self.carpeta_papelera(placa, quitado), ignore_errors=True)
            self.db.execute("DELETE FROM papelera WHERE placa=? AND quitado=?", (placa, quitado))
        # El PDF general guardado antes de la 1.19.0 no vence por actualizar el servidor: su firma traía todo el inventario
        for (firma,) in self.db.execute("SELECT firma FROM pdfs WHERE clave='general' AND (firma LIKE '%:vendido%' OR firma LIKE '%:reservado%')").fetchall():
            self.db.execute("UPDATE pdfs SET firma=? WHERE clave='general'", (self.firma_del_general(firma),))

    def _sellar_vendidos(self):
        """Los vendidos de antes del contrato 15 (o de una copia vieja) toman su fecha de la bitácora. El que no la tiene ahí se queda
        sin fecha. Va también a «cambios», para que Órbita y los teléfonos lo reciban sin recargar todo."""
        for placa, texto in self.db.execute("SELECT placa, datos FROM unidades").fetchall():
            u = json.loads(texto)
            if u.get("estado") != "vendido" or u.get("vendidoEl"):
                continue
            f = self.db.execute("SELECT momento, despues FROM eventos WHERE placa=? AND tipo='estado' ORDER BY id DESC LIMIT 1", (placa,)).fetchone()
            if f and f[1] == "vendido":
                self.db.execute("UPDATE unidades SET datos=? WHERE placa=?", (json.dumps({**u, "vendidoEl": f[0]}, ensure_ascii=False), placa))
                self.db.execute("INSERT INTO cambios (momento, placa, tipo, detalle) VALUES (?, ?, 'cambio', ?)", (ahora_iso(), placa, '{"otros": ["vendidoEl"]}'))

    def recien_vendidos(self, ahora: datetime | None = None) -> dict:
        """Los vendidos hace menos de la ventana. Va una lista entera en cada respuesta (no un sí/no en el vehículo): que se cumpla la
        ventana no es un cambio del vehículo, y quien sincroniza por partes se quedaría con el «sí» para siempre."""
        ahora = ahora or datetime.now(timezone.utc)
        placas = [u["placa"] for u in self.unidades() if (t := datos.a_local(u.get("vendidoEl"))) and ahora - t < timedelta(hours=VENTANA_VENDIDO_H)]
        return {"recienVendidos": sorted(placas), "ventanaVendidoHoras": VENTANA_VENDIDO_H}

    # ── Precio mínimo (contrato 15), solo del administrador ──
    def minimos(self) -> dict[str, float]:
        return datos.minimos_de(self.db)

    def minimos_vigentes(self) -> dict[str, float]:
        """Los que sirven para negociar: de vehículos del catálogo y sin pasar de su precio (si el precio bajó más, ese mínimo ya no vale)."""
        m = self.minimos()
        return {u["placa"]: m[u["placa"]] for u in self.unidades() if u["placa"] in m and m[u["placa"]] <= (u.get("precio") or 0)}

    def guardar_minimo(self, placa: str, precio: float | None, origen: str | None = None) -> None:
        antes = self.minimos().get(placa)
        if antes == precio:
            return
        if precio is None:
            self.db.execute("DELETE FROM minimos WHERE placa=?", (placa,))
        else:
            self.db.execute("INSERT OR REPLACE INTO minimos VALUES (?, ?, ?)", (placa, precio, ahora_iso()))
        datos.registrar(self.db, "minimo", placa=placa, unidad=self.unidad(placa), campo="precioMinimo", antes=antes, despues=precio, dispositivo=origen)
        # «cambios» lo lee todo el equipo: dice que algo cambió (Órbita vuelve a leer), sin el monto
        self.db.execute("INSERT INTO cambios (momento, placa, tipo, origen) VALUES (?, ?, 'minimo', ?)", (ahora_iso(), placa, (origen or "")[:64] or None))
        self.db.commit()

    def placa_vista(self, placa: str, vehiculo: str, origen: str | None = None) -> dict:
        """Anota que alguien del equipo consultó la placa: la primera vez la crea, después suma una vez y actualiza la
        fecha (y el vehículo solo si llega uno con datos: una consulta sin respuesta no borra lo que ya se sabía)."""
        ahora, vehiculo = ahora_iso(), (vehiculo or "").strip()[:120]
        self.db.execute("""INSERT INTO placas_vistas VALUES (?, ?, ?, ?, 1, ?)
                           ON CONFLICT(placa) DO UPDATE SET ultima=excluded.ultima, veces=veces+1, origen=excluded.origen,
                           vehiculo=CASE WHEN excluded.vehiculo <> '' THEN excluded.vehiculo ELSE vehiculo END""",
                        (placa, vehiculo, ahora, ahora, (origen or "")[:64] or None))
        datos.registrar(self.db, "consulta", placa=placa, vehiculo=vehiculo or None, valor=1.0, dispositivo=origen)
        self.db.commit()
        p, v, pr, ul, n, o = self.db.execute("SELECT * FROM placas_vistas WHERE placa=?", (placa,)).fetchone()
        return {"placa": p, "vehiculo": v, "primera": pr, "ultima": ul, "veces": n, "origen": o}

    def anotar_fuente(self, placa: str, fuente: str, r: dict, ms: float):
        """Bitácora: cómo respondió una fuente oficial (para medir su salud: éxito y tiempo de respuesta)."""
        error = str(r.get("error") or "")
        resultado = "encontrada" if r.get("encontrada") else "no registrada" if re.search(r"no (tiene|est|encontr|registr)", error, re.I) else "falló"
        datos.registrar(self.db, "fuente", placa=placa, campo=fuente, despues=resultado, valor=round(ms),
                        detalle={"incompleto": True} if r.get("incompleto") else None)
        self.db.commit()

    # ── Vendedores (roles, v0.43) ──
    def vendedor_por_clave(self, clave: str) -> dict | None:
        """El vendedor vigente con esa clave, o None. Se busca por la huella: la clave no está guardada en ningún lado."""
        if not clave.startswith(PREFIJO_VENDEDOR):
            return None
        f = self.db.execute("SELECT id, nombre FROM vendedores WHERE huella=? AND revocado IS NULL",
                            (hashlib.sha256(clave.encode()).hexdigest(),)).fetchone()
        return {"id": f[0], "nombre": f[1]} if f else None

    def vendedores(self) -> list[dict]:
        filas = self.db.execute("SELECT id, nombre, creado, revocado FROM vendedores ORDER BY revocado IS NOT NULL, creado").fetchall()
        return [{"id": i, "nombre": n, "creado": c, "revocado": r} for i, n, c, r in filas]

    def crear_vendedor(self, nombre: str) -> tuple[dict, str]:
        """(vendedor, clave). La clave se devuelve UNA vez: después solo queda su huella."""
        if any(v["nombre"].casefold() == nombre.casefold() and not v["revocado"] for v in self.vendedores()):
            raise ValueError(f"Ya hay un vendedor activo llamado «{nombre}».")
        clave = PREFIJO_VENDEDOR + secrets.token_urlsafe(18)
        v = {"id": uuid.uuid4().hex, "nombre": nombre, "creado": ahora_iso(), "revocado": None}
        self.db.execute("INSERT INTO vendedores VALUES (?, ?, ?, ?, NULL)", (v["id"], nombre, hashlib.sha256(clave.encode()).hexdigest(), v["creado"]))
        datos.registrar(self.db, "vendedor", campo="creado", despues=nombre)
        self.db.commit()
        return v, clave

    def revocar_vendedor(self, ident: str) -> dict | None:
        f = self.db.execute("SELECT nombre FROM vendedores WHERE id=? AND revocado IS NULL", (ident,)).fetchone()
        if not f:
            return None
        self.db.execute("UPDATE vendedores SET revocado=? WHERE id=?", (ahora_iso(), ident))
        datos.registrar(self.db, "vendedor", campo="revocado", despues=f[0])
        self.db.commit()
        return {"id": ident, "nombre": f[0]}

    # ── Ingresos (CAT-09), solo del administrador ──
    def ingresos(self) -> dict[str, dict]:
        return {p: json.loads(d) for p, d in self.db.execute("SELECT placa, datos FROM ingresos")}

    def guardar_ingreso(self, placa: str, nuevo: dict) -> dict | None:
        """Guarda (o, si llega vacío, quita) el ingreso de un vehículo; cada dato que cambia queda en la bitácora."""
        f = self.db.execute("SELECT datos FROM ingresos WHERE placa=?", (placa,)).fetchone()
        antes = json.loads(f[0]) if f else {}
        for campo in sorted(set(antes) | set(nuevo)):
            if campo != "actualizado" and antes.get(campo) != nuevo.get(campo):
                datos.registrar(self.db, "ingreso", placa=placa, unidad=self.unidad(placa), campo=campo, antes=antes.get(campo), despues=nuevo.get(campo))
        if not nuevo:
            self.db.execute("DELETE FROM ingresos WHERE placa=?", (placa,))
            self.db.commit()
            return None
        nuevo = {**nuevo, "actualizado": ahora_iso()}
        self.db.execute("INSERT OR REPLACE INTO ingresos VALUES (?, ?, ?)", (placa, json.dumps(nuevo, ensure_ascii=False), nuevo["actualizado"]))
        self.db.commit()
        return nuevo

    def placas_vistas(self, limite: int = 2000) -> list[dict]:
        filas = self.db.execute("SELECT placa, vehiculo, primera, ultima, veces FROM placas_vistas ORDER BY ultima DESC LIMIT ?", (limite,)).fetchall()
        return [{"placa": p, "vehiculo": v, "primera": pr, "ultima": ul, "veces": n} for p, v, pr, ul, n in filas]

    def generacion(self) -> str:
        return self.db.execute("SELECT valor FROM meta WHERE clave='generacion'").fetchone()[0]

    def carpeta_papelera(self, placa: str, quitado: str) -> Path:
        return self.carpeta / "papelera" / f"{placa}-{re.sub(r'[^0-9]', '', quitado)[:17]}"

    def _migrar_esquema(self):
        """Sin borrar nada: agrega a «fotos» la huella de contenido (sha256), la visual (huella) y el dispositivo de origen,
        y calcula la sha256 de las fotos que ya estaban (lee cada archivo una sola vez)."""
        columnas = {f[1] for f in self.db.execute("PRAGMA table_info(fotos)")}
        for col in ("sha256", "huella", "origen", "encuadre", "procesado"):  # encuadre: JSON del vehículo (encuadre.py) · procesado: foto para Marketplace (procesado.py)
            if col not in columnas:
                self.db.execute(f"ALTER TABLE fotos ADD COLUMN {col} TEXT")
        self.db.execute("CREATE INDEX IF NOT EXISTS fotos_placa_sha ON fotos (placa, sha256)")
        for ident, placa in self.db.execute("SELECT id, placa FROM fotos WHERE sha256 IS NULL").fetchall():
            if not (placa_valida(placa) and ID_FOTO.fullmatch(ident or "")):
                continue
            ruta = self.ruta_foto(placa, ident)
            if ruta.exists():
                self.db.execute("UPDATE fotos SET sha256=? WHERE id=?", (hashlib.sha256(ruta.read_bytes()).hexdigest(), ident))

    def anotar_cambio(self, placa: str | None, tipo: str, detalle: Any = None, origen: str | None = None, unidad: dict | None = None):
        """Historial de lo que cambió (precio, datos, fotos, uniones…) con el dispositivo de origen. Sin claves ni secretos.
        Además pasa a la bitácora de auditoría (datos.py), que no se recorta. «unidad»: el vehículo cuando ya no está en la base."""
        self.db.execute("INSERT INTO cambios (momento, placa, tipo, detalle, origen) VALUES (?, ?, ?, ?, ?)",
                        (ahora_iso(), placa, tipo, json.dumps(detalle, ensure_ascii=False) if detalle is not None else None, (origen or "")[:64] or None))
        datos.desde_cambio(self.db, placa, tipo, detalle, origen, unidad if unidad is not None else (self.unidad(placa) if placa else None))
        # Retención: los 20 000 cambios más recientes (unos pocos MB)
        self.db.execute("DELETE FROM cambios WHERE id <= (SELECT MAX(id) FROM cambios) - 20000")

    def cambios(self, placa: str | None = None, limite: int = 200) -> list[dict]:
        sql, args = "SELECT momento, placa, tipo, detalle, origen FROM cambios", ()
        if placa:
            sql, args = sql + " WHERE placa=?", (placa,)
        filas = self.db.execute(sql + " ORDER BY id DESC LIMIT ?", (*args, max(1, min(limite, 1000)))).fetchall()
        return [{"momento": m, "placa": p, "tipo": t, "detalle": json.loads(d) if d else None, "origen": o} for m, p, t, d, o in filas]

    def instantanea(self, motivo: str) -> Path:
        """Copia coherente de la base antes de una operación delicada (unir vehículos, restaurar…). Se guardan las 20 últimas."""
        carpeta = self.carpeta / "seguridad"
        carpeta.mkdir(exist_ok=True)
        destino = carpeta / f"{motivo}-{datetime.now().strftime('%Y-%m-%d_%H%M%S_%f')}.db"
        copia = sqlite3.connect(destino)  # «with» no cierra la conexión en sqlite3: se cierra a mano (si no, el archivo queda abierto)
        try:
            self.db.backup(copia)
        finally:
            copia.close()
        for viejo in sorted(carpeta.glob("*.db"))[:-20]:
            viejo.unlink(missing_ok=True)
        return destino

    # Revisión: sube con cada cambio del catálogo o fotos (los clientes la usan para saber si se perdieron algo)
    def revision(self) -> int:
        f = self.db.execute("SELECT valor FROM meta WHERE clave='revision'").fetchone()
        return int(f[0]) if f else 0

    def subir_revision(self) -> int:
        r = self.revision() + 1
        self.db.execute("INSERT OR REPLACE INTO meta VALUES ('revision', ?)", (str(r),))
        self.db.commit()
        return r

    def cache_leer(self, clave: str) -> dict | None:
        f = self.db.execute("SELECT cuerpo, guardado FROM cache WHERE clave=?", (clave,)).fetchone()
        return json.loads(f[0]) if f and time.time() - f[1] < CACHE_SEGUNDOS else None

    def cache_guardar(self, clave: str, cuerpo: dict):
        self.db.execute("INSERT OR REPLACE INTO cache VALUES (?, ?, ?)", (clave, json.dumps(cuerpo, ensure_ascii=False), time.time()))
        self.db.commit()

    def unidades(self) -> list[dict]:
        return [con_decir_vendido(json.loads(f[0])) for f in self.db.execute("SELECT datos FROM unidades ORDER BY actualizado")]

    def unidad(self, placa: str) -> dict | None:
        f = self.db.execute("SELECT datos FROM unidades WHERE placa=?", (placa,)).fetchone()
        return con_decir_vendido(json.loads(f[0])) if f else None

    def guardar_unidad(self, u: dict, origen: str | None = None) -> dict:
        """Guarda y devuelve el vehículo. «edicion» la pone el servidor (sube con cada cambio real): los teléfonos la mandan
        de vuelta para saber si alguien más lo cambió mientras tanto. Si nada cambió, no se crea otra edición."""
        antes = self.unidad(u["placa"])
        u = con_fecha_de_venta(antes, sin_anotar_fuera(con_decir_vendido(u)))
        if antes is not None and mismo_contenido(antes, u):
            return antes
        u = {**u, "edicion": int((antes or {}).get("edicion") or 0) + 1}
        self.db.execute("INSERT OR REPLACE INTO unidades VALUES (?, ?, ?)", (u["placa"], json.dumps(u, ensure_ascii=False), ahora_iso()))
        if antes is None:
            self.anotar_cambio(u["placa"], "alta", {"precio": u.get("precio")}, origen)
        else:
            difs = {k: [antes.get(k), u.get(k)] for k in CAMPOS_HISTORIAL if antes.get(k) != u.get(k)}
            if (antes.get("consulta") or {}).get("consultado") != (u.get("consulta") or {}).get("consultado"):
                difs["consulta"] = "actualizada"
            # Todo cambio real queda en el historial (la sincronización incremental de los teléfonos se guía por él)
            otros = sorted(k for k in set(antes) | set(u) if k not in IGNORAR_AL_COMPARAR and k not in difs and antes.get(k) != u.get(k))
            if difs or otros:
                self.anotar_cambio(u["placa"], "cambio", {**difs, **({"otros": otros} if otros else {})}, origen)
        self.db.commit()
        return u

    # Sincronización incremental: el número del último cambio es el «hasta» que guarda cada teléfono
    def ultimo_cambio(self) -> int:
        return int(self.db.execute("SELECT COALESCE(MAX(id), 0) FROM cambios").fetchone()[0])

    def cambios_desde(self, desde: int) -> dict:
        """Lo que cambió desde el cambio «desde»: el estado actual de cada vehículo tocado (o que se quitó) y sus fotos.
        Si el historial ya no llega tan atrás (se conservan 20 000), se pide cargar todo."""
        hasta = self.ultimo_cambio()
        primero = int(self.db.execute("SELECT COALESCE(MIN(id), 0) FROM cambios").fetchone()[0])
        if desde < 0 or (desde and primero and desde < primero - 1) or desde > hasta:
            return {"completo": True, "hasta": hasta, "generacion": self.generacion()}
        placas = [p for (p,) in self.db.execute("SELECT DISTINCT placa FROM cambios WHERE id > ? AND placa IS NOT NULL", (desde,))]
        unidades, borradas = [], []
        for p in placas:
            u = self.unidad(p)
            (unidades.append(u) if u else borradas.append(p))
        return {"hasta": hasta, "generacion": self.generacion(), "unidades": unidades, "borradas": borradas,
                "fotos": {u["placa"]: self.fotos(u["placa"]) for u in unidades}, "tarjetas": self.tarjetas([u["placa"] for u in unidades]),
                **self.recien_vendidos(), **self.con_negocio()}

    # Datos del negocio (v0.46): los mismos del perfil y los ajustes con que la app del administrador dibuja las fotos con
    # precio y el PDF. Los sube esa app; Órbita los lee aquí en vez de tenerlos escritos a mano.
    def negocio(self) -> dict | None:
        f = self.db.execute("SELECT valor FROM meta WHERE clave='negocio'").fetchone()
        return json.loads(f[0]) if f else None

    def con_negocio(self) -> dict:
        """Lo que lee Órbita. El horario y las ventajas se guardan junto a ellos pero son solo para dibujar el PDF (dibujante.py)."""
        n = self.negocio()
        return {"negocio": {k: n.get(k) for k in CAMPOS_NEGOCIO}} if n else {}

    def guardar_negocio(self, n: dict, origen: str | None) -> bool:
        """Guarda los datos del negocio; True si cambiaron (solo entonces se anota el cambio y sube el «hasta»). Lo que no llega (una app
        anterior no manda el horario ni las ventajas) se conserva."""
        antes = self.negocio()
        n = {**(antes or {}), **n}
        if n == antes:
            return False
        self.db.execute("INSERT OR REPLACE INTO meta VALUES ('negocio', ?)", (json.dumps(n, ensure_ascii=False),))
        self.anotar_cambio(None, "negocio", n, origen)
        self.db.commit()
        return True

    # Operaciones idempotentes (X-Operacion): se recuerdan 30 días
    def operacion(self, ident: str) -> tuple[int, str] | None:
        f = self.db.execute("SELECT estado, cuerpo FROM operaciones WHERE id=?", (ident,)).fetchone()
        return (int(f[0]), f[1]) if f else None

    def guardar_operacion(self, ident: str, estado: int, cuerpo: str):
        self.db.execute("INSERT OR IGNORE INTO operaciones VALUES (?, ?, ?, ?)", (ident, ahora_iso(), estado, cuerpo))
        limite = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        self.db.execute("DELETE FROM operaciones WHERE momento < ?", (limite,))
        self.db.commit()

    def borrar_unidad(self, placa: str, origen: str | None = None, motivo: dict | None = None):
        """Quitar del catálogo NO borra: el vehículo y sus fotos van a la papelera 30 días (se devuelven con un toque)."""
        u, fotos = self.unidad(placa), self.fotos(placa)
        if u is not None or fotos:
            quitado = ahora_iso()
            destino = self.carpeta_papelera(placa, quitado)
            destino.mkdir(parents=True, exist_ok=True)
            for f in fotos:
                archivo = self.ruta_foto(placa, f["id"])
                if archivo.exists():
                    os.replace(archivo, destino / archivo.name)
            self.db.execute("INSERT OR REPLACE INTO papelera VALUES (?, ?, ?, ?, ?)",
                            (placa, quitado, json.dumps(u or {"placa": placa}, ensure_ascii=False), json.dumps(fotos, ensure_ascii=False),
                             (origen or "")[:64] or None))
            self.db.execute("DELETE FROM fotos WHERE placa=?", (placa,))
        self.db.execute("DELETE FROM unidades WHERE placa=?", (placa,))
        self.anotar_cambio(placa, "baja", {**(motivo or {}), "papelera": bool(u is not None or fotos)}, origen, unidad=u)
        self.db.commit()
        try:
            (self.carpeta / "fotos" / placa).rmdir()
        except OSError:
            pass
        shutil.rmtree(self.carpeta.parent / "fotos-reducidas" / placa, ignore_errors=True)  # se regeneran si vuelve
        shutil.rmtree(self.carpeta.parent / "fotos-procesadas" / placa, ignore_errors=True)
        self.db.execute("DELETE FROM tarjetas WHERE placa=?", (placa,))  # la foto con precio se rehace si vuelve
        self.db.commit()
        shutil.rmtree(self.carpeta.parent / "fotos-tarjetas" / placa, ignore_errors=True)
        self.quitar_pdf(placa)  # su ficha en PDF; el general deja de valer solo (cambió el inventario)

    def papelera_lista(self) -> list[dict]:
        filas = self.db.execute("SELECT placa, quitado, datos, fotos FROM papelera ORDER BY quitado DESC").fetchall()
        return [{"placa": p, "quitado": q, "unidad": json.loads(d), "fotos": len(json.loads(f))} for p, q, d, f in filas]

    def devolver_de_papelera(self, placa: str, quitado: str, origen: str | None = None) -> dict:
        fila = self.db.execute("SELECT datos, fotos FROM papelera WHERE placa=? AND quitado=?", (placa, quitado)).fetchone()
        if not fila:
            raise LookupError("Ya no está en la papelera.")
        if self.unidad(placa) is not None:
            raise ValueError("Ese vehículo ya está otra vez en el catálogo: no se pisa. Revísalo ahí.")
        u, fotos = json.loads(fila[0]), json.loads(fila[1])
        carpeta = self.carpeta_papelera(placa, quitado)
        (self.carpeta / "fotos" / placa).mkdir(parents=True, exist_ok=True)
        for f in fotos:
            archivo = carpeta / f"{f['id']}.jpg"
            if not archivo.exists():
                continue
            os.replace(archivo, self.ruta_foto(placa, f["id"]))
            self.db.execute("INSERT OR REPLACE INTO fotos (id, placa, orden, ancho, alto, bytes, creado, sha256, huella, origen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                            (f["id"], placa, f.get("orden", 0), f.get("ancho"), f.get("alto"), f.get("bytes"), f.get("creado") or ahora_iso(),
                             f.get("sha256"), f.get("huella"), f.get("origen")))
        self.db.execute("DELETE FROM papelera WHERE placa=? AND quitado=?", (placa, quitado))
        guardada = self.guardar_unidad({**u, "placa": placa, "actualizado": ahora_iso()}, origen)
        self.anotar_cambio(placa, "devuelto", {"quitado": quitado}, origen)
        self.db.commit()
        shutil.rmtree(carpeta, ignore_errors=True)
        return guardada

    def quitado_del_catalogo(self, placa: str) -> bool:
        """¿Lo último que pasó con esa placa fue quitarla? (el pase de un teléfono no la debe resucitar)"""
        f = self.db.execute("SELECT tipo FROM cambios WHERE placa=? AND tipo IN ('alta', 'baja', 'devuelto') ORDER BY id DESC LIMIT 1", (placa,)).fetchone()
        return bool(f and f[0] == "baja")

    def fotos(self, placa: str) -> list[dict]:
        filas = self.db.execute("SELECT id, orden, ancho, alto, bytes, sha256, huella, creado, origen, encuadre, procesado FROM fotos WHERE placa=? ORDER BY orden, creado", (placa,)).fetchall()
        return [{"id": i, "placa": placa, "orden": o, "ancho": an, "alto": al, "bytes": b, "sha256": sh, "huella": hu, "creado": cr, "origen": og,
                 "url": f"/fotos/{placa}/{i}.jpg", "encuadre": encuadre_publico(en), "procesada": self.procesada_publica(placa, i, pr)}
                for i, o, an, al, b, sh, hu, cr, og, en, pr in filas]

    # ── Foto para Marketplace (procesado.py). En la columna «procesado» (JSON): NULL = falta procesar ·
    #    {"firma", "estado": "lista", "pasos": [...], "ancho", "alto", "bytes", "ms", "momento"} = hecha con esa cadena ·
    #    {"firma", "estado": "error", "error", "intentos"} = no se pudo (se reintenta hasta 3 veces). Una foto hecha con otra
    #    firma (se agregó o cambió un paso, o se instaló un modelo) vuelve a «pendiente» sola. El archivo va FUERA de datos/
    #    (fotos-procesadas/, como las reducidas): no entra en respaldos y, si se borra, se vuelve a hacer.
    def procesada_publica(self, placa: str, ident: str, texto: str | None) -> dict | None:
        if self.firma_procesado is None:
            return None  # la cadena no corre en este servidor (faltan Pillow o numpy)
        d = json.loads(texto) if texto else {}
        estado = d.get("estado") if d.get("firma") == self.firma_procesado else None
        if estado == "error" and not agotada(d):
            estado = None  # se volverá a intentar
        if estado is None:
            return {"estado": "pendiente", "actualizando": d.get("estado") == "lista",
                    **({"progreso": self.progreso[ident]} if ident in self.progreso else {})}
        if estado == "error":
            return {"estado": "error", "error": d.get("error") or "no se pudo procesar"}
        pasos = {x.get("paso"): x for x in d.get("pasos") or []}
        per = pasos.get("personas") or {}
        return {"estado": "lista", "url": f"/fotos/{placa}/{ident}/marketplace.jpg?v={(d.get('suma') or d.get('momento') or '')[:12]}", "ancho": d.get("ancho"), "alto": d.get("alto"),
                "recortada": "recorte" in (pasos.get("encuadre") or {}), "personasQuitadas": int(per.get("quitadas") or 0),
                "personasFuera": int((pasos.get("encuadre") or {}).get("personasFuera") or 0), "personasVisibles": int(per.get("visibles") or 0),
                "revisar": proc.motivos_para_revisar(d.get("pasos") or [])}

    def sha_de(self, placa: str, ident: str) -> str | None:
        f = self.db.execute("SELECT sha256 FROM fotos WHERE id=? AND placa=?", (ident, placa)).fetchone()
        return f[0] if f else None

    def shas_vigentes(self) -> set[str]:
        """Las fotos del catálogo y las de la papelera (pueden volver): sus versiones finales se conservan en la caché."""
        shas = {x for (x,) in self.db.execute("SELECT sha256 FROM fotos WHERE sha256 IS NOT NULL")}
        for (texto,) in self.db.execute("SELECT fotos FROM papelera"):
            shas |= {f.get("sha256") for f in json.loads(texto or "[]") if f.get("sha256")}
        return shas

    def ruta_procesada(self, placa: str, ident: str) -> Path:
        self.ruta_foto(placa, ident)  # valida placa e identificador
        return self.carpeta.parent / "fotos-procesadas" / placa / f"{ident}.jpg"

    def procesada_entera(self, placa: str, ident: str, d: dict) -> bool:
        """El archivo está y mide lo que se guardó (un apagón puede dejar un archivo cortado o vacío: se rehace)."""
        try:
            return self.ruta_procesada(placa, ident).stat().st_size == int(d.get("bytes") or -1)
        except OSError:
            return False

    def sumas_procesadas(self) -> list[tuple[str, str, Path, str]]:
        """(foto, placa, archivo, suma SHA-256 con que se guardó) de las fotos listas."""
        salida = []
        for ident, placa, texto in self.db.execute("SELECT id, placa, procesado FROM fotos WHERE procesado IS NOT NULL").fetchall():
            d = self.procesado_de(placa, ident)
            if d.get("estado") == "lista" and d.get("suma"):
                salida.append((ident, placa, self.ruta_procesada(placa, ident), d["suma"]))
        return salida

    def limpiar_parciales(self) -> int:
        """Restos de un corte a mitad de una escritura: nunca son fotos válidas (las válidas se renombran al terminar)."""
        n = 0
        for raiz in (self.carpeta / "fotos", self.carpeta.parent / "fotos-procesadas", self.carpeta.parent / "fotos-reducidas"):
            for f in raiz.glob("*/*.parcial"):
                if time.time() - f.stat().st_mtime > 60:  # uno de ahora mismo puede ser de una subida en curso
                    f.unlink(missing_ok=True)
                    n += 1
        return n

    def fotos_por_procesar(self, limite: int = 10) -> list[tuple[str, str]]:
        """Las que faltan, las hechas con otra firma, las que fallaron menos de 3 veces (u 8 cortes) y las listas cuyo archivo se perdió."""
        if self.firma_procesado is None:
            return []
        pendientes = []
        for ident, placa, texto in self.db.execute("SELECT id, placa, procesado FROM fotos ORDER BY creado DESC").fetchall():
            try:
                d = json.loads(texto) if texto else {}
            except ValueError:
                d = {}
            if self.esperan.get(ident, (0,))[0] > time.time():
                continue  # le falta un modelo, memoria o espacio: se reintenta después, sin frenar a las demás
            if d.get("firma") != self.firma_procesado or (d.get("estado") == "error" and not agotada(d)) \
                    or (d.get("estado") == "lista" and not self.procesada_entera(placa, ident, d)):
                if d.get("estado") == "error" and d.get("firma") == self.firma_procesado and time.time() - float(d.get("cuando") or 0) < 60 * int(d.get("intentos") or 1):
                    continue  # espera entre reintentos: 1, 2 y 3 min
                pendientes.append((ident, placa))
            if len(pendientes) >= limite:
                break
        return pendientes

    def tiempos_procesado(self) -> dict:
        """Cuánto tarda una foto la primera vez y cuánto cuando ya estaba hecha (medianas de las fotos actuales)."""
        primera, otra = [], []
        for (texto,) in self.db.execute("SELECT procesado FROM fotos WHERE procesado IS NOT NULL"):
            d = json.loads(texto)
            if d.get("estado") == "lista" and d.get("firma") == self.firma_procesado:
                (otra if d.get("reutilizada") else primera).append(d.get("msReutilizada") if d.get("reutilizada") else d.get("ms"))
        mediana = lambda v: sorted(x for x in v if x is not None)[len(v) // 2] if v and all(x is not None for x in v) else None
        return {"primeraVez": {"fotos": len(primera), "msMediana": mediana(primera)}, "reutilizadas": {"fotos": len(otra), "msMediana": mediana(otra)}}

    def cuentas_procesado(self) -> dict:
        """Cuántas fotos están listas, faltan o no se pudieron, y cuándo terminó la última (¿avanza?)."""
        c = {"listas": 0, "pendientes": 0, "errores": 0, "personasVisibles": 0, "personasQuitadas": 0, "interrumpidas": 0, "ultimaLista": None}
        if self.firma_procesado is None:
            return c
        for (texto,) in self.db.execute("SELECT procesado FROM fotos"):
            d = json.loads(texto) if texto else {}
            estado = d.get("estado") if d.get("firma") == self.firma_procesado else None
            if estado == "lista":
                c["listas"] += 1
                c["ultimaLista"] = max(c["ultimaLista"] or "", d.get("momento") or "") or None
                for per in (x for x in d.get("pasos") or [] if x.get("paso") == "personas"):
                    c["personasVisibles"] += int(per.get("visibles") or 0)
                    c["personasQuitadas"] += int(per.get("quitadas") or 0)
            else:
                c["errores" if estado == "error" and agotada(d) else "pendientes"] += 1
                c["interrumpidas"] += estado == "error" and d.get("error") == INTERRUMPIDA
        return c

    def guardar_procesado(self, placa: str, ident: str, valor: dict | None) -> bool:
        n = self.db.execute("UPDATE fotos SET procesado=? WHERE id=? AND placa=?",
                            (None if valor is None else json.dumps(valor, ensure_ascii=False), ident, placa)).rowcount
        self.db.commit()
        return n > 0

    def procesado_de(self, placa: str, ident: str) -> dict:
        f = self.db.execute("SELECT procesado FROM fotos WHERE id=? AND placa=?", (ident, placa)).fetchone()
        try:
            return json.loads(f[0]) if f and f[0] else {}
        except ValueError:
            return {}

    # ── Encuadre (dónde está el vehículo de cada foto). En la columna «encuadre» (JSON):
    #    NULL = falta analizar · {"v":1,"ninguno":true} = analizada, sin vehículo claro (se muestra centrada)
    #    {"x","y","w","h","clase","puntaje","v"} = vehículo encontrado. Todo es automático (no hay ajuste a mano): cada foto
    #    que entra, venga de donde venga, queda en NULL y la analiza la tarea de fondo (encuadrar_pendientes). Si sube
    #    VERSION_ENCUADRE, todas se vuelven a analizar una sola vez.
    def fotos_por_encuadrar(self, limite: int = 20) -> list[tuple[str, str]]:
        pendientes = []
        for ident, placa, en in self.db.execute("SELECT id, placa, encuadre FROM fotos ORDER BY creado DESC").fetchall():
            if en is None:
                pendientes.append((ident, placa))
            else:
                try:
                    d = json.loads(en)
                except ValueError:
                    d = {}
                if d.get("v") != enc.VERSION_ENCUADRE:  # otro criterio (o un ajuste a mano de v0.31-0.32): se analiza de nuevo
                    pendientes.append((ident, placa))
            if len(pendientes) >= limite:
                break
        return pendientes

    def guardar_encuadre(self, placa: str, ident: str, valor: dict | None) -> bool:
        """Guarda el encuadre calculado. valor None: vuelve a «falta analizar»."""
        fila = self.db.execute("SELECT encuadre FROM fotos WHERE id=? AND placa=?", (ident, placa)).fetchone()
        if fila is None:
            return False
        self.db.execute("UPDATE fotos SET encuadre=? WHERE id=? AND placa=?", (None if valor is None else json.dumps(valor, ensure_ascii=False), ident, placa))
        self.db.commit()
        return True

    def ruta_foto(self, placa: str, ident: str) -> Path:
        # Solo placas válidas e identificadores como los que crea el servidor (32 hex): nada de «../» hacia otras carpetas
        if not (placa_valida(placa) and ID_FOTO.fullmatch(ident or "")):
            raise ValueError("Foto no válida")
        return self.carpeta / "fotos" / placa / f"{ident}.jpg"

    # Versiones reducidas de una foto (para el PDF y las miniaturas). Van FUERA de la carpeta de datos: no entran en
    # respaldos, puntos ni en la copia visible, y si se borran se vuelven a generar solas en el siguiente pedido.
    def ruta_reducida(self, placa: str, ident: str, lado: int) -> Path:
        self.ruta_foto(placa, ident)  # valida placa e identificador
        return self.carpeta.parent / "fotos-reducidas" / placa / f"{ident}.{lado}.jpg"

    # Fotos con precio (v0.45, pedido de Órbita autorizado por el dueño): una por vehículo, la última que subió la app. Van
    # FUERA de la carpeta de datos, como las reducidas: se pueden rehacer (si el archivo falta, no se anuncia y la app la
    # vuelve a subir la próxima vez que prepara las fotos con precio).
    def ruta_tarjeta(self, placa: str, archivo: str, lado: int = 0) -> Path:
        if not (placa_valida(placa) and re.fullmatch(r"[0-9a-f]{12}", archivo or "")):
            raise ValueError("Foto con precio no válida")
        return self.carpeta.parent / "fotos-tarjetas" / placa / (f"tarjeta-{archivo}.{lado}.jpg" if lado else f"tarjeta-{archivo}.jpg")

    def tarjeta_vigente(self, placa: str, precio: int, foto: str | None) -> bool:
        """Solo vale la foto con precio del vehículo tal como está AHORA: disponible, con ese precio y dibujada sobre la que
        hoy es su foto PRINCIPAL (la primera del orden). Si se borra, se reordena o cambia el precio o el estado, deja de
        valer al instante (pedido del dueño: «imagínate enviar una foto con una referencia vieja»)."""
        u, fotos = self.unidad(placa), self.fotos(placa)
        return bool(u and (u.get("estado") or "disponible") == "disponible" and en_enteros(u.get("precio")) == precio
                    and foto and fotos and fotos[0]["id"] == foto)

    # Catálogo en PDF (v0.47, pedido del dueño 2026-12-21 para Órbita): la app dibuja con las hojas del catálogo el general
    # (carros disponibles, sin la hoja de fotos) y la ficha de cada vehículo, y los sube. Solo valen mientras lo que SALE en
    # ellos sea lo mismo con que se dibujaron: la «firma» es placa:precio:estado de cada vehículo que sale (= firmaDe() de
    # src/catalogo/inventario.ts). Al general lo vence un carro disponible que cambia, entra o se va; una moto, un vendido o
    # un reservado, no: antes una moto nueva dejaba a Órbita sin catálogo (RC-40, pedido del dueño 2026-12-24).
    def firma_pdf(self, placa: str | None = None) -> str:
        unidades = [u for u in self.unidades() if sale_en_general(u)] if placa is None else [u for u in [self.unidad(placa)] if u]
        return ",".join(sorted(f"{u['placa']}:{en_enteros(u.get('precio'))}:{u.get('estado') or 'disponible'}" for u in unidades))

    def firma_del_general(self, firma: str) -> str:
        """Lo que de verdad salía en un general con la firma de antes de la 1.19.0 (de un PDF ya guardado o de una app sin
        actualizar), que traía todo el inventario: sus vendidos y motos no salían. Un reservado sí salía: se queda, y lo vence."""
        unidades = {u["placa"]: u for u in self.unidades()}
        placa = lambda x: x.split(":")[0]  # noqa: E731
        return ",".join(sorted(x for x in firma.split(",") if x and not x.endswith(":vendido") and not datos.es_moto(unidades.get(placa(x)) or {"placa": placa(x)})))

    def ruta_pdf(self, clave: str, archivo: str) -> Path:
        if not ((clave == "general" or placa_valida(clave)) and re.fullmatch(r"[0-9a-f]{12}", archivo or "")):
            raise ValueError("PDF no válido")
        return self.carpeta.parent / "pdfs" / f"{clave}-{archivo}.pdf"

    def pdf_vigente(self, clave: str, firma: str) -> bool:
        if clave == "general":
            return firma == self.firma_pdf()
        u = self.unidad(clave)
        return bool(u and (u.get("estado") or "disponible") != "vendido" and firma == self.firma_pdf(clave))

    def cambios_desde_firma(self, firma: str) -> list[str]:
        """Las placas por las que venció un PDF general: cambiaron de precio, se reservaron, se vendieron, se quitaron o entraron
        desde que se armó. Lo que no salía en ese PDF ni saldría en el nuevo no cuenta: no está en ninguna de las dos firmas."""
        def leer(texto: str) -> dict[str, str]:
            return {p: resto for p, _, resto in (x.partition(":") for x in texto.split(",") if x)}
        antes, ahora = leer(firma), leer(self.firma_pdf())
        return sorted(p for p in antes.keys() | ahora.keys() if antes.get(p) != ahora.get(p))

    def pdfs(self, con_huella: bool = False, con_anterior: bool = False) -> dict:
        """Los vigentes que existen de verdad: {general: {url, hecho, vigente} | None, fichas: {placa: {url, hecho}}}.
        con_anterior: si el general venció, va igual el último bueno con vigente=False y «cambios» (placas), para no dejar el
        hueco mientras se rehace. Solo a quien lo pide: el que no mira «vigente» mandaría precios viejos sin saberlo."""
        r: dict = {"general": None, "fichas": {}}
        for clave, huella, archivo, firma, hecho in self.db.execute("SELECT clave, huella, archivo, firma, hecho FROM pdfs").fetchall():
            vigente = self.pdf_vigente(clave, firma)
            if not (self.ruta_pdf(clave, archivo).exists() and (vigente or (con_anterior and clave == "general"))):
                continue
            x = {"url": f"/catalogo/pdf-{archivo}.pdf" if clave == "general" else f"/fotos/{clave}/ficha-{archivo}.pdf", "hecho": hecho,
                 **({"huella": huella} if con_huella else {})}
            if clave == "general":
                r["general"] = {**x, "vigente": vigente, **({} if vigente else {"cambios": self.cambios_desde_firma(firma)})}
            else:
                r["fichas"][clave] = x
        return r

    def guardar_pdf(self, clave: str, datos_pdf: bytes, huella: str, firma: str) -> bool:
        """Guarda el PDF y quita el anterior. Devuelve si era nuevo (el mismo otra vez no cambia nada)."""
        archivo = hashlib.sha256(datos_pdf).hexdigest()[:12]
        destino = self.ruta_pdf(clave, archivo)
        antes = self.db.execute("SELECT archivo FROM pdfs WHERE clave=?", (clave,)).fetchone()
        destino.parent.mkdir(parents=True, exist_ok=True)
        if not destino.exists():
            temporal = destino.with_suffix(".tmp")
            temporal.write_bytes(datos_pdf)
            temporal.replace(destino)
        self.db.execute("INSERT OR REPLACE INTO pdfs VALUES (?, ?, ?, ?, ?)", (clave, huella, archivo, firma, ahora_iso()))
        self.db.commit()
        if antes and antes[0] != archivo:
            self.ruta_pdf(clave, antes[0]).unlink(missing_ok=True)
        return not antes or antes[0] != archivo

    def quitar_pdf(self, clave: str):
        fila = self.db.execute("SELECT archivo FROM pdfs WHERE clave=?", (clave,)).fetchone()
        self.db.execute("DELETE FROM pdfs WHERE clave=?", (clave,))
        self.db.commit()
        if fila:
            self.ruta_pdf(clave, fila[0]).unlink(missing_ok=True)

    # Lo que rehace solo este servidor (dibujante.py): el general, las fichas y las fotos con precio
    def visto(self, version_app: str) -> tuple[str, str]:
        """Huella de todo lo que sale en ellos: (lo que se rehace ya, las fechas de consulta). La primera: los vehículos sin vender (sin
        lo que no se ve), su foto principal con su encuadre, los datos del negocio, la app que dibuja y el día, que va en cada
        hoja (cambia a las 5:00, cuando nadie lo usa). La segunda, «Consultado el…»: con la actualización diaria cambia en
        decenas de fichas a lo largo de la mañana, así que se rehace una vez, cuando ya pasó por todas. Iguales = nada por hacer."""
        dia = (datetime.now(datos.ZONA) - timedelta(hours=5)).date().isoformat()
        marca = (self.db.total_changes, dia, version_app)
        if self._visto[0] != marca:
            us = [u for u in self.unidades() if u.get("estado") != "vendido"]
            principal = {u["placa"]: [{k: f[k] for k in ("id", "ancho", "alto", "encuadre")} for f in self.fotos(u["placa"])[:1]] for u in us}
            resumir = lambda x: hashlib.sha256(json.dumps(x, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]  # noqa: E731
            self._visto = (marca, (resumir([[lo_que_se_ve(u) for u in us], principal, self.negocio(), dia, version_app]),
                                   resumir([[u["placa"], str((u.get("consulta") or {}).get("consultado") or "")[:10]] for u in us])))
        return self._visto[1]

    def dibujado(self) -> dict:
        """La última vuelta completa: {visto, cuando, segundos}."""
        f = self.db.execute("SELECT valor FROM meta WHERE clave='dibujado'").fetchone()
        return json.loads(f[0]) if f else {}

    def guardar_dibujado(self, visto: tuple[str, str], segundos: float) -> None:
        self.db.execute("INSERT OR REPLACE INTO meta VALUES ('dibujado', ?)", (json.dumps({"visto": list(visto), "cuando": ahora_iso(), "segundos": round(segundos)}),))
        self.db.commit()

    def piezas_que_faltan(self) -> str:
        """Qué debería estar vigente ahora mismo y no está, dicho para el dueño ("" si está todo)."""
        us, p, t = [u for u in self.unidades() if u.get("estado") != "vendido"], self.pdfs(), self.tarjetas()
        fichas = sum(u["placa"] not in p["fichas"] for u in us)
        fotos = sum(u["placa"] not in t and en_enteros(u.get("precio")) > 0 and (u.get("estado") or "disponible") == "disponible" and bool(self.fotos(u["placa"])) for u in us)
        return ", ".join(x for x in ("el catálogo general" if not p["general"] and any(map(sale_en_general, us)) else "",
                                     f"{fichas} {'ficha' if fichas == 1 else 'fichas'}" if fichas else "",
                                     f"{fotos} {'foto' if fotos == 1 else 'fotos'} con precio" if fotos else "") if x)

    def tarjetas(self, placas: list[str] | None = None, con_huella: bool = False) -> dict[str, dict]:
        """Las vigentes que existen de verdad (fila y archivo), por placa: {url, precio, hecha} (y la huella de la app, si
        se pide). Una vieja (otro precio, ya no disponible o sin su foto) no se anuncia: la app sube la nueva."""
        sql, args = "SELECT placa, huella, archivo, precio, hecha, foto FROM tarjetas", ()
        if placas is not None:
            if not placas:
                return {}
            sql, args = sql + f" WHERE placa IN ({','.join('?' * len(placas))})", tuple(placas)
        r = {}
        for placa, huella, archivo, precio, hecha, foto in self.db.execute(sql, args).fetchall():
            if self.ruta_tarjeta(placa, archivo).exists() and self.tarjeta_vigente(placa, precio, foto):
                r[placa] = {"url": f"/fotos/{placa}/tarjeta-{archivo}.jpg", "precio": precio, "hecha": hecha, **({"huella": huella} if con_huella else {})}
        return r

    def guardar_tarjeta(self, placa: str, datos_jpeg: bytes, huella: str, precio: int, foto: str | None, origen: str | None = None) -> tuple[dict, bool]:
        """Guarda la foto con precio de un vehículo y quita la anterior. (tarjeta, nueva): la misma foto otra vez no cambia nada."""
        archivo = hashlib.sha256(datos_jpeg).hexdigest()[:12]
        antes = self.db.execute("SELECT archivo FROM tarjetas WHERE placa=?", (placa,)).fetchone()
        destino = self.ruta_tarjeta(placa, archivo)
        if antes and antes[0] == archivo and destino.exists():
            self.db.execute("UPDATE tarjetas SET huella=?, precio=?, foto=? WHERE placa=?", (huella, precio, foto, placa))
            self.db.commit()
            return self.tarjetas([placa], True)[placa], False
        guardar_entero(destino, datos_jpeg)
        self.db.execute("INSERT OR REPLACE INTO tarjetas VALUES (?, ?, ?, ?, ?, ?)", (placa, huella, archivo, precio, ahora_iso(), foto))
        self.anotar_cambio(placa, "tarjeta", {"precio": precio}, origen)  # /catalogo/cambios la avisa, y queda en la bitácora
        self.db.commit()
        for viejo in destino.parent.glob("tarjeta-*"):  # la anterior y sus versiones reducidas
            if not viejo.name.startswith(f"tarjeta-{archivo}."):
                viejo.unlink(missing_ok=True)
        return self.tarjetas([placa], True)[placa], True

    def borrar_reducidas(self, placa: str, ident: str) -> None:
        carpeta = self.carpeta.parent / "fotos-reducidas" / placa
        if carpeta.is_dir() and ID_FOTO.fullmatch(ident or ""):
            for f in carpeta.glob(f"{ident}.*"):  # también los .parcial de un guardado cortado
                f.unlink(missing_ok=True)

    def repetida(self, placa: str, sha: str, huella: str | None, contar_parecidas: bool) -> tuple[dict | None, str]:
        """¿Ese vehículo ya tiene esta foto? Igual byte a byte (sha256) o, si se pide, casi igual a la vista (huella)."""
        fotos = self.fotos(placa)
        igual = next((f for f in fotos if f["sha256"] == sha), None)
        if igual:
            return igual, "duplicada"
        if contar_parecidas and huella:
            parecida = next((f for f in fotos if f["huella"] and distancia_huellas(huella, f["huella"]) <= UMBRAL_PARECIDA), None)
            if parecida:
                return parecida, "parecida"
        return None, "nueva"

    def agregar_foto(self, placa: str, datos: bytes, ancho: int | None, alto: int | None, huella: str | None = None,
                     origen: str | None = None) -> dict:
        ident = uuid.uuid4().hex
        guardar_entero(self.ruta_foto(placa, ident), datos)  # una subida cortada nunca queda como foto válida
        orden = (self.db.execute("SELECT COALESCE(MAX(orden), -1) FROM fotos WHERE placa=?", (placa,)).fetchone()[0]) + 1
        sha = hashlib.sha256(datos).hexdigest()
        self.db.execute("INSERT INTO fotos (id, placa, orden, ancho, alto, bytes, creado, sha256, huella, origen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (ident, placa, orden, ancho, alto, len(datos), ahora_iso(), sha, huella, (origen or "")[:64] or None))
        self.anotar_cambio(placa, "foto-agregada", {"id": ident, "sha256": sha[:16], "bytes": len(datos)}, origen)
        self.db.commit()
        return next(f for f in self.fotos(placa) if f["id"] == ident)

    def borrar_foto(self, placa: str, ident: str, origen: str | None = None) -> bool:
        if not ID_FOTO.fullmatch(ident or ""):
            return False
        n = self.db.execute("DELETE FROM fotos WHERE id=? AND placa=?", (ident, placa)).rowcount
        if n:
            self.anotar_cambio(placa, "foto-quitada", {"id": ident}, origen)
        self.db.commit()
        self.ruta_foto(placa, ident).unlink(missing_ok=True)
        self.borrar_reducidas(placa, ident)
        self.ruta_procesada(placa, ident).unlink(missing_ok=True)
        return n > 0

    def revisar_catalogo(self) -> dict:
        """Posibles duplicados (misma placa escrita de dos formas), fotos casi iguales y problemas de archivos.
        Solo informa: nada se une ni se borra desde aquí."""
        unidades = {u["placa"]: u for u in self.unidades()}
        grupos: dict[str, list[str]] = {}
        for p in unidades:
            grupos.setdefault(placa_canonica(p), []).append(p)
        duplicados = []
        for ps in grupos.values():
            if len(ps) > 1:
                detalle = [{"placa": p, "fotos": len(self.fotos(p)), "precio": unidades[p].get("precio"), "vehiculo": resumen_vehiculo(unidades[p])} for p in sorted(ps)]
                duplicados.append({"placas": sorted(ps), "detalle": detalle, "mismoVehiculo": len({d["vehiculo"] for d in detalle}) == 1})
        registradas = {(p, i) for i, p in self.db.execute("SELECT id, placa FROM fotos")}
        parecidas = []
        for p in sorted({p for p, _ in registradas}):  # todas las placas con fotos, aunque su vehículo ya no exista
            fs = [f for f in self.fotos(p) if f["huella"]]
            for i, a in enumerate(fs):
                for b in fs[i + 1:]:
                    d = distancia_huellas(a["huella"], b["huella"])
                    if d <= UMBRAL_PARECIDA:
                        parecidas.append({"placa": p, "a": a, "b": b, "distancia": d})
        faltantes = [{"placa": p, "id": i} for p, i in registradas
                     if not (placa_valida(p) and ID_FOTO.fullmatch(i or "") and self.ruta_foto(p, i).exists())]
        huerfanas = [str(r.relative_to(self.carpeta)) for r in (self.carpeta / "fotos").glob("*/*.jpg") if (r.parent.name, r.stem) not in registradas]
        sin_vehiculo = sorted({p for p, _ in registradas if p not in unidades})
        sin_huella = self.db.execute("SELECT COUNT(*) FROM fotos WHERE huella IS NULL").fetchone()[0]
        return {"duplicados": duplicados, "fotosParecidas": parecidas, "archivosFaltantes": faltantes, "archivosHuerfanos": huerfanas,
                "fotosSinVehiculo": sin_vehiculo, "fotosSinHuella": sin_huella, "unidades": len(unidades), "fotos": len(registradas)}

    def unir(self, de: str, a: str, origen: str | None = None) -> dict:
        """Une dos registros del mismo vehículo: «a» se queda, recibe los datos que le falten y las fotos que no tenga
        (las idénticas no se duplican); «de» se quita. Antes se copia la base (seguridad/antes-de-unir-…)."""
        ua, ud = self.unidad(a), self.unidad(de)
        if de == a or ua is None or ud is None:
            raise ValueError("Elige dos vehículos distintos que existan.")
        copia = self.instantanea("antes-de-unir")
        unida, completados, conflictos = completar_unidad(ua, ud)
        shas = {f["sha256"] for f in self.fotos(a)}
        orden = (self.db.execute("SELECT COALESCE(MAX(orden), -1) FROM fotos WHERE placa=?", (a,)).fetchone()[0]) + 1
        movidas = repetidas = sobrantes = 0
        en_a = len(self.fotos(a))
        for f in self.fotos(de):
            if f["sha256"] and f["sha256"] in shas:  # el mismo archivo ya está en «a»: no se duplica (queda en la papelera)
                repetidas += 1
                continue
            if en_a + movidas >= MAX_FOTOS:  # «a» ya tiene el máximo: las demás quedan en la papelera, no se pierden
                sobrantes += 1
                continue
            destino = self.ruta_foto(a, f["id"])
            destino.parent.mkdir(parents=True, exist_ok=True)
            if self.ruta_foto(de, f["id"]).exists():
                os.replace(self.ruta_foto(de, f["id"]), destino)
            self.db.execute("UPDATE fotos SET placa=?, orden=?, procesado=NULL WHERE id=?", (a, orden, f["id"]))
            orden += 1
            movidas += 1
        # Sube la edición de «a» (un teléfono con una copia vieja recibe conflicto, no pisa lo que la unión completó) y «de»
        # se quita como cualquier vehículo: queda en la papelera con lo que no se movió y los teléfonos se enteran
        self.db.commit()
        self.guardar_unidad({**unida, "actualizado": ahora_iso()}, origen)
        self.borrar_unidad(de, origen, {"unidoEn": a})
        informe = {"de": de, "a": a, "fotosMovidas": movidas, "fotosRepetidas": repetidas, "fotosEnPapelera": repetidas + sobrantes,
                   "completados": completados, "conflictos": conflictos, "copiaPrevia": copia.name}
        self.anotar_cambio(a, "union", informe, origen)
        self.db.commit()
        return informe

    def ordenar_fotos(self, placa: str, ids: list[str], origen: str | None = None):
        antes = [f["id"] for f in self.fotos(placa)]
        for i, ident in enumerate(ids):
            self.db.execute("UPDATE fotos SET orden=? WHERE id=? AND placa=?", (i, ident, placa))
        if [f["id"] for f in self.fotos(placa)] != antes:
            self.anotar_cambio(placa, "fotos-ordenadas", {"principal": ids[0] if ids else None}, origen)
        self.db.commit()


def clave_de_acceso(carpeta: Path) -> str:
    archivo = carpeta / "clave.txt"
    if archivo.exists():
        return archivo.read_text(encoding="utf-8").strip()
    clave = secrets.token_urlsafe(18)
    archivo.write_text(clave, encoding="utf-8")
    try:
        os.chmod(archivo, 0o600)
    except OSError:
        pass
    return clave


def medidas_imagen(datos: bytes) -> tuple[str | None, int | None, int | None]:
    """Tipo y tamaño de la imagen leyendo su cabecera (solo JPEG, PNG y WebP)."""
    if datos[:3] == b"\xff\xd8\xff":
        i = 2
        while i + 9 < len(datos):
            if datos[i] != 0xFF:
                i += 1
                continue
            marca, largo = datos[i + 1], int.from_bytes(datos[i + 2:i + 4], "big")
            if marca in (0xC0, 0xC1, 0xC2):
                return "jpeg", int.from_bytes(datos[i + 7:i + 9], "big"), int.from_bytes(datos[i + 5:i + 7], "big")
            i += 2 + largo
        return "jpeg", None, None
    if datos[:8] == b"\x89PNG\r\n\x1a\n":
        return "png", int.from_bytes(datos[16:20], "big"), int.from_bytes(datos[20:24], "big")
    if datos[:4] == b"RIFF" and datos[8:12] == b"WEBP":
        return "webp", None, None
    return None, None, None


# ───────────────────────────── Aplicación web ─────────────────────────────

CLAVE_APP = web.AppKey("almacen", Almacen)
CLAVE_FUENTES = web.AppKey("fuentes", Fuentes)
CLAVE_ACCESO = web.AppKey("clave", str)
CLAVE_CLIENTES = web.AppKey("clientes", set)
CLAVE_USO = web.AppKey("uso", dict)  # cuándo guardó, subió o pidió fotos alguien por última vez
CLAVE_WS_VENDEDOR = web.AppKey("ws_vendedor", dict)  # conexión en vivo de un vendedor → su id (al revocarlo se cierra)
CLAVE_ROL = web.RequestKey("rol", str)  # «admin» o «vendedor» (lo pone revisar_clave)
CLAVE_USUARIO = web.RequestKey("usuario", object)  # el vendedor {id, nombre}; None si es el administrador
CLAVE_PROTEGIDAS = web.AppKey("consultas_con_clave", bool)
CLAVE_ENCUADRADOR = web.AppKey("encuadrador", object)  # función(ruta de la foto) → encuadre o None; None si no hay detector
CLAVE_AVISO_ENCUADRE = web.AppKey("aviso_encuadre", asyncio.Event)  # despierta al analizador (foto nueva o «automático»)
CLAVE_TAREAS = web.AppKey("tareas", dict)  # nombre → tareas.TareaDeFondo
CLAVE_ANUNCIADO = web.AppKey("anunciado", dict)  # el último estado del procesamiento que se avisó a la app
CLAVE_CADENA = web.AppKey("cadena", object)  # (pasos, contexto) de procesado.py, o None si la cadena no corre aquí
CLAVE_AVISO_PROCESADO = web.AppKey("aviso_procesado", asyncio.Event)  # despierta a la cadena (foto nueva)
CLAVE_VIGILANTE = web.AppKey("vigilante", object)  # entrada.Vigilante de la carpeta compartida, o None
CLAVE_LECTOR_PLACAS = web.AppKey("lector_placas", object)  # placas_foto.Lector (o uno de prueba), o None
MAX_INTENTOS_PROCESADO = 3
# Un corte (Android cerró el proceso, se apagó el teléfono) no es culpa de la foto y lo ya calculado queda en la caché: cada
# intento llega más lejos. Se permiten más, con un tope por si fuera la foto la que tumba al servidor.
MAX_CORTES_PROCESADO, INTERRUMPIDA = 8, "se interrumpió"


def agotada(d: dict) -> bool:
    """¿Ya no se vuelve a intentar sola esta foto? (d: lo guardado de una foto con estado «error»)"""
    return int(d.get("intentos") or 0) >= (MAX_CORTES_PROCESADO if d.get("error") == INTERRUMPIDA else MAX_INTENTOS_PROCESADO)
CLAVE_CONSULTAR_NUEVOS = web.AppKey("consultar_nuevos", bool)  # un vehículo creado por sus fotos se consulta enseguida (no en pruebas)


def origen_permitido(origen: str | None) -> bool:
    return bool(origen) and any(r.match(origen) for r in ORIGENES)


# Redes que se atienden. Con AP_SOLO_TAILSCALE=1 (el teléfono-servidor): solo el propio equipo y Tailscale, que va
# cifrado de punta a punta (WireGuard); el Wi-Fi de casa —HTTP sin cifrar, visible para cualquiera conectado a él— queda
# fuera. El túnel https opcional (Cloudflare) entra por 127.0.0.1, así que sigue funcionando.


def cliente_permitido(ip: str | None) -> bool:
    if os.environ.get("AP_SOLO_TAILSCALE", "") not in ("1", "si", "sí", "true"):
        return True
    return ip_permitida(ip, solo_tailscale=True)


@web.middleware
async def red(request: web.Request, handler):
    if not cliente_permitido(request.remote):
        return web.json_response({"ok": False, "error": "Este servidor solo atiende por Tailscale (conexión cifrada)."}, status=403)
    # Con puerta fija (AP_PUERTA_SECRETO), por el túnel solo se entra a través de ella: quien descubra la dirección del
    # túnel no puede usarla directamente
    if por_tunel(request) and os.environ.get("AP_PUERTA_SECRETO") and not de_la_puerta(request):
        return web.json_response({"ok": False, "error": "Entra por la dirección del negocio."}, status=403)
    if request.method in ("PUT", "POST", "DELETE") or request.path.startswith("/fotos"):
        request.app[CLAVE_USO]["ultimo"] = time.monotonic()  # tener la app abierta sin tocarla no cuenta como uso (RC-45)
    resp = await handler(request)
    if not resp.prepared:  # marca de este servidor: la puerta distingue un error propio de un túnel caído
        resp.headers["X-AP-Servidor"] = "1"
    return resp


def por_tunel(request: web.Request) -> bool:
    """Llegó por el túnel de Cloudflare (o por la puerta fija, que también usa el túnel)."""
    return bool(request.headers.get("Cf-Ray") or request.headers.get("Cf-Connecting-Ip"))


def marca_puerta(secreto: str) -> str:
    """La marca que pone la puerta: HMAC del secreto (igual que marcaPuerta en servidor/src/puerta.js), no el secreto."""
    return hmac.new(secreto.encode(), b"autopublicador:marca-puerta", hashlib.sha256).hexdigest()


def de_la_puerta(request: web.Request) -> bool:
    """La petición la reenvió la puerta fija (trae su marca, comparada en tiempo constante). Se acepta todavía el secreto
    tal cual, como lo mandaba la puerta antes de v0.24, para que el cambio de la puerta no deje al equipo sin servicio."""
    secreto, dada = os.environ.get("AP_PUERTA_SECRETO", ""), request.headers.get("X-AP-Puerta", "")
    if not (secreto and dada):
        return False
    return hmac.compare_digest(dada.encode(), marca_puerta(secreto).encode()) or hmac.compare_digest(dada.encode(), secreto.encode())


_HUELLAS_HTML: dict[Path, tuple[float, str]] = {}


def scripts_en_linea(archivo: Path) -> str:
    """sha256 de los <script> en línea de una página de la app (el del tema), para permitirlos en la CSP sin «unsafe-inline».
    Se recalcula si la app se actualiza (cambia la fecha del archivo)."""
    try:
        fecha = archivo.stat().st_mtime
    except OSError:
        return ""
    if (h := _HUELLAS_HTML.get(archivo)) and h[0] == fecha:
        return h[1]
    import base64
    texto = archivo.read_text(encoding="utf-8", errors="replace")
    huellas = " ".join(f"'sha256-{base64.b64encode(hashlib.sha256(m.encode()).digest()).decode()}'"
                       for m in re.findall(r"<script>(.*?)</script>", texto, re.DOTALL))
    _HUELLAS_HTML[archivo] = (fecha, huellas)
    return huellas


async def cabeceras_seguridad(request: web.Request, resp: web.StreamResponse):
    """Auditoría de software seguro 2026-12-16 (OWASP A02:2025, ISO 27001 8.9): la app servida aquí no tenía CSP ni protección
    contra ser enmarcada (clickjacking), y la cabecera «Server» decía la versión exacta de Python y aiohttp."""
    resp.headers["Server"] = "AutoPublicador"
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    # Nadie enmarca nada, salvo la propia app a sí misma: abre oculta la página que arma los PDF. Con DENY también en sus páginas, desde
    # la dirección del servidor (Tailscale) el marco no cargaba y los PDF no se armaban, sin decirlo (RC-41)
    pagina = "text/html" in (resp.headers.get("Content-Type") or "")
    resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN" if pagina else "DENY")
    if pagina and "Content-Security-Policy" not in resp.headers:
        archivo = getattr(resp, "_path", None)
        huellas = scripts_en_linea(Path(archivo)) if archivo else ""
        resp.headers["Content-Security-Policy"] = (
            f"default-src 'self'; script-src 'self' {huellas}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; "
            # connect-src: la app lee con fetch las fotos que aún esperan en la cola (blob:/data:, PDF y migración) y puede
            # hablar con un servidor de la red local por http: (Ajustes). Sin eso fallaba con «Failed to fetch» (fotos-subiendo).
            "font-src 'self' data:; connect-src 'self' https: http: wss: ws: blob: data:; worker-src 'self' blob:; manifest-src 'self'; "
            "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'")


class DatosNoValidos(Exception):
    """El cuerpo del pedido no es el JSON esperado: se responde 400, no 500."""


async def cuerpo_json(request: web.Request) -> dict:
    """El cuerpo como objeto JSON. Un JSON roto, con codificación inválida o que no es un objeto (una lista, un número)
    responde 400 «datos no válidos» (antes podía caer en un error 500 sin explicación)."""
    try:
        d = await request.json()
    except (ValueError, UnicodeDecodeError) as ex:
        raise DatosNoValidos from ex
    if not isinstance(d, dict):
        raise DatosNoValidos
    return d


@web.middleware
async def datos_validos(request: web.Request, handler):
    """Encontrado en la auditoría del 2026-12-05 (fallas provocadas a propósito): un cuerpo con codificación inválida daba 500."""
    try:
        return await handler(request)
    except (DatosNoValidos, UnicodeDecodeError, json.JSONDecodeError, RecursionError):  # RecursionError: miles de «[» anidados (RC-33)
        return json_r({"error": "Datos no válidos: el pedido no es un JSON correcto."}, 400)


@web.middleware
async def cors(request: web.Request, handler):
    origen = request.headers.get("Origin")
    if request.method == "OPTIONS":
        resp = web.Response(status=204)
    else:
        try:
            resp = await handler(request)
        except web.HTTPRedirection:
            raise
        except web.HTTPException as e:
            resp = web.Response(status=e.status, text=e.text, content_type=e.content_type)
        except json.JSONDecodeError:
            resp = json_r({"error": "Pedido no válido (los datos no son JSON)."}, 400)
        except (ConnectionResetError, asyncio.CancelledError):
            raise
        except Exception:  # error inesperado: queda en el registro y el teléfono recibe un 500 legible (con CORS)
            traceback.print_exc()
            resp = json_r({"error": "Error interno del servidor (quedó en el registro)."}, 500)
    if origen_permitido(origen):
        resp.headers.update({"Access-Control-Allow-Origin": origen, "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, OPTIONS",
                             "Access-Control-Allow-Headers": "Content-Type, X-Clave, X-Cliente, X-Dispositivo, X-Sha256, X-Huella, X-Omitir-Parecidas, X-Edicion-Base, X-Operacion, X-Fotos-Base, X-Precio, X-Foto, X-Firma", "Access-Control-Max-Age": "86400", "Vary": "Origin"})
        # Una página publicada en internet pidiendo a este equipo (red local): Chrome pide este permiso explícito
        if request.headers.get("Access-Control-Request-Private-Network") == "true":
            resp.headers["Access-Control-Allow-Private-Network"] = "true"
    return resp


# Intentos fallidos con la clave por cliente: 10 en 10 minutos → espera (429). Detrás del túnel de Cloudflare todo llega
# desde 127.0.0.1, así que ahí cuenta la IP real que informa Cloudflare.
FALLOS_CLAVE: dict[str, dict[str, float]] = {}  # cliente → {huella de la clave fallida: cuándo}
MAX_FALLOS, VENTANA_FALLOS = 10, 600


def quien(request: web.Request) -> str:
    ip = request.remote or "?"
    if de_la_puerta(request) and request.headers.get("X-AP-Cliente"):  # IP real del cliente, informada por la puerta
        return "puerta:" + request.headers["X-AP-Cliente"]
    if ip in ("127.0.0.1", "::1") and request.headers.get("Cf-Connecting-Ip"):
        return "cf:" + request.headers["Cf-Connecting-Ip"]
    return ip


def bloqueado(cliente: str) -> bool:
    ahora = time.time()
    # Solo cuentan claves DISTINTAS: una app que reintenta con una clave vieja suma una sola vez (no es un ataque);
    # adivinar claves sí suma una por cada intento
    intentos = {h: t for h, t in FALLOS_CLAVE.get(cliente, {}).items() if ahora - t < VENTANA_FALLOS}
    if intentos:
        FALLOS_CLAVE[cliente] = intentos
    else:
        FALLOS_CLAVE.pop(cliente, None)
    return len(intentos) >= MAX_FALLOS


def revisar_clave(request: web.Request, dada: str) -> tuple[int, str] | None:
    """None si la clave es la correcta; si no, (estado, error). Con la clave correcta se entra aunque esa IP esté frenada:
    varios teléfonos pueden compartir IP (datos móviles) y quien prueba claves al azar no puede frenar al equipo.
    Adivinar la clave (144 bits) no es posible."""
    if hmac.compare_digest(dada.encode(), request.app[CLAVE_ACCESO].encode()):
        request[CLAVE_ROL], request[CLAVE_USUARIO] = "admin", None  # la clave del negocio de siempre: el administrador
        return None
    vendedor = request.app[CLAVE_APP].vendedor_por_clave(dada) if dada else None
    if vendedor:
        request[CLAVE_ROL], request[CLAVE_USUARIO] = "vendedor", vendedor
        return None
    cliente = quien(request)
    if bloqueado(cliente):
        return 429, "Demasiados intentos con una clave incorrecta. Espera unos minutos."
    if len(FALLOS_CLAVE) > 5000:  # tope de memoria: se descartan los más viejos, no todos
        for viejo in sorted(FALLOS_CLAVE, key=lambda c: max(FALLOS_CLAVE[c].values(), default=0))[:2500]:
            FALLOS_CLAVE.pop(viejo, None)
    FALLOS_CLAVE.setdefault(cliente, {})[hashlib.sha256(dada.encode()).hexdigest()[:16]] = time.time()
    return 401, "Clave de acceso incorrecta."


def nombre_usuario(request: web.Request) -> str | None:
    """Quién hace el pedido, para la bitácora: «Administrador» o el nombre del vendedor."""
    if request.get(CLAVE_ROL) == "admin":
        return "Administrador"
    return (request.get(CLAVE_USUARIO) or {}).get("nombre")


def con_clave(handler):
    async def envuelto(request: web.Request):
        mal = revisar_clave(request, request.headers.get("X-Clave") or "")
        if mal:
            return json_r({"error": mal[1]}, mal[0])
        marca = datos.USUARIO.set(nombre_usuario(request))  # la bitácora anota quién (también en lo que llama este pedido)
        try:
            resp = await handler(request)
        finally:
            datos.USUARIO.reset(marca)
        if isinstance(resp, web.Response) and not resp.prepared:
            resp.headers.setdefault("Cache-Control", "no-store")  # datos del negocio: que ningún intermediario los guarde
        return resp
    return envuelto


# Roles (v0.43, SEG-10): el administrador (la clave del negocio de siempre) puede todo. Un vendedor (su propia clave, que
# el administrador crea y revoca desde el catálogo) agrega vehículos y fotos, cambia precios y marca reservado o vendido;
# no quita vehículos, no usa la papelera ni la unión de duplicados, no ve «Datos y auditoría», ni los vendedores, ni los
# ingresos. Decidido por el dueño el 2026-12-20.
SOLO_ADMIN = "Solo el administrador puede hacer esto."
PREFIJO_VENDEDOR = "v-"  # las claves de vendedor empiezan así: nunca coinciden con la del negocio (que no lo usa)


def solo_admin(handler):
    async def exige(request: web.Request):
        if request.get(CLAVE_ROL) != "admin":
            return json_r({"error": SOLO_ADMIN, "soloAdministrador": True}, 403)
        return await handler(request)
    return con_clave(exige)


# «?nuevo=1» salta la caché y vuelve a ir a las fuentes oficiales: como mucho 30 por minuto en total
NUEVOS: list[float] = []


def pide_nuevo(request: web.Request) -> bool:
    if request.query.get("nuevo") != "1":
        return False
    ahora = time.time()
    NUEVOS[:] = [t for t in NUEVOS if ahora - t < 60]
    if len(NUEVOS) >= 30:
        return False
    NUEVOS.append(ahora)
    return True


ESTADOS_UNIDAD = ("disponible", "reservado", "vendido")
DEUDAS_UNIDAD = ("aparte", "incluidas")
# Caracteres de control y de dirección del texto (U+202A-202E, U+2066-2069: «Trojan Source», un texto que se ve distinto de
# lo que es). Se quitan; el salto de línea y el tabulador se conservan (los destacados van uno por línea)
_CONTROLES = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]")


def sin_controles(v: Any) -> Any:
    if isinstance(v, str):
        return _CONTROLES.sub("", v)
    if isinstance(v, dict):
        return {k: sin_controles(x) for k, x in v.items()}
    if isinstance(v, list):
        return [sin_controles(x) for x in v]
    return v


def numero(v, maximo: float = PRECIO_MAXIMO) -> bool:
    """Un monto válido: número de verdad (no texto ni sí/no), finito y de 0 a `maximo`. Precios e ingresos (CAT-09)."""
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and 0 <= v <= maximo


def problema_unidad(u: dict) -> str | None:
    """Reglas de los datos que escribe el vendedor (lista blanca: lo que no está aquí lo llenan el servidor o las fuentes)."""
    if not numero(u.get("precio")):
        return f"el precio debe estar entre 0 y {PRECIO_MAXIMO}"
    if u.get("precioAnterior") not in (None, "") and not numero(u["precioAnterior"]):
        return "el precio anterior no es un número válido"
    for campo in ("version", "kilometraje", "color", "transmision", "combustible"):
        if u.get(campo) is not None and (not isinstance(u[campo], str) or len(u[campo]) > CARACTERES_POR_DATO):
            return f"«{campo}» debe ser texto de hasta {CARACTERES_POR_DATO} caracteres"
    if u.get("destacados") is not None and (not isinstance(u["destacados"], str) or len(u["destacados"]) > CARACTERES_DESTACADOS):
        return f"los destacados deben ser texto de hasta {CARACTERES_DESTACADOS} caracteres"
    if (u.get("kilometraje") or "").strip() and not re.fullmatch(r"[0-9][0-9 .,]*(\s*km)?", u["kilometraje"].strip(), re.IGNORECASE):
        return "el kilometraje solo lleva números"
    if u.get("estado") is not None and u["estado"] not in ESTADOS_UNIDAD:
        return f"el estado debe ser {', '.join(ESTADOS_UNIDAD)}"
    if u.get("deudas") is not None and u["deudas"] not in DEUDAS_UNIDAD:
        return "las deudas deben ser «aparte» o «incluidas»"
    if u.get("negociable") is not None and not isinstance(u["negociable"], bool):
        return "«negociable» debe ser sí o no"
    if "decirVendido" in u and not isinstance(u["decirVendido"], bool):
        return "«decirVendido» debe ser sí o no"
    for campo, valores in ATENCION.items():
        if not vacio(u.get(campo)) and u[campo] not in valores:
            return f"«{campo}» debe ser {', '.join(valores)} o quedar vacío"
    detalles = u.get("detalles")
    if not vacio(detalles) and (not isinstance(detalles, list) or len(detalles) > MAX_DETALLES or not all(
            isinstance(d, dict) and set(d) == {"tipo", "texto"} and d["tipo"] in TIPOS_DETALLE and isinstance(d["texto"], str)
            and d["texto"].strip() and len(d["texto"]) <= CARACTERES_POR_DATO for d in detalles)):
        return f"los detalles son hasta {MAX_DETALLES}, cada uno con su tipo ({', '.join(TIPOS_DETALLE)}) y un texto de hasta {CARACTERES_POR_DATO} caracteres"
    # Lo que llenan el servidor o las fuentes también se mira: un solo vehículo con «consulta: -1» rompía los indicadores, la
    # exportación y las uniones de todos (RC-33)
    for campo in ("consulta", "amt", "deudaAnterior"):
        if u.get(campo) is not None and not isinstance(u[campo], dict):
            return f"«{campo}» no tiene el formato esperado"
    for campo in ("agregado", "error"):
        if u.get(campo) is not None and (not isinstance(u[campo], str) or len(u[campo]) > CARACTERES_DESTACADOS):
            return f"«{campo}» no tiene el formato esperado"
    manual = u.get("manual")
    if manual is not None and (not isinstance(manual, dict) or any(not isinstance(v, str) or len(v) > CARACTERES_POR_DATO for v in manual.values())):
        return f"las correcciones a mano deben ser texto de hasta {CARACTERES_POR_DATO} caracteres"
    return None


def placa_de(request: web.Request) -> str:
    placa = normalizar(request.match_info["placa"])
    if not placa_valida(placa):
        raise web.HTTPBadRequest(text=json.dumps({"error": "Placa no válida"}), content_type="application/json")
    return placa


async def difundir(app: web.Application, evento: dict):
    """Manda un aviso a todos los conectados tal cual. Para un cambio de datos se usa «avisar», que además sube la revisión."""
    for ws in list(app[CLAVE_CLIENTES]):
        try:
            await ws.send_json(evento, dumps=lambda o: json.dumps(o, ensure_ascii=False))
        except (ConnectionError, RuntimeError):
            app[CLAVE_CLIENTES].discard(ws)


async def avisar(app: web.Application, evento: dict, excepto: str | None = None):
    """Envía el cambio a todos los conectados por WebSocket (tiempo real)."""
    evento = {**evento, "revision": app[CLAVE_APP].subir_revision(), "origen": excepto}
    await difundir(app, evento)


# Rutas de consulta (abiertas, igual que el servidor de Cloudflare) ─────────

async def salud(request: web.Request):
    f = request.app[CLAVE_FUENTES]
    try:  # «sano» incluye poder leer la base: con la base trabada el vigilante lo reinicia (antes decía «ok» igual)
        request.app[CLAVE_APP].db.execute("SELECT 1 FROM unidades LIMIT 1").fetchone()
    except sqlite3.Error:
        return json_r({"ok": False, "error": "La base de datos no responde."}, 503)
    if request.headers.get("Cf-Ray") or request.headers.get("Cf-Connecting-Ip"):  # llegó por el túnel de internet
        return json_r({"ok": True, "servicio": "AutoPublicador · servidor propio", "version": VERSION, "contrato": CONTRATO,
                       "capacidades": ["sri", "atm", "amt", "catalogo", "fotos", "tiempo-real"], "consultasConClave": request.app[CLAVE_PROTEGIDAS]})
    return json_r({"ok": True, "servicio": "AutoPublicador · servidor propio", "version": VERSION, "contrato": CONTRATO,
                   "capacidades": ["sri", "atm", "amt", "catalogo", "fotos", "tiempo-real"],
                   "fuentes": f.estado, "sriDirecto": time.time() >= f.sri_sin_acceso_hasta, "conectados": len(request.app[CLAVE_CLIENTES]),
                   "sinUso": int(time.monotonic() - request.app[CLAVE_USO].get("ultimo", -86400)),  # segundos desde la última vez
                   "consultasConClave": request.app[CLAVE_PROTEGIDAS], "red": f"http://{ip_local()}:{PUERTO}",
                   # «ok» solo dice que el servidor atiende. Si las fotos avanzan o no, lo dice esto:
                   "procesamiento": procesamiento(request.app), "tareas": {n: t.estado for n, t in request.app[CLAVE_TAREAS].items()},
                   **({"catalogo": quien_dibuja(request.app)["servidor"]} if request.app[CLAVE_DIBUJANTE] else {})})


async def consultar_sri_atm(app: web.Application, placa: str) -> dict:
    """SRI + ATM de una placa, en vivo (la usan la ruta /consulta y la actualización diaria del catálogo)."""
    alm, f = app[CLAVE_APP], app[CLAVE_FUENTES]
    (sri, ms_sri), (atm, ms_atm) = await asyncio.gather(medido(f.sri(placa)), medido(f.atm(placa)))
    alm.anotar_fuente(placa, "SRI", sri, ms_sri)
    alm.anotar_fuente(placa, "ATM", atm, ms_atm)
    cuerpo = {"placa": placa, "consultado": ahora_iso(), "sri": sri, "atm": atm}
    # Solo se guarda 6 h lo que el SRI respondió completo: si falló o faltó una parte, la próxima consulta vuelve a intentar
    if sri.get("encontrada") and not sri.get("incompleto"):
        alm.cache_guardar(f"consulta/{placa}", cuerpo)
    return cuerpo


async def consultar_amt(app: web.Application, placa: str) -> dict:
    """AMT Quito (revisión técnica y kilometraje) de una placa, en vivo."""
    alm, f = app[CLAVE_APP], app[CLAVE_FUENTES]
    resultado, ms = await medido(f.amt(placa))
    alm.anotar_fuente(placa, "AMT", resultado, ms)
    cuerpo = {"placa": placa, "consultado": ahora_iso(), "amt": resultado}
    if cuerpo["amt"].get("encontrada"):
        alm.cache_guardar(f"amt/{placa}", cuerpo)
    return cuerpo


async def consulta(request: web.Request):
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    if not pide_nuevo(request) and (c := alm.cache_leer(f"consulta/{placa}")):
        return json_r(c, **{"X-Cache": "HIT"})
    return json_r(await consultar_sri_atm(request.app, placa), **{"X-Cache": "MISS"})


async def amt(request: web.Request):
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    if not pide_nuevo(request) and (c := alm.cache_leer(f"amt/{placa}")):
        return json_r(c, **{"X-Cache": "HIT"})
    return json_r(await consultar_amt(request.app, placa), **{"X-Cache": "MISS"})


# ── Actualización diaria del catálogo: las placas guardadas se vuelven a consultar solas (SRI, ATM y AMT), sin que nadie
# toque nada. Si un vehículo pasa de año o le aparece otra deuda, el catálogo lo muestra y avisa al vendedor
# («deudaAnterior», como «precioAnterior»). Una placa a la vez y con pausa: el servidor sigue atendiendo sin demora.
ACTUALIZAR_CADA_H = 24
PAUSA_ENTRE_PLACAS_S = 20


def recortar_consulta(c: dict) -> dict:
    """Lo que guarda el catálogo de una consulta SRI + ATM (gemelo de recortar() en src/catalogo/inventario.ts)."""
    sri = {k: v for k, v in (c.get("sri") or {}).items() if k not in ("pagos", "detallesPago", "planExcepcional")}
    atm = dict(c.get("atm") or {})
    atm["revisiones"] = (atm.get("revisiones") or [])[:3]
    return {"placa": c.get("placa"), "consultado": c.get("consultado"), "sri": sri, "atm": atm}


def recortar_amt(a: dict) -> dict:
    """La AMT sin las mediciones de cada prueba (gemelo de recortarAmt() en inventario.ts)."""
    return {**a, "revisiones": [{k: v for k, v in r.items() if k != "mediciones"} for r in (a.get("revisiones") or [])]}


def pendientes_sri(consulta: dict | None) -> float:
    """Total de valores pendientes en el SRI (gemelo de valoresPendientes().total en src/placas/informe.ts)."""
    total = 0.0
    for r in ((consulta or {}).get("sri") or {}).get("rubros") or []:
        try:
            v = float(r.get("valorRubro") or 0)
        except (TypeError, ValueError):
            continue
        if v > 0:
            total += v
    return round(total, 2)


def toca_actualizar(u: dict, ahora: datetime) -> bool:
    if u.get("estado") == "vendido" or not placa_valida(str(u.get("placa") or "")):
        return False
    consultado = ((u.get("consulta") or {}).get("consultado") or "")
    try:
        antes = datetime.fromisoformat(consultado.replace("Z", "+00:00"))
    except ValueError:
        return True
    if antes.tzinfo is None:
        antes = antes.replace(tzinfo=timezone.utc)
    return ahora - antes >= timedelta(hours=ACTUALIZAR_CADA_H)


def amt_abierta(ahora: datetime) -> bool:
    """¿Atiende ahora la AMT de Quito? De lunes a viernes de 7:00 a 22:00, hora de Ecuador (UTC−5, sin horario de
    verano); fuera de eso responde 403 (AUD-38). Gemelo de amtCerrada() en src/placas/informe.ts."""
    ec = ahora.astimezone(timezone.utc) - timedelta(hours=5)
    return ec.weekday() < 5 and 7 <= ec.hour < 22


ESPERA_AMT_MAX_H = 72  # un fin de semana entero (viernes 22:00 a lunes 7:00 son 57 h) sin dejar el SRI más viejo que esto


def esperar_amt(u: dict, ahora: datetime) -> bool:
    """Con la AMT cerrada, la vuelta de esta placa espera a que abra (así sale con la AMT al día), salvo que su consulta
    tenga más de ESPERA_AMT_MAX_H: entonces se actualiza el SRI y la ATM ya, y la AMT anterior se conserva."""
    if amt_abierta(ahora):
        return False
    try:
        antes = datetime.fromisoformat(((u.get("consulta") or {}).get("consultado") or "").replace("Z", "+00:00"))
    except ValueError:
        return False  # nunca consultada: no se hace esperar
    if antes.tzinfo is None:
        antes = antes.replace(tzinfo=timezone.utc)
    return ahora - antes < timedelta(hours=ESPERA_AMT_MAX_H)


async def actualizar_una(app: web.Application, placa: str, con_amt: bool = True) -> dict | None:
    """Vuelve a consultar una placa del catálogo y guarda lo nuevo. None si el SRI no respondió completo (se deja como
    estaba y se reintenta la próxima vuelta: nunca se borra lo que había por una consulta fallida). Sin `con_amt` (la
    AMT está cerrada) no se le pregunta: se conserva la AMT anterior."""
    c = await consultar_sri_atm(app, placa)
    if not (c.get("sri") or {}).get("encontrada") or (c.get("sri") or {}).get("incompleto"):
        return None
    a = await consultar_amt(app, placa) if con_amt else {}
    alm = app[CLAVE_APP]
    u = alm.unidad(placa)  # se lee recién ahora: nada de lo que cambió un teléfono mientras tanto se pisa
    if u is None or u.get("estado") == "vendido":
        return None
    antes, nueva = pendientes_sri(u.get("consulta")), pendientes_sri(c)
    u = {**u, "consulta": recortar_consulta(c)}
    if (a.get("amt") or {}).get("encontrada"):
        u["amt"] = recortar_amt(a["amt"])
    if nueva > antes + 0.009 and u.get("consulta"):
        # Subió la deuda: queda cuánto era y desde cuándo, para el aviso del vendedor (se conserva el primer monto anterior)
        if not u.get("deudaAnterior"):
            u["deudaAnterior"] = {"total": antes, "hasta": ahora_iso()[:10]}
    elif nueva <= antes - 0.009 or nueva <= 0:
        u.pop("deudaAnterior", None)  # bajó o se pagó: el aviso ya no corresponde
    u["actualizado"] = ahora_iso()
    guardada = alm.guardar_unidad(u, "servidor · actualización diaria")
    await avisar(app, {"tipo": "unidad", "unidad": guardada})
    return guardada


ESPERA_PLACAS_S = 300


async def actualizar_catalogo(app: web.Application, tarea: "tareas.TareaDeFondo"):
    """Tarea de fondo: cada hora mira qué placas tienen la consulta de hace más de 24 h y las actualiza de una en una."""
    if tarea.encendidas == 1:
        await asyncio.sleep(ESPERA_PLACAS_S)  # primero que el servidor arranque y atienda
    while True:
        ahora = datetime.now(timezone.utc)
        for u in app[CLAVE_APP].unidades():
            if not toca_actualizar(u, ahora) or esperar_amt(u, ahora):
                continue
            tarea.sigue()
            try:
                r = await actualizar_una(app, u["placa"], con_amt=amt_abierta(datetime.now(timezone.utc)))
                print(f"Actualización diaria: {u['placa']} {'al día' if r else 'sin respuesta completa del SRI (se reintenta)'}", flush=True)
            except Exception as ex:  # una placa que falla no frena las demás
                print(f"Actualización diaria: {u['placa']} falló: {ex}", flush=True)
            await asyncio.sleep(PAUSA_ENTRE_PLACAS_S)
        await tarea.avanza()
        tarea.sigue(3600 + tareas.SIN_SENALES_S)
        await asyncio.sleep(3600)


async def medido(corrutina) -> tuple[Any, float]:
    """(resultado, milisegundos que tardó)."""
    t = time.monotonic()
    r = await corrutina
    return r, (time.monotonic() - t) * 1000


async def placa_sri(request: web.Request):
    """Formato de /placa del servidor de Cloudflare (lo usa la app principal)."""
    placa = placa_de(request)
    sri = await request.app[CLAVE_FUENTES].sri(placa)
    if not sri.get("encontrada"):
        return json_r({"error": sri.get("error") or f"El SRI no tiene registrada la placa {placa}."}, 404 if "no tiene" in (sri.get("error") or "no tiene") else 502)
    return json_r({"placa": placa, **{k: v for k, v in sri.items() if k not in ("encontrada", "via")}, "consultado": ahora_iso()})


# Catálogo y fotos (con clave) ─────────────────────────────────────────────

CAMPOS_UNIDAD = {"placa", "precio", "agregado", "consulta", "amt", "error", "version", "kilometraje", "color", "transmision", "combustible", "destacados",
                 "deudas", "negociable", "estado", "decirVendido", "actualizado", "precioAnterior", "manual", "deudaAnterior", *CAMPOS_ATENCION}  # precioAnterior y manual se perdían antes de v0.22


@con_clave
async def catalogo(request: web.Request):
    alm = request.app[CLAVE_APP]
    return json_r({"unidades": alm.unidades(), "fotos": {u["placa"]: alm.fotos(u["placa"]) for u in alm.unidades()}, "revision": alm.revision(),
                   "hasta": alm.ultimo_cambio(), "generacion": alm.generacion(), "tarjetas": alm.tarjetas(), **alm.recien_vendidos(),
                   **alm.con_negocio(), **solo_para_admin(request)})


def solo_para_admin(request: web.Request) -> dict:
    """Lo que el catálogo lleva solo si lo pide el administrador: hasta dónde se puede bajar cada precio."""
    return {"minimos": request.app[CLAVE_APP].minimos_vigentes()} if request.get(CLAVE_ROL) == "admin" else {}


CAMPOS_NEGOCIO = ("nombre", "asesor", "telefono", "ubicacion")


@solo_admin
async def guardar_negocio(request: web.Request):
    """Los datos del negocio que usa la app del administrador (nombre, asesor, teléfono, ubicación). Cada dato es texto de 2 a
    80 caracteres o null (el que falta no se inventa); el teléfono, con 7 a 15 dígitos. Solo el administrador los cambia."""
    d = sin_controles(await cuerpo_json(request))
    n: dict[str, str | None] = {}
    for campo in CAMPOS_NEGOCIO:
        v = d.get(campo)
        if v is None or (isinstance(v, str) and not v.strip()):
            n[campo] = None
            continue
        v = re.sub(r"\s+", " ", v).strip() if isinstance(v, str) else v
        if not isinstance(v, str) or not 2 <= len(v) <= 80:
            return json_r({"error": f"«{campo}» debe ser texto de 2 a 80 caracteres, o null."}, 400)
        if campo == "telefono" and not 7 <= len(re.sub(r"\D", "", v)) <= 15:
            return json_r({"error": "El teléfono debe tener de 7 a 15 dígitos."}, 400)
        n[campo] = v
    if not any(n.values()):
        return json_r({"error": "No llegó ningún dato del negocio."}, 400)
    # Desde el contrato 14, lo demás que lleva el PDF: el horario y las ventajas («Garantía incluida»…), para dibujarlo aquí igual. Con
    # topes holgados: el vendedor los escribe libres, y un texto largo no puede dejar sin actualizar el nombre o el teléfono
    para_pdf: dict[str, Any] = {}
    if "horario" in d:
        if not isinstance(d["horario"], str | None) or len(d["horario"] or "") > 1000:
            return json_r({"error": "El horario debe ser un texto, o null."}, 400)
        para_pdf["horario"] = d["horario"] or ""
    if "ventajas" in d:
        v = d["ventajas"]
        if not isinstance(v, list) or len(v) > 100 or not all(isinstance(x, str) and len(x) <= 1000 for x in v):
            return json_r({"error": "Las ventajas deben ser una lista de textos."}, 400)
        para_pdf["ventajas"] = v
    cambio = request.app[CLAVE_APP].guardar_negocio({**n, **para_pdf}, dispositivo(request))
    return json_r({"negocio": n, "cambio": cambio})


@con_clave
async def catalogo_tarjetas(request: web.Request):
    """Las fotos con precio que tiene el servidor, con la huella con que la app las dibujó: así sabe cuáles le faltan subir."""
    return json_r({"tarjetas": request.app[CLAVE_APP].tarjetas(con_huella=True), **quien_dibuja(request.app)})


@con_clave
async def catalogo_cambios(request: web.Request):
    """Sincronización incremental: solo lo que cambió desde «desde» (el «hasta» que el teléfono recibió la última vez)."""
    try:
        desde = int(request.query.get("desde", "-1"))
    except ValueError:
        return json_r({"error": "Pedido no válido."}, 400)
    return json_r({**request.app[CLAVE_APP].cambios_desde(desde), **solo_para_admin(request)})


def idempotente(handler):
    """Con «X-Operacion» (un identificador único por cambio, el de la cola del teléfono): si esa operación ya se hizo, se
    responde lo mismo sin repetirla. Así un reintento tras un corte nunca duplica fotos ni cambios."""
    async def envuelto(request: web.Request):
        ident = request.headers.get("X-Operacion") or ""
        if not re.fullmatch(r"[A-Za-z0-9-]{8,64}", ident):
            return await handler(request)
        alm = request.app[CLAVE_APP]
        hecha = alm.operacion(ident)
        if hecha:
            return web.Response(status=hecha[0], text=hecha[1], content_type="application/json", headers={"X-Repetida": "1"})
        resp = await handler(request)
        if resp.status < 500 and resp.text is not None:
            alm.guardar_operacion(ident, resp.status, resp.text)
        return resp
    return envuelto


@con_clave
@idempotente
async def guardar_unidad(request: web.Request):
    placa = placa_de(request)
    u = await request.json()
    if not isinstance(u, dict) or normalizar(str(u.get("placa"))) != placa or not isinstance(u.get("precio"), (int, float)) \
            or isinstance(u.get("precio"), bool) or not math.isfinite(u["precio"]) or u["precio"] < 0:
        return json_r({"error": "Datos del vehículo no válidos"}, 400)
    # Se guarda con la placa ya normalizada: antes «PRB0123' --» pasaba la comparación y quedaba como otro vehículo
    u = {**{k: sin_controles(v) for k, v in u.items() if k in CAMPOS_UNIDAD}, "placa": placa}
    if problema := problema_unidad(u):
        return json_r({"error": f"Datos del vehículo no válidos: {problema}"}, 400)
    alm, origen = request.app[CLAVE_APP], dispositivo(request)
    if "decirVendido" not in u and (actual := alm.unidad(placa)):
        u["decirVendido"] = actual["decirVendido"]  # una app anterior al contrato 12 no lo manda: se conserva el que estaba
    if any(k not in u for k in CAMPOS_ATENCION) and (actual := alm.unidad(placa)):  # igual con los del contrato 15 (borrar uno es mandarlo vacío)
        u = {**{k: actual[k] for k in CAMPOS_ATENCION if k in actual}, **u}
    u = sin_anotar_fuera(con_decir_vendido(u))
    base = request.headers.get("X-Edicion-Base")
    if base is not None and request.query.get("modo") != "completar":
        # Control de versión (cola sin conexión y apps al día): nunca gana «el último que sincronizó»
        if not re.fullmatch(r"\d{1,9}", base):
            return json_r({"error": "Pedido no válido."}, 400)
        actual = alm.unidad(placa)
        if actual is None and int(base) > 0:
            alm.anotar_cambio(placa, "conflicto", {"motivo": "quitado en otro teléfono", "base": int(base)}, origen)
            alm.db.commit()
            return json_r({"error": "Este vehículo se quitó del catálogo en otro teléfono.", "conflicto": True, "actual": None}, 409)
        # Base 0 = la copia del teléfono no tenía edición: un vehículo guardado antes de v1.2.0 (el servidor tampoco tiene
        # edición → es la misma versión y se guarda) o una placa que el teléfono creía nueva y otro ya registró (el servidor sí
        # tiene edición → conflicto y el teléfono combina o la persona elige). Nunca se descarta un cambio en silencio.
        if actual is not None and int(base) != int(actual.get("edicion") or 0) and not mismo_contenido(actual, {**u, "actualizado": None}):
            campos = sorted(k for k in set(actual) | set(u) if k not in IGNORAR_AL_COMPARAR and actual.get(k) != u.get(k))
            alm.anotar_cambio(placa, "conflicto", {"campos": campos, "base": int(base), "actual": int(actual.get("edicion") or 0)}, origen)
            alm.db.commit()
            return json_r({"error": "Otro teléfono cambió este vehículo mientras tanto: elige qué datos quedan.", "conflicto": True,
                           "actual": actual, "campos": campos}, 409)
    if request.query.get("modo") == "completar":
        # Pasar datos de un teléfono: completa lo que falte y reporta conflictos en vez de sobrescribir
        actual = alm.unidad(placa)
        if actual is None and alm.quitado_del_catalogo(placa):  # se quitó en el servidor: el pase no lo resucita
            return json_r({"error": "Se quitó del catálogo (está en la papelera): no se vuelve a subir.", "quitado": True}, 409)
        unida, completados, conflictos = completar_unidad(actual, u)
        unida["actualizado"] = ahora_iso()
        unida = alm.guardar_unidad(unida, origen)
        if conflictos:
            alm.anotar_cambio(placa, "conflicto", conflictos, origen)
            alm.db.commit()
        await avisar(request.app, {"tipo": "unidad", "unidad": unida}, request.headers.get("X-Cliente"))
        return json_r({"unidad": unida, "creada": actual is None, "completados": completados, "conflictos": conflictos})
    u["actualizado"] = ahora_iso()
    guardada = alm.guardar_unidad(u, origen)
    await avisar(request.app, {"tipo": "unidad", "unidad": guardada}, request.headers.get("X-Cliente"))
    return json_r(guardada)


@solo_admin
@idempotente
async def borrar_unidad(request: web.Request):
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    base, actual = request.headers.get("X-Edicion-Base"), alm.unidad(placa)
    if actual is not None and base is not None:
        # Un «quitar» que llega tarde (cola sin conexión) no se lleva lo que otro teléfono cambió o subió después
        if not re.fullmatch(r"\d{1,9}", base):
            return json_r({"error": "Pedido no válido."}, 400)
        cambios = ["los datos"] if int(actual.get("edicion") or 0) > int(base) else []
        conocidas = request.headers.get("X-Fotos-Base")
        if conocidas is not None and {f["id"] for f in alm.fotos(placa)} - {x for x in conocidas.split(",") if x}:
            cambios.append("las fotos")
        if cambios:
            alm.anotar_cambio(placa, "conflicto", {"motivo": "quitar con cambios de otro teléfono", "base": int(base)}, dispositivo(request))
            alm.db.commit()
            return json_r({"error": f"No se quitó: otro teléfono cambió {' y '.join(cambios)} después. Revísalo y quítalo de nuevo si corresponde.",
                           "conflicto": True, "actual": actual}, 409)
    alm.borrar_unidad(placa, dispositivo(request))
    await avisar(request.app, {"tipo": "borrada", "placa": placa}, request.headers.get("X-Cliente"))
    return json_r({"ok": True})


@con_clave
async def listar_fotos(request: web.Request):
    return json_r(request.app[CLAVE_APP].fotos(placa_de(request)))


@con_clave
@idempotente
async def subir_foto(request: web.Request):
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    if alm.unidad(placa) is None:  # una foto suelta no aparecería en el catálogo: el teléfono la conserva y lo dice
        return json_r({"error": "Ese vehículo no está en el catálogo (se quitó o aún no llegó): la foto no se subió.", "sinVehiculo": True}, 409)
    datos = await request.read()
    tipo, ancho, alto = medidas_imagen(datos)
    if not tipo or len(datos) > MAX_FOTO_BYTES:
        return json_r({"error": "La foto debe ser JPEG, PNG o WebP de hasta 6 MB."}, 400)
    if (not ancho or not alto) and Image is not None:  # p. ej. WebP: se leen las medidas sin decodificar la imagen
        try:
            with Image.open(io.BytesIO(datos)) as im:
                ancho, alto = im.size
        except Exception:
            return json_r({"error": "No se pudo leer la foto."}, 400)
    if ancho and alto and ancho * alto > MAX_PIXELES_FOTO:
        return json_r({"error": "La foto tiene demasiados píxeles (máximo 40 megapíxeles). Súbela con la app: la reduce sola."}, 400)
    sha = hashlib.sha256(datos).hexdigest()
    esperado = (request.headers.get("X-Sha256") or "").lower()
    if esperado and esperado != sha:  # el teléfono dice qué mandó: si no coincide, la foto llegó incompleta o alterada
        return json_r({"error": "La foto llegó incompleta. Vuelve a intentarlo."}, 400)
    huella = (request.headers.get("X-Huella") or "").lower()
    huella = huella if re.fullmatch(r"[0-9a-f]{16}", huella) else None
    # Repetida (misma foto ya guardada en este vehículo): no se guarda otra vez; responde la que ya está
    ya, estado = alm.repetida(placa, sha, huella, request.headers.get("X-Omitir-Parecidas") == "1")
    if ya:
        return json_r({**ya, "estado": estado}, 200)
    if len(alm.fotos(placa)) >= MAX_FOTOS:
        return json_r({"error": f"Máximo {MAX_FOTOS} fotos por vehículo."}, 400)
    foto = alm.agregar_foto(placa, datos, ancho, alto, huella, dispositivo(request))
    await avisar(request.app, {"tipo": "fotos", "placa": placa, "fotos": alm.fotos(placa)}, request.headers.get("X-Cliente"))
    request.app[CLAVE_AVISO_ENCUADRE].set()  # la foto nueva se analiza en segundo plano
    request.app[CLAVE_AVISO_PROCESADO].set()  # y se prepara su versión para Marketplace
    return json_r({**foto, "estado": "nueva"}, 201)


MAX_TARJETA_BYTES = 3 * 1024 * 1024
MAX_PDF_GENERAL = 60 * 1024 * 1024
MAX_PDF_FICHA = 8 * 1024 * 1024


@con_clave
async def catalogo_pdfs(request: web.Request):
    """El catálogo general y las fichas en PDF que tiene el servidor, con la huella con que la app los dibujó. Con
    «?anterior=1», si el general venció va el último bueno con «vigente»: false y sus «cambios»."""
    return json_r({**request.app[CLAVE_APP].pdfs(con_huella=True, con_anterior=request.query.get("anterior") == "1"), **quien_dibuja(request.app)})


async def recibir_pdf(request: web.Request, clave: str, maximo: int) -> web.Response:
    alm = request.app[CLAVE_APP]
    # El tope de toda la app es el de una foto (6 MB): con él, el general de verdad daba 413 y no llegaba nunca (RC-38)
    try:
        datos_pdf = await request.clone(client_max_size=maximo).read()
    except web.HTTPRequestEntityTooLarge:
        datos_pdf = b""
    if not datos_pdf.startswith(b"%PDF-"):
        return json_r({"error": f"Debe ser un PDF de hasta {maximo // 1048576} MB."}, 400)
    huella, firma = (request.headers.get("X-Huella") or "").strip(), (request.headers.get("X-Firma") or "").strip()
    if not re.fullmatch(r"[0-9a-z:]{4,40}", huella):
        return json_r({"error": "Falta la huella del PDF (X-Huella)."}, 400)
    if clave == "general":
        firma = alm.firma_del_general(firma)  # una app sin actualizar manda todo el inventario
    if not alm.pdf_vigente(clave, firma):  # dibujado con precios o estados que ya cambiaron
        return json_r({"error": "El PDF ya no corresponde al catálogo (cambió un precio o un estado).", "vieja": True}, 409)
    nuevo = alm.guardar_pdf(clave, datos_pdf, huella, firma)
    return json_r({"ok": True, "nuevo": nuevo}, 201 if nuevo else 200)


@con_clave
async def subir_pdf_general(request: web.Request):
    """El catálogo general en PDF (X-Huella: con qué se dibujó; X-Firma: placa:precio:estado de los que salen en él)."""
    return await recibir_pdf(request, "general", MAX_PDF_GENERAL)


@con_clave
async def subir_pdf_ficha(request: web.Request):
    """La ficha en PDF de un vehículo (X-Firma: placa:precio:estado de ese vehículo)."""
    placa = placa_de(request)
    if request.app[CLAVE_APP].unidad(placa) is None:
        return json_r({"error": "Ese vehículo no está en el catálogo (se quitó o aún no llegó).", "sinVehiculo": True}, 409)
    return await recibir_pdf(request, placa, MAX_PDF_FICHA)


def entregar_pdf(alm, clave: str, archivo: str) -> web.StreamResponse:
    """Públicos con su dirección (lleva el resumen de su contenido: imposible de adivinar), como la foto con precio. Las
    fichas, solo la vigente. El general, el último: vencido solo lo conoce quien lo pidió con «?anterior=1»."""
    fila = alm.db.execute("SELECT archivo, firma FROM pdfs WHERE clave=?", (clave,)).fetchone()
    if (not re.fullmatch(r"[0-9a-f]{12}", archivo) or not fila or fila[0] != archivo or (clave != "general" and not alm.pdf_vigente(clave, fila[1]))
            or not (ruta := alm.ruta_pdf(clave, archivo)).exists()):
        return json_r({"error": "PDF no encontrado"}, 404)
    return web.FileResponse(ruta, headers={"Content-Type": "application/pdf", "Cache-Control": "public, max-age=31536000, immutable",
                                           "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"})


async def ver_pdf_general(request: web.Request):
    return entregar_pdf(request.app[CLAVE_APP], "general", request.match_info["archivo"])


async def ver_pdf_ficha(request: web.Request):
    return entregar_pdf(request.app[CLAVE_APP], placa_de(request), request.match_info["archivo"])


@con_clave
async def subir_tarjeta(request: web.Request):
    """La foto con precio que dibujó la app en «General» (JPEG, hasta 3 MB) con la huella con que se dibujó (X-Huella) y su
    precio (X-Precio). Reemplaza la anterior de ese vehículo."""
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    if alm.unidad(placa) is None:
        return json_r({"error": "Ese vehículo no está en el catálogo (se quitó o aún no llegó).", "sinVehiculo": True}, 409)
    datos_jpeg = await request.read()
    if len(datos_jpeg) > MAX_TARJETA_BYTES or medidas_imagen(datos_jpeg)[0] != "jpeg":
        return json_r({"error": "La foto con precio debe ser JPEG de hasta 3 MB."}, 400)
    huella = (request.headers.get("X-Huella") or "").strip()
    precio = request.headers.get("X-Precio") or ""
    if not re.fullmatch(r"[0-9a-z:]{4,40}", huella):
        return json_r({"error": "Falta la huella de la foto con precio (X-Huella)."}, 400)
    if not (precio.isascii() and precio.isdigit() and 0 < int(precio) <= PRECIO_MAXIMO):
        return json_r({"error": "Falta el precio de la foto con precio (X-Precio, un número entero)."}, 400)
    foto = (request.headers.get("X-Foto") or "").lower()
    if not ID_FOTO.fullmatch(foto):
        return json_r({"error": "Falta la foto principal sobre la que se dibujó (X-Foto)."}, 400)
    if not alm.tarjeta_vigente(placa, int(precio), foto):  # dibujada con un precio o una foto que ya cambiaron
        return json_r({"error": "La foto con precio ya no corresponde al vehículo (cambió el precio, el estado o la foto).", "vieja": True}, 409)
    t, nueva = alm.guardar_tarjeta(placa, datos_jpeg, huella, int(precio), foto, dispositivo(request))
    return json_r(t, 201 if nueva else 200)


async def ver_tarjeta(request: web.Request):
    """Pública con su dirección (lleva el resumen de su contenido: imposible de adivinar y nunca cambia), como las fotos.
    Solo la vigente: una dirección vieja da 404. Acepta «?lado=N» como las demás fotos."""
    placa, archivo, alm = placa_de(request), request.match_info["archivo"], request.app[CLAVE_APP]
    fila = alm.db.execute("SELECT archivo, precio, foto FROM tarjetas WHERE placa=?", (placa,)).fetchone()
    if (not re.fullmatch(r"[0-9a-f]{12}", archivo) or not fila or fila[0] != archivo or not alm.tarjeta_vigente(placa, fila[1], fila[2])
            or not (ruta := alm.ruta_tarjeta(placa, archivo)).exists()):
        return json_r({"error": "Foto con precio no encontrada"}, 404)
    if lado := lado_pedido(request.query.get("lado")):
        reducida = alm.ruta_tarjeta(placa, archivo, lado)
        if reducida.exists() or await reducir_una_vez(ruta, reducida, lado):
            ruta = reducida
    return web.FileResponse(ruta, headers={"Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable",
                                           "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"})


def encuadre_publico(texto: str | None) -> dict | None:
    """Lo que ve la app del encuadre guardado: el rectángulo del vehículo, o None (foto completa y centrada)."""
    if not texto:
        return None
    try:
        d = json.loads(texto)
    except ValueError:
        return None
    if d.get("ninguno") or not all(isinstance(d.get(k), (int, float)) for k in ("x", "y", "w", "h")):
        return None
    return {k: d[k] for k in ("x", "y", "w", "h")}


# Lado corto mínimo que se puede pedir (múltiplos de 120 px): pocas versiones por foto y nunca más grandes que la original
PASO_LADO, LADO_MIN, LADO_MAX = 120, 120, 1560


def lado_pedido(texto: str | None) -> int:
    """«?lado=820» → 840 (múltiplo de 120 hacia arriba, entre 120 y 1560); 0 si no se pidió o no es un número."""
    if not texto or len(texto) > 5 or not (texto.isascii() and texto.isdigit()):  # «²» o «①» son «dígitos» para Python
        return 0
    n = int(texto)
    return 0 if n <= 0 else min(LADO_MAX, max(LADO_MIN, -(-n // PASO_LADO) * PASO_LADO))


def reducir_foto(origen: Path, destino: Path, lado: int) -> bool:
    """Guarda en «destino» la foto con su lado CORTO en «lado» px (calidad 85). False si no hace falta (la original ya
    es igual o más chica) o si no se pudo: entonces se entrega la original."""
    if Image is None:
        return False
    try:
        with Image.open(origen) as im:
            corto = min(im.size)  # sin decodificar (girarla no cambia el lado corto)
            if corto <= lado:
                return False
            escala = lado / corto
            im.draft("RGB", (math.ceil(im.width * escala), math.ceil(im.height * escala)))  # JPEG: decodifica ya reducida (menos memoria y CPU)
            im = ImageOps.exif_transpose(im)
            escala = lado / min(im.size)
            im = im.convert("RGB").resize((round(im.width * escala), round(im.height * escala)), Image.LANCZOS)
            salida = io.BytesIO()
            im.save(salida, "JPEG", quality=85, optimize=True, progressive=True)
            guardar_entero(destino, salida.getvalue())
            return True
    except Exception as ex:  # foto dañada, sin espacio…: se entrega la original, pero queda el motivo en el registro
        print(f"Foto reducida: no se pudo ({origen.name} → lado {lado}): {ex}", flush=True)
        return False


# Varios pedidos de la misma versión a la vez comparten UN trabajo, y como mucho 2 reducciones corren a la vez: el teléfono
# sigue atendiendo aunque alguien pida muchas (auditoría de seguridad 2026-12-05).
_reduciendo: dict[Path, asyncio.Future] = {}
_turno_reducir: asyncio.Semaphore | None = None


async def reducir_una_vez(origen: Path, destino: Path, lado: int) -> bool:
    global _turno_reducir
    if destino in _reduciendo:
        return await asyncio.shield(_reduciendo[destino])
    bucle = asyncio.get_running_loop()
    trabajo = bucle.create_future()
    _reduciendo[destino] = trabajo
    try:
        _turno_reducir = _turno_reducir or asyncio.Semaphore(2)
        async with _turno_reducir:
            listo = await bucle.run_in_executor(None, reducir_foto, origen, destino, lado)
        trabajo.set_result(listo)
        return listo
    except Exception as ex:
        trabajo.set_result(False)
        print(f"Foto reducida: no se pudo ({destino.name}): {ex}", flush=True)
        return False
    finally:
        _reduciendo.pop(destino, None)


async def ver_foto(request: web.Request):
    """Pública con su identificador (aleatorio e imposible de adivinar): así funciona en <img> y en el PDF.
    Con «?lado=N» se entrega una versión con el lado corto en N px (redondeado a múltiplos de 120): el PDF y las
    miniaturas piden solo los píxeles que muestran (una foto de 1600 px pesa ~400 KB; para una miniatura bastan ~30 KB)."""
    placa, ident = placa_de(request), request.match_info["id"]
    alm = request.app[CLAVE_APP]
    if not ID_FOTO.fullmatch(ident) or not (ruta := alm.ruta_foto(placa, ident)).exists():
        return json_r({"error": "Foto no encontrada"}, 404)
    if lado := lado_pedido(request.query.get("lado")):
        reducida = alm.ruta_reducida(placa, ident, lado)
        if reducida.exists() or await reducir_una_vez(ruta, reducida, lado):
            ruta = reducida
    # Se entrega en partes, sin leer el archivo entero en el bucle (con muchos pedidos a la vez el servidor seguía lento)
    with ruta.open("rb") as f:
        tipo = medidas_imagen(f.read(64 * 1024))[0] or "jpeg"
    return web.FileResponse(ruta, headers={"Content-Type": f"image/{tipo}", "Cache-Control": "public, max-age=31536000, immutable",
                                           "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"})


@con_clave
@idempotente
async def borrar_foto(request: web.Request):
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    if not alm.borrar_foto(placa, request.match_info["id"], dispositivo(request)):
        return json_r({"error": "Foto no encontrada"}, 404)
    await avisar(request.app, {"tipo": "fotos", "placa": placa, "fotos": alm.fotos(placa)}, request.headers.get("X-Cliente"))
    return json_r({"ok": True})


def encuadrador_del_telefono(carpeta: Path):
    """Analizador real (YOLOX en ONNX) si el equipo tiene numpy, onnxruntime, Pillow y el modelo; si no, None."""
    ruta = Path(os.environ.get("AP_MODELO_ENCUADRE", str(carpeta.parent / "modelos" / "yolox_tiny.onnx")))
    if not (enc.disponible() and ruta.exists()):
        return None
    if sha256_archivo(ruta) != enc.MODELO_SHA256:  # el mismo que comprueba el comando al bajarlo
        print(f"Encuadre: el modelo {ruta.name} no es el esperado (SHA-256): no se usa.", flush=True)
        return None
    detector = None

    def analizar(foto: Path) -> dict | None:
        nonlocal detector
        if detector is None:  # se carga una sola vez, en el hilo del analizador
            try:
                detector = enc.Detector(ruta, hilos=2)
            except Exception as ex:
                raise enc.ErrorModelo(str(ex)) from ex
        return enc.analizar(detector, foto)
    return analizar


async def encuadrar_pendientes(app: web.Application, tarea: "tareas.TareaDeFondo"):
    """Analiza en segundo plano, de una en una, las fotos que no tienen encuadre (o lo tienen de un criterio anterior).
    Un solo hilo y una pausa entre fotos: el servidor sigue atendiendo sin demora. Al terminar cada tanda avisa a los
    teléfonos conectados (las miniaturas y el PDF se reencuadran solos)."""
    analizar, aviso, alm = app[CLAVE_ENCUADRADOR], app[CLAVE_AVISO_ENCUADRE], app[CLAVE_APP]
    while True:
        pendientes = alm.fotos_por_encuadrar(20)
        if not pendientes:
            aviso.clear()
            await tarea.avanza()
            tarea.sigue(600 + tareas.SIN_SENALES_S)
            try:
                await asyncio.wait_for(aviso.wait(), 600)
            except TimeoutError:
                pass
            continue
        tocadas: set[str] = set()
        for ident, placa in pendientes:
            tarea.sigue()
            ruta = alm.ruta_foto(placa, ident)
            # Se marca ANTES: si analizarla tumba el proceso (foto dañada o enorme), al reiniciar no se vuelve a intentar en bucle
            alm.guardar_encuadre(placa, ident, {"v": enc.VERSION_ENCUADRE, "ninguno": True, "error": True})
            try:
                foco = await tarea.en_hilo(analizar, ruta) if ruta.exists() else None
                valor = foco or {"v": enc.VERSION_ENCUADRE, "ninguno": True}
            except asyncio.CancelledError:
                if not tarea.atascada:  # el servidor se apaga: no es culpa de la foto
                    alm.guardar_encuadre(placa, ident, None)
                raise
            except Exception as ex:
                if tareas.causa_de(ex) != "inesperado":  # modelo, memoria, espacio: no es culpa de la foto, se reintenta después
                    alm.guardar_encuadre(placa, ident, None)
                    raise
                # esa foto no se puede analizar (dañada): queda marcada para no reintentar en bucle
                print(f"Encuadre: no se pudo analizar {placa}/{ident[:8]}: {ex}", flush=True)
                valor = {"v": enc.VERSION_ENCUADRE, "ninguno": True, "error": True}
            if alm.guardar_encuadre(placa, ident, valor):
                tocadas.add(placa)
            await asyncio.sleep(0.05)
        for placa in tocadas:
            await avisar(app, {"tipo": "fotos", "placa": placa, "fotos": alm.fotos(placa)})
        await tarea.avanza()


# ── Fotos para Marketplace (procesado.py): la cadena corre en segundo plano, de una foto a la vez ───────────────────────

def cadena_del_servidor(carpeta: Path):
    """(pasos, contexto) con lo que hay en este equipo; None si faltan Pillow o numpy (el catálogo sigue igual)."""
    if not proc.disponible():
        return None
    detector = Path(os.environ.get("AP_MODELO_ENCUADRE", str(carpeta.parent / "modelos" / "yolox_tiny.onnx")))
    if detector.exists() and sha256_archivo(detector) != enc.MODELO_SHA256:
        detector = None  # no es el modelo esperado: sin detector (fotos completas), igual que el encuadre
    pasos = proc.pasos_activos(proc.leer_config(carpeta))
    try:
        cache = cache_fotos.CacheFotos(carpeta.parent / "cache-procesado")
    except (OSError, sqlite3.Error) as ex:  # sin permiso o sin espacio: se trabaja sin caché en disco
        print(f"Caché de fotos: no disponible ({ex}); se procesa sin ella.", flush=True)
        cache = None
    return pasos, proc.Contexto(detector, proc.ruta_modelo(carpeta, "relleno"), hilos=proc.hilos_de_modelos(), ruta_segmentador=proc.ruta_modelo(carpeta, "segmentador"),
                                ruta_personas=proc.ruta_modelo(carpeta, "personas"), cache=cache, residentes=proc.modelos_residentes(), juntos=True)


def finales_danadas(sumas: list[tuple[str, str, Path, str]]) -> list[tuple[str, str]]:
    """Las fotos listas cuyo archivo falta o ya no es el que se guardó (memoria del teléfono dañada, apagón)."""
    malas = []
    for ident, placa, archivo, suma in sumas:
        try:
            if sha256_archivo(archivo) != suma:
                malas.append((ident, placa))
        except OSError:
            malas.append((ident, placa))
    return malas


MODELO_DANADO = "Un modelo que borra personas está dañado o incompleto: las fotos con personas esperan (se repara con «autopublicador relleno»)"
SIN_RECURSO = {"memoria": "El servidor se quedó sin memoria con una foto: se reintenta sola en unos minutos",
               "espacio": "El servidor no tiene espacio para guardar las fotos: siguen solas cuando se libere", "modelo": MODELO_DANADO}
MAX_SIN_RECURSO = 5  # tantas veces sin memoria con la MISMA foto: se cuenta como un fallo de esa foto, y ya no espera


def procesamiento(app: web.Application) -> dict:
    """El estado VERDADERO de la preparación de fotos, en un solo lugar (lo usan /salud, la app, el panel y el comando).
    Que el servidor responda no dice nada de esto. estado: "activo" · "pausado" (espera algo: calor, memoria, espacio,
    modelo) · "pendiente" (hay fotos y todavía no les toca) · "recuperando" · "fallido" · "alDia" · "apagado"."""
    alm, tarea = app[CLAVE_APP], app[CLAVE_TAREAS].get("fotos")
    c = alm.cuentas_procesado()
    faltan = f"{c['pendientes']} {'foto' if c['pendientes'] == 1 else 'fotos'} por preparar"
    if tarea is None or tarea.estado == "apagada":
        estado, texto = "apagado", "Este servidor no prepara fotos para Marketplace"
    elif tarea.estado != "activa":
        estado = "recuperando" if tarea.estado == "recuperando" else "fallido"
        texto = f"La preparación de fotos {tareas.CAUSAS[tarea.causa]}. " if tarea.causa != "corte" else "El servidor se cerró a mitad de una foto. "
        texto += {"recuperando": "Se está recuperando sola", "fallida": "Falla una y otra vez; se sigue intentando, pero hay que revisar el servidor",
                  "bloqueada": "Hay que reiniciar el servidor"}[tarea.estado]
    elif alm.pausa_procesado:
        estado, texto = "pausado", alm.pausa_procesado
    elif alm.trabajando and c["pendientes"]:
        estado, texto = "activo", faltan
    elif c["pendientes"]:
        estado, texto = "pendiente", f"{faltan}: esperan su turno"
    else:
        estado, texto = "alDia", "Todas las fotos están preparadas" if not c["errores"] else "No queda nada en espera"
    if c["errores"]:
        texto += f" · {c['errores']} no se {'pudo' if c['errores'] == 1 else 'pudieron'} preparar"
    return {"estado": estado, "texto": texto, "causa": tarea.causa if tarea and estado in ("recuperando", "fallido") else None,
            **{k: c[k] for k in ("pendientes", "errores", "ultimaLista")}}


async def anunciar_estado(app: web.Application):
    """Si el estado cambió, la app lo muestra enseguida, sin volver a abrirla."""
    p = procesamiento(app)
    clave, antes = (p["estado"], p["texto"] if p["estado"] != "activo" else ""), app[CLAVE_ANUNCIADO]
    if antes.get("clave") == clave:
        return
    antes["clave"] = clave
    print(f"Fotos para Marketplace: {p['estado']}. {p['texto']}.", flush=True)
    await difundir(app, {"tipo": "procesamiento", "procesamiento": p})


async def poner_pausa(app: web.Application, motivo: str | None):
    app[CLAVE_APP].pausa_procesado = motivo
    await anunciar_estado(app)


MAX_REINICIOS_DIA = 3


async def reiniciar_por_atasco(app: web.Application, tarea: "tareas.TareaDeFondo"):
    """Un hilo que no suelta no se puede cortar: se reinicia el proceso (lo vuelve a encender el vigilante del comando). Solo
    si ese vigilante existe (AP_VIGILADO) y como mucho 3 veces en 24 h: si vuelve a pasar, hace falta una persona."""
    alm = app[CLAVE_APP]
    f = alm.db.execute("SELECT valor FROM meta WHERE clave='reinicios_por_atasco'").fetchone()
    recientes = [t for t in (json.loads(f[0]) if f else []) if time.time() - t < 86400]
    if os.environ.get("AP_VIGILADO") != "1" or len(recientes) >= MAX_REINICIOS_DIA:
        print(f"Tarea «{tarea.nombre}»: su hilo no suelta y no se puede reiniciar solo: hay que reiniciar el servidor.", flush=True)
        return
    alm.db.execute("INSERT OR REPLACE INTO meta VALUES ('reinicios_por_atasco', ?)", (json.dumps([*recientes, time.time()]),))
    alm.db.commit()
    print(f"Tarea «{tarea.nombre}»: su hilo no suelta: el servidor se reinicia ({len(recientes) + 1} de {MAX_REINICIOS_DIA} en 24 h).", flush=True)
    os._exit(SALIDA_POR_ATASCO)


SALIDA_POR_ATASCO = 75


def motivo_del_corte() -> str:
    """Por qué murió el proceso anterior, según el código con que salió (lo pasa el vigilante del comando)."""
    codigo = os.environ.get("AP_SALIDA_ANTERIOR") or ""
    return {"137": "Android o el sistema cerró el proceso (código 137, casi siempre por falta de memoria)",
            str(SALIDA_POR_ATASCO): "se reinició porque una tarea no soltaba"}.get(codigo, f"el proceso terminó con el código {codigo}" if codigo
                                                                                  else "apagón, reinicio o cierre forzado")


async def difundir_progreso(app: web.Application, placa: str, ident: str, progreso: dict):
    """La etapa que empieza AHORA, a los conectados. No es un cambio de datos: no sube la revisión ni toca la base."""
    await difundir(app, {"tipo": "progreso", "placa": placa, "id": ident, "progreso": progreso})


async def procesar_fotos(app: web.Application, tarea: "tareas.TareaDeFondo"):
    """Prepara la foto para Marketplace de cada foto que lo necesite (nueva, de otra firma, archivo perdido o fallida).
    Si el mismo archivo (sha256) ya se hizo con esta cadena —en otro vehículo, subido otra vez o devuelto de la papelera—
    se reutiliza el resultado guardado y no corre ningún modelo (cache_fotos.py).
    Un solo hilo y una pausa entre fotos: el servidor sigue atendiendo. Al reiniciar retoma sola lo pendiente (el estado
    vive en la base). Avisa a los teléfonos para que vean el progreso. Lo que falle aquí lo recoge tareas.py: lo anota,
    lo avisa y vuelve a empezar."""
    pasos, ctx = app[CLAVE_CADENA]
    alm, aviso = app[CLAVE_APP], app[CLAVE_AVISO_PROCESADO]
    bucle = asyncio.get_running_loop()
    ctx.detener.clear()
    alm.trabajando = False
    alm.progreso.clear()
    if tarea.encendidas == 1 and alm.cuentas_procesado()["interrumpidas"]:
        await tarea.viene_de_un_corte(motivo_del_corte())
    await tarea.en_hilo(alm.limpiar_parciales)
    # Al arrancar (p. ej. tras un apagón) se comprueba que cada foto lista siga siendo la que se guardó; si no, se rehace
    for ident, placa in await tarea.en_hilo(finales_danadas, alm.sumas_procesadas()):
        print(f"Fotos para Marketplace: {placa}/{ident[:8]} estaba dañada o faltaba; se prepara de nuevo.", flush=True)
        alm.guardar_procesado(placa, ident, None)

    def avisar_etapa(placa: str, ident: str):
        """Lo llama la cadena desde su hilo al EMPEZAR cada operación: el progreso que ve la app es el real."""
        def aviso_de(progreso: dict):
            tarea.sigue()

            def en_el_bucle():
                if ident in alm.progreso:  # todavía se está haciendo
                    alm.progreso[ident] = progreso
                    envio = bucle.create_task(difundir_progreso(app, placa, ident, progreso))
                    avisos.add(envio)
                    envio.add_done_callback(avisos.discard)
            bucle.call_soon_threadsafe(en_el_bucle)
        return aviso_de
    avisos: set = set()  # referencias: asyncio no retiene las tareas sueltas
    try:
        while True:
            tarea.sigue()
            pendientes = alm.fotos_por_procesar(10)
            if not pendientes:
                alm.trabajando = False
                aviso.clear()
                await tarea.en_hilo(ctx.cache.conservar, alm.shas_vigentes())
                await tarea.en_hilo(ctx.liberar_todo)
                faltan = alm.cuentas_procesado()["pendientes"]  # esperan su próximo intento
                if not faltan or alm.esperan:  # esperar un recurso es funcionar bien; esperar el próximo intento, todavía no
                    await tarea.avanza()
                await poner_pausa(app, next((m for *_, m in alm.esperan.values()), None))
                dormir = 60 if faltan else 300
                tarea.sigue(dormir + tareas.SIN_SENALES_S)
                try:
                    await asyncio.wait_for(aviso.wait(), dormir)
                except TimeoutError:
                    pass
                continue
            for ident, placa in pendientes:
                tarea.sigue()
                while motivo := rehaciendo(app) or await tarea.en_hilo(proc.freno, alm.carpeta, alm.pausa_procesado is not None, ctx.memoria_minima()):
                    if alm.pausa_procesado is None:
                        await tarea.en_hilo(ctx.liberar_todo)  # que la espera no ocupe memoria
                    await tarea.avanza()
                    await poner_pausa(app, motivo)
                    tarea.sigue()
                    await asyncio.sleep(30)
                alm.trabajando = True
                await poner_pausa(app, None)
                antes = alm.procesado_de(placa, ident)
                sha, inicio = alm.sha_de(placa, ident), time.monotonic()
                hecho = await tarea.en_hilo(ctx.cache.usar_final, sha, alm.firma_procesado, alm.ruta_procesada(placa, ident))
                if hecho:
                    valor = {"firma": alm.firma_procesado, "estado": "lista", **hecho, "reutilizada": True,
                             "msReutilizada": round((time.monotonic() - inicio) * 1000), "momento": ahora_iso()}
                    if alm.guardar_procesado(placa, ident, valor):
                        await avisar(app, {"tipo": "fotos", "placa": placa, "fotos": alm.fotos(placa)})
                    else:
                        alm.ruta_procesada(placa, ident).unlink(missing_ok=True)
                    await tarea.avanza()
                    continue
                previos = int(antes.get("intentos") or 0) if antes.get("firma") == alm.firma_procesado and antes.get("estado") == "error" else 0
                cortada = antes.get("error") == INTERRUMPIDA
                intentos = 1 if cortada else previos + 1  # fallos de la foto; los cortes se cuentan aparte
                # Se marca ANTES: si la foto tumba el proceso, al reiniciar cuenta como un intento (no queda en bucle)
                alm.guardar_procesado(placa, ident, {"firma": alm.firma_procesado, "estado": "error", "error": INTERRUMPIDA,
                                                     "intentos": previos + 1 if cortada else 1, "cuando": time.time()})
                origen, destino = alm.ruta_foto(placa, ident), alm.ruta_procesada(placa, ident)
                try:
                    if not origen.exists():
                        raise FileNotFoundError("falta el archivo original")
                    firma = alm.firma_procesado
                    alm.progreso[ident] = {"etapa": "abriendo", "texto": proc.ETAPAS["abriendo"]}
                    r = await tarea.en_hilo(proc.procesar, origen, destino, pasos, ctx, avisar_etapa(placa, ident))
                    if sha and r["original"] != sha:  # nunca debería pasar: se dice, y ese resultado no se comparte
                        print(f"ATENCIÓN: la original {placa}/{ident[:8]} no es la que se recibió (su SHA-256 cambió).", flush=True)
                    else:
                        await tarea.en_hilo(ctx.cache.guardar_final, sha, firma, destino, r)
                    valor = {"firma": firma, "estado": "lista", **r, "momento": ahora_iso()}
                    alm.esperan.pop(ident, None)
                except (asyncio.CancelledError, proc.Interrumpido):
                    if tarea.atascada:  # esta foto dejó el hilo sin responder: cuenta como un fallo suyo (a la tercera se deja)
                        alm.guardar_procesado(placa, ident, {"firma": alm.firma_procesado, "estado": "error", "error": "se quedó sin responder",
                                                             "intentos": intentos, "cuando": time.time()})
                    else:  # el servidor se apaga: no cuenta como un intento fallido
                        alm.guardar_procesado(placa, ident, antes or None)
                    raise asyncio.CancelledError from None
                except Exception as ex:
                    causa, veces = tareas.causa_de(ex), alm.esperan.get(ident, (0, 0, ""))[1] + 1
                    if causa in SIN_RECURSO and (causa != "memoria" or veces < MAX_SIN_RECURSO):  # no es culpa de la foto: espera y no gasta intentos
                        alm.guardar_procesado(placa, ident, antes or None)
                        alm.esperan[ident] = (time.time() + min(3600, 60 * veces), veces, SIN_RECURSO[causa])
                        print(f"Fotos para Marketplace: {placa}/{ident[:8]} espera ({causa}: {ex}); se reintenta en {min(60, veces)} min.", flush=True)
                        await tarea.en_hilo(ctx.liberar_todo)
                        await avisar(app, {"tipo": "fotos", "placa": placa, "fotos": alm.fotos(placa)})
                        continue
                    alm.esperan.pop(ident, None)
                    print(f"Fotos para Marketplace: no se pudo {placa}/{ident[:8]} (intento {intentos}): {ex}", flush=True)
                    valor = {"firma": alm.firma_procesado, "estado": "error", "error": str(ex)[:200], "intentos": intentos, "cuando": time.time()}
                finally:
                    alm.progreso.pop(ident, None)
                if alm.guardar_procesado(placa, ident, valor):
                    await avisar(app, {"tipo": "fotos", "placa": placa, "fotos": alm.fotos(placa)})
                else:
                    destino.unlink(missing_ok=True)  # la foto se quitó mientras se procesaba
                await tarea.avanza()
                await asyncio.sleep(0.2)
    finally:
        alm.trabajando = False


async def ver_foto_marketplace(request: web.Request):
    """La foto para Marketplace (pública con su identificador, como la original). 404 si todavía no está lista."""
    placa, ident = placa_de(request), request.match_info["id"]
    alm = request.app[CLAVE_APP]
    if not ID_FOTO.fullmatch(ident) or not (ruta := alm.ruta_procesada(placa, ident)).exists():
        return json_r({"error": "Esa foto todavía no está lista para Marketplace."}, 404)
    # «?lado=N»: la misma reducción de ver_foto, para las miniaturas. El nombre lleva la versión: si la foto se rehace, es otra
    suma = alm.procesado_de(placa, ident).get("suma")
    if (lado := lado_pedido(request.query.get("lado"))) and suma:
        reducida = alm.ruta_reducida(placa, ident, lado).with_name(f"{ident}.m{suma[:12]}-{lado}.jpg")
        if not reducida.exists():
            for vieja in reducida.parent.glob(f"{ident}.m*-{lado}.jpg"):
                vieja.unlink(missing_ok=True)
        if reducida.exists() or await reducir_una_vez(ruta, reducida, lado):
            ruta = reducida
    # Con la versión vigente en la dirección, ese contenido ya no cambia: no hace falta volver a preguntar por él cada vez que se
    # abre el vehículo. Sin versión, o con una anterior, se pregunta siempre (nunca queda guardada una foto vieja como si fuera la nueva)
    vigente = bool(suma) and request.query.get("v") == suma[:12]
    return web.FileResponse(ruta, headers={"Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable" if vigente else "no-cache",
                                           "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"})


def armar_zip(placa: str, archivos: list[Path]) -> bytes:
    import zipfile
    salida = io.BytesIO()
    with zipfile.ZipFile(salida, "w", zipfile.ZIP_STORED) as z:  # JPEG ya comprimido: guardarlo tal cual es más rápido
        for n, ruta in enumerate(archivos, 1):
            z.write(ruta, f"{placa}-{n:02d}.jpg")
    return salida.getvalue()


@con_clave
async def zip_marketplace(request: web.Request):
    """Todas las fotos del vehículo LISTAS para Marketplace (resultado final de la cadena), en su orden: «PBA1234-01.jpg»…
    Las que aún se procesan no entran (la respuesta dice cuántas faltan). Las originales nunca van aquí."""
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    fotos = alm.fotos(placa)
    listas = [f for f in fotos if (f.get("procesada") or {}).get("estado") == "lista" and alm.ruta_procesada(placa, f["id"]).exists()]
    faltan = len(fotos) - len(listas)
    if not listas:
        return json_r({"error": "Todavía no hay fotos listas para Marketplace." if fotos else "Este vehículo no tiene fotos.",
                       "pendientes": faltan}, 409)
    cuerpo = await asyncio.get_running_loop().run_in_executor(None, armar_zip, placa, [alm.ruta_procesada(placa, f["id"]) for f in listas])
    datos.registrar(alm.db, "exportacion", placa=placa, dispositivo=dispositivo(request), valor=len(cuerpo),
                    detalle={"formato": "zip", "conjunto": "fotos-marketplace", "fotos": len(listas), "pendientes": faltan})
    alm.db.commit()
    return web.Response(body=cuerpo, headers={"Content-Type": "application/zip", "Content-Disposition": f'attachment; filename="{placa}-marketplace.zip"',
                                              "X-Fotos-Listas": str(len(listas)), "X-Fotos-Pendientes": str(faltan),
                                              "Access-Control-Expose-Headers": "X-Fotos-Listas, X-Fotos-Pendientes, Content-Disposition"})


# ── El catálogo en PDF, las fichas y las fotos con precio se rehacen solos (dibujante.py) ───────────────────────────

CLAVE_DIBUJANTE = web.AppKey("dibujante", object)  # dib.Dibujante, o None: este servidor no dibuja y lo hace la app abierta
CALMA_FECHAS_S = 30 * 60  # si solo cambiaron fechas de consulta: cuando la actualización diaria ya pasó por todos
ESPERA_FOTOS_S, ESPERA_MAXIMA_S = 20 * 60, 2 * 3600


def carpeta_app() -> Path:
    return Path(os.environ.get("AP_APP", RAIZ.parent / "dist"))  # en el teléfono: la app descargada (app.zip)


def version_app() -> str:
    try:
        return (carpeta_app() / "version.txt").read_text(encoding="utf-8").strip()[:60]
    except OSError:
        return ""


def quien_dibuja(app: web.Application) -> dict:
    """{"servidor": {estado, texto, solo, hecho}} si este servidor los rehace solo; {} si no puede (lo hace la app abierta)."""
    d = app[CLAVE_DIBUJANTE]
    return {"servidor": {**d.resumen(), "hecho": app[CLAVE_APP].dibujado().get("cuando")}} if d else {}


def por_que_no_ahora(app: web.Application, visto: tuple[str, str], quieto: float, pendiente: float) -> tuple[str, str] | None:
    """(estado, texto) si no toca dibujar ahora; None si toca. `quieto`: segundos sin cambios; `pendiente`: desde que hay algo por hacer."""
    d, alm = app[CLAVE_DIBUJANTE], app[CLAVE_APP]
    hecho = alm.dibujado().get("visto") or ["", ""]
    if d.clave(alm) is None:
        return "apagado", f"El servidor ya no rehace solo el catálogo: se le quitó el acceso a «{dib.NOMBRE}» en «Vendedores». Lo hace la app cuando la abres"
    if "ventajas" not in (alm.negocio() or {}):
        return "sinDatos", "El servidor todavía no tiene tu horario ni tus ventajas para dibujar el catálogo: abre AutoPublicador una vez en tu teléfono"
    if list(visto) == hecho:
        return "alDia", "El catálogo, las fichas y las fotos con precio están al día"
    if d.fallos and time.monotonic() < d.proximo:
        return ("fallido" if d.fallos >= dib.FALLIDO_TRAS else "reintentando"), f"El servidor no pudo rehacer el catálogo: {d.motivo}. Queda el anterior y se intenta de nuevo solo"
    calma = CALMA_FECHAS_S if visto[0] == hecho[0] else dib.CALMA_S
    if quieto < calma and pendiente < max(calma, dib.CALMA_MAXIMA_S):
        return ("alDia", "Todo está al día; las fechas de consulta se ponen al terminar la actualización diaria") if visto[0] == hecho[0] \
            else ("pendiente", "Cambió algo: se rehace en un momento")
    grados, libre = proc.temperatura_bateria(), proc.memoria_disponible()
    espera = "se están preparando fotos nuevas" if alm.trabajando and pendiente < ESPERA_FOTOS_S \
        else f"el servidor está caliente ({grados:.0f} °C)" if grados is not None and grados >= (proc.BATERIA_FRESCA if d.estado == "esperando" else proc.BATERIA_CALIENTE) \
        else f"el servidor tiene poca memoria libre ({libre // dib.MB} MB)" if libre is not None and libre < dib.MEMORIA_ABRIR else None
    if not espera:
        return None
    return ("fallido" if pendiente > ESPERA_MAXIMA_S else "esperando"), f"El catálogo se rehace cuando se pueda: {espera}"


def rehaciendo(app: web.Application) -> str | None:
    """De uno en uno: mientras se dibuja el catálogo no se prepara otra foto (y para dibujar se espera a que terminen)."""
    d = app[CLAVE_DIBUJANTE]
    return "El servidor está rehaciendo el catálogo: las fotos siguen al terminar" if d and d.turno else None


async def rehacer_catalogo(app: web.Application, tarea: "tareas.TareaDeFondo"):
    """Cada 10 s mira si cambió algo que se ve y, cuando queda quieto, abre la app sin ventana para que lo rehaga. Lo que no cambió
    no se vuelve a dibujar (lo decide la app, pieza por pieza). Si no se pudo, queda lo anterior, se dice y se reintenta."""
    d, alm = app[CLAVE_DIBUJANTE], app[CLAVE_APP]
    if await tarea.en_hilo(d.barrer):
        print("Catálogo: se cerró el navegador que dejó abierto el servidor anterior.", flush=True)
    antes, cambio, primero = None, time.monotonic(), time.monotonic()
    while True:
        tarea.sigue(dib.TOPE_S + tareas.SIN_SENALES_S)
        visto = alm.visto(version_app())
        if visto != antes:
            if d.estado == "alDia":
                primero = time.monotonic()
            antes, cambio = visto, time.monotonic()
        espera = por_que_no_ahora(app, visto, time.monotonic() - cambio, time.monotonic() - primero)
        if espera is None:
            await una_vuelta(app, visto)
        elif d.pasa(*espera):
            print(f"Catálogo: {espera[1]}.", flush=True)
        await tarea.avanza()
        await asyncio.sleep(dib.REVISAR_S)


async def una_vuelta(app: web.Application, visto: tuple[str, str]):
    d, alm, inicio = app[CLAVE_DIBUJANTE], app[CLAVE_APP], time.monotonic()
    d.pasa("dibujando", "El servidor está rehaciendo el catálogo")
    try:
        t = await d.dibujar(d.clave(alm) or "", proc.memoria_disponible)
        # Lo que cuenta es lo que quedó guardado, no lo que diga la página. Si algo cambió mientras tanto, lo hace la vuelta siguiente
        if (faltan := alm.piezas_que_faltan()) and alm.visto(version_app()) == visto:
            raise dib.NoSePudo(f"falta {faltan}")
    except (dib.NoSePudo, OSError) as ex:
        d.fallo(str(ex))
        print(f"Catálogo: no se pudo rehacer ({ex}); intento {d.fallos}. Queda el anterior.", flush=True)
        return
    d.bien()
    alm.guardar_dibujado(visto, time.monotonic() - inicio)
    print(f"Catálogo: rehecho solo en {time.monotonic() - inicio:.0f} s ({t.hechos} de {t.total} piezas).", flush=True)


async def turno_del_dibujante(request: web.Request):
    """La página que abrió este servidor cambia su código, UNA vez, por la clave «PC catálogo» y los datos con que se dibuja. El código
    lo creó el servidor al abrirla y deja de existir al cerrarla. Nunca por internet (lo que llega por el túnel trae Cf-…)."""
    d, codigo = request.app[CLAVE_DIBUJANTE], str((await cuerpo_json(request)).get("turno") or "")
    t = None if not d or request.headers.get("Cf-Ray") or request.headers.get("Cf-Connecting-Ip") else d.entregar(codigo)
    if not t:
        return json_r({"error": "Ese turno no vale."}, 403)
    resp = json_r({"clave": t.clave, "negocio": request.app[CLAVE_APP].negocio()})
    resp.headers["Cache-Control"] = "no-store"
    return resp


@con_clave
async def avance_del_dibujante(request: web.Request):
    """La página cuenta cuántas piezas lleva, cuáles no pudo y si terminó."""
    d, b = request.app[CLAVE_DIBUJANTE], await cuerpo_json(request)
    try:
        hechos, total, fallos = int(b.get("hechos") or 0), int(b.get("total") or 0), [str(x)[:200] for x in (b.get("fallos") or [])][:10]
    except (TypeError, ValueError):
        return json_r({"error": "Pedido no válido."}, 400)
    if not d or not d.avance(str(b.get("turno") or ""), hechos, total, fallos, b.get("fin") is True):
        return json_r({"error": "Ese turno no vale."}, 409)
    return json_r({"ok": True})


@solo_admin
async def encender_dibujante(request: web.Request):
    """El administrador lo vuelve a encender después de quitarle el acceso a «PC catálogo» (se crea otra clave)."""
    d = request.app[CLAVE_DIBUJANTE]
    if not d:
        return json_r({"error": "Este servidor no tiene con qué dibujar el catálogo (falta «autopublicador dibujante»)."}, 409)
    d.clave(request.app[CLAVE_APP], de_nuevo=True)
    d.bien()
    d.pasa("pendiente", "Encendido: se revisa en unos segundos")
    return json_r(quien_dibuja(request.app))


@con_clave
async def ver_automatizacion(request: web.Request):
    """Estado de la automatización para la app: la cadena (pasos y avisos), cuántas fotos están listas y la recepción."""
    app, alm = request.app, request.app[CLAVE_APP]
    cadena = app[CLAVE_CADENA]
    return json_r({"cadena": {"activa": bool(cadena), "firma": alm.firma_procesado, "pasos": proc.describir(*cadena) if cadena else []},
                   "procesamiento": procesamiento(app), "tareas": {n: t.resumen() for n, t in app[CLAVE_TAREAS].items()},
                   "cache": {**cadena[1].cache.tamano(), **alm.tiempos_procesado()} if cadena else None,
                   "fotos": alm.cuentas_procesado(), "entrada": ent.resumen(alm.db, app[CLAVE_VIGILANTE]), **quien_dibuja(app)})


# ── Recepción desde la carpeta compartida (entrada.py) ────────────────────────────────────────────────────────────

MAX_BYTES_ENTRADA = 25 * 1024 * 1024  # fotos de cámara (12–50 MP) sin reducir: el límite de 6 MB es de la subida por la app


def unidad_nueva(placa: str) -> dict:
    """Vehículo que llega solo por sus fotos: sin precio todavía (la app avisa «falta precio») y con los valores por
    defecto de la app (UNIDAD_VACIA en inventario.ts). Los datos oficiales los trae enseguida la actualización."""
    return {"placa": placa, "precio": 0, "agregado": ahora_iso()[:10], "version": "", "kilometraje": "", "color": "", "transmision": "",
            "combustible": "", "destacados": "", "deudas": "aparte", "negociable": True, "estado": "disponible",
            "decirVendido": False, "actualizado": ahora_iso()}


def placa_del_catalogo(alm: Almacen, placa: str) -> str:
    """Si el catálogo ya tiene ese vehículo escrito de la otra forma (ABC123 = ABC0123), se usa el del catálogo."""
    if alm.unidad(placa) is not None:
        return placa
    canon = placa_canonica(placa)
    return next((u["placa"] for u in alm.unidades() if placa_canonica(u["placa"]) == canon), placa)


async def recibir_archivo(app: web.Application, a: "ent.Archivo") -> str:
    """Una foto de la carpeta compartida → al vehículo de su carpeta. Devuelve el estado anotado."""
    alm = app[CLAVE_APP]
    placa, estado = await placa_de_la_carpeta(app, a)
    if placa is None:
        return estado
    placa = placa_del_catalogo(alm, placa)
    if a.extension in ent.NO_ADMITIDAS:
        ent.anotar(alm.db, a, "formato", placa, detalle=f"{a.extension.upper()[1:]} no se puede leer aquí")
        return "formato"
    if a.tamano > MAX_BYTES_ENTRADA:
        ent.anotar(alm.db, a, "no-valida", placa, detalle="más de 25 MB")
        return "no-valida"
    tarea = app[CLAVE_TAREAS].get("carpeta")
    original = await asyncio.get_running_loop().run_in_executor(tarea.hilo if tarea else None, a.ruta.read_bytes)
    sha = hashlib.sha256(original).hexdigest()
    if ya := ent.ya_recibida(alm.db, placa, sha):
        ent.anotar(alm.db, a, "repetida", placa, sha, ya)
        return "repetida"
    tipo, ancho, alto = medidas_imagen(original)
    if tipo and (not ancho or not alto) and Image is not None:
        try:
            with Image.open(io.BytesIO(original)) as im:
                ancho, alto = im.size
        except Exception:
            tipo = None
    if not tipo or not ancho or not alto or ancho * alto > MAX_PIXELES_FOTO:
        ent.anotar(alm.db, a, "no-valida", placa, sha, detalle="no es una imagen JPEG, PNG o WebP legible, o pasa de 40 MP")
        return "no-valida"
    creada = False
    if alm.unidad(placa) is None:
        if alm.quitado_del_catalogo(placa):  # se quitó a propósito: unas fotos que llegan tarde no lo resucitan
            ent.anotar(alm.db, a, "quitado", placa, sha, detalle="devuélvelo desde «Quitados» si corresponde")
            return "quitado"
        u = unidad_nueva(placa)
        if precio := ent.precio_de_carpeta(a.carpeta or "", PRECIO_MAXIMO, placa):
            u["precio"] = precio  # «Toyota Corolla 8500»; si no va, entra con el precio pendiente y la app lo avisa
        u = alm.guardar_unidad(u, "carpeta compartida")
        await avisar(app, {"tipo": "unidad", "unidad": u})
        creada = True
    elif not (alm.unidad(placa) or {}).get("precio") and (precio := ent.precio_de_carpeta(a.carpeta or "", PRECIO_MAXIMO, placa)):
        u = alm.guardar_unidad({**alm.unidad(placa), "precio": precio}, "carpeta compartida")  # solo si faltaba: no pisa uno puesto
        await avisar(app, {"tipo": "unidad", "unidad": u})
    datos_foto = proc.sin_ubicacion_segura(original) if tipo == "jpeg" else original  # sin la ubicación GPS de la cámara
    ya, estado = alm.repetida(placa, hashlib.sha256(datos_foto).hexdigest(), None, False)
    if ya:
        ent.anotar(alm.db, a, "repetida", placa, sha, ya["id"])
        return "repetida"
    if len(alm.fotos(placa)) >= MAX_FOTOS:
        ent.anotar(alm.db, a, "lleno", placa, sha, detalle=f"máximo {MAX_FOTOS} fotos por vehículo")
        return "lleno"
    foto = alm.agregar_foto(placa, datos_foto, ancho, alto, None, "carpeta compartida")
    ent.anotar(alm.db, a, "recibida", placa, sha, foto["id"])
    await avisar(app, {"tipo": "fotos", "placa": placa, "fotos": alm.fotos(placa)})
    app[CLAVE_AVISO_ENCUADRE].set()
    app[CLAVE_AVISO_PROCESADO].set()
    if creada and app[CLAVE_CONSULTAR_NUEVOS]:  # vehículo nuevo: sus datos oficiales (SRI, ATM, AMT) se consultan ya
        tarea = asyncio.create_task(actualizar_una(app, placa))
        _tareas_sueltas.add(tarea)  # referencia hasta que termine (si no, la puede recoger la basura)
        tarea.add_done_callback(_tareas_sueltas.discard)
    return "recibida"


_tareas_sueltas: set[asyncio.Task] = set()


async def placa_de_la_carpeta(app: web.Application, a: "ent.Archivo") -> tuple[str | None, str | None]:
    """(placa, None), o (None, estado anotado). La del nombre si va bien escrita; si no, la que se lea en 2 fotos o más (o en una de cerca) de
    la carpeta (placas_foto.py). Mientras no se sabe, la foto espera («buscando») y vuelve a entrar cuando se decide."""
    alm, lector = app[CLAVE_APP], app[CLAVE_LECTOR_PLACAS]
    carpeta = a.carpeta or ""
    del_nombre, segura = ent.placa_de_nombre(carpeta, placa_valida)
    con_lector = bool(carpeta) and lector is not None and lector.disponible()
    if del_nombre and (segura or not con_lector):
        return del_nombre, None
    if not con_lector:
        ent.anotar(alm.db, a, "sin-placa", detalle=f"Carpeta «{carpeta or '(raíz)'}»: ponle la placa en el nombre, p. ej. PBA1234")
        return None, "sin-placa"
    if ya := ent.placa_leida(alm.db, carpeta):
        return ya, None
    if a.extension not in ent.EXTENSIONES:
        ent.anotar(alm.db, a, "formato", detalle=f"{a.extension.upper()[1:]} no se puede leer aquí")
        return None, "formato"
    lecturas = ent.lectura_guardada(alm.db, a, pf.VERSION)
    if lecturas is None:
        tarea = app[CLAVE_TAREAS].get("carpeta")
        hilo = tarea.hilo if tarea else None
        bucle = asyncio.get_running_loop()
        datos_foto = await bucle.run_in_executor(hilo, a.ruta.read_bytes)
        try:
            lecturas = await bucle.run_in_executor(hilo, lector.leer, datos_foto)
        except (OSError, ValueError) as ex:  # no es una imagen legible: no tiene placa que leer (no culpa al lector)
            print(f"Carpeta compartida: {a.relativa}: no se pudo leer la placa ({str(ex)[:120]})", flush=True)
            lecturas = []
        ent.guardar_lectura(alm.db, a, pf.VERSION, lecturas)
    leidas = ent.lecturas_de_carpeta(alm.db, carpeta, pf.VERSION)
    en_disco = ent.fotos_en_disco(app[CLAVE_VIGILANTE].carpeta, carpeta)
    if faltan := en_disco - set(leidas):  # se decide con todas las fotos de la carpeta, no con las primeras
        ent.anotar(alm.db, a, "buscando", detalle=f"Carpeta «{carpeta}»: leyendo las fotos ({len(en_disco) - len(faltan)} de {len(en_disco)})")
        return None, "buscando"
    placa, por_que = pf.decidir({r: v for r, v in leidas.items() if r in en_disco})
    if placa is None:
        pista = (f" ¿Es «{del_nombre}»? Escríbela junta en el nombre de la carpeta." if del_nombre
                 else " Si no aparece, ponle la placa en el nombre de la carpeta, p. ej. PBA1234.")
        ent.anotar(alm.db, a, "buscando", detalle=f"Carpeta «{carpeta}»: {por_que}.{pista}")
        return None, "buscando"
    # Decidida: esta foto también espera y, en la próxima revisión, entran todas en el orden en que se tomaron (la
    # portada sigue siendo la primera, no la que confirmó la placa)
    ent.anotar(alm.db, a, "buscando", detalle=f"Carpeta «{carpeta}»: placa {placa} ({por_que})")
    ent.anotar_carpeta(alm.db, carpeta, placa, por_que)
    print(f"Carpeta compartida: «{carpeta}» es {placa} ({por_que})", flush=True)
    return None, "buscando"


async def vigilar_entrada(app: web.Application, tarea: "tareas.TareaDeFondo"):
    """Cada 15 s mira la carpeta compartida y recibe lo que ya terminó de copiarse, en el orden en que se tomó."""
    vig, alm = app[CLAVE_VIGILANTE], app[CLAVE_APP]
    if vig.activa():
        for carpeta in ent.reevaluar_en_espera(alm.db, vig.carpeta, pf.VERSION, pf.decidir):
            print(f"Carpeta compartida: «{carpeta}» esperaba la placa y ahora es {ent.placa_leida(alm.db, carpeta)}", flush=True)
    while True:
        tarea.sigue()
        try:
            if vig.activa():
                for a in await tarea.en_hilo(vig.listos, alm.db):
                    tarea.sigue()
                    try:
                        r = await recibir_archivo(app, a)
                        print(f"Carpeta compartida: {a.relativa} → {r}", flush=True)
                    except Exception as ex:  # una foto que falla no frena las demás (se reintenta en la próxima vuelta)
                        print(f"Carpeta compartida: {a.relativa} falló: {ex}", flush=True)
                        ent.anotar(alm.db, a, "error", detalle=str(ex)[:200])
        except Exception as ex:
            vig.ultimo_error = str(ex)[:200]  # se ve en la app aunque la tarea se esté recuperando
            raise
        vig.ultimo_error = None
        await tarea.avanza()
        await asyncio.sleep(ent.CADA_S)


@con_clave
@idempotente
async def ordenar_fotos(request: web.Request):
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    ids = (await cuerpo_json(request)).get("ids") or []
    if not isinstance(ids, list):
        return json_r({"error": "Datos no válidos"}, 400)
    alm.ordenar_fotos(placa, [str(i) for i in ids], dispositivo(request))
    await avisar(request.app, {"tipo": "fotos", "placa": placa, "fotos": alm.fotos(placa)}, request.headers.get("X-Cliente"))
    return json_r(alm.fotos(placa))


@con_clave
async def poner_huella(request: web.Request):
    """Huella visual de una foto que no la tenía (fotos anteriores a v0.22). La calcula el teléfono —el mismo cálculo que
    al subir— y aquí solo se guarda si faltaba: nunca se reemplaza una que ya existe."""
    placa, ident = placa_de(request), request.match_info["id"]
    huella = str((await cuerpo_json(request)).get("huella", "")).lower()
    if not re.fullmatch(r"[0-9a-f]{32}", ident) or not re.fullmatch(r"[0-9a-f]{16}", huella):
        return json_r({"error": "Datos no válidos"}, 400)
    alm = request.app[CLAVE_APP]
    n = alm.db.execute("UPDATE fotos SET huella=? WHERE id=? AND placa=? AND huella IS NULL", (huella, ident, placa)).rowcount
    alm.db.commit()
    return json_r({"ok": True, "guardada": n > 0})


def dispositivo(request: web.Request) -> str | None:
    """Identidad del dispositivo (un identificador al azar que guarda cada teléfono; no es el nombre del vendedor)."""
    d = request.headers.get("X-Dispositivo") or ""
    return d if re.fullmatch(r"[A-Za-z0-9-]{8,64}", d) else None


@con_clave
async def ver_placas_vistas(request: web.Request):
    return json_r(request.app[CLAVE_APP].placas_vistas())


@con_clave
async def anotar_placa_vista(request: web.Request):
    placa = placa_de(request)
    cuerpo = await request.json()
    vehiculo = str(cuerpo.get("vehiculo", "")) if isinstance(cuerpo, dict) else ""
    return json_r(request.app[CLAVE_APP].placa_vista(placa, vehiculo, dispositivo(request)))


@solo_admin
async def ver_papelera(request: web.Request):
    return json_r(request.app[CLAVE_APP].papelera_lista())


@solo_admin
@idempotente
async def devolver_papelera(request: web.Request):
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    quitado = str((await cuerpo_json(request)).get("quitado", ""))
    try:
        u = alm.devolver_de_papelera(placa, quitado, dispositivo(request))
    except LookupError as e:
        return json_r({"error": str(e)}, 404)
    except ValueError as e:
        return json_r({"error": str(e)}, 409)
    request.app[CLAVE_AVISO_ENCUADRE].set()  # sus fotos vuelven sin encuadre: se analizan ya, como las recién subidas
    request.app[CLAVE_AVISO_PROCESADO].set()
    await avisar(request.app, {"tipo": "todo"}, request.headers.get("X-Cliente"))
    return json_r(u)


@solo_admin
async def revision_catalogo(request: web.Request):
    return json_r(request.app[CLAVE_APP].revisar_catalogo())


@solo_admin
async def unir_unidades(request: web.Request):
    """Une dos registros del mismo vehículo. Solo a pedido y con confirmación de la persona (la app la pide)."""
    cuerpo = await cuerpo_json(request)
    de, a = normalizar(str(cuerpo.get("de", ""))), normalizar(str(cuerpo.get("a", "")))
    if not (placa_valida(de) and placa_valida(a)) or not cuerpo.get("confirmado"):
        return json_r({"error": "Indica las dos placas y confirma la unión."}, 400)
    try:
        informe = request.app[CLAVE_APP].unir(de, a, dispositivo(request))
    except ValueError as e:
        return json_r({"error": str(e)}, 400)
    await avisar(request.app, {"tipo": "todo"}, request.headers.get("X-Cliente"))
    return json_r(informe)


# Bitácora, indicadores y exportación (datos.py) ───────────────────────────

def fechas_pedidas(request: web.Request) -> tuple[str | None, str | None]:
    """«desde» y «hasta» (AAAA-MM-DD, fechas de Ecuador). ValueError si vienen mal escritas."""
    d, h = request.query.get("desde") or None, request.query.get("hasta") or None
    for x in (d, h):
        if x is not None and datos.fecha_dia(x) is None:
            raise ValueError(x)
    return d, h


def error_en_registro(e: dict):
    """Un error que una app le mostró al usuario va también al registro (el panel lo muestra en vivo), sin la clave."""
    if e.get("tipo") != "error":
        return
    d = e.get("detalle") or {}
    print(f"Error en la app {e.get('app')} {e.get('version_app') or ''} ({d.get('origen', '?')}, {e.get('dispositivo') or 'sin equipo'}): "
          f"{d.get('mensaje', '')}", flush=True)


@con_clave
async def anotar_uso(request: web.Request):
    """Lo que hacen las apps (abrir, generar una publicación o un PDF…), en lotes. Un reintento no duplica nada."""
    try:
        cuerpo = await request.json()
    except ValueError:
        return json_r({"error": "Pedido no válido."}, 400)
    eventos = cuerpo.get("eventos") if isinstance(cuerpo, dict) else None
    if not isinstance(eventos, list) or len(eventos) > 200:
        return json_r({"error": "Se esperaba una lista «eventos» (hasta 200)."}, 400)
    nuevos, descartados = datos.registrar_uso(request.app[CLAVE_APP].db, eventos, dispositivo(request), al_guardar=error_en_registro)
    return json_r({"guardados": nuevos, "descartados": descartados})


@solo_admin
async def ver_indicadores(request: web.Request):
    try:
        d, h = fechas_pedidas(request)
    except ValueError:
        return json_r({"error": "Fechas no válidas: usa AAAA-MM-DD."}, 400)
    alm = request.app[CLAVE_APP]
    k = datos.kpis(alm.db, d, h, por_revisar=fotos_por_revisar(alm))
    datos.anotar_tablero(alm.db, k["tablero"])
    return json_r(k)


def fotos_por_revisar(alm: Almacen) -> tuple[int, int] | None:
    """(marcadas «Revisar», terminadas) de los disponibles. None si este servidor no prepara fotos o aún no termina ninguna."""
    listas = [f["procesada"] for u in alm.unidades() if u.get("estado", "disponible") == "disponible" for f in alm.fotos(u["placa"])
              if (f.get("procesada") or {}).get("estado") == "lista"]
    return (sum(1 for p in listas if p.get("revisar")), len(listas)) if listas else None


@solo_admin
async def ver_historia(request: web.Request):
    """Todo lo que le pasó a un vehículo, con la curva de su precio (sale de la bitácora, también si ya no está en el catálogo)."""
    h = datos.historia(request.app[CLAVE_APP].db, placa_de(request))
    return json_r(h) if h else json_r({"error": "Esa placa no tiene historia."}, 404)


@solo_admin
async def exportar_datos(request: web.Request):
    """Descarga para auditoría: libro de Excel completo (xlsx) o un conjunto en CSV o JSON. Cada exportación queda en la bitácora."""
    formato, nombre = request.query.get("formato", "xlsx"), request.query.get("conjunto", "vehiculos")
    try:
        d, h = fechas_pedidas(request)
        cuerpo, tipo, archivo = datos.exportar(request.app[CLAVE_APP].db, formato, nombre, d, h)
    except (ValueError, KeyError):
        return json_r({"error": "Pedido no válido: formato xlsx, csv o json; conjunto " + ", ".join(datos.CONJUNTOS) + "; fechas AAAA-MM-DD."}, 400)
    alm = request.app[CLAVE_APP]
    datos.registrar(alm.db, "exportacion", dispositivo=dispositivo(request), valor=len(cuerpo),
                    detalle={"formato": formato, "conjunto": None if formato == "xlsx" else nombre, "desde": d, "hasta": h})
    alm.db.commit()
    return web.Response(body=cuerpo, headers={"Content-Type": tipo, "Content-Disposition": f'attachment; filename="{archivo}"'})


@con_clave
async def historial_cambios(request: web.Request):
    placa = normalizar(request.query.get("placa", "")) or None
    try:
        limite = max(1, min(2000, int(request.query.get("limite", "200") or 200)))
    except ValueError:
        return json_r({"error": "Pedido no válido."}, 400)
    return json_r(request.app[CLAVE_APP].cambios(placa, limite))


async def tiempo_real(request: web.Request):
    """La clave llega en el PRIMER mensaje ({"tipo":"clave","clave":…}), no en la dirección: así no queda en los registros
    de Cloudflare ni de ningún intermediario. «?clave=» se acepta todavía para apps que no se han actualizado."""
    vieja = request.query.get("clave")
    if vieja is not None:
        mal = revisar_clave(request, vieja)
        if mal:
            return json_r({"error": mal[1]}, mal[0])
    ws = web.WebSocketResponse(heartbeat=25)
    await ws.prepare(request)
    if vieja is None:
        try:
            msg = await ws.receive(timeout=10)
            datos = json.loads(msg.data) if msg.type == WSMsgType.TEXT else {}
        except (asyncio.TimeoutError, ValueError, TypeError):
            datos = {}
        dada = str(datos.get("clave") or "") if isinstance(datos, dict) and datos.get("tipo") == "clave" else ""
        mal = revisar_clave(request, dada)
        if mal:
            with contextlib.suppress(ConnectionError, RuntimeError):  # la app pudo cerrarse antes de leerlo
                await ws.send_json({"tipo": "error", "estado": mal[0], "error": mal[1]})
            await ws.close(code=4000 + mal[0])
            return ws
    clientes = request.app[CLAVE_CLIENTES]
    clientes.add(ws)
    if request.get(CLAVE_ROL) == "vendedor":
        request.app[CLAVE_WS_VENDEDOR][ws] = request[CLAVE_USUARIO]["id"]
    try:
        await ws.send_json({"tipo": "hola", "revision": request.app[CLAVE_APP].revision(), "conectados": len(clientes), "procesamiento": procesamiento(request.app)})
        async for msg in ws:
            if msg.type == WSMsgType.TEXT and msg.data == "ping":
                await ws.send_str("pong")
    except (ConnectionError, RuntimeError):
        pass  # se fue mientras se le contestaba
    finally:
        clientes.discard(ws)
        request.app[CLAVE_WS_VENDEDOR].pop(ws, None)
    return ws


# Roles e ingresos (v0.43) ───────────────────────────

@con_clave
async def quien_soy(request: web.Request):
    """Con qué rol entró este teléfono: la app muestra u oculta lo que es solo del administrador."""
    if request[CLAVE_ROL] == "admin":
        return json_r({"rol": "admin", "nombre": "Administrador"})
    return json_r({"rol": "vendedor", "nombre": request[CLAVE_USUARIO]["nombre"]})


NOMBRE_VENDEDOR = re.compile(r"[^\W\d_][\w .'-]{1,39}")


@solo_admin
async def ver_vendedores(request: web.Request):
    d = request.app[CLAVE_DIBUJANTE]
    return json_r([{**v, **({"delServidor": True} if d and d.es_suya(v["id"]) else {})} for v in request.app[CLAVE_APP].vendedores()])


@solo_admin
async def crear_vendedor(request: web.Request):
    """Crea un vendedor y devuelve su clave UNA vez (la app arma con ella su enlace)."""
    nombre = " ".join(str((await cuerpo_json(request)).get("nombre", "")).split())
    if not NOMBRE_VENDEDOR.fullmatch(nombre):
        return json_r({"error": "Escribe el nombre del vendedor (de 2 a 40 letras)."}, 400)
    try:
        v, clave = request.app[CLAVE_APP].crear_vendedor(nombre)
    except ValueError as e:
        return json_r({"error": str(e)}, 409)
    return json_r({"vendedor": v, "clave": clave})


@solo_admin
async def revocar_vendedor(request: web.Request):
    """Su enlace deja de funcionar al instante: los pedidos siguientes responden 401 y su conexión en vivo se cierra."""
    ident = request.match_info["id"]
    if not re.fullmatch(r"[0-9a-f]{32}", ident):
        return json_r({"error": "Vendedor no válido."}, 400)
    v = request.app[CLAVE_APP].revocar_vendedor(ident)
    if not v:
        return json_r({"error": "Ese vendedor no existe o ya estaba revocado."}, 404)
    if (d := request.app[CLAVE_DIBUJANTE]) and d.es_suya(ident):
        d.soltar("se le quitó el acceso")  # si estaba dibujando, se cierra ya
    for ws, de in list(request.app[CLAVE_WS_VENDEDOR].items()):
        if de == ident:
            await ws.close(code=4401, message="Tu acceso fue revocado.".encode())
    return json_r(v)


FORMAS_INGRESO = ("compra", "consignacion", "parte-de-pago")
COMISION_MAXIMA = 300  # consignación: comisión FIJA de hasta $300 sobre el valor final (nunca un porcentaje)
DIAS_PAGO_CONSIGNACION = 40  # al dueño se le paga a los 40 días de la venta


def limpiar_ingreso(d: dict) -> tuple[dict | None, str | None]:
    """(ingreso limpio, None) o (None, motivo). Lista blanca: cada forma lleva solo sus datos. {} quita el ingreso."""
    if not d:
        return {}, None

    forma = d.get("forma")
    if forma not in FORMAS_INGRESO:
        return None, "Elige cómo ingresó: compra, consignación o parte de pago."
    propios = {"compra": set(), "consignacion": {"comision", "adelanto", "dueno", "telefonoDueno", "pagadoAlDueno"},
               "parte-de-pago": {"placaCambio", "diferencia"}}[forma]
    sobran = set(d) - {"forma", "devolucion", "notas", "actualizado"} - propios
    if sobran:
        return None, f"Datos que no van con esta forma de ingreso: {', '.join(sorted(sobran))}."
    r: dict = {"forma": forma}
    if d.get("devolucion") not in (None, False, True):
        return None, "«Devolución» debe ser sí o no."
    if d.get("devolucion"):
        r["devolucion"] = True
    for campo, maximo in (("comision", COMISION_MAXIMA), ("adelanto", PRECIO_MAXIMO), ("diferencia", PRECIO_MAXIMO)):
        if d.get(campo) not in (None, ""):
            if not numero(d[campo], maximo):
                return None, f"La comisión va de $0 a ${COMISION_MAXIMA}." if campo == "comision" else f"«{campo}» debe ser un monto válido."
            r[campo] = d[campo]
    for campo, largo in (("dueno", 120), ("telefonoDueno", 20), ("notas", 500)):
        v = d.get(campo)
        if v not in (None, ""):
            if not isinstance(v, str) or len(v) > largo:
                return None, f"«{campo}» debe ser texto de hasta {largo} caracteres."
            r[campo] = sin_controles(v).strip()
    if "telefonoDueno" in r and not re.fullmatch(r"[0-9 +()-]{7,20}", r["telefonoDueno"]):
        return None, "El teléfono del dueño solo lleva números."
    if d.get("placaCambio") not in (None, ""):
        p = normalizar(str(d["placaCambio"]))
        if not placa_valida(p):
            return None, "La placa del vehículo recibido no es válida."
        r["placaCambio"] = p
    if d.get("pagadoAlDueno") not in (None, ""):
        if datos.fecha_dia(str(d["pagadoAlDueno"])) is None:
            return None, "La fecha del pago al dueño no es válida."
        r["pagadoAlDueno"] = str(d["pagadoAlDueno"])
    return r, None


def pagos_consignacion(alm: "Almacen", ingresos: dict[str, dict]) -> list[dict]:
    """Consignaciones vendidas: cuándo se vendió, cuándo toca pagar al dueño (40 días) y cuánto (precio − comisión − adelanto)."""
    filas = {v["placa"]: v for v in datos.vehiculos(alm.db)}
    pagos = []
    for placa, ing in ingresos.items():
        v = filas.get(placa)
        if ing.get("forma") != "consignacion" or not v or not v.get("vendido"):
            continue
        u = alm.unidad(placa) or {}
        precio = u.get("precio") or 0
        pagar_el = (v["vendido"] + timedelta(days=DIAS_PAGO_CONSIGNACION)).date().isoformat()
        pagos.append({"placa": placa, "vehiculo": v.get("vehiculo"), "dueno": ing.get("dueno"), "telefonoDueno": ing.get("telefonoDueno"),
                      "vendido": v["vendido"].date().isoformat(), "pagarEl": pagar_el, "pagado": ing.get("pagadoAlDueno"),
                      "precio": precio, "comision": ing.get("comision") or 0, "adelanto": ing.get("adelanto") or 0,
                      "aPagar": max(0, precio - (ing.get("comision") or 0) - (ing.get("adelanto") or 0))})
    return sorted(pagos, key=lambda p: (bool(p["pagado"]), p["pagarEl"]))


@solo_admin
async def ver_ingresos(request: web.Request):
    alm = request.app[CLAVE_APP]
    ingresos = alm.ingresos()
    return json_r({"ingresos": ingresos, "pagos": pagos_consignacion(alm, ingresos), "minimos": alm.minimos()})


@solo_admin
@idempotente
async def guardar_minimo(request: web.Request):
    """Hasta dónde se puede bajar el precio de un vehículo; null lo quita. No puede pasar de su precio."""
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    u, valor = alm.unidad(placa), (await cuerpo_json(request)).get("precioMinimo")
    if u is None:
        return json_r({"error": "Ese vehículo no está en el catálogo."}, 404)
    if valor in (None, ""):
        valor = None
    elif not numero(valor) or valor <= 0:
        return json_r({"error": "El precio mínimo debe ser un monto mayor que 0."}, 400)
    elif valor > (u.get("precio") or 0):
        return json_r({"error": "El precio mínimo no puede ser mayor que el precio del vehículo."}, 400)
    alm.guardar_minimo(placa, valor, dispositivo(request))
    return json_r({"placa": placa, "precioMinimo": valor})


@solo_admin
@idempotente
async def guardar_ingreso(request: web.Request):
    placa, alm = placa_de(request), request.app[CLAVE_APP]
    if alm.unidad(placa) is None:
        return json_r({"error": "Ese vehículo no está en el catálogo."}, 404)
    limpio, problema = limpiar_ingreso(await cuerpo_json(request))
    if problema:
        return json_r({"error": problema}, 400)
    return json_r({"placa": placa, "ingreso": alm.guardar_ingreso(placa, limpio)})


# ───────────────────────────── Arranque ─────────────────────────────

def crear_app(carpeta: Path = DATOS, sesion: ClientSession | None = None, encuadrador="del-telefono", actualizar_diario: bool = False,
              cadena=None, entrada: Path | None = None, lector_placas="del-servidor", navegador: Path | None = None) -> web.Application:
    """cadena: "del-servidor" (la de este equipo), (pasos, contexto) en pruebas, o None (sin fotos para Marketplace).
    entrada: carpeta compartida que se vigila (None: sin recepción automática). navegador: el que abre la app para que rehaga
    sola el catálogo (None: lo hace la app abierta). En pruebas van apagados."""
    app = web.Application(middlewares=[red, cors, datos_validos], client_max_size=MAX_FOTO_BYTES + 1024)
    app.on_response_prepare.append(cabeceras_seguridad)
    app[CLAVE_APP] = Almacen(carpeta)
    app[CLAVE_ENCUADRADOR] = encuadrador_del_telefono(carpeta) if encuadrador == "del-telefono" else encuadrador
    app[CLAVE_AVISO_ENCUADRE] = asyncio.Event()
    app[CLAVE_ACCESO] = clave_de_acceso(carpeta)
    app[CLAVE_WS_VENDEDOR] = {}
    app[CLAVE_PROTEGIDAS] = CONSULTAS_CON_CLAVE
    app[CLAVE_CLIENTES] = set()
    app[CLAVE_USO] = {}
    app[CLAVE_CADENA] = cadena_del_servidor(carpeta) if cadena == "del-servidor" else cadena
    app[CLAVE_APP].firma_procesado = proc.firma(*app[CLAVE_CADENA]) if app[CLAVE_CADENA] else None
    app[CLAVE_AVISO_PROCESADO] = asyncio.Event()
    app[CLAVE_VIGILANTE] = ent.Vigilante(entrada) if entrada else None
    app[CLAVE_LECTOR_PLACAS] = pf.Lector(Path(os.environ.get("AP_MODELOS_PLACAS", str(carpeta.parent / "modelos")))) \
        if lector_placas == "del-servidor" else lector_placas
    app[CLAVE_DIBUJANTE] = dib.Dibujante(navegador, carpeta.parent, f"http://127.0.0.1:{PUERTO}/AutoPublicador/catalogo/?orbita=1") if navegador else None
    app[CLAVE_CONSULTAR_NUEVOS] = actualizar_diario
    app[CLAVE_TAREAS] = {}
    app[CLAVE_ANUNCIADO] = {}

    async def al_iniciar(a: web.Application):
        a[CLAVE_FUENTES] = Fuentes(sesion or ClientSession())
        def de_fondo(nombre: str, trabajo, **mas):
            t = tareas.TareaDeFondo(nombre, lambda t: trabajo(a, t), al_cambiar=lambda: anunciar_estado(a), al_atascarse=lambda t: reiniciar_por_atasco(a, t), **mas)
            a[CLAVE_TAREAS][nombre] = t
            t.encender()
        if a[CLAVE_ENCUADRADOR]:
            de_fondo("encuadre", encuadrar_pendientes)
        if actualizar_diario:
            de_fondo("placas", actualizar_catalogo)
        if a[CLAVE_CADENA]:
            ctx = a[CLAVE_CADENA][1]
            de_fondo("fotos", procesar_fotos, soltar=ctx.detener.set, liberar=ctx.liberar_todo, al_abrir_hilo=proc.prioridad_baja)
        if a[CLAVE_VIGILANTE]:
            de_fondo("carpeta", vigilar_entrada)
        if a[CLAVE_DIBUJANTE]:
            de_fondo("catalogo", rehacer_catalogo)

    async def al_cerrar(a: web.Application):
        await asyncio.gather(*(t.apagar() for t in a[CLAVE_TAREAS].values()))  # cada una deja su foto «por hacer» antes de cerrar la base
        if a[CLAVE_CADENA]:
            a[CLAVE_CADENA][1].cache.cerrar()
        for ws in list(a[CLAVE_CLIENTES]):
            await ws.close()
        if not sesion:
            await a[CLAVE_FUENTES].s.close()
        a[CLAVE_APP].db.close()

    app.on_startup.append(al_iniciar)
    app.on_cleanup.append(al_cerrar)
    r = app.router
    r.add_get("/salud", salud)
    # Con AP_CONSULTAS_CON_CLAVE=1 (siempre en el teléfono-servidor y si se abre a internet) las consultas también piden
    # la clave: nadie más puede usar este equipo para consultar placas.
    protegida = con_clave if CONSULTAS_CON_CLAVE else (lambda h: h)
    r.add_get("/consulta/{placa}", protegida(consulta))
    r.add_get("/amt/{placa}", protegida(amt))
    r.add_get("/placa/{placa}", protegida(placa_sri))
    r.add_get("/catalogo", catalogo)
    r.add_get("/catalogo/revision", revision_catalogo)
    r.add_get("/catalogo/cambios", catalogo_cambios)
    r.add_get("/catalogo/papelera", ver_papelera)
    r.add_get("/catalogo/placas", ver_placas_vistas)
    r.add_put("/catalogo/placas/{placa}", anotar_placa_vista)
    r.add_post("/catalogo/papelera/{placa}", devolver_papelera)
    r.add_post("/catalogo/unir", unir_unidades)
    r.add_post("/catalogo/uso", anotar_uso)
    r.add_get("/catalogo/datos/indicadores", ver_indicadores)
    r.add_get("/catalogo/datos/exportar", exportar_datos)
    r.add_get("/catalogo/datos/historia/{placa}", ver_historia)
    r.add_get("/catalogo/automatizacion", ver_automatizacion)
    r.add_get("/catalogo/tarjetas", catalogo_tarjetas)
    r.add_get("/catalogo/pdfs", catalogo_pdfs)
    r.add_put("/catalogo/pdf", subir_pdf_general)
    r.add_get("/catalogo/pdf-{archivo}.pdf", ver_pdf_general)
    r.add_put("/catalogo/negocio", guardar_negocio)
    r.add_post("/catalogo/dibujante/turno", turno_del_dibujante)
    r.add_post("/catalogo/dibujante/avance", avance_del_dibujante)
    r.add_post("/catalogo/dibujante/encender", encender_dibujante)
    r.add_get("/catalogo/yo", quien_soy)
    r.add_get("/catalogo/vendedores", ver_vendedores)
    r.add_post("/catalogo/vendedores", crear_vendedor)
    r.add_delete("/catalogo/vendedores/{id}", revocar_vendedor)
    r.add_get("/catalogo/ingresos", ver_ingresos)
    r.add_put("/catalogo/ingresos/{placa}", guardar_ingreso)
    r.add_put("/catalogo/minimos/{placa}", guardar_minimo)
    r.add_get("/cambios", historial_cambios)
    r.add_put("/catalogo/{placa}", guardar_unidad)
    r.add_delete("/catalogo/{placa}", borrar_unidad)
    r.add_get("/fotos/{placa}", listar_fotos)
    r.add_post("/fotos/{placa}", subir_foto)
    r.add_put("/fotos/{placa}/orden", ordenar_fotos)
    r.add_put("/fotos/{placa}/tarjeta", subir_tarjeta)
    r.add_get("/fotos/{placa}/tarjeta-{archivo}.jpg", ver_tarjeta)
    r.add_put("/fotos/{placa}/ficha", subir_pdf_ficha)
    r.add_get("/fotos/{placa}/ficha-{archivo}.pdf", ver_pdf_ficha)
    r.add_put("/fotos/{placa}/{id}/huella", poner_huella)
    r.add_get("/fotos/{placa}/marketplace.zip", zip_marketplace)
    r.add_get("/fotos/{placa}/{id}.jpg", ver_foto)
    r.add_get("/fotos/{placa}/{id}/marketplace.jpg", ver_foto_marketplace)
    r.add_delete("/fotos/{placa}/{id}", borrar_foto)
    r.add_get("/ws", tiempo_real)
    # La app compilada (npm run build) también se sirve aquí: en la misma red Wi-Fi el teléfono la abre sin internet
    dist = carpeta_app()
    if dist.exists():
        async def ir_a_app(_):
            raise web.HTTPFound("/AutoPublicador/")

        def pagina(archivo: Path):
            async def servir(_):
                return web.FileResponse(archivo)
            return servir

        r.add_get("/", ir_a_app)
        r.add_get("/AutoPublicador", ir_a_app)
        r.add_get("/AutoPublicador/", pagina(dist / "index.html"))
        for nombre in ("placas", "catalogo"):
            r.add_get(f"/AutoPublicador/{nombre}/", pagina(dist / nombre / "index.html"))
        r.add_static("/AutoPublicador/", dist)
    return app


def ip_local() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


if __name__ == "__main__":
    import sys
    for flujo in (sys.stdout, sys.stderr):  # la consola de Windows no es UTF-8 por defecto
        if hasattr(flujo, "reconfigure"):
            flujo.reconfigure(encoding="utf-8", errors="replace")
    app = crear_app(actualizar_diario=os.environ.get("AP_ACTUALIZAR_DIARIO", "1") == "1",
                    cadena="del-servidor" if os.environ.get("AP_PROCESAR", "1") == "1" else None,
                    entrada=Path(os.environ.get("AP_ENTRADA", str(DATOS.parent / "entrada"))) if os.environ.get("AP_ENTRADA", "x") else None,
                    navegador=dib.buscar_navegador(DATOS.parent))
    print(f"""
  AutoPublicador · servidor propio {VERSION}
  ─────────────────────────────────────────────
  En este PC:       http://localhost:{PUERTO}
  En la red Wi-Fi:  http://{ip_local()}:{PUERTO}/AutoPublicador/
  Clave de acceso:  {app[CLAVE_ACCESO] if sys.stdout.isatty() else "(oculta en el registro: autopublicador estado)"}
  Datos y fotos:    {DATOS}
  En la app: Catálogo → «Clave del negocio» (o abre el enlace del equipo: autopublicador estado).
""")
    # AP_HOST=127.0.0.1: solo dentro del equipo (el servidor aparte del ensayo de restauración de respaldos.py)
    web.run_app(app, host=os.environ.get("AP_HOST", "0.0.0.0"), port=PUERTO, print=None)
    tareas.cerrar_hilos(app[CLAVE_TAREAS].values())
