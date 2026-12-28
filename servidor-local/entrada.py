"""Recepción automática de fotos desde una carpeta compartida (v0.35).

Quien toma las fotos (otro teléfono, una cámara, la PC) las deja en una carpeta compartida con el servidor —por ejemplo
con Syncthing, que la copia sola, cifrada y de punta a punta, desde cualquier lugar con internet— y el servidor las ve
llegar y las pone en el catálogo, sin que nadie toque nada:

    entrada/                         (AP_ENTRADA; en el teléfono ~/autopublicador/entrada)
      PBA1234/                       una carpeta por vehículo, con la PLACA en el nombre («PBA-1234 Corolla» también vale)
        IMG_0001.jpg …               las fotos tal como salen de la cámara

Aquí solo vive lo que no depende del servidor: qué archivos están listos (copiados del todo), de qué placa son y el
registro de lo que ya se recibió (tabla «recepciones»), para no recibir dos veces lo mismo aunque el servidor se reinicie.

Desde v0.44 la carpeta puede no llevar la placa (pedido del dueño: «Toyota Corolla 8500»): el servidor la lee en las fotos
(placas_foto.py) y, cuando la misma placa sale en 2 fotos o más (o en una sola, de cerca y muy clara), anota la carpeta como de ese vehículo (tabla «carpetas»)
y deja entrar las fotos que esperaban. Las lecturas se guardan (tabla «lecturas_placa») para no leer dos veces la misma
foto. El precio también puede ir en el nombre; si no va, el vehículo entra igual con el precio pendiente.
Lo que hace con cada foto (agregarla al vehículo, crearlo si no existe, analizarla) está en servidor.py: recibir_archivo().

Nada de la carpeta compartida se modifica ni se borra: los originales quedan ahí (y en el equipo que los tomó).
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from comun import ahora_iso, placa_canonica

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
    "buscando": "Buscando la placa en las fotos (que se lea en 2 o más, o en una de cerca y muy clara)",
    "formato": "Formato no admitido (usa JPEG: en la cámara, «Más compatible»)",
    "no-valida": "No es una foto válida o es demasiado grande",
    "lleno": "El vehículo ya tiene el máximo de fotos",
    "quitado": "El vehículo se quitó del catálogo (está en «Quitados»): no se vuelve a crear",
    "error": "No se pudo recibir (se reintenta)",
}
PROBLEMAS = {"sin-placa", "buscando", "formato", "no-valida", "lleno", "quitado", "error"}


def crear(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE IF NOT EXISTS recepciones (ruta TEXT PRIMARY KEY, tamano INTEGER NOT NULL, mtime REAL NOT NULL, sha256 TEXT,
                                                         placa TEXT, estado TEXT NOT NULL, foto TEXT, detalle TEXT, momento TEXT NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS recepciones_placa_sha ON recepciones (placa, sha256)")
    # De qué vehículo es cada carpeta sin placa en el nombre, una vez leída en sus fotos (no se vuelve a decidir)
    db.execute("CREATE TABLE IF NOT EXISTS carpetas (carpeta TEXT PRIMARY KEY, placa TEXT NOT NULL, detalle TEXT, momento TEXT NOT NULL)")
    # Lo que se leyó en cada foto (JSON de placas_foto.Lector.leer), con la versión del lector que lo leyó
    db.execute("""CREATE TABLE IF NOT EXISTS lecturas_placa (ruta TEXT PRIMARY KEY, tamano INTEGER NOT NULL, mtime REAL NOT NULL,
                                                             version INTEGER NOT NULL, lecturas TEXT NOT NULL, momento TEXT NOT NULL)""")


_PLACA_EN_NOMBRE = re.compile(r"(?<![A-Z0-9])[A-Z]{2,3}([\s._-]?)\d{3,4}[A-Z]?(?![A-Z0-9])")


def placa_de_nombre(nombre: str, valida: Callable[[str], bool]) -> tuple[str | None, bool]:
    """(placa, segura). Segura si va junta o con guion/punto («PBA1234», «pba-1234 corolla»); con un espacio («Corolla
    PBA 1234») puede ser otra cosa: «Kia Rio 5800» tiene la forma de la placa RIO5800 y es un modelo con su precio."""
    for m in _PLACA_EN_NOMBRE.finditer(nombre.upper()):
        p = re.sub(r"[^A-Z0-9]", "", m.group())
        if valida(p):
            return p, not m.group(1).isspace()
    return None, False


def placa_de_carpeta(nombre: str, valida: Callable[[str], bool]) -> str | None:
    """«PBA1234», «pba-1234 corolla rojo», «Corolla PBA 1234» → «PBA1234». None si no hay una placa válida."""
    return placa_de_nombre(nombre, valida)[0]


_ANIOS = range(1980, 2036)



def precio_de_carpeta(nombre: str, maximo: int, placa: str | None = None) -> int | None:
    """El precio escrito en el nombre de la carpeta, si lo hay y no es ambiguo: «Toyota Corolla 8500», «Kia Rio $5.800»,
    «Aveo 2012 4500 usd» (el año no es el precio). Sin la placa (sus números no son precio). None si no hay o si hay dos
    números que podrían serlo: no se adivina, el vehículo entra con el precio pendiente. «placa» es la del vehículo ya
    decidido: sus números se quitan aunque vayan separados («Corolla PBA 1234 7500» → 7500)."""
    def sin_placa(m: re.Match) -> str:  # la junta («PBA-1234») o la del vehículo; «Rio 5800» se deja: ahí 5800 es el precio
        return " " if not m.group(1).isspace() or placa_canonica(re.sub(r"[^A-Z0-9]", "", m.group())) == placa_canonica(placa or "") else m.group()
    texto = _PLACA_EN_NOMBRE.sub(sin_placa, nombre.upper())
    candidatos = []
    for m in re.finditer(r"(\$\s*)?(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d{3,6})(?![\d.,]*\d)(\s*(?:USD|D[OÓ]LARES))?", texto):
        valor = int(re.sub(r"[.,]", "", m.group(2)))
        con_moneda = bool(m.group(1) or m.group(3))
        if not con_moneda and (valor in _ANIOS or valor < 300):
            continue  # un año («Aveo 2012») o un número corto («Rio 5 puertas») no es un precio
        if 0 < valor <= maximo:
            candidatos.append((con_moneda, valor))
    con_moneda = [v for c, v in candidatos if c]
    elegidos = con_moneda or [v for _c, v in candidatos]
    return elegidos[0] if len(set(elegidos)) == 1 else None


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


def placa_leida(db: sqlite3.Connection, carpeta: str) -> str | None:
    """La placa que se leyó en las fotos de esa carpeta (ya decidida), o None."""
    f = db.execute("SELECT placa FROM carpetas WHERE carpeta=?", (carpeta,)).fetchone()
    return f[0] if f else None


def anotar_carpeta(db: sqlite3.Connection, carpeta: str, placa: str, detalle: str) -> None:
    """La carpeta ya es de ese vehículo. Las fotos que esperaban la placa se vuelven a entregar en la próxima revisión."""
    db.execute("INSERT OR REPLACE INTO carpetas VALUES (?, ?, ?, ?)", (carpeta, placa, detalle[:300], ahora_iso()))
    db.execute("DELETE FROM recepciones WHERE estado='buscando' AND ruta LIKE ? ESCAPE '\\'", (_en_carpeta(carpeta),))
    db.commit()


def reevaluar_en_espera(db: sqlite3.Connection, base: Path, version: int, decidir: Callable[[dict], tuple[str | None, str]]) -> list[str]:
    """Al arrancar: las carpetas que esperaban la placa se vuelven a decidir, porque la regla pudo mejorar con la versión nueva.
    Con lo ya leído no se lee nada otra vez, y al decidirse aquí sus fotos entran juntas y en orden (la portada, primera).
    Si falta leer alguna (lector de otra versión), vuelven a entrar todas. Devuelve las carpetas decididas."""
    decididas = []
    for carpeta in sorted({r.split("/")[0] for (r,) in db.execute("SELECT ruta FROM recepciones WHERE estado='buscando'") if "/" in r}):
        en_disco = fotos_en_disco(base, carpeta)
        leidas = {r: v for r, v in lecturas_de_carpeta(db, carpeta, version).items() if r in en_disco}
        if en_disco - set(leidas):
            db.execute("DELETE FROM recepciones WHERE estado='buscando' AND ruta LIKE ? ESCAPE '\\'", (_en_carpeta(carpeta),))
            db.commit()
            continue
        placa, por_que = decidir(leidas) if leidas else (None, "")
        if placa:
            anotar_carpeta(db, carpeta, placa, por_que)
            decididas.append(carpeta)
    return decididas


def _en_carpeta(carpeta: str) -> str:
    return re.sub(r"([%_\\])", r"\\\1", carpeta) + "/%"


def lectura_guardada(db: sqlite3.Connection, a: Archivo, version: int) -> list[dict] | None:
    f = db.execute("SELECT lecturas FROM lecturas_placa WHERE ruta=? AND tamano=? AND mtime=? AND version=?",
                   (a.relativa, a.tamano, a.mtime, version)).fetchone()
    return json.loads(f[0]) if f else None


def guardar_lectura(db: sqlite3.Connection, a: Archivo, version: int, lecturas: list[dict]) -> None:
    db.execute("INSERT OR REPLACE INTO lecturas_placa VALUES (?, ?, ?, ?, ?, ?)",
               (a.relativa, a.tamano, a.mtime, version, json.dumps(lecturas), ahora_iso()))
    db.commit()


def lecturas_de_carpeta(db: sqlite3.Connection, carpeta: str, version: int) -> dict[str, list[dict]]:
    """{ruta: lecturas} de las fotos de esa carpeta ya leídas (por esta versión del lector)."""
    return {r: json.loads(t) for r, t in db.execute("SELECT ruta, lecturas FROM lecturas_placa WHERE ruta LIKE ? ESCAPE '\\' AND version=?",
                                                     (_en_carpeta(carpeta), version))}


def fotos_en_disco(base: Path, carpeta: str) -> set[str]:
    """Las fotos que hay ahora en esa carpeta (rutas relativas, como en el registro), también las que se están copiando:
    la placa se decide recién cuando todas se leyeron, no con las dos primeras (las de otro carro pueden venir después)."""
    raiz = base / carpeta
    salida = set()
    for ruta in raiz.rglob("*") if raiz.is_dir() else ():
        partes = ruta.relative_to(base).parts
        if ruta.is_file() and ruta.suffix.lower() in EXTENSIONES and not any(TEMPORAL.search(x) or x in (".stfolder", ".stversions") for x in partes):
            salida.add("/".join(partes))
    return salida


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
