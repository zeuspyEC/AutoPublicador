"""El servidor rehace solo el catálogo en PDF, las fichas y las fotos con precio, sin que nadie abra la app (v0.53, FOT-40).

Las dibuja la app con sus hojas de siempre (src/catalogo/ParaOrbita.tsx): aquí no se repite ningún dibujo. Este archivo abre
esa página en un navegador sin ventana, en este mismo teléfono, la vigila y lo cierra al terminar. Cuándo toca (cambió algo
que se ve) y qué se acepta lo decide servidor.py.

El navegador es el «headless_shell» del paquete chromium de Termux, en su propia carpeta: la prepara «autopublicador dibujante»
sin instalar nada en Termux. Sin ella este servidor no dibuja y lo hace la app abierta, como hasta la 0.52.

Cuidados: uno a la vez, con la prioridad más baja, solo si sobra memoria, y se corta si la memoria baja, si no avanza o si se
pasa de tiempo; lo ya dibujado queda guardado en su perfil y la vuelta siguiente sigue desde ahí. Medido en el S7 (2026-12-24)
con el catálogo real: 29 hojas en 38 s y las 29 fichas a los 90; la memoria disponible baja ~660 MB y el servidor contesta igual.
"""
from __future__ import annotations

import asyncio
import hmac
import json
import os
import secrets
import signal
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable

from comun import guardar_entero

NOMBRE = "PC catálogo"  # su clave de vendedor (pedido del dueño: nunca la del administrador, y la quita cuando quiera)
MB = 1024 ** 2
MEMORIA_ABRIR, MEMORIA_CORTE = 1000 * MB, 250 * MB
CALMA_S = float(os.environ.get("AP_DIBUJANTE_CALMA_S", "45"))  # tras el último cambio: varios seguidos se juntan en una vuelta
CALMA_MAXIMA_S = 300  # aunque sigan llegando cambios
REVISAR_S = float(os.environ.get("AP_DIBUJANTE_REVISAR_S", "10"))
ARRANQUE_S, SIN_AVANCE_S, TOPE_S = 120, 240, 15 * 60
ESPERAS_S = tuple(float(x) for x in os.environ.get("AP_DIBUJANTE_ESPERAS_S", "60,180,600,1800").split(","))  # antes de volver a intentar, según los fallos seguidos
FALLIDO_TRAS = 3
WINDOWS = sys.platform == "win32"


class NoSePudo(Exception):
    """Por qué no se rehízo, dicho para el dueño."""


def buscar_navegador(base: Path) -> Path | None:
    """AP_NAVEGADOR manda (vacío: apagado); si no, el que dejó «autopublicador dibujante»."""
    dado = os.environ.get("AP_NAVEGADOR")
    ruta = base / "navegador" / "headless_shell" if dado is None else Path(dado) if dado else None
    return ruta if ruta and ruta.is_file() else None


def orden(navegador: Path, perfil: Path, url: str) -> list[str]:
    """El navegador solo puede hablar con este mismo servidor (host-resolver-rules). Las opciones de poca memoria bajaron el
    gasto de 1070 a 660 MB en el S7 con el mismo PDF; font-render-hinting=none deja las letras del ancho que tienen en el celular
    (sin ella alguna línea se partía distinto). Sin «sandbox» fuera de Windows: Android no se lo permite a Termux."""
    nav = [str(navegador), "--headless", *([] if WINDOWS else ["--no-sandbox"]), f"--user-data-dir={perfil}", "--disable-gpu", "--in-process-gpu",
           "--disable-dev-shm-usage", "--enable-low-end-device-mode", "--js-flags=--max-old-space-size=256", "--renderer-process-limit=1",
           "--disable-features=BackForwardCache,Translate", "--disable-background-networking", "--disable-extensions", "--no-first-run",
           "--mute-audio", "--font-render-hinting=none", "--disk-cache-size=50000000", "--window-size=794,1123", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", url]
    # La prioridad más baja, y sin poder subirla (Chromium se la sube solo y el servidor corre con ventaja: -10)
    return nav if WINDOWS else ["bash", "-c", 'ulimit -e 1 2>/dev/null; exec nice -n 40 "$@"', "dibujante", *nav]


def entorno(navegador: Path) -> dict[str, str]:
    libs = [str(navegador.parent), str(navegador.parent / "lib"), str(Path(os.environ.get("PREFIX", "/usr")) / "lib")]
    return {**os.environ, "TZ": "America/Guayaquil", **({} if WINDOWS else {"LD_LIBRARY_PATH": ":".join(libs)})}


def matar(pid: int, senal: str = "SIGKILL") -> bool:
    """Cierra un navegador con todos los suyos (en Windows, sin /T a veces sobrevive su recolector de fallos). False: ya no estaba.
    En Windows siempre True: taskkill también da error si un hijo se fue solo mientras los cerraba."""
    if WINDOWS:
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)], capture_output=True)
        return True
    try:
        os.killpg(pid, getattr(signal, senal))
        return True
    except ProcessLookupError:
        return False


def probar(navegador: Path, segundos: float = 60) -> bool:
    """¿Abre páginas en este teléfono? Lo lanza igual que el servidor, con una página que tiene que pedir otra dirección. Lo usa
    «autopublicador dibujante» antes de ponerlo en su lugar (con --dump-dom no sirve: Android corta el proceso)."""
    llego = threading.Event()

    class Pagina(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/42function":
                llego.set()
            cuerpo = b"<script>fetch('/' + 2 * 21 + typeof OffscreenCanvas)</script>"
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(cuerpo)))
            self.end_headers()
            self.wfile.write(cuerpo)

        def log_message(self, *_):
            pass
    with ThreadingHTTPServer(("127.0.0.1", 0), Pagina) as srv, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as perfil:
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        p = subprocess.Popen(orden(navegador, Path(perfil), f"http://127.0.0.1:{srv.server_port}/"), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, env=entorno(navegador), **({} if WINDOWS else {"start_new_session": True}))
        hasta = time.monotonic() + segundos
        try:
            while not llego.wait(0.5) and p.poll() is None and time.monotonic() < hasta:
                pass
            return llego.is_set()
        finally:
            if p.poll() is None or not WINDOWS:
                matar(p.pid)
            p.wait()
            srv.shutdown()


class Turno:
    """Una vuelta. El código va en la dirección de la página y se cambia UNA vez por la clave y los datos del negocio: así ni la
    clave ni esos datos pasan por la línea de comandos, que otros programas pueden leer."""

    def __init__(self, clave: str):
        self.codigo, self.clave = secrets.token_urlsafe(24), clave
        self.entregado, self.terminado = False, asyncio.Event()
        self.hechos, self.total, self.fallos = 0, 0, []
        self.senal = time.monotonic()


class Dibujante:
    """estado: "alDia" · "pendiente" (hay algo por rehacer y le falta un rato) · "dibujando" · "esperando" (memoria, calor, fotos) ·
    "reintentando" · "fallido" (falla siempre: lo hace la app abierta y se avisa) · "sinDatos" · "apagado" (le quitaron la clave)."""

    def __init__(self, navegador: Path, base: Path, direccion: str):
        self.direccion = direccion
        self.navegador, self.perfil, self.guardada, self.registro = navegador, base / "navegador-perfil", base / "navegador-clave.json", base / "navegador.log"
        self.estado, self.texto = "pendiente", "Se revisa al encender"
        self.turno: Turno | None = None
        self.fallos, self.proximo, self.motivo = 0, 0.0, ""

    # ── La clave: la crea este servidor la primera vez y la guarda solo para él (permisos 600, fuera de la base y de las copias) ──
    def clave(self, alm: Any, de_nuevo: bool = False) -> str | None:
        """La clave vigente de «PC catálogo», o None si el administrador se la quitó: no se crea otra sola, porque quitarla es
        cómo se apaga. `de_nuevo`: el administrador lo vuelve a encender."""
        try:
            d = json.loads(self.guardada.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            d = None
        if d and alm.vendedor_por_clave(d.get("clave") or ""):
            return d["clave"]
        if d and not de_nuevo and any(v["id"] == d.get("id") for v in alm.vendedores()):
            return None  # existe y está revocada
        for v in alm.vendedores():  # una activa de la que no quedó la clave (se perdió el archivo): no sirve, se cambia por otra
            if v["nombre"].casefold() == NOMBRE.casefold() and not v["revocado"]:
                alm.revocar_vendedor(v["id"])
        v, clave = alm.crear_vendedor(NOMBRE)
        guardar_entero(self.guardada, json.dumps({"id": v["id"], "clave": clave}).encode())
        if not WINDOWS:
            self.guardada.chmod(0o600)
        return clave

    def es_suya(self, ident: str) -> bool:
        try:
            return json.loads(self.guardada.read_text(encoding="utf-8")).get("id") == ident
        except (OSError, ValueError):
            return False

    # ── Lo que pide la página ──
    def entregar(self, codigo: str) -> Turno | None:
        t = self.turno
        if not t or t.entregado or not codigo or not hmac.compare_digest(codigo.encode(), t.codigo.encode()):
            return None
        t.entregado, t.senal = True, time.monotonic()
        return t

    def avance(self, codigo: str, hechos: int, total: int, fallos: list[str], fin: bool) -> bool:
        t = self.turno
        if not t or not t.entregado or not hmac.compare_digest(codigo.encode(), t.codigo.encode()):
            return False
        t.hechos, t.total, t.fallos, t.senal = hechos, total, fallos, time.monotonic()
        if fin:
            t.terminado.set()
        return True

    def soltar(self, motivo: str) -> None:
        """Termina ya la vuelta en curso, si hay una."""
        if self.turno:
            self.turno.fallos = [motivo]
            self.turno.terminado.set()

    # ── Una vuelta ──
    async def dibujar(self, clave: str, memoria: Callable[[], int | None]) -> Turno:
        """Abre la página, espera a que diga que terminó y cierra el navegador pase lo que pase."""
        t = self.turno = Turno(clave)
        self.perfil.mkdir(parents=True, exist_ok=True)
        extra: dict[str, Any] = {"creationflags": 0x40} if WINDOWS else {"start_new_session": True}  # 0x40: prioridad mínima de Windows
        with open(self.registro, "wb") as salida:
            p = await asyncio.create_subprocess_exec(*orden(self.navegador, self.perfil, f"{self.direccion}#turno={t.codigo}"), stdin=asyncio.subprocess.DEVNULL,
                                                     stdout=asyncio.subprocess.DEVNULL, stderr=salida, env=entorno(self.navegador), **extra)
        inicio = time.monotonic()
        try:
            while not t.terminado.is_set():
                try:
                    await asyncio.wait_for(t.terminado.wait(), min(2.0, REVISAR_S))
                    break
                except TimeoutError:
                    pass
                ahora, libre = time.monotonic(), memoria()
                if p.returncode is not None:
                    raise NoSePudo(f"el navegador se cerró solo (código {p.returncode})")
                if libre is not None and libre < MEMORIA_CORTE:
                    raise NoSePudo("el teléfono se quedaba sin memoria y se cortó")
                if not t.entregado and ahora - inicio > ARRANQUE_S:
                    raise NoSePudo("la página no llegó a abrirse")
                if ahora - t.senal > SIN_AVANCE_S:
                    raise NoSePudo(f"dejó de avanzar ({t.hechos} de {t.total})")
                if ahora - inicio > TOPE_S:
                    raise NoSePudo(f"tardó más de {TOPE_S // 60} minutos ({t.hechos} de {t.total})")
        finally:
            self.turno = None
            await self._cerrar(p)
        if t.fallos:
            raise NoSePudo("; ".join(dict.fromkeys(t.fallos))[:200])
        return t

    async def _cerrar(self, p: asyncio.subprocess.Process) -> None:
        for senal in ("SIGTERM", "SIGKILL"):
            if WINDOWS and p.returncode is not None:
                return  # ya terminó: su número puede ser de otro programa
            if not await asyncio.to_thread(matar, p.pid, senal):
                return
            try:
                await asyncio.wait_for(p.wait(), 5)
            except TimeoutError:
                continue

    def barrer(self) -> int:
        """Al encender: si el servidor anterior murió de golpe, su navegador quedó abierto ocupando memoria. Se cierra (solo los
        que usan ESTE perfil). Devuelve cuántos."""
        marca, n = f"--user-data-dir={self.perfil}".encode(), 0
        for c in Path("/proc").glob("[0-9]*/cmdline") if not WINDOWS else ():
            try:
                if marca in c.read_bytes().split(b"\0"):
                    os.kill(int(c.parent.name), signal.SIGKILL)
                    n += 1
            except (OSError, ValueError):
                pass
        return n

    # ── Cómo va (para la app, /salud y el registro) ──
    def pasa(self, estado: str, texto: str) -> bool:
        cambio = (estado, texto) != (self.estado, self.texto)
        self.estado, self.texto = estado, texto
        return cambio

    def fallo(self, motivo: str) -> None:
        self.fallos += 1
        self.motivo, self.proximo = motivo, time.monotonic() + ESPERAS_S[min(self.fallos, len(ESPERAS_S)) - 1]

    def bien(self) -> None:
        self.fallos, self.proximo, self.motivo = 0, 0.0, ""

    @property
    def solo(self) -> bool:
        """¿Se encarga este servidor? Si no, los arma la app abierta. Uno solo a la vez: si no, se los cambiarían sin parar."""
        return self.estado not in ("fallido", "sinDatos", "apagado") and self.fallos < FALLIDO_TRAS

    def resumen(self) -> dict[str, Any]:
        t = self.turno
        return {"estado": self.estado, "texto": self.texto, "solo": self.solo, **({"hechos": t.hechos, "total": t.total} if t else {})}


if __name__ == "__main__":  # python dibujante.py probar RUTA (lo usa el comando «autopublicador dibujante»)
    if len(sys.argv) != 3 or sys.argv[1] != "probar":
        sys.exit("uso: dibujante.py probar RUTA_DEL_NAVEGADOR")
    sys.exit(0 if Path(sys.argv[2]).is_file() and probar(Path(sys.argv[2])) else 1)
