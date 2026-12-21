"""Lo que comparten servidor.py, admin.py, respaldos.py, procesado.py y cache_fotos.py (antes cada uno tenía su copia).

Solo biblioteca estándar: respaldos.py lo importa sin cargar el servidor entero. aiohttp se importa dentro de json_r,
que solo usan el servidor y el panel.
"""
from __future__ import annotations

import hashlib
import ipaddress
import json
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Tailscale usa 100.64.0.0/10 y fd7a:115c:a1e0::/48 (cifrado de punta a punta con WireGuard).
REDES_TAILSCALE = [ipaddress.ip_network(n) for n in ("100.64.0.0/10", "fd7a:115c:a1e0::/48")]
REDES_LOCALES = [ipaddress.ip_network(n) for n in ("127.0.0.0/8", "::1/128", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fe80::/10", "fc00::/7")]


def ahora_iso() -> str:
    """Momento UTC con milésimas («2026-12-03T16:30:00.000Z»): ordena los cambios entre teléfonos y la bitácora.
    (El panel usa a propósito otro formato: hora local con segundos, para la auditoría de administración.)"""
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def ip_permitida(ip: str | None, solo_tailscale: bool) -> bool:
    """Loopback y Tailscale siempre; la red local (Wi-Fi de casa, sin cifrar) solo si no se pidió «solo Tailscale»."""
    try:
        d = ipaddress.ip_address((ip or "").split("%")[0])
    except ValueError:
        return False
    if getattr(d, "ipv4_mapped", None):
        d = d.ipv4_mapped
    if d.is_loopback or any(d in n for n in REDES_TAILSCALE):
        return True
    return not solo_tailscale and any(d in n for n in REDES_LOCALES)


def placa_canonica(p: str) -> str:
    """Placas antiguas de 3 letras y 3 números se escriben también con 0 (ABC123 = ABC0123 en el SRI). La usan el
    servidor (posibles duplicados), la carpeta compartida (precio en el nombre) y el lector de placas."""
    return p[:3] + "0" + p[3:] if re.fullmatch(r"[A-Z]{3}\d{3}", p) else p


def resumen_vehiculo(u: dict) -> str:
    """«CHEVROLET AVEO 2012» con los datos oficiales del SRI o, si no los hay, los de la ATM."""
    base = ((u.get("consulta") or {}).get("sri") or {}).get("base") or {}
    atm = (u.get("consulta") or {}).get("atm") or {}
    partes = (base.get("descripcionMarca") or atm.get("marca") or "", base.get("descripcionModelo") or atm.get("modelo") or "",
              base.get("anioAuto") or atm.get("anio") or "")
    return " ".join(str(x) for x in partes if x).strip() or "sin datos oficiales"


def sha256_archivo(ruta: Path) -> str:
    """Suma del contenido de un archivo, leído por partes (un modelo pesa 200 MB: no cabe entero en la memoria del teléfono)."""
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        while bloque := f.read(1 << 20):
            h.update(bloque)
    return h.hexdigest()


def guardar_entero(destino: Path, datos: bytes) -> None:
    """El archivo queda completo o no queda: se escribe aparte, se baja al disco y recién ahí toma su nombre. Las imágenes se
    componen ANTES en memoria: Pillow escribiendo directo a un archivo no avisa si el disco acepta solo una parte (medido en el
    S7: 61 440 de 289 082 bytes, sin ningún error)."""
    destino.parent.mkdir(parents=True, exist_ok=True)
    parcial = destino.with_name(f"{destino.name}.{uuid.uuid4().hex[:8]}.parcial")  # uno por escritura: dos a la vez no se pisan
    try:
        with parcial.open("wb") as f:
            f.write(datos)
            f.flush()
            os.fsync(f.fileno())  # un apagón no puede dejar el nombre final con el contenido a medias
        os.replace(parcial, destino)
    finally:
        parcial.unlink(missing_ok=True)  # disco lleno u otro fallo: no queda basura (si salió bien, ya no existe)


def memoria_equipo() -> dict | None:
    """Memoria total y la que Linux/Android puede dar ahora sin cerrar procesos, en bytes (None donde no se sabe, p. ej. Windows)."""
    try:
        info = dict(re.findall(r"^(\w+):\s+(\d+)", Path("/proc/meminfo").read_text(), re.M))
    except OSError:
        return None
    if "MemTotal" not in info:
        return None
    return {"total": int(info["MemTotal"]) * 1024, "disponible": int(info.get("MemAvailable", info.get("MemFree", 0))) * 1024}


def json_r(cuerpo: Any, estado: int = 200, **cabeceras):
    """Respuesta JSON con tildes legibles (no \\u00f1)."""
    from aiohttp import web
    return web.json_response(cuerpo, status=estado, headers=cabeceras, dumps=lambda o: json.dumps(o, ensure_ascii=False))
