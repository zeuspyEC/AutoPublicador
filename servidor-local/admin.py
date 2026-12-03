"""
Panel de administración del servidor de AutoPublicador (teléfono Android con Termux).

Es un servicio APARTE de la app pública (servidor.py): otro puerto (8799), otros usuarios y otra clave. Solo atiende
conexiones del propio teléfono, de la red local o de Tailscale (VPN cifrada); rechaza lo que llegue reenviado por un
túnel o proxy, así nunca queda publicado en internet. No ejecuta comandos libres: solo una lista cerrada de acciones
que llama al comando «autopublicador» (el mismo que se usa en Termux), con auditoría de cada operación.

Uso:   python admin.py                         sirve el panel (lo lanza el vigilante de «autopublicador»)
       python admin.py usuario crear NOMBRE [--rol admin|lector] [--clave X]
       python admin.py usuario clave NOMBRE [--clave X]     (sin --clave genera una y la muestra una sola vez)
       python admin.py usuario borrar|revocar NOMBRE
       python admin.py usuario lista
Variables: AP_BASE (carpeta ~/autopublicador), AP_ADMIN_PUERTO (8799), AP_ADMIN_COMANDO (ruta del comando autopublicador)
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import shutil
import sys
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Awaitable, Callable

from aiohttp import ClientSession, ClientTimeout, web

import respaldos as rp  # puntos de restauración (respaldos incrementales, en esta misma carpeta)

VERSION = "1.4.0"
RAIZ = Path(__file__).resolve().parent
WEB = RAIZ / "admin_web"
COOKIE = "ap_admin"
SESION_MAX = 12 * 3600          # una sesión dura como máximo 12 horas
SESION_INACTIVA = 2 * 3600      # y se cierra tras 2 horas sin uso
MAX_FALLOS_IP, MAX_FALLOS_USUARIO, VENTANA_FALLOS = 5, 10, 15 * 60
NOMBRE_VALIDO = re.compile(r"^[a-z0-9_.-]{2,32}$")
ANSI = re.compile(r"\x1b\[[0-9;]*m")
# Secretos que nunca se muestran en el panel (registros, salida de tareas): la clave del negocio y el de la puerta.
# Un usuario «lector» ve los registros, pero no puede sacar de ahí la clave que da control del catálogo.
SECRETO_EN_TEXTO = re.compile(r"((?:#|\b)clave=|Clave de la app:\s*|PUERTA_SECRETO=|X-Clave:\s*)[A-Za-z0-9_-]{8,}", re.I)


def ocultar_secretos(linea: str, base: Path | None = None) -> str:
    linea = SECRETO_EN_TEXTO.sub(r"\1••••", linea)
    if base is not None:
        try:
            clave = (base / "datos" / "clave.txt").read_text(encoding="utf-8").strip()
        except OSError:
            clave = ""
        if len(clave) >= 8:
            linea = linea.replace(clave, "••••")
    return linea

# Redes desde las que se acepta el panel. Tailscale usa 100.64.0.0/10 y fd7a:115c:a1e0::/48.
REDES_LOCALES = [ipaddress.ip_network(n) for n in ("127.0.0.0/8", "::1/128", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fe80::/10", "fc00::/7")]
REDES_TAILSCALE = [ipaddress.ip_network(n) for n in ("100.64.0.0/10", "fd7a:115c:a1e0::/48")]
CABECERAS_PROXY = ("X-Forwarded-For", "Forwarded", "Cf-Connecting-Ip", "X-Real-Ip", "Cf-Ray")


def ahora_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def ip_permitida(ip: str | None, solo_tailscale: bool) -> bool:
    """Loopback siempre; Tailscale siempre; la red local solo si no se pidió «solo Tailscale»."""
    try:
        d = ipaddress.ip_address((ip or "").split("%")[0])
    except ValueError:
        return False
    if getattr(d, "ipv4_mapped", None):
        d = d.ipv4_mapped
    if d.is_loopback or any(d in n for n in REDES_TAILSCALE):
        return True
    return not solo_tailscale and any(d in n for n in REDES_LOCALES)


# ───────────────────────── configuración (ajustes.conf) ─────────────────────────
CAMPOS: dict[str, dict[str, Any]] = {
    "PUERTO": {"tipo": "entero", "min": 1024, "max": 65535, "defecto": "8790", "aplica": "servidor",
               "ayuda": "Puerto de AutoPublicador (la app y las consultas). Al cambiarlo se reinicia el servidor y se comprueba que responda."},
    "PUBLICO": {"tipo": "bool", "defecto": "0", "aplica": "publico",
                "ayuda": "Abre la APP a internet por la dirección fija del negocio (https por Cloudflare; la IP del servidor queda oculta). El panel nunca se publica."},
    "ESCRITORIO": {"tipo": "bool", "defecto": "0", "aplica": "escritorio", "ayuda": "Encender también el escritorio de Kali (VNC :1)."},
    "SSH": {"tipo": "bool", "defecto": "0", "aplica": "ssh", "ayuda": "Acceso SSH a Termux (puerto 8022, solo con llave). Úsalo a través de Tailscale."},
    "GUARDAR_RESPALDOS": {"tipo": "entero", "min": 1, "max": 90, "defecto": "7", "aplica": "",
                          "ayuda": "Cuántas copias completas diarias se conservan (cada una lleva todas las fotos; los puntos de restauración guardan 6 meses sin repetirlas)."},
    "HORA_RESPALDO": {"tipo": "entero", "min": 0, "max": 23, "defecto": "3", "aplica": "", "ayuda": "Hora del respaldo diario (0–23)."},
    "ACTUALIZAR_SOLO": {"tipo": "bool", "defecto": "1", "aplica": "",
                        "ayuda": "1 = el servidor sigue solo a la versión publicada de la app (la que pasó todas las pruebas), revisando cada 10 min; si una versión falla se revierte sola. 0 = solo a mano."},
    "ADMIN_SOLO_TAILSCALE": {"tipo": "bool", "defecto": "0", "aplica": "",
                             "ayuda": "1 = el panel solo acepta conexiones por Tailscale (y del propio teléfono), no de la red Wi-Fi."},
    "APP_SOLO_TAILSCALE": {"tipo": "bool", "defecto": "0", "aplica": "servidor",
                           "ayuda": "1 = la APP solo atiende por Tailscale (cifrado) y el propio teléfono; el Wi-Fi sin cifrar queda fuera. El acceso https (Cloudflare) sigue."},
}
LINEA_CONF = re.compile(r"^\s*([A-Z_][A-Z0-9_]*)=(\"[^\"]*\"|'[^']*'|[^#\s]*)\s*(#.*)?$")


def leer_config(ruta: Path) -> dict[str, str]:
    valores = {k: c["defecto"] for k, c in CAMPOS.items()}
    if ruta.exists():
        for linea in ruta.read_text(encoding="utf-8", errors="replace").splitlines():
            m = LINEA_CONF.match(linea)
            if m:
                valores[m.group(1)] = m.group(2).strip("\"'")
    return valores


def validar_config(cambios: dict[str, Any]) -> tuple[dict[str, str], dict[str, str]]:
    """Devuelve (valores limpios, errores por campo). Solo se aceptan los campos conocidos."""
    limpios, errores = {}, {}
    for k, v in cambios.items():
        c = CAMPOS.get(k)
        if not c:
            errores[k] = "Este ajuste no se puede cambiar desde el panel."
            continue
        t = str(v).strip()
        if c["tipo"] == "bool":
            if t not in ("0", "1"):
                errores[k] = "Debe ser 0 o 1."
            else:
                limpios[k] = t
        elif c["tipo"] == "entero":
            if not re.fullmatch(r"\d{1,5}", t) or not (c["min"] <= int(t) <= c["max"]):
                errores[k] = f"Debe ser un número entre {c['min']} y {c['max']}."
            else:
                limpios[k] = str(int(t))
    return limpios, errores


def escribir_config(ruta: Path, valores: dict[str, str]) -> None:
    """Reescribe ajustes.conf (de forma atómica) conservando las líneas que el panel no administra."""
    ajenas = []
    if ruta.exists():
        for linea in ruta.read_text(encoding="utf-8", errors="replace").splitlines():
            m = LINEA_CONF.match(linea)
            if m and m.group(1) not in CAMPOS:
                ajenas.append(linea)
    partes = ["# Ajustes del servidor de AutoPublicador. Se pueden cambiar desde el panel de administración (con historial y",
              "# reversión) o aquí a mano; se aplican con «autopublicador reiniciar»."]
    for k, c in CAMPOS.items():
        partes += [f"# {c['ayuda']}", f"{k}={valores.get(k, c['defecto'])}"]
    if ajenas:
        partes += ["# Otros ajustes", *ajenas]
    tmp = ruta.with_suffix(".tmp")
    tmp.write_text("\n".join(partes) + "\n", encoding="utf-8")
    os.replace(tmp, ruta)


# ───────────────────────── usuarios y sesiones ─────────────────────────
def hash_clave(clave: str, sal: bytes | None = None) -> tuple[str, str]:
    sal = sal or secrets.token_bytes(16)
    h = hashlib.scrypt(clave.encode(), salt=sal, n=2 ** 14, r=8, p=1, dklen=32, maxmem=64 * 1024 * 1024)
    return sal.hex(), h.hex()


class Usuarios:
    """usuarios.json: {nombre: {rol, sal, hash, creado, revocado_en}}. Las contraseñas solo se guardan con scrypt."""

    def __init__(self, ruta: Path):
        self.ruta = ruta
        self._cache: tuple[float, dict] | None = None

    def todos(self) -> dict[str, dict]:
        try:
            m = self.ruta.stat().st_mtime
        except FileNotFoundError:
            return {}
        if not self._cache or self._cache[0] != m:
            self._cache = (m, json.loads(self.ruta.read_text(encoding="utf-8") or "{}"))
        return self._cache[1]

    def _guardar(self, datos: dict) -> None:
        self.ruta.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.ruta.with_suffix(".tmp")
        tmp.write_text(json.dumps(datos, indent=1, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, self.ruta)
        try:
            os.chmod(self.ruta, 0o600)
        except OSError:
            pass
        self._cache = None

    def verificar(self, nombre: str, clave: str) -> str | None:
        u = self.todos().get(nombre)
        # Se calcula el hash aunque el usuario no exista: no se puede saber por el tiempo qué usuarios hay
        sal, esperado = (bytes.fromhex(u["sal"]), u["hash"]) if u else (b"\0" * 16, "0" * 64)
        _, calculado = hash_clave(clave, sal)
        return u["rol"] if u and hmac.compare_digest(calculado, esperado) else None

    def poner(self, nombre: str, clave: str, rol: str | None = None) -> None:
        if not NOMBRE_VALIDO.match(nombre):
            raise ValueError("Nombre de usuario no válido (2 a 32 letras minúsculas, números, punto, guion).")
        if len(clave) < 10:
            raise ValueError("La contraseña debe tener al menos 10 caracteres.")
        datos = dict(self.todos())
        previo = datos.get(nombre, {})
        sal, h = hash_clave(clave)
        datos[nombre] = {"rol": rol or previo.get("rol", "admin"), "sal": sal, "hash": h, "creado": previo.get("creado", ahora_iso()),
                         "revocado_en": time.time()}  # cambiar la contraseña cierra las sesiones abiertas
        self._guardar(datos)

    def borrar(self, nombre: str) -> bool:
        datos = dict(self.todos())
        if datos.pop(nombre, None) is None:
            return False
        self._guardar(datos)
        return True

    def revocar(self, nombre: str) -> bool:
        datos = dict(self.todos())
        if nombre not in datos:
            return False
        datos[nombre] = {**datos[nombre], "revocado_en": time.time()}
        self._guardar(datos)
        return True


@dataclass
class Sesion:
    id: str
    usuario: str
    rol: str
    csrf: str
    ip: str
    creada: float = field(default_factory=time.time)
    ultimo: float = field(default_factory=time.time)


class Limite:
    """Intentos fallidos por IP y por usuario en una ventana de 15 minutos."""

    def __init__(self):
        self.fallos: dict[str, deque] = {}

    def _vigentes(self, clave: str) -> deque:
        d = self.fallos.setdefault(clave, deque())
        while d and d[0] < time.time() - VENTANA_FALLOS:
            d.popleft()
        return d

    def espera(self, ip: str, usuario: str) -> int:
        for clave, maximo in ((f"ip:{ip}", MAX_FALLOS_IP), (f"u:{usuario}", MAX_FALLOS_USUARIO)):
            d = self._vigentes(clave)
            if len(d) >= maximo:
                return int(d[0] + VENTANA_FALLOS - time.time()) + 1
        return 0

    def fallo(self, ip: str, usuario: str) -> None:
        for clave in (f"ip:{ip}", f"u:{usuario}"):
            self._vigentes(clave).append(time.time())

    def exito(self, ip: str, usuario: str) -> None:
        self.fallos.pop(f"ip:{ip}", None)
        self.fallos.pop(f"u:{usuario}", None)


# ───────────────────────── tareas (acciones en segundo plano) ─────────────────────────
# Acción del panel → argumentos del comando «autopublicador», tiempo máximo (s) y si cambia algo (requiere rol admin)
ACCIONES: dict[str, tuple[list[str], int, str]] = {
    "servidor-iniciar": (["iniciar"], 120, "Encender AutoPublicador"),
    "servidor-detener": (["detener"], 60, "Apagar AutoPublicador"),
    "servidor-reiniciar": (["reiniciar"], 150, "Reiniciar AutoPublicador"),
    "respaldo": (["respaldo"], 600, "Respaldo ahora"),
    "actualizar": (["actualizar"], 1800, "Actualizar código, dependencias y app (se revierte solo si falla)"),
    "revertir": (["revertir"], 600, "Volver a la versión anterior a la última actualización"),
    "dependencias": (["dependencias"], 1800, "Reinstalar las dependencias de Python"),
    "publico-abrir": (["publico"], 120, "Abrir el acceso https de la app"),
    "publico-cerrar": (["publico-cerrar"], 60, "Cerrar el acceso https de la app"),
    "ssh-iniciar": (["ssh-iniciar"], 120, "Encender SSH (solo con llave)"),
    "ssh-detener": (["ssh-detener"], 60, "Apagar SSH"),
    "escritorio": (["escritorio"], 120, "Encender el escritorio de Kali (VNC)"),
    "revisar": (["revisar"], 300, "Revisar todo (servidor, panel, SSH, Tailscale, dirección del negocio, arranque) y reparar lo que falte"),
    "limpiar": (["limpiar"], 60, "Cerrar procesos duplicados o huérfanos"),
    "verificar-base": (["verificar"], 300, "Revisar la integridad de la base de datos"),
    "rotar-registros": (["rotar"], 60, "Archivar los registros"),
    "ensayo-restauracion": (["ensayo"], 900, "Ensayo de restauración del último punto (en un servidor aparte: no toca nada)"),
    "panel-reiniciar": ([], 5, "Reiniciar este panel"),
}


@dataclass
class Tarea:
    id: str
    accion: str
    titulo: str
    usuario: str
    inicio: str = field(default_factory=ahora_iso)
    fin: str | None = None
    estado: str = "en curso"   # en curso | ok | error
    codigo: int | None = None
    salida: list[str] = field(default_factory=list)

    def resumen(self, con_salida: bool = False) -> dict:
        d = {k: getattr(self, k) for k in ("id", "accion", "titulo", "usuario", "inicio", "fin", "estado", "codigo")}
        if con_salida:
            d["salida"] = [ocultar_secretos(l) for l in self.salida[-400:]]  # también las tareas guardadas antes
        return d


# ───────────────────────── el panel ─────────────────────────
@dataclass
class Entorno:
    base: Path
    comando: list[str]
    espera_salud: int = 45
    sesiones: dict[str, Sesion] = field(default_factory=dict)
    limite: Limite = field(default_factory=Limite)
    tareas: dict[str, Tarea] = field(default_factory=dict)
    ocupado: asyncio.Lock | None = None
    http: ClientSession | None = None
    bateria: tuple[float, dict | None] = (0.0, None)
    llaves: Path | None = None  # ~/.ssh/authorized_keys de Termux

    @property
    def admin(self) -> Path:
        return self.base / "admin"

    @property
    def conf(self) -> Path:
        return self.base / "ajustes.conf"

    def config(self) -> dict[str, str]:
        return leer_config(self.conf)

    def otros_ajustes(self) -> dict[str, str]:
        """Lo que el script define y el panel no edita (p. ej., la carpeta de respaldos)."""
        # Por defecto en la carpeta privada de Termux: en /sdcard cualquier otra app podría leerlos o dejar uno preparado
        datos = {"RESPALDOS": str(self.base / "respaldos")}
        if self.conf.exists():
            for linea in self.conf.read_text(encoding="utf-8", errors="replace").splitlines():
                m = LINEA_CONF.match(linea)
                if m:
                    datos[m.group(1)] = m.group(2).strip("\"'")
        return datos


ENTORNO = web.AppKey("entorno", Entorno)
SESION = "sesion"


def auditar(e: Entorno, usuario: str, ip: str, accion: str, resultado: str, detalle: Any = None) -> None:
    e.admin.mkdir(parents=True, exist_ok=True)
    ruta = e.admin / "auditoria.jsonl"
    if ruta.exists() and ruta.stat().st_size > 2_000_000:
        os.replace(ruta, ruta.with_suffix(".jsonl.1"))
    with ruta.open("a", encoding="utf-8") as f:
        f.write(json.dumps({"fecha": ahora_iso(), "usuario": usuario, "ip": ip, "accion": accion, "resultado": resultado, "detalle": detalle}, ensure_ascii=False) + "\n")


def json_r(cuerpo: Any, estado: int = 200, **cab) -> web.Response:
    return web.json_response(cuerpo, status=estado, headers=cab, dumps=lambda o: json.dumps(o, ensure_ascii=False))


@web.middleware
async def seguridad(request: web.Request, handler):
    e = request.app[ENTORNO]
    solo_ts = e.config().get("ADMIN_SOLO_TAILSCALE") == "1"
    if any(c in request.headers for c in CABECERAS_PROXY):
        return json_r({"error": "El panel no se atiende a través de túneles ni proxies. Conéctate por la red local o por Tailscale."}, 403)
    if not ip_permitida(request.remote, solo_ts):
        return json_r({"error": "El panel solo atiende por Tailscale (conexión cifrada)." if solo_ts else "Conexión no permitida: usa la red local o Tailscale."}, 403)
    try:
        resp = await handler(request)
    except web.HTTPException as ex:
        resp = json_r({"error": ex.reason}, ex.status)
    resp.headers.update({
        "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store",
    })
    return resp


def sesion_de(request: web.Request) -> Sesion | None:
    e = request.app[ENTORNO]
    token = request.cookies.get(COOKIE, "")
    s = e.sesiones.get(hashlib.sha256(token.encode()).hexdigest()) if token else None
    if not s:
        return None
    u = Usuarios(e.admin / "usuarios.json").todos().get(s.usuario)
    caducada = time.time() - s.creada > SESION_MAX or time.time() - s.ultimo > SESION_INACTIVA
    if not u or caducada or u.get("revocado_en", 0) > s.creada:
        e.sesiones.pop(hashlib.sha256(token.encode()).hexdigest(), None)
        return None
    s.rol, s.ultimo = u["rol"], time.time()  # un cambio de rol se aplica al instante
    return s


@web.middleware
async def autenticacion(request: web.Request, handler):
    publico = request.path in ("/", "/panel.js", "/panel.css", "/api/ping") or (request.path == "/api/sesion" and request.method == "POST")
    if publico:
        return await handler(request)
    s = sesion_de(request)
    if not s:
        return json_r({"error": "Inicia sesión."}, 401)
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        if not hmac.compare_digest(request.headers.get("X-CSRF", ""), s.csrf):
            return json_r({"error": "Solicitud rechazada (falta el código de la sesión)."}, 403)
        origen = request.headers.get("Origin")
        if origen and origen.split("://", 1)[-1] != request.host:
            return json_r({"error": "Solicitud rechazada (otro origen)."}, 403)
    request[SESION] = s
    return await handler(request)


def requiere_admin(handler: Callable[[web.Request], Awaitable[web.StreamResponse]]):
    async def envuelto(request: web.Request):
        if request[SESION].rol != "admin":
            return json_r({"error": "Tu usuario es de solo lectura."}, 403)
        return await handler(request)
    return envuelto


# ── sesión ──
async def iniciar_sesion(request: web.Request):
    e = request.app[ENTORNO]
    ip = request.remote or "?"
    try:
        datos = await request.json()
    except ValueError:
        return json_r({"error": "Datos no válidos."}, 400)
    usuario, clave = str(datos.get("usuario", "")).strip().lower()[:32], str(datos.get("clave", ""))[:200]
    if (espera := e.limite.espera(ip, usuario)):
        auditar(e, usuario, ip, "inicio de sesión", "bloqueado", {"espera": espera})
        return json_r({"error": f"Demasiados intentos. Espera {max(1, espera // 60)} minuto(s)."}, 429, **{"Retry-After": str(espera)})
    rol = Usuarios(e.admin / "usuarios.json").verificar(usuario, clave)
    if not rol:
        e.limite.fallo(ip, usuario)
        auditar(e, usuario, ip, "inicio de sesión", "rechazado")
        await asyncio.sleep(0.4)
        return json_r({"error": "Usuario o contraseña incorrectos."}, 401)
    e.limite.exito(ip, usuario)
    token = secrets.token_urlsafe(32)
    s = Sesion(id=secrets.token_hex(4), usuario=usuario, rol=rol, csrf=secrets.token_urlsafe(24), ip=ip)
    e.sesiones[hashlib.sha256(token.encode()).hexdigest()] = s
    auditar(e, usuario, ip, "inicio de sesión", "ok")
    resp = json_r({"usuario": usuario, "rol": rol, "csrf": s.csrf})
    resp.set_cookie(COOKIE, token, httponly=True, samesite="Strict", path="/", max_age=SESION_MAX, secure=request.secure)
    return resp


async def ver_sesion(request: web.Request):
    s: Sesion = request[SESION]
    return json_r({"usuario": s.usuario, "rol": s.rol, "csrf": s.csrf, "id": s.id})


async def cerrar_sesion(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    e.sesiones = {k: v for k, v in e.sesiones.items() if v.id != s.id}
    auditar(e, s.usuario, request.remote or "?", "cierre de sesión", "ok")
    resp = json_r({"ok": True})
    resp.del_cookie(COOKIE, path="/")
    return resp


async def listar_sesiones(request: web.Request):
    e, yo = request.app[ENTORNO], request[SESION]
    return json_r([{"id": s.id, "usuario": s.usuario, "rol": s.rol, "ip": s.ip, "creada": datetime.fromtimestamp(s.creada).isoformat(timespec="seconds"),
                    "ultimo": datetime.fromtimestamp(s.ultimo).isoformat(timespec="seconds"), "actual": s.id == yo.id} for s in e.sesiones.values()])


@requiere_admin
async def revocar_sesion(request: web.Request):
    e, yo = request.app[ENTORNO], request[SESION]
    ident = request.match_info["id"]
    antes = len(e.sesiones)
    e.sesiones = {k: v for k, v in e.sesiones.items() if v.id != ident}
    auditar(e, yo.usuario, request.remote or "?", "revocar sesión", "ok" if len(e.sesiones) < antes else "no existe", ident)
    return json_r({"ok": len(e.sesiones) < antes})


async def cambiar_mi_clave(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    datos = await request.json()
    us = Usuarios(e.admin / "usuarios.json")
    if not us.verificar(s.usuario, str(datos.get("actual", ""))):
        auditar(e, s.usuario, request.remote or "?", "cambiar contraseña", "rechazado")
        return json_r({"error": "La contraseña actual no es correcta."}, 400)
    try:
        us.poner(s.usuario, str(datos.get("nueva", "")))
    except ValueError as ex:
        return json_r({"error": str(ex)}, 400)
    auditar(e, s.usuario, request.remote or "?", "cambiar contraseña", "ok")
    return json_r({"ok": True, "aviso": "Contraseña cambiada: se cerraron todas tus sesiones."})


# ── estado ──
def leer(ruta: str) -> str:
    try:
        return Path(ruta).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def proceso_vivo(pidfile: Path) -> bool:
    try:
        pid = int(pidfile.read_text().strip())
    except (OSError, ValueError):
        return False
    if Path("/proc").is_dir():
        return Path(f"/proc/{pid}").exists()
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


PROCESOS = [("_vigilar_admin", "Vigilante del panel"), ("_vigilar", "Vigilante del servidor"), ("_tunel", "Vigilante del túnel"), ("admin.py", "Panel de administración"),
            ("servidor.py", "AutoPublicador"), ("cloudflared", "Túnel https"), ("sshd", "SSH"), ("Xtigervnc", "Escritorio VNC")]


def _sysinfo() -> tuple[float, list[float]] | None:
    """Tiempo encendido y carga con la llamada sysinfo() de Linux: Android 8+ (SELinux) bloquea leer
    /proc/uptime y /proc/loadavg a las apps, pero la llamada al sistema sí está permitida."""
    # Python 3.13+ en Termux informa sys.platform == "android" (no "linux"): visto en el teléfono real
    if not sys.platform.startswith(("linux", "android")):
        return None
    try:
        import ctypes
        import ctypes.util

        class SysInfo(ctypes.Structure):
            _fields_ = [("uptime", ctypes.c_long), ("loads", ctypes.c_ulong * 3), ("relleno", ctypes.c_char * 256)]

        libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so", use_errno=True)
        info = SysInfo()
        if libc.sysinfo(ctypes.byref(info)) != 0:
            return None
        return float(info.uptime), [round(x / 65536, 2) for x in info.loads]
    except (OSError, AttributeError, ValueError):
        return None


def tiempo_encendido() -> float | None:
    """Segundos desde que se encendió el teléfono (incluye el tiempo dormido)."""
    try:
        return time.clock_gettime(time.CLOCK_BOOTTIME)  # type: ignore[attr-defined]
    except (AttributeError, OSError):
        pass
    si = _sysinfo()
    if si:
        return si[0]
    partes = leer("/proc/uptime").split()
    return float(partes[0]) if partes else None


def carga_sistema() -> list[float] | None:
    try:
        return [round(x, 2) for x in os.getloadavg()]
    except (AttributeError, OSError):
        pass
    si = _sysinfo()
    return si[1] if si else None


def procesos() -> list[dict]:
    """Procesos del servidor (los de Termux son del mismo usuario, así que /proc los muestra)."""
    if not Path("/proc").is_dir():
        return []
    uptime = tiempo_encendido() or 0.0
    tick = os.sysconf("SC_CLK_TCK") if hasattr(os, "sysconf") else 100
    lista = []
    for d in Path("/proc").iterdir():
        if not d.name.isdigit():
            continue
        cmd = leer(f"{d}/cmdline").replace("\0", " ").strip()
        nombre = next((n for patron, n in PROCESOS if patron in cmd), None)
        if not nombre or "grep" in cmd:
            continue
        rss = re.search(r"VmRSS:\s+(\d+)", leer(f"{d}/status"))
        stat = leer(f"{d}/stat").rsplit(")", 1)[-1].split()
        inicio = int(stat[19]) / tick if len(stat) > 19 else 0
        lista.append({"pid": int(d.name), "nombre": nombre, "memoriaMB": round(int(rss.group(1)) / 1024, 1) if rss else None,
                      "activoSeg": int(uptime - inicio) if inicio else None, "comando": cmd[:160]})
    return sorted(lista, key=lambda p: (p["nombre"], p["pid"]))


def memoria() -> dict | None:
    info = dict(re.findall(r"^(\w+):\s+(\d+)", leer("/proc/meminfo"), re.M))
    if "MemTotal" not in info:
        return None
    total, libre = int(info["MemTotal"]) * 1024, int(info.get("MemAvailable", info.get("MemFree", 0))) * 1024
    return {"total": total, "disponible": libre, "usado": total - libre}


def disco(ruta: str) -> dict | None:
    try:
        u = shutil.disk_usage(ruta)
        return {"ruta": ruta, "total": u.total, "libre": u.free, "usado": u.used}
    except OSError:
        return None


async def bateria(e: Entorno) -> dict | None:
    """termux-battery-status (app Termux:API). Se guarda 60 s para no gastar."""
    if time.time() - e.bateria[0] < 60:
        return e.bateria[1]
    datos = None
    if shutil.which("termux-battery-status"):
        try:
            p = await asyncio.create_subprocess_exec("termux-battery-status", stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
            salida, _ = await asyncio.wait_for(p.communicate(), 8)
            j = json.loads(salida or b"{}")
            datos = {"porcentaje": j.get("percentage"), "estado": j.get("status"), "enchufado": j.get("plugged"), "temperatura": j.get("temperature")}
        except (OSError, ValueError, asyncio.TimeoutError):
            datos = None
    e.bateria = (time.time(), datos)
    return datos


async def salud_app(e: Entorno) -> dict | None:
    puerto = e.config()["PUERTO"]
    try:
        async with e.http.get(f"http://127.0.0.1:{puerto}/salud", timeout=ClientTimeout(total=4)) as r:
            return await r.json() if r.status == 200 else None
    except Exception:  # apagado, iniciando o colgado: para el panel es lo mismo
        return None


def respaldos(e: Entorno) -> list[dict]:
    carpetas = [Path(e.otros_ajustes()["RESPALDOS"]), e.base / "respaldos"]
    vistos, lista = set(), []
    for c in carpetas:
        for f in sorted(c.glob("autopublicador-*.tar.gz")) if c.is_dir() else []:
            if f.name in vistos:
                continue
            vistos.add(f.name)
            st = f.stat()
            lista.append({"nombre": f.name, "tamano": st.st_size, "fecha": datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds"), "carpeta": str(c)})
    return sorted(lista, key=lambda r: r["fecha"], reverse=True)


async def estado(request: web.Request):
    e = request.app[ENTORNO]
    conf, app = e.config(), await salud_app(e)
    procs = procesos()
    cuenta = {n: sum(1 for p in procs if p["nombre"] == n) for _, n in PROCESOS}
    lista_resp = respaldos(e)
    puntos_m = await asyncio.to_thread(rp.metricas, rutas_puntos(e))
    mem, dsk, bat = memoria(), [d for d in (disco(str(e.base)), disco("/sdcard")) if d], await bateria(e)
    avisos = []
    if not app:
        avisos.append({"nivel": "error", "texto": "AutoPublicador no responde."})
    if cuenta.get("AutoPublicador", 0) > 1 or cuenta.get("Panel de administración", 0) > 1:
        avisos.append({"nivel": "aviso", "texto": "Hay procesos duplicados: usa «Cerrar procesos duplicados»."})
    if not lista_resp:
        avisos.append({"nivel": "aviso", "texto": "Aún no hay respaldos."})
    elif time.time() - datetime.fromisoformat(lista_resp[0]["fecha"]).timestamp() > 36 * 3600:
        avisos.append({"nivel": "aviso", "texto": "El último respaldo tiene más de un día y medio."})
    if puntos_m["ultimo"] and time.time() - datetime.fromisoformat(puntos_m["ultimo"]["fecha"]).timestamp() > 12 * 3600:
        avisos.append({"nivel": "aviso", "texto": "El último punto de restauración tiene más de 12 horas."})
    for d in dsk:
        if d["total"] and d["libre"] / d["total"] < 0.1:
            avisos.append({"nivel": "aviso", "texto": f"Queda poco espacio en {d['ruta']}."})
    if bat and isinstance(bat.get("porcentaje"), int) and bat["porcentaje"] < 20 and bat.get("enchufado") in (None, "UNPLUGGED"):
        avisos.append({"nivel": "aviso", "texto": f"Batería al {bat['porcentaje']} % y sin cargar."})
    if conf.get("PUBLICO") == "1" and not leer(str(e.base / "tunel.txt")).strip():
        avisos.append({"nivel": "aviso", "texto": "El acceso https de la app está activado pero el túnel no está abierto."})
    encendido = tiempo_encendido()
    carga = carga_sistema()
    return json_r({
        "panel": {"version": VERSION, "pid": os.getpid()},
        "servidor": {"responde": bool(app), "salud": app, "vigilante": proceso_vivo(e.base / "vigilante.pid"), "version": (leer(str(e.base / "app" / "version.txt")) or "").strip()},
        "dispositivo": {"encendidoSeg": int(encendido) if encendido is not None else None, "carga": carga, "memoria": mem, "discos": dsk, "bateria": bat,
                        "procProc": Path("/proc").is_dir()},
        "red": {"wifi": (app or {}).get("red"), "publico": leer(str(e.base / "tunel.txt")).strip() or None, "puertoApp": conf["PUERTO"]},
        "procesos": procs, "respaldos": {"ultimo": lista_resp[0] if lista_resp else None, "cantidad": len(lista_resp), "hora": conf["HORA_RESPALDO"],
                      "puntos": puntos_m["puntos"], "ultimoPunto": puntos_m["ultimo"], "ocupanPuntos": puntos_m["ocupado"]},
        "tareaEnCurso": next((t.resumen() for t in e.tareas.values() if t.estado == "en curso"), None),
        "avisos": avisos, "hora": ahora_iso(),
    })


# ── registros ──
REGISTROS = {"servidor": "registro.log", "panel": "admin.log", "tunel": "tunel.log", "arranque": "arranque.log"}


def ruta_registro(e: Entorno, nombre: str) -> Path:
    if nombre not in REGISTROS:
        raise web.HTTPNotFound(reason="Ese registro no existe.")
    return e.base / REGISTROS[nombre]


def ultimas_lineas(ruta: Path, n: int) -> list[str]:
    if not ruta.exists():
        return []
    with ruta.open("rb") as f:
        f.seek(0, 2)
        tam = f.tell()
        f.seek(max(0, tam - 256 * 1024))
        return [ANSI.sub("", l) for l in f.read().decode("utf-8", "replace").splitlines()[-n:]]


def numero(texto: str | None, defecto: int, minimo: int, maximo: int) -> int:
    try:
        return max(minimo, min(maximo, int(texto or defecto)))
    except ValueError:
        return defecto


async def ver_registro(request: web.Request):
    e = request.app[ENTORNO]
    n = numero(request.query.get("lineas"), 200, 1, 2000)
    return json_r({"lineas": [ocultar_secretos(l, e.base) for l in ultimas_lineas(ruta_registro(e, request.match_info["nombre"]), n)]})


async def registro_vivo(request: web.Request):
    """Server-Sent Events: cada línea nueva del registro llega al panel al instante (el navegador se reconecta solo)."""
    e, s = request.app[ENTORNO], request[SESION]
    ruta = ruta_registro(e, request.match_info["nombre"])
    resp = web.StreamResponse(headers={"Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no"})
    await resp.prepare(request)
    pos = ruta.stat().st_size if ruta.exists() else 0
    latido = time.time()
    try:
        while sesion_de(request) and s.id in {x.id for x in e.sesiones.values()}:
            await asyncio.sleep(1)
            if ruta.exists():
                tam = ruta.stat().st_size
                if tam < pos:
                    pos = 0  # el registro se archivó
                if tam > pos:
                    with ruta.open("rb") as f:
                        f.seek(pos)
                        trozo = f.read(min(tam - pos, 64 * 1024))
                    pos += len(trozo)
                    for linea in trozo.decode("utf-8", "replace").splitlines():
                        limpia = ocultar_secretos(ANSI.sub('', linea), e.base)
                        await resp.write(f"data: {json.dumps(limpia, ensure_ascii=False)}\n\n".encode())
            if time.time() - latido > 15:
                await resp.write(b": latido\n\n")
                latido = time.time()
    except (ConnectionResetError, asyncio.CancelledError):
        pass
    return resp


async def ver_auditoria(request: web.Request):
    e = request.app[ENTORNO]
    n = numero(request.query.get("lineas"), 100, 1, 1000)
    filas = []
    for l in ultimas_lineas(e.admin / "auditoria.jsonl", n):
        try:
            filas.append(json.loads(l))
        except ValueError:
            pass
    return json_r(list(reversed(filas)))


# ── acciones y tareas ──
async def ejecutar(e: Entorno, args: list[str], tiempo: int, salida: list[str] | None = None) -> int:
    """Corre «autopublicador ARGS» guardando la salida línea por línea; lo mata si pasa del tiempo máximo."""
    salida = salida if salida is not None else []
    env = {**os.environ, "NO_COLOR": "1", "AP_DESDE_PANEL": "1", "PYTHONIOENCODING": "utf-8"}
    p = await asyncio.create_subprocess_exec(*e.comando, *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, env=env)

    async def leer_salida():
        assert p.stdout
        async for linea in p.stdout:
            salida.append(ocultar_secretos(ANSI.sub("", linea.decode("utf-8", "replace").rstrip()), e.base))
            del salida[:-1000]
    try:
        await asyncio.wait_for(asyncio.gather(leer_salida(), p.wait()), tiempo)
    except asyncio.TimeoutError:
        p.kill()
        salida.append(f"✖ Se canceló: pasó de {tiempo} s.")
        await p.wait()
        return 124
    return p.returncode if p.returncode is not None else 1


def guardar_tareas(e: Entorno) -> None:
    ultimas = sorted(e.tareas.values(), key=lambda t: t.inicio)[-30:]
    e.tareas = {t.id: t for t in ultimas}
    (e.admin / "tareas.json").write_text(json.dumps([t.resumen(True) for t in ultimas], ensure_ascii=False), encoding="utf-8")


async def correr_tarea(app: web.Application, t: Tarea, args: list[str], tiempo: int, despues: Callable[[], Awaitable[None]] | None = None):
    e = app[ENTORNO]
    assert e.ocupado
    async with e.ocupado:
        try:
            t.codigo = await ejecutar(e, args, tiempo, t.salida)
            if despues:
                await despues()
        except Exception as ex:  # que una falla del comando nunca deje la tarea «en curso» para siempre
            t.salida.append(f"✖ {ex}")
            t.codigo = 1
        t.estado = "ok" if t.codigo == 0 else "error"
        t.fin = ahora_iso()
        auditar(e, t.usuario, "-", f"tarea: {t.titulo}", t.estado, {"id": t.id, "codigo": t.codigo})
        guardar_tareas(e)


@requiere_admin
async def accion(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    nombre = request.match_info["accion"]
    if nombre not in ACCIONES:
        return json_r({"error": "Acción no permitida."}, 404)
    args, tiempo, titulo = ACCIONES[nombre]
    ip = request.remote or "?"
    if nombre == "panel-reiniciar":
        auditar(e, s.usuario, ip, titulo, "ok")
        asyncio.get_running_loop().call_later(0.5, os._exit, 0)  # el vigilante lo vuelve a encender
        return json_r({"ok": True, "aviso": "El panel se reinicia; vuelve a cargar en unos segundos."}, 202)
    assert e.ocupado
    if e.ocupado.locked():
        en_curso = next((t for t in e.tareas.values() if t.estado == "en curso"), None)
        return json_r({"error": f"Ya hay una tarea en curso: {en_curso.titulo if en_curso else 'otra'}. Espera a que termine."}, 409)
    t = Tarea(id=secrets.token_hex(4), accion=nombre, titulo=titulo, usuario=s.usuario)
    e.tareas[t.id] = t
    auditar(e, s.usuario, ip, titulo, "iniciada", {"id": t.id})
    asyncio.create_task(correr_tarea(request.app, t, args, tiempo))
    return json_r(t.resumen(), 202)


async def ver_tareas(request: web.Request):
    e = request.app[ENTORNO]
    return json_r([t.resumen() for t in sorted(e.tareas.values(), key=lambda t: t.inicio, reverse=True)])


async def ver_tarea(request: web.Request):
    t = request.app[ENTORNO].tareas.get(request.match_info["id"])
    return json_r(t.resumen(True)) if t else json_r({"error": "No existe."}, 404)


async def acciones_disponibles(request: web.Request):
    return json_r([{"id": k, "titulo": v[2]} for k, v in ACCIONES.items()])


# ── configuración ──
async def ver_config(request: web.Request):
    e = request.app[ENTORNO]
    historial = sorted((e.admin / "config-historial").glob("ajustes-*.conf"), reverse=True) if (e.admin / "config-historial").is_dir() else []
    return json_r({"valores": e.config(), "campos": CAMPOS, "historial": [h.name for h in historial[:20]], "soloLectura": {"RESPALDOS": e.otros_ajustes()["RESPALDOS"]}})


def copia_config(e: Entorno) -> Path | None:
    if not e.conf.exists():
        return None
    carpeta = e.admin / "config-historial"
    carpeta.mkdir(parents=True, exist_ok=True)
    destino = carpeta / f"ajustes-{datetime.now().strftime('%Y%m%d-%H%M%S-%f')}.conf"
    shutil.copy2(e.conf, destino)
    for vieja in sorted(carpeta.glob("ajustes-*.conf"))[:-20]:
        vieja.unlink(missing_ok=True)
    return destino


async def esperar_app(e: Entorno) -> bool:
    for _ in range(e.espera_salud):
        if await salud_app(e):
            return True
        await asyncio.sleep(1)
    return False


async def aplicar_config(e: Entorno, cambiados: list[str], nuevos: dict[str, str], salida: list[str]) -> bool:
    """Aplica solo lo que cambió, componente por componente. Devuelve False si el servidor no volvió a responder."""
    ok = True
    if "PUERTO" in cambiados:
        salida.append(f"Reiniciando AutoPublicador en el puerto {nuevos['PUERTO']}…")
        await ejecutar(e, ["reiniciar"], 150, salida)
        ok = await esperar_app(e)
        salida.append("✔ Responde en el puerto nuevo." if ok else "✖ No respondió en el puerto nuevo.")
    # Encender algo que falla (p. ej. SSH sin OpenSSH) también cuenta como fallo: la configuración vuelve a como estaba
    if ok and "PUBLICO" in cambiados:
        ok = await ejecutar(e, ["publico" if nuevos["PUBLICO"] == "1" else "publico-cerrar"], 120, salida) == 0 or nuevos["PUBLICO"] != "1"
    if ok and "SSH" in cambiados:
        ok = await ejecutar(e, ["ssh-iniciar" if nuevos["SSH"] == "1" else "ssh-detener"], 120, salida) == 0 or nuevos["SSH"] != "1"
    if ok and "ESCRITORIO" in cambiados and nuevos["ESCRITORIO"] == "1":
        ok = await ejecutar(e, ["escritorio"], 120, salida) == 0
    return ok


@requiere_admin
async def guardar_config(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    ip = request.remote or "?"
    try:
        datos = await request.json()
    except ValueError:
        return json_r({"error": "Datos no válidos."}, 400)
    limpios, errores = validar_config(dict(datos.get("valores") or {}))
    if errores:
        return json_r({"error": "Hay valores no válidos.", "errores": errores}, 400)
    actual = e.config()
    nuevos = {**actual, **limpios}
    cambiados = [k for k in CAMPOS if nuevos[k] != actual[k]]
    if not cambiados:
        return json_r({"ok": True, "cambios": [], "salida": ["No había nada que cambiar."]})
    assert e.ocupado
    if e.ocupado.locked():
        return json_r({"error": "Hay una tarea en curso; intenta cuando termine."}, 409)
    async with e.ocupado:
        copia = copia_config(e)
        escribir_config(e.conf, nuevos)
        salida = [f"Guardado: {', '.join(f'{k}={nuevos[k]}' for k in cambiados)}" + (f" (copia previa: {copia.name})" if copia else "")]
        ok = await aplicar_config(e, cambiados, nuevos, salida)
        if not ok:
            # Si el servidor no volvió (o lo que se encendió falló), se deja todo como estaba
            if copia:
                shutil.copy2(copia, e.conf)
            salida.append("↩ Se restauró la configuración anterior.")
            await aplicar_config(e, cambiados, actual, salida)
    auditar(e, s.usuario, ip, "cambiar configuración", "ok" if ok else "revertido", {k: [actual[k], nuevos[k]] for k in cambiados})
    return json_r({"ok": ok, "cambios": cambiados, "salida": salida}, 200 if ok else 500)


@requiere_admin
async def revertir_config(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    try:
        nombre = (await request.json()).get("version") if request.can_read_body else None
    except ValueError:
        nombre = None
    carpeta = e.admin / "config-historial"
    versiones = sorted(carpeta.glob("ajustes-*.conf")) if carpeta.is_dir() else []
    elegida = next((v for v in versiones if v.name == nombre), None) if nombre else (versiones[-1] if versiones else None)
    if not elegida:
        return json_r({"error": "No hay una versión anterior guardada."}, 404)
    actual, anterior = e.config(), leer_config(elegida)
    cambiados = [k for k in CAMPOS if actual[k] != anterior[k]]
    assert e.ocupado
    async with e.ocupado:
        copia_config(e)
        shutil.copy2(elegida, e.conf)
        salida = [f"Restaurada la configuración {elegida.name}."]
        ok = await aplicar_config(e, cambiados, anterior, salida)
    auditar(e, s.usuario, request.remote or "?", "revertir configuración", "ok" if ok else "error", {"version": elegida.name, "cambios": cambiados})
    return json_r({"ok": ok, "cambios": cambiados, "salida": salida}, 200 if ok else 500)


# ── respaldos ──
NOMBRE_RESPALDO = re.compile(r"^autopublicador-[0-9_-]+\.tar\.gz$")


def buscar_respaldo(e: Entorno, nombre: str) -> Path:
    if not NOMBRE_RESPALDO.match(nombre):
        raise web.HTTPBadRequest(reason="Nombre de respaldo no válido.")
    r = next((Path(x["carpeta"]) / nombre for x in respaldos(e) if x["nombre"] == nombre), None)
    if not r or not r.is_file():
        raise web.HTTPNotFound(reason="Ese respaldo no existe.")
    return r


async def ver_respaldos(request: web.Request):
    return json_r(respaldos(request.app[ENTORNO]))


@requiere_admin
async def descargar_respaldo(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    r = buscar_respaldo(e, request.match_info["nombre"])
    auditar(e, s.usuario, request.remote or "?", "descargar respaldo", "ok", r.name)
    return web.FileResponse(r, headers={"Content-Disposition": f'attachment; filename="{r.name}"'})


@requiere_admin
async def restaurar_respaldo(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    r = buscar_respaldo(e, request.match_info["nombre"])
    assert e.ocupado
    if e.ocupado.locked():
        return json_r({"error": "Hay una tarea en curso; intenta cuando termine."}, 409)
    t = Tarea(id=secrets.token_hex(4), accion="restaurar", titulo=f"Restaurar {r.name} (antes se respalda lo actual)", usuario=s.usuario)
    e.tareas[t.id] = t
    auditar(e, s.usuario, request.remote or "?", "restaurar respaldo", "iniciada", {"id": t.id, "respaldo": r.name})
    asyncio.create_task(correr_tarea(request.app, t, ["importar", str(r)], 900))
    return json_r(t.resumen(), 202)


# ── puntos de restauración (respaldos.py: incrementales, cada foto se guarda una sola vez) ──
def rutas_puntos(e: Entorno) -> rp.Rutas:
    return rp.Rutas(datos=os.environ.get("AP_DATOS") or e.base / "datos", base=e.base, respaldos=e.otros_ajustes()["RESPALDOS"])


def id_punto(request: web.Request) -> str:
    ident = request.match_info["id"]
    if not rp.ID_PUNTO.match(ident):
        raise web.HTTPBadRequest(reason="Punto de restauración no válido.")
    return ident


async def ver_puntos(request: web.Request):
    e = request.app[ENTORNO]
    r = rutas_puntos(e)
    return json_r({"puntos": await asyncio.to_thread(rp.listar, r), "metricas": await asyncio.to_thread(rp.metricas, r),
                   "horas": e.otros_ajustes().get("HORAS_RESPALDO", "3-13-20")})


async def contenido_punto(request: web.Request):
    try:
        return json_r(await asyncio.to_thread(rp.contenido, rutas_puntos(request.app[ENTORNO]), id_punto(request)))
    except rp.ErrorRespaldo as x:
        return json_r({"error": str(x)}, 404)


@requiere_admin
async def crear_punto(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    try:
        p = await asyncio.to_thread(rp.crear, rutas_puntos(e), "panel")
    except rp.ErrorRespaldo as x:
        return json_r({"error": str(x)}, 409)
    auditar(e, s.usuario, request.remote or "?", "crear punto de restauración", "ok", p["id"])
    return json_r(p, 201)


@requiere_admin
async def verificar_punto(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    try:
        v = await asyncio.to_thread(rp.verificar, rutas_puntos(e), id_punto(request))
    except rp.ErrorRespaldo as x:
        return json_r({"error": str(x)}, 404)
    auditar(e, s.usuario, request.remote or "?", "verificar punto de restauración", "ok" if v["ok"] else "con problemas", v["id"])
    return json_r(v)


@requiere_admin
async def restaurar_punto(request: web.Request):
    """Con «placa»: solo ese vehículo, al instante y sin apagar nada. Sin placa: TODO (tarea con el comando: guarda lo
    actual, apaga, aparta los datos de ahora y enciende con los del punto)."""
    e, s = request.app[ENTORNO], request[SESION]
    ident, ip = id_punto(request), request.remote or "?"
    try:
        cuerpo = (await request.json()) if request.can_read_body else {}
    except ValueError:
        cuerpo = None
    if not isinstance(cuerpo, dict):
        return json_r({"error": "Pedido no válido."}, 400)
    placa = str(cuerpo.get("placa") or "").strip().upper()
    if placa and not rp.PLACA.match(placa):
        return json_r({"error": "Placa no válida."}, 400)
    assert e.ocupado
    if e.ocupado.locked():
        return json_r({"error": "Hay una tarea en curso; intenta cuando termine."}, 409)
    try:
        await asyncio.to_thread(rp.leer_punto, rutas_puntos(e), ident)
    except rp.ErrorRespaldo as x:
        return json_r({"error": str(x)}, 404)
    if placa:
        async with e.ocupado:
            try:
                inf = await asyncio.to_thread(rp.restaurar_vehiculo, rutas_puntos(e), ident, placa, f"http://127.0.0.1:{e.config()['PUERTO']}")
            except rp.ErrorRespaldo as x:
                auditar(e, s.usuario, ip, "restaurar vehículo", "error", {"punto": ident, "placa": placa, "error": str(x)})
                return json_r({"error": str(x)}, 409)
        auditar(e, s.usuario, ip, "restaurar vehículo", "ok", {"punto": ident, "placa": placa, "fotos": inf["fotos"], "previo": inf["puntoPrevio"]})
        return json_r(inf)
    args = ["restaurar", ident] + (["--con-ajustes"] if cuerpo.get("conAjustes") is True else [])
    t = Tarea(id=secrets.token_hex(4), accion="restaurar", titulo=f"Volver todo al punto {ident} (antes se guarda lo actual)", usuario=s.usuario)
    e.tareas[t.id] = t
    auditar(e, s.usuario, ip, "restaurar punto completo", "iniciada", {"id": t.id, "punto": ident, "conAjustes": len(args) == 3})
    asyncio.create_task(correr_tarea(request.app, t, args, 900))
    return json_r(t.resumen(), 202)


# ── llaves SSH (acceso de consola por Tailscale; sshd solo acepta llaves) ──
LLAVE_SSH = re.compile(r"^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) "
                       r"([A-Za-z0-9+/]{40,}={0,3})(?: ([\x20-\x7e]{0,100}))?$")


def leer_llaves(ruta: Path) -> list[dict]:
    return llaves_de_texto(leer(str(ruta)))


def llaves_de_texto(texto: str) -> list[dict]:
    lista = []
    for linea in texto.splitlines():
        m = LLAVE_SSH.match(linea.strip())
        if not m:
            continue
        try:
            blob = base64.b64decode(m.group(2), validate=True)
        except ValueError:
            continue
        lista.append({"id": hashlib.sha256(blob).hexdigest()[:24], "tipo": m.group(1), "comentario": (m.group(3) or "").strip(),
                      "huella": "SHA256:" + base64.b64encode(hashlib.sha256(blob).digest()).decode().rstrip("="), "linea": linea.strip()})
    return lista


def escribir_llaves(ruta: Path, lineas: list[str]) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(ruta.parent, 0o700)
    except OSError:
        pass
    tmp = ruta.with_name(ruta.name + ".nuevo")
    tmp.write_text("".join(x + "\n" for x in lineas), encoding="utf-8", newline="\n")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, ruta)


async def ver_llaves(request: web.Request):
    e = request.app[ENTORNO]
    assert e.llaves
    return json_r([{k: v for k, v in x.items() if k != "linea"} for x in leer_llaves(e.llaves)])


@requiere_admin
async def agregar_llave(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    assert e.llaves
    try:
        llave = str((await request.json()).get("llave", "")).strip()
    except ValueError:
        return json_r({"error": "Datos no válidos."}, 400)
    m = LLAVE_SSH.match(llave)
    try:
        valida = bool(m) and len(base64.b64decode(m.group(2), validate=True)) >= 32  # type: ignore[union-attr]
    except ValueError:
        valida = False
    if not valida:
        auditar(e, s.usuario, request.remote or "?", "autorizar llave SSH", "rechazado")
        return json_r({"error": "Eso no es una llave pública SSH (una sola línea que empieza con ssh-ed25519 …)."}, 400)
    actuales = leer_llaves(e.llaves)
    nueva = llaves_de_texto(llave)[0]
    if any(x["id"] == nueva["id"] for x in actuales):
        return json_r({"ok": True, "llave": {k: v for k, v in nueva.items() if k != "linea"}, "aviso": "Esa llave ya estaba autorizada."})
    otras = [ln for ln in leer(str(e.llaves)).splitlines() if ln.strip()]
    escribir_llaves(e.llaves, otras + [llave])
    auditar(e, s.usuario, request.remote or "?", "autorizar llave SSH", "ok", {"huella": nueva["huella"], "comentario": nueva["comentario"]})
    return json_r({"ok": True, "llave": {k: v for k, v in nueva.items() if k != "linea"}}, 201)


@requiere_admin
async def quitar_llave(request: web.Request):
    e, s = request.app[ENTORNO], request[SESION]
    assert e.llaves
    ident = request.match_info["id"]
    quitar = {x["linea"] for x in leer_llaves(e.llaves) if x["id"] == ident}
    if not quitar:
        return json_r({"error": "Esa llave no está autorizada."}, 404)
    escribir_llaves(e.llaves, [ln for ln in leer(str(e.llaves)).splitlines() if ln.strip() and ln.strip() not in quitar])
    auditar(e, s.usuario, request.remote or "?", "quitar llave SSH", "ok", ident)
    return json_r({"ok": True})


async def ping(_request: web.Request):
    return json_r({"ok": True, "servicio": "AutoPublicador · administración", "version": VERSION})


def pagina(nombre: str, tipo: str):
    async def servir(_request: web.Request):
        return web.FileResponse(WEB / nombre, headers={"Content-Type": tipo})
    return servir


def crear_app(base: Path | None = None, comando: list[str] | None = None, espera_salud: int | None = None) -> web.Application:
    base = base or Path(os.environ.get("AP_BASE", str(Path.home() / "autopublicador")))
    if comando is None:
        ruta = os.environ.get("AP_ADMIN_COMANDO") or shutil.which("autopublicador") or str(RAIZ / "android" / "autopublicador")
        comando = ["bash", ruta]
    e = Entorno(base=base, comando=comando, espera_salud=espera_salud or int(os.environ.get("AP_ADMIN_ESPERA_SALUD", "45")),
                llaves=Path(os.environ.get("AP_SSH_LLAVES", str(Path.home() / ".ssh" / "authorized_keys"))))
    e.admin.mkdir(parents=True, exist_ok=True)
    app = web.Application(middlewares=[seguridad, autenticacion], client_max_size=64 * 1024)
    app[ENTORNO] = e

    async def al_iniciar(a: web.Application):
        a[ENTORNO].ocupado = asyncio.Lock()
        a[ENTORNO].http = ClientSession()
        try:
            for t in json.loads((e.admin / "tareas.json").read_text(encoding="utf-8")):
                if t.get("estado") == "en curso":
                    t["estado"] = "interrumpida"
                a[ENTORNO].tareas[t["id"]] = Tarea(**{k: t.get(k) for k in Tarea.__dataclass_fields__ if k in t})
        except (OSError, ValueError, TypeError):
            pass

    async def al_cerrar(a: web.Application):
        if a[ENTORNO].http:
            await a[ENTORNO].http.close()

    app.on_startup.append(al_iniciar)
    app.on_cleanup.append(al_cerrar)
    r = app.router
    r.add_get("/", pagina("panel.html", "text/html; charset=utf-8"))
    r.add_get("/panel.js", pagina("panel.js", "text/javascript; charset=utf-8"))
    r.add_get("/panel.css", pagina("panel.css", "text/css; charset=utf-8"))
    r.add_get("/api/ping", ping)
    r.add_post("/api/sesion", iniciar_sesion)
    r.add_get("/api/sesion", ver_sesion)
    r.add_delete("/api/sesion", cerrar_sesion)
    r.add_get("/api/sesiones", listar_sesiones)
    r.add_delete("/api/sesiones/{id}", revocar_sesion)
    r.add_post("/api/mi-clave", cambiar_mi_clave)
    r.add_get("/api/estado", estado)
    r.add_get("/api/registros/{nombre}", ver_registro)
    r.add_get("/api/registros/{nombre}/vivo", registro_vivo)
    r.add_get("/api/auditoria", ver_auditoria)
    r.add_get("/api/acciones", acciones_disponibles)
    r.add_post("/api/acciones/{accion}", accion)
    r.add_get("/api/tareas", ver_tareas)
    r.add_get("/api/tareas/{id}", ver_tarea)
    r.add_get("/api/config", ver_config)
    r.add_put("/api/config", guardar_config)
    r.add_post("/api/config/revertir", revertir_config)
    r.add_get("/api/respaldos", ver_respaldos)
    r.add_get("/api/ssh-llaves", ver_llaves)
    r.add_post("/api/ssh-llaves", agregar_llave)
    r.add_delete("/api/ssh-llaves/{id}", quitar_llave)
    r.add_get("/api/respaldos/{nombre}", descargar_respaldo)
    r.add_post("/api/respaldos/{nombre}/restaurar", restaurar_respaldo)
    r.add_get("/api/puntos", ver_puntos)
    r.add_post("/api/puntos", crear_punto)
    r.add_get("/api/puntos/{id}/contenido", contenido_punto)
    r.add_post("/api/puntos/{id}/verificar", verificar_punto)
    r.add_post("/api/puntos/{id}/restaurar", restaurar_punto)
    return app


# ───────────────────────── línea de comandos ─────────────────────────
def cli_usuario(args: list[str]) -> int:
    base = Path(os.environ.get("AP_BASE", str(Path.home() / "autopublicador")))
    us = Usuarios(base / "admin" / "usuarios.json")
    if not args or args[0] == "lista":
        for n, u in us.todos().items():
            print(f"{n}\t{u['rol']}\tcreado {u.get('creado', '?')}")
        return 0
    orden, nombre = args[0], (args[1] if len(args) > 1 else "")
    opciones = dict(zip(args[2::2], args[3::2]))
    try:
        if orden in ("crear", "clave"):
            if orden == "clave" and nombre not in us.todos():
                print(f"No existe el usuario «{nombre}».", file=sys.stderr)
                return 1
            rol = opciones.get("--rol")
            if rol not in (None, "admin", "lector"):
                print("El rol debe ser admin o lector.", file=sys.stderr)
                return 1
            clave = opciones.get("--clave") or secrets.token_urlsafe(12)
            us.poner(nombre, clave, rol or ("admin" if orden == "crear" else None))
            print(f"Usuario: {nombre}\nContraseña: {clave}" if "--clave" not in opciones else f"Contraseña de «{nombre}» guardada.")
            return 0
        if orden == "borrar":
            print("Borrado." if us.borrar(nombre) else "No existe."); return 0
        if orden == "revocar":
            print("Sesiones de ese usuario cerradas (al próximo uso)." if us.revocar(nombre) else "No existe."); return 0
    except ValueError as ex:
        print(str(ex), file=sys.stderr)
        return 1
    print("Uso: admin.py usuario crear|clave|borrar|revocar|lista NOMBRE [--rol admin|lector] [--clave X]", file=sys.stderr)
    return 1


if __name__ == "__main__":
    for flujo in (sys.stdout, sys.stderr):
        if hasattr(flujo, "reconfigure"):
            flujo.reconfigure(encoding="utf-8", errors="replace")
    if len(sys.argv) > 1 and sys.argv[1] == "usuario":
        sys.exit(cli_usuario(sys.argv[2:]))
    puerto = int(os.environ.get("AP_ADMIN_PUERTO", "8799"))
    aplicacion = crear_app()
    if not Usuarios(aplicacion[ENTORNO].admin / "usuarios.json").todos():
        print("⚠ No hay usuarios del panel: crea uno con «autopublicador admin-clave».", flush=True)
    print(f"[{ahora_iso()}] Panel de administración {VERSION} en el puerto {puerto} (solo red local y Tailscale).", flush=True)
    web.run_app(aplicacion, host="0.0.0.0", port=puerto, print=None, access_log=None)
