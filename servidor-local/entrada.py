"""Recepción automática de fotos desde una carpeta compartida (v0.35).

Quien toma las fotos (otro teléfono, una cámara, la PC) las deja en una carpeta compartida con el servidor —por ejemplo
con Syncthing, que la copia sola, cifrada y de punta a punta, desde cualquier lugar con internet— y el servidor las ve
llegar y las pone en el catálogo, sin que nadie toque nada:

    entrada/                         (AP_ENTRADA; en el teléfono ~/autopublicador/entrada)
      PBA1234/                       una carpeta por vehículo, con la PLACA en el nombre («PBA-1234 Corolla» también vale)
        IMG_0001.jpg …               las fotos tal como salen de la cámara

Aquí solo vive lo que no depende del servidor: qué archivos están listos (copiados del todo), de qué placa son y el
registro de lo que ya se recibió (tabla «recepciones»), para no recibir dos veces lo mismo aunque el servidor se reinicie.
Lo que hace con cada foto (agregarla al vehículo, crearlo si no existe, analizarla) está en servidor.py: recibir_archivo().

Nada de la carpeta compartida se modifica ni se borra: los originales quedan ahí (y en el equipo que los tomó).
"""
from __future__ import annotations

import os
import re
import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from comun import ahora_iso

EXTENSIONES = {".jpg", ".jpeg", ".png", ".webp"}
NO_ADMITIDAS = {".heic", ".heif", ".dng", ".raw", ".cr2", ".nef", ".arw", ".avif"}  # se anotan una vez con el motivo
# Archivos a medio copiar o de control de los programas de sincronización (Syncthing, navegadores, copias de Windows)
TEMPORAL = re.compile(r"(^[.~])|(\.syncthing\.)|(~syncthing~)|(\.(tmp|part|partial|parcial|crdownload|download|filepart)$)", re.I)
ESPERA_S = 10  # un archivo está listo cuando lleva 10 s sin cambiar de tamaño ni de fecha (visto en dos revisiones)
CADA_S = 15  # cada cuánto se revisa la carpeta

ESTADOS = {
    "recibida": "Agregada al vehículo",
    "repetida": "Ya estaba en el vehículo (no se duplica)",
    "sin-placa": "La carpeta no tiene una placa válida en el nombre",
    "formato": "Formato no admitido (usa JPEG: en la cámara, «Más compatible»)",
    "no-valida": "No es una foto válida o es demasiado grande",
    "lleno": "El vehículo ya tiene el máximo de fotos",
    "quitado": "El vehículo se quitó del catálogo (está en «Quitados»): no se vuelve a crear",
    "error": "No se pudo recibir (se reintenta)",
}
PROBLEMAS = {"sin-placa", "formato", "no-valida", "lleno", "quitado", "error"}


def crear(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE IF NOT EXISTS recepciones (ruta TEXT PRIMARY KEY, tamano INTEGER NOT NULL, mtime REAL NOT NULL, sha256 TEXT,
                                                         placa TEXT, estado TEXT NOT NULL, foto TEXT, detalle TEXT, momento TEXT NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS recepciones_placa_sha ON recepciones (placa, sha256)")


def placa_de_carpeta(nombre: str, valida: Callable[[str], bool]) -> str | None:
    """«PBA1234», «pba-1234 corolla rojo», «Corolla PBA 1234» → «PBA1234». None si no hay una placa válida."""
    for m in re.finditer(r"(?<![A-Z0-9])[A-Z]{2,3}[\s._-]?\d{3,4}[A-Z]?(?![A-Z0-9])", nombre.upper()):
        p = re.sub(r"[^A-Z0-9]", "", m.group())
        if valida(p):
            return p
    return None


@dataclass
class Archivo:
    ruta: Path
    relativa: str  # «PBA1234/IMG_0001.jpg» (con «/» también en Windows: es la clave del registro)
    tamano: int
    mtime: float

    @property
    def carpeta(self) -> str | None:
        partes = self.relativa.split("/")
        return partes[0] if len(partes) > 1 else None

    @property
    def extension(self) -> str:
        return self.ruta.suffix.lower()


class Vigilante:
    """Recorre la carpeta y entrega los archivos nuevos que ya terminaron de copiarse. Recuerda en memoria lo visto en la
    revisión anterior (tamaño y fecha) para saber si un archivo sigue creciendo; lo ya recibido lo sabe la base."""

    def __init__(self, carpeta: Path):
        self.carpeta = carpeta
        self._visto: dict[str, tuple[int, float]] = {}
        self.ultima_revision: str | None = None
        self.ultimo_error: str | None = None

    def activa(self) -> bool:
        return self.carpeta.is_dir()

    def listos(self, db: sqlite3.Connection, ahora: float | None = None) -> list[Archivo]:
        ahora = time.time() if ahora is None else ahora
        conocidos = {r: (t, m) for r, t, m in db.execute("SELECT ruta, tamano, mtime FROM recepciones WHERE estado <> 'error'")}
        vistos, listos = {}, []
        for raiz, carpetas, archivos in os.walk(self.carpeta):
            carpetas[:] = [c for c in carpetas if not TEMPORAL.search(c) and c not in (".stfolder", ".stversions")]
            for nombre in archivos:
                if TEMPORAL.search(nombre):
                    continue
                ruta = Path(raiz) / nombre
                ext = ruta.suffix.lower()
                if ext not in EXTENSIONES and ext not in NO_ADMITIDAS:
                    continue
                try:
                    st = ruta.stat()
                except OSError:
                    continue  # se borró o se movió mientras se revisaba
                rel = ruta.relative_to(self.carpeta).as_posix()
                firma = (st.st_size, round(st.st_mtime, 3))
                vistos[rel] = firma
                if conocidos.get(rel) == firma:
                    continue  # ya recibido (o anotado) tal como está ahora
                if self._visto.get(rel) == firma and ahora - st.st_mtime >= ESPERA_S and st.st_size > 0:
                    listos.append(Archivo(ruta, rel, st.st_size, firma[1]))
        self._visto = vistos
        self.ultima_revision = ahora_iso()
        return sorted(listos, key=lambda a: (a.carpeta or "", a.mtime, a.relativa))  # en el orden en que se tomaron


def anotar(db: sqlite3.Connection, a: Archivo, estado: str, placa: str | None = None, sha: str | None = None,
           foto: str | None = None, detalle: str | None = None) -> None:
    db.execute("INSERT OR REPLACE INTO recepciones VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
               (a.relativa, a.tamano, a.mtime, sha, placa, estado, foto, (detalle or "")[:300] or None, ahora_iso()))
    db.commit()


def ya_recibida(db: sqlite3.Connection, placa: str, sha: str) -> str | None:
    """¿Esta misma foto (byte a byte, antes de quitarle la ubicación) ya entró para este vehículo? Devuelve su id."""
    f = db.execute("SELECT foto FROM recepciones WHERE placa=? AND sha256=? AND estado IN ('recibida', 'repetida') AND foto IS NOT NULL",
                   (placa, sha)).fetchone()
    return f[0] if f else None


def resumen(db: sqlite3.Connection, vigilante: Vigilante | None) -> dict:
    """Para la app: si la recepción está activa, cuántas fotos entraron y qué necesita atención (con el motivo)."""
    cuentas = dict(db.execute("SELECT estado, COUNT(*) FROM recepciones GROUP BY estado").fetchall())
    problemas = [{"ruta": r, "placa": p, "estado": e, "motivo": ESTADOS.get(e, e), "detalle": d, "momento": m}
                 for r, p, e, d, m in db.execute(
                     f"SELECT ruta, placa, estado, detalle, momento FROM recepciones WHERE estado IN ({','.join('?' * len(PROBLEMAS))}) "
                     "ORDER BY momento DESC LIMIT 50", tuple(PROBLEMAS))]
    ultima = db.execute("SELECT momento, placa FROM recepciones WHERE estado='recibida' ORDER BY momento DESC LIMIT 1").fetchone()
    return {"activa": bool(vigilante and vigilante.activa()), "ultimaRevision": vigilante.ultima_revision if vigilante else None,
            "ultimoError": vigilante.ultimo_error if vigilante else None, "cuentas": cuentas, "problemas": problemas,
            "ultimaRecibida": {"momento": ultima[0], "placa": ultima[1]} if ultima else None}
