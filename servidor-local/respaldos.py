"""Puntos de restauración del servidor: respaldos incrementales con deduplicación por contenido (SHA-256).

Cada punto es un MANIFIESTO con todos los archivos de ese momento (la base de datos copiada en caliente, las fotos, la clave
de la app y los ajustes), pero cada archivo se guarda UNA sola vez por su contenido en «objetos/»: un punto nuevo solo ocupa
lo que cambió. Por eso caben muchos (3 al día) sin llenar el teléfono, y cualquiera de ellos se restaura completo.

  <respaldos>/incremental/objetos/ab/<sha256>[.gz]   contenido (la base y los textos comprimidos; las fotos JPEG tal cual)
  <respaldos>/incremental/puntos/<id>.json            manifiesto: archivos, tamaños, resumen y suma de control
  <respaldos>/incremental/indice.json                 caché (tamaño, fecha) → sha256 de las fotos, para no releerlas

Reglas: un manifiesto se escribe solo cuando todos sus objetos ya están guardados (si se corta la luz, no queda un punto
roto); nunca se borra un objeto que use algún punto; antes de restaurar se crea un punto de lo actual.

La clave del negocio es un secreto vigente, no un dato a restaurar: «extraer --sin-clave» la deja fuera y la restauración
completa conserva la actual (los teléfonos siguen conectados). «ensayo» prueba de verdad que un punto se restaura, sin
tocar producción: lo arma en una carpeta temporal, enciende ahí un servidor aparte y comprueba vehículos y fotos.

Uso: python respaldos.py crear [--motivo M] [--podar] | lista | verificar ID | contenido ID | extraer ID CARPETA [--sin-clave] |
     restaurar-vehiculo ID PLACA | ensayo [ID] | copia-visible [CARPETA] | podar | metricas        (--json: salida para programas)
Variables: AP_DATOS, AP_BASE, AP_RESPALDOS, AP_PUERTO, AP_RET_DIAS (7), AP_RET_SEMANAS (4), AP_RET_MESES (6)
"""
from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tarfile
from zlib import error as zlib_error
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
VERSION_MANIFIESTO = 1
ID_PUNTO = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{6}(-\d{1,3})?$")
MOTIVO = re.compile(r"^[A-Za-z0-9-]{1,60}$")
PLACA = re.compile(r"^[A-Z0-9]{4,10}$")
# Lo único que puede traer un manifiesto (defensa ante un manifiesto alterado: nada fuera de la carpeta de destino)
RUTA_VALIDA = re.compile(r"^(autopublicador\.db|clave\.txt|config/ajustes\.conf|config/usuarios\.json|fotos/[A-Z0-9]{4,10}/[A-Za-z0-9_-]{1,64}\.jpg)$")
DISPOSITIVO = "restauracion-de-respaldo"  # así queda anotado en el historial de cambios del servidor
BLOQUE = 1 << 20


class ErrorRespaldo(Exception):
    """Error con un mensaje para la persona (en español, sin detalles internos)."""


class Rutas:
    def __init__(self, datos: str | Path | None = None, base: str | Path | None = None, respaldos: str | Path | None = None):
        self.datos = Path(datos or os.environ.get("AP_DATOS") or RAIZ / "datos")
        self.base = Path(base or os.environ.get("AP_BASE") or self.datos.parent)
        self.raiz = Path(respaldos or os.environ.get("AP_RESPALDOS") or self.base / "respaldos") / "incremental"
        self.objetos = self.raiz / "objetos"
        self.puntos = self.raiz / "puntos"
        self.indice = self.raiz / "indice.json"
        self.cerrojo = self.raiz / ".en-curso"

    def preparar(self) -> None:
        for d in (self.raiz, self.objetos, self.puntos):
            d.mkdir(parents=True, exist_ok=True)
            try:
                os.chmod(d, 0o700)  # solo el usuario de Termux (en Windows no aplica)
            except OSError:
                pass

    def objeto(self, sha: str, gz: bool) -> Path:
        return self.objetos / sha[:2] / (sha + (".gz" if gz else ""))


class Cerrojo:
    """Un solo respaldo o restauración a la vez (el vigilante y una orden manual podrían coincidir)."""

    def __init__(self, ruta: Path):
        self.ruta, self.fd = ruta, None

    def __enter__(self):
        for _ in range(2):
            try:
                self.fd = os.open(self.ruta, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
                os.write(self.fd, str(os.getpid()).encode())
                return self
            except FileExistsError:
                try:
                    viejo = time.time() - self.ruta.stat().st_mtime > 3600  # quedó de un corte: se libera
                except FileNotFoundError:
                    continue
                if not viejo:
                    raise ErrorRespaldo("Ya hay un respaldo en curso; intenta en un momento.")
                self.ruta.unlink(missing_ok=True)
        raise ErrorRespaldo("No se pudo iniciar el respaldo.")

    def __exit__(self, *_):
        if self.fd is not None:
            os.close(self.fd)
        self.ruta.unlink(missing_ok=True)


# ───────────────────────── utilidades ─────────────────────────
def sha256_archivo(ruta: Path) -> str:
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        while b := f.read(BLOQUE):
            h.update(b)
    return h.hexdigest()


def escribir_atomico(destino: Path, datos: bytes) -> None:
    parcial = destino.with_name(destino.name + ".parcial")
    with open(parcial, "wb") as f:
        f.write(datos)
        f.flush()
        os.fsync(f.fileno())
    os.replace(parcial, destino)


def suma_control(m: dict) -> str:
    sin = {k: v for k, v in m.items() if k != "control"}
    return hashlib.sha256(json.dumps(sin, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def leer_json(ruta: Path, defecto):
    try:
        return json.loads(ruta.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return defecto


def guardar_objeto(r: Rutas, origen: Path, sha: str, gz: bool) -> int:
    """Guarda el contenido si aún no está (deduplicación). Devuelve los bytes nuevos ocupados (0 si ya estaba)."""
    destino = r.objeto(sha, gz)
    if destino.exists():
        return 0
    destino.parent.mkdir(parents=True, exist_ok=True)
    parcial = destino.with_name(destino.name + ".parcial")
    with open(origen, "rb") as a, open(parcial, "wb") as b:
        if gz:
            with gzip.GzipFile(fileobj=b, mode="wb", compresslevel=6, mtime=0) as z:
                shutil.copyfileobj(a, z, BLOQUE)
        else:
            shutil.copyfileobj(a, b, BLOQUE)
        b.flush()
        os.fsync(b.fileno())
    os.replace(parcial, destino)
    return destino.stat().st_size


def abrir_objeto(r: Rutas, a: dict):
    ruta = r.objeto(a["sha256"], bool(a.get("gz")))
    return gzip.open(ruta, "rb") if a.get("gz") else open(ruta, "rb")


def copiar_verificando(r: Rutas, a: dict, destino: Path) -> None:
    """Copia un objeto a su destino comprobando que el contenido sea exactamente el respaldado."""
    destino.parent.mkdir(parents=True, exist_ok=True)
    h = hashlib.sha256()
    parcial = destino.with_name(destino.name + ".parcial")
    with abrir_objeto(r, a) as f, open(parcial, "wb") as g:
        while b := f.read(BLOQUE):
            h.update(b)
            g.write(b)
    if h.hexdigest() != a["sha256"]:
        parcial.unlink(missing_ok=True)
        raise ErrorRespaldo(f"El respaldo de {a['ruta']} está dañado (no coincide su contenido).")
    os.replace(parcial, destino)


# ───────────────────────── crear ─────────────────────────
def nuevo_id(r: Rutas, ahora: datetime) -> str:
    base = ahora.strftime("%Y-%m-%d_%H%M%S")
    ident, n = base, 1
    while (r.puntos / f"{ident}.json").exists():
        n += 1
        ident = f"{base}-{n}"
    return ident


def crear(r: Rutas, motivo: str = "manual", ahora: datetime | None = None) -> dict:
    if not MOTIVO.match(motivo):
        raise ErrorRespaldo("Motivo no válido.")
    db = r.datos / "autopublicador.db"
    if not db.is_file():
        raise ErrorRespaldo("Aún no hay datos que respaldar.")
    r.preparar()
    with Cerrojo(r.cerrojo):
        return _crear(r, motivo, ahora or datetime.now())


def _crear(r: Rutas, motivo: str, ahora: datetime) -> dict:
    indice_previo = leer_json(r.indice, {})
    indice: dict[str, list] = {}
    archivos: list[dict] = []
    nuevos = objetos_nuevos = 0

    def agregar(ruta: str, origen: Path, gz: bool, cache: bool) -> None:
        nonlocal nuevos, objetos_nuevos
        st = origen.stat()
        previo = indice_previo.get(ruta) if cache else None
        sha = previo[2] if previo and previo[0] == st.st_size and previo[1] == st.st_mtime_ns else sha256_archivo(origen)
        if cache:
            indice[ruta] = [st.st_size, st.st_mtime_ns, sha]
        n = guardar_objeto(r, origen, sha, gz)
        if n:
            nuevos += n
            objetos_nuevos += 1
        archivos.append({"ruta": ruta, "sha256": sha, "bytes": st.st_size, **({"gz": True} if gz else {})})

    with tempfile.TemporaryDirectory(dir=r.raiz) as tmp:
        copia = Path(tmp) / "autopublicador.db"
        # Copia en caliente (API de respaldo de SQLite): consistente aunque el servidor esté escribiendo
        a, b = sqlite3.connect(r.datos / "autopublicador.db"), sqlite3.connect(copia)
        try:
            a.backup(b)
        finally:
            b.close()
            a.close()
        c = sqlite3.connect(copia)
        try:
            if c.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ErrorRespaldo("La base de datos está dañada: no se crea el punto (los anteriores siguen intactos).")
            unidades = c.execute("SELECT COUNT(*) FROM unidades").fetchone()[0]
            filas = c.execute("SELECT placa, id FROM fotos").fetchall()
        finally:
            c.close()
        agregar("autopublicador.db", copia, True, False)
    for ruta, origen in (("clave.txt", r.datos / "clave.txt"), ("config/ajustes.conf", r.base / "ajustes.conf"),
                         ("config/usuarios.json", r.base / "admin" / "usuarios.json")):
        if origen.is_file():
            agregar(ruta, origen, True, False)
    carpeta = r.datos / "fotos"
    # Todas las fotos del disco (también las que no tengan registro: se conserva todo lo que haya)
    for f in sorted(carpeta.glob("*/*.jpg")) if carpeta.is_dir() else []:
        ruta = f"fotos/{f.parent.name}/{f.name}"
        if f.is_file() and not f.is_symlink() and RUTA_VALIDA.match(ruta):
            agregar(ruta, f, False, True)
    en_manifiesto = {a["ruta"] for a in archivos}
    sin_archivo = [f"{p}/{i}" for p, i in filas if f"fotos/{p}/{i}.jpg" not in en_manifiesto]

    anterior = ultimo(r)
    contenido = sorted((a["ruta"], a["sha256"]) for a in archivos)
    m = {
        "version": VERSION_MANIFIESTO, "id": nuevo_id(r, ahora), "fecha": ahora.isoformat(timespec="seconds"), "motivo": motivo,
        "archivos": archivos,
        "resumen": {"unidades": unidades, "fotos": len(filas), "archivos": len(archivos), "bytes": sum(a["bytes"] for a in archivos),
                    "nuevos": nuevos, "objetosNuevos": objetos_nuevos, "fotosSinArchivo": len(sin_archivo),
                    "sinCambios": bool(anterior) and sorted((a["ruta"], a["sha256"]) for a in anterior["archivos"]) == contenido},
    }
    m["control"] = suma_control(m)
    escribir_atomico(r.puntos / f"{m['id']}.json", json.dumps(m, ensure_ascii=False, indent=1).encode("utf-8"))
    escribir_atomico(r.indice, json.dumps(indice).encode("utf-8"))
    return resumen(m)


# ───────────────────────── leer ─────────────────────────
def leer_punto(r: Rutas, ident: str) -> dict:
    if not ID_PUNTO.match(ident or ""):
        raise ErrorRespaldo("Punto de restauración no válido.")
    m = leer_json(r.puntos / f"{ident}.json", None)
    if not isinstance(m, dict) or m.get("id") != ident:
        raise ErrorRespaldo("Ese punto de restauración no existe.")
    if m.get("control") != suma_control(m):
        raise ErrorRespaldo("El manifiesto de ese punto está dañado: no se usa.")
    for a in m.get("archivos", []):
        if not RUTA_VALIDA.match(str(a.get("ruta", ""))) or not re.fullmatch(r"[0-9a-f]{64}", str(a.get("sha256", ""))):
            raise ErrorRespaldo("El manifiesto de ese punto trae datos no válidos: no se usa.")
    return m


def resumen(m: dict) -> dict:
    return {"id": m["id"], "fecha": m["fecha"], "motivo": m["motivo"], **m["resumen"]}


def manifiestos(r: Rutas) -> list[dict]:
    lista = []
    for f in sorted(r.puntos.glob("*.json"), reverse=True) if r.puntos.is_dir() else []:
        try:
            lista.append(leer_punto(r, f.stem))
        except ErrorRespaldo:
            continue  # un manifiesto dañado no impide ver los demás (verificar lo muestra)
    return lista


def ultimo(r: Rutas) -> dict | None:
    lista = manifiestos(r)
    return lista[0] if lista else None


def listar(r: Rutas) -> list[dict]:
    return [resumen(m) for m in manifiestos(r)]


def verificar(r: Rutas, ident: str) -> dict:
    """Relee cada objeto del punto y comprueba su sha256: así se sabe que se podrá restaurar."""
    m = leer_punto(r, ident)
    problemas = []
    for a in m["archivos"]:
        try:
            h = hashlib.sha256()
            with abrir_objeto(r, a) as f:
                while b := f.read(BLOQUE):
                    h.update(b)
            if h.hexdigest() != a["sha256"]:
                problemas.append(f"{a['ruta']}: contenido distinto al respaldado")
        except FileNotFoundError:
            problemas.append(f"{a['ruta']}: falta en el almacén de respaldos")
        except (OSError, EOFError, gzip.BadGzipFile):
            problemas.append(f"{a['ruta']}: no se puede leer")
    return {"id": ident, "ok": not problemas, "archivos": len(m["archivos"]), "problemas": problemas[:50]}


def _base_del_punto(r: Rutas, m: dict, carpeta: Path) -> Path:
    a = next((x for x in m["archivos"] if x["ruta"] == "autopublicador.db"), None)
    if not a:
        raise ErrorRespaldo("Ese punto no tiene la base de datos.")
    destino = carpeta / "autopublicador.db"
    copiar_verificando(r, a, destino)
    return destino


def contenido(r: Rutas, ident: str) -> list[dict]:
    """Vehículos de un punto (para elegir cuál restaurar)."""
    m = leer_punto(r, ident)
    with tempfile.TemporaryDirectory(dir=r.raiz) as tmp:
        c = sqlite3.connect(_base_del_punto(r, m, Path(tmp)))
        try:
            fotos = dict(c.execute("SELECT placa, COUNT(*) FROM fotos GROUP BY placa").fetchall())
            filas = c.execute("SELECT placa, datos FROM unidades ORDER BY placa").fetchall()
        finally:
            c.close()
    lista = []
    for placa, datos in filas:
        try:
            u = json.loads(datos)
        except ValueError:
            u = {}
        lista.append({"placa": placa, "vehiculo": resumen_vehiculo(u), "fotos": fotos.get(placa, 0), "precio": u.get("precio")})
    return lista


def resumen_vehiculo(u: dict) -> str:  # igual que en servidor.py (sin importar el servidor entero)
    base = ((u.get("consulta") or {}).get("sri") or {}).get("base") or {}
    atm = (u.get("consulta") or {}).get("atm") or {}
    partes = (base.get("descripcionMarca") or atm.get("marca") or "", base.get("descripcionModelo") or atm.get("modelo") or "",
              base.get("anioAuto") or atm.get("anio") or "")
    return " ".join(str(x) for x in partes if x).strip() or "sin datos oficiales"


# ───────────────────────── restaurar ─────────────────────────
def extraer(r: Rutas, ident: str, carpeta: Path, con_clave: bool = True) -> dict:
    """Arma en CARPETA los datos completos del punto (verificando cada archivo). La restauración completa la hace después
    «autopublicador restaurar», que apaga el servidor, aparta los datos actuales y pone estos. Sin la clave (con_clave=False)
    la restauración conserva la clave del negocio vigente: un punto viejo no revierte una clave cambiada."""
    m = leer_punto(r, ident)
    carpeta = Path(carpeta)
    if carpeta.exists() and any(carpeta.iterdir()):
        raise ErrorRespaldo("La carpeta de destino debe estar vacía.")
    n = 0
    for a in m["archivos"]:
        if not con_clave and a["ruta"] == "clave.txt":
            continue
        copiar_verificando(r, a, carpeta / a["ruta"])
        n += 1
    return {"id": ident, "archivos": n, "carpeta": str(carpeta), "conClave": con_clave and any(a["ruta"] == "clave.txt" for a in m["archivos"])}


def _pedir(url: str, metodo: str, ruta: str, cuerpo: bytes | None, cab: dict) -> tuple[int, dict]:
    abrir = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # directo al propio servidor, nunca por un proxy
    req = urllib.request.Request(url.rstrip("/") + ruta, data=cuerpo, method=metodo, headers=cab)
    try:
        with abrir.open(req, timeout=60) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        with e:
            try:
                return e.code, json.loads(e.read() or b"{}")
            except ValueError:
                return e.code, {}
    except (urllib.error.URLError, OSError):
        raise ErrorRespaldo("AutoPublicador no responde: enciéndelo antes de restaurar un vehículo.") from None


def restaurar_vehiculo(r: Rutas, ident: str, placa: str, url: str | None = None, clave: str | None = None) -> dict:
    """Devuelve UN vehículo a como estaba en el punto: sus datos y las fotos que falten (las que ya están no se duplican;
    las agregadas después se conservan). Va por la API del propio servidor: queda en el historial y el equipo lo ve al
    instante. Antes se crea un punto de lo actual, así que también se puede deshacer."""
    placa = (placa or "").strip().upper()
    if not PLACA.match(placa):
        raise ErrorRespaldo("Placa no válida.")
    m = leer_punto(r, ident)
    with tempfile.TemporaryDirectory(dir=r.raiz) as tmp:
        c = sqlite3.connect(_base_del_punto(r, m, Path(tmp)))
        c.row_factory = sqlite3.Row
        try:
            fila = c.execute("SELECT datos FROM unidades WHERE placa = ?", (placa,)).fetchone()
            columnas = {x[1] for x in c.execute("PRAGMA table_info(fotos)")}
            fotos = [dict(x) for x in c.execute("SELECT * FROM fotos WHERE placa = ? ORDER BY orden", (placa,))]
        finally:
            c.close()
    if not fila:
        raise ErrorRespaldo(f"{placa} no está en ese punto de restauración.")
    url = url or f"http://127.0.0.1:{os.environ.get('AP_PUERTO', '8790')}"
    clave = clave if clave is not None else (r.datos / "clave.txt").read_text(encoding="utf-8").strip()
    cab = {"X-Clave": clave, "X-Dispositivo": DISPOSITIVO}
    estado, _ = _pedir(url, "GET", "/catalogo", None, cab)  # antes de tocar nada: ¿responde y acepta la clave?
    if estado != 200:
        raise ErrorRespaldo("El servidor no aceptó la restauración (¿clave cambiada?).")
    previo = crear(r, f"antes-de-restaurar-{placa}")
    estado, resp = _pedir(url, "PUT", f"/catalogo/{placa}", fila["datos"].encode("utf-8"), {**cab, "Content-Type": "application/json"})
    if estado not in (200, 201):
        raise ErrorRespaldo(resp.get("error") or f"El servidor no aceptó los datos de {placa} ({estado}).")
    cuenta = {"restauradas": 0, "yaEstaban": 0, "parecidas": 0, "fallidas": 0}
    archivos = {a["ruta"]: a for a in m["archivos"]}
    en_orden: list[str] = []  # el id en el servidor de cada foto del punto, en el orden del punto (la primera es la principal)
    for f in fotos:
        a = archivos.get(f"fotos/{placa}/{f['id']}.jpg")
        if not a:
            cuenta["fallidas"] += 1  # ya faltaba el archivo cuando se hizo el punto
            continue
        with abrir_objeto(r, a) as g:
            cuerpo = g.read()
        extra = {"X-Sha256": a["sha256"], "X-Omitir-Parecidas": "1", "Content-Type": "image/jpeg"}
        if "huella" in columnas and f.get("huella"):
            extra["X-Huella"] = f["huella"]
        estado, resp = _pedir(url, "POST", f"/fotos/{placa}", cuerpo, {**cab, **extra})
        if estado in (200, 201) and resp.get("id") and resp["id"] not in en_orden:
            en_orden.append(resp["id"])
        if estado == 201:
            cuenta["restauradas"] += 1
        elif estado == 200 and resp.get("estado") == "parecida":
            cuenta["parecidas"] += 1
        elif estado == 200:
            cuenta["yaEstaban"] += 1
        else:
            cuenta["fallidas"] += 1
    # Mismo orden que en el punto (y la misma foto principal); las agregadas después se conservan al final
    estado, actuales = _pedir(url, "GET", f"/fotos/{placa}", None, cab)
    if estado == 200 and isinstance(actuales, list) and en_orden:
        ids = en_orden + [f["id"] for f in actuales if f.get("id") not in en_orden]
        estado, _ = _pedir(url, "PUT", f"/fotos/{placa}/orden", json.dumps({"ids": ids}).encode("utf-8"), {**cab, "Content-Type": "application/json"})
        cuenta["ordenadas"] = estado == 200
    return {"placa": placa, "punto": ident, "puntoPrevio": previo["id"], "datos": "restaurados", "fotos": cuenta}


# ───────────────────────── retención y métricas ─────────────────────────
def a_conservar(puntos: list[dict], ahora: datetime, dias: int = 7, semanas: int = 4, meses: int = 6) -> set[str]:
    """Todo lo de los últimos DIAS días + el último punto de cada una de las SEMANAS semanas más recientes + el último de
    cada uno de los MESES meses más recientes. El punto más nuevo nunca se borra."""
    orden = sorted(puntos, key=lambda p: (p["fecha"], p["id"]))
    if not orden:
        return set()
    fecha = lambda p: datetime.fromisoformat(p["fecha"])  # noqa: E731
    quedan = {orden[-1]["id"]} | {p["id"] for p in orden if fecha(p) >= ahora - timedelta(days=dias)}
    for clave, cuantos in ((lambda f: tuple(f.isocalendar())[:2], semanas), (lambda f: (f.year, f.month), meses)):
        ultimo_de: dict = {}
        for p in orden:  # en orden ascendente: queda el más nuevo de cada semana o mes
            ultimo_de[clave(fecha(p))] = p["id"]
        quedan |= {ultimo_de[k] for k in sorted(ultimo_de, reverse=True)[:cuantos]}
    return quedan


def _retencion() -> tuple[int, int, int]:
    return int(os.environ.get("AP_RET_DIAS", 7)), int(os.environ.get("AP_RET_SEMANAS", 4)), int(os.environ.get("AP_RET_MESES", 6))


def _plan_poda(r: Rutas, lista: list[dict], ahora: datetime) -> tuple[set[str], list[str], list[Path]]:
    """Qué puntos quedan, cuáles vencieron y qué objetos ya no usaría nadie si se borran (sin tocar nada)."""
    quedan = a_conservar(lista, ahora, *_retencion())
    vencidos = [m["id"] for m in lista if m["id"] not in quedan]
    usados = {r.objeto(a["sha256"], bool(a.get("gz"))) for m in lista if m["id"] in quedan for a in m["archivos"]}
    sobran = [f for f in r.objetos.glob("*/*") if f not in usados and not f.name.endswith(".parcial")] if r.objetos.is_dir() else []
    return quedan, vencidos, sobran


def podar(r: Rutas, ahora: datetime | None = None) -> dict:
    """Aplica la retención y libera los objetos que ya no usa ningún punto. Antes comprueba que el punto más reciente se
    pueda restaurar (todos sus archivos íntegros): si no, no borra ningún punto viejo (podrían ser la única copia buena)."""
    if not r.puntos.is_dir():
        return {"puntosBorrados": [], "objetosBorrados": 0, "bytesLiberados": 0}
    ahora = ahora or datetime.now()
    with Cerrojo(r.cerrojo):
        lista = manifiestos(r)
        quedan, borrados, sobran = _plan_poda(r, lista, ahora)
        if borrados and not verificar(r, lista[0]["id"])["ok"]:
            return {"puntosBorrados": [], "objetosBorrados": 0, "bytesLiberados": 0, "conservados": len(lista),
                    "aviso": f"El punto más reciente ({lista[0]['id']}) no está íntegro: no se borró ningún punto viejo."}
        for ident in borrados:
            (r.puntos / f"{ident}.json").unlink(missing_ok=True)
        # Un manifiesto ilegible protege TODOS sus objetos posibles: si hay alguno, no se libera nada (mejor ocupar de más)
        ilegibles = len(list(r.puntos.glob("*.json"))) - len(quedan)
        n = liberados = 0
        if ilegibles <= 0:
            viejos_parciales = [f for f in r.objetos.glob("*/*.parcial") if time.time() - f.stat().st_mtime > 3600]
            for f in sobran + viejos_parciales:
                liberados += f.stat().st_size
                f.unlink(missing_ok=True)
                n += 1
    return {"puntosBorrados": borrados, "objetosBorrados": n, "bytesLiberados": liberados, "conservados": len(quedan)}


# ───────────────────────── ensayo de restauración ─────────────────────────
ENSAYO = "ultimo-ensayo.json"


def _puerto_libre() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _bajar(url: str, cab: dict) -> bytes:
    abrir = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with abrir.open(urllib.request.Request(url, headers=cab), timeout=60) as resp:
        return resp.read()


def ensayo(r: Rutas, ident: str | None = None) -> dict:
    """Prueba REAL de restauración, sin tocar producción: arma el punto en una carpeta temporal, enciende ahí un servidor
    aparte (solo en 127.0.0.1, otro puerto, sin la puerta) y comprueba que responde con los mismos vehículos y que cada
    foto abre con su sha256 (así también se prueba la migración del esquema de una base vieja). Después lo apaga y borra
    la carpeta. El resultado queda en <respaldos>/incremental/ultimo-ensayo.json para el panel y «revisar»."""
    m = leer_punto(r, ident) if ident else ultimo(r)
    if not m:
        raise ErrorRespaldo("Aún no hay puntos de restauración para ensayar.")
    inicio = time.monotonic()
    res: dict = {"id": m["id"], "fecha": datetime.now().isoformat(timespec="seconds"), "ok": False, "problemas": [],
                 "unidades": 0, "fotos": 0, "fotosVerificadas": 0}
    r.preparar()
    carpeta = Path(tempfile.mkdtemp(prefix="ensayo-", dir=r.raiz))  # misma carpeta privada de los respaldos
    proceso = None
    try:
        extraer(r, m["id"], carpeta / "datos")
        clave = (carpeta / "datos" / "clave.txt").read_text(encoding="utf-8").strip() if (carpeta / "datos" / "clave.txt").is_file() else ""
        if not clave:  # puntos sin clave: el servidor del ensayo crea la suya
            clave = None
        puerto = _puerto_libre()
        entorno = {k: v for k, v in os.environ.items() if not k.startswith(("AP_PUERTA", "AP_SOLO_TAILSCALE"))}
        entorno.update({"AP_PUERTO": str(puerto), "AP_DATOS": str(carpeta / "datos"), "AP_HOST": "127.0.0.1", "AP_APP": str(carpeta / "sin-app")})
        proceso = subprocess.Popen([sys.executable, str(RAIZ / "servidor.py")], cwd=str(RAIZ), env=entorno,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        base = f"http://127.0.0.1:{puerto}"
        for _ in range(120):
            try:
                if _pedir(base, "GET", "/salud", None, {})[0] == 200:
                    break
            except ErrorRespaldo:
                pass
            if proceso.poll() is not None:
                raise ErrorRespaldo("El servidor del ensayo no arrancó con esos datos.")
            time.sleep(0.25)
        else:
            raise ErrorRespaldo("El servidor del ensayo no respondió a tiempo.")
        clave = clave or (carpeta / "datos" / "clave.txt").read_text(encoding="utf-8").strip()
        cab = {"X-Clave": clave, "X-Dispositivo": "ensayo-de-restauracion"}
        estado, cat = _pedir(base, "GET", "/catalogo", None, cab)
        if estado != 200:
            raise ErrorRespaldo("El servidor del ensayo no entregó el catálogo.")
        unidades = cat.get("unidades", [])
        fotos = {p: lista for p, lista in (cat.get("fotos") or {}).items()}
        res["unidades"], res["fotos"] = len(unidades), sum(len(x) for x in fotos.values())
        if res["unidades"] != m["resumen"]["unidades"]:
            res["problemas"].append(f"Vehículos: el punto tiene {m['resumen']['unidades']} y el servidor restaurado muestra {res['unidades']}.")
        sha_de = {a["ruta"]: a["sha256"] for a in m["archivos"]}
        for placa, lista in fotos.items():
            for f in lista:
                ruta = f"fotos/{placa}/{f['id']}.jpg"
                try:
                    datos = _bajar(f"{base}/fotos/{placa}/{f['id']}.jpg", cab)
                except (urllib.error.URLError, OSError):
                    res["problemas"].append(f"No abre la foto {placa}/{f['id']}.")
                    continue
                if sha_de.get(ruta) and hashlib.sha256(datos).hexdigest() != sha_de[ruta]:
                    res["problemas"].append(f"La foto {placa}/{f['id']} no coincide con el respaldo.")
                else:
                    res["fotosVerificadas"] += 1
        res["ok"] = not res["problemas"]
    except ErrorRespaldo as e:
        res["problemas"].append(str(e))
    finally:
        if proceso and proceso.poll() is None:
            proceso.terminate()
            try:
                proceso.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proceso.kill()
        for _ in range(10):  # Windows suelta la base unos instantes después de cerrar el servidor
            shutil.rmtree(carpeta, ignore_errors=True)
            if not carpeta.exists():
                break
            time.sleep(0.3)
        res["segundos"] = round(time.monotonic() - inicio, 1)
        escribir_atomico(r.raiz / ENSAYO, json.dumps(res, ensure_ascii=False).encode("utf-8"))
    return res


def ultimo_ensayo(r: Rutas) -> dict | None:
    e = leer_json(r.raiz / ENSAYO, None)
    return e if isinstance(e, dict) else None


# ───────────────────────── copia visible (almacenamiento del teléfono) ─────────────────────────
NOMBRE_SEGURO = re.compile(r"[^A-Za-z0-9ÁÉÍÓÚÑÜáéíóúñü .,()_-]+")
LEEME_VISIBLE = """AutoPublicador — copia visible del servidor del negocio
==========================================================

Esta carpeta la mantiene sola el servidor (cada punto de restauración: 03, 13 y 20 h). Está fuera de la carpeta
privada de Termux: la ves en el administrador de archivos y en la galería, y sigue aquí aunque se desinstale Termux.

  fotos/       una carpeta por vehículo («PLACA - Marca Modelo Año»), con las fotos en el orden del catálogo
  fotos/quitados/   vehículos o fotos que se quitaron del catálogo (no se borran solos; bórralos tú si ya no sirven)
  respaldos/   las copias completas más recientes (catálogo, fotos y ajustes): se restauran con
               «autopublicador importar respaldos/<archivo>.tar.gz» en este u otro teléfono o computadora.
               NO llevan la clave del negocio ni las contraseñas del panel (esta carpeta la puede leer cualquier
               app con permiso de almacenamiento): al restaurar se conserva la clave del servidor que la recibe;
               en un teléfono nuevo se crea otra y se comparte el enlace nuevo con el equipo
  vehiculos.csv   lista de vehículos (ábrela con Excel u Hojas de cálculo)

Los originales (y los puntos de restauración) siguen en el servidor: borrar algo aquí no borra nada del catálogo.
Para tener una copia fuera del teléfono, copia la carpeta «respaldos» a una computadora o a una memoria.
"""


# Lo que NO sale a la carpeta compartida del teléfono (la puede leer cualquier app con permiso de almacenamiento)
SECRETOS_RESPALDO = frozenset({"clave.txt", "config/usuarios.json", "config/puerta.conf"})


def copia_sin_secretos(origen: Path, final: Path) -> None:
    """Copia de una copia completa sin la clave del negocio ni las contraseñas del panel; solo archivos y carpetas
    (nada de enlaces). Se escribe aparte y se renombra al terminar: nunca queda una copia a medias con el nombre final."""
    parcial = final.with_name(final.name + ".parcial")
    try:
        with tarfile.open(origen, "r:gz") as ent, tarfile.open(parcial, "w:gz", compresslevel=1) as sal:
            for m in ent:
                if m.name.removeprefix("./") in SECRETOS_RESPALDO or not (m.isfile() or m.isdir()):
                    continue
                sal.addfile(m, ent.extractfile(m) if m.isfile() else None)
        os.replace(parcial, final)
    except BaseException:
        parcial.unlink(missing_ok=True)
        raise


def copia_visible(r: Rutas, destino: Path, copias: int = 3) -> dict:
    """Copia que la persona VE en el administrador de archivos del teléfono, fuera de la carpeta privada de Termux (así
    también sobrevive si se desinstala Termux): las fotos de cada vehículo en su carpeta y en el orden del catálogo, las
    copias completas más recientes (restaurables) y la lista de vehículos. Nunca borra algo que no tenga en otro lado:
    lo quitado del catálogo pasa a fotos/quitados/; solo las copias completas viejas se reemplazan por las nuevas."""
    destino = Path(destino)
    db = r.datos / "autopublicador.db"
    if not db.is_file():
        raise ErrorRespaldo("Aún no hay datos que copiar.")
    c = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True)
    try:
        unidades = {p: json.loads(d) for p, d in c.execute("SELECT placa, datos FROM unidades")}
        fotos: dict[str, list[str]] = {}
        for ident, placa in c.execute("SELECT id, placa FROM fotos ORDER BY placa, orden, creado"):
            fotos.setdefault(placa, []).append(ident)
    finally:
        c.close()
    raiz_fotos, quitados = destino / "fotos", destino / "fotos" / "quitados"
    quitados.mkdir(parents=True, exist_ok=True)
    cuenta = {"copiadas": 0, "renombradas": 0, "aQuitados": 0}

    def a_quitados(origen: Path, sub: str = "") -> None:
        final = quitados / sub / origen.name
        final.parent.mkdir(parents=True, exist_ok=True)
        if final.exists():
            final = final.with_name(f"{final.stem}-{datetime.now().strftime('%Y%m%d%H%M%S')}{final.suffix}")
        shutil.move(str(origen), str(final))
        cuenta["aQuitados"] += 1

    existentes = {d.name.split(" ")[0]: d for d in raiz_fotos.iterdir() if d.is_dir() and d != quitados}
    for placa, d in existentes.items():  # vehículos que ya no están en el catálogo
        if placa not in unidades:
            a_quitados(d)
    for placa in sorted(unidades):
        ids = fotos.get(placa, [])
        nombre = NOMBRE_SEGURO.sub("", f"{placa} - {resumen_vehiculo(unidades[placa])}").strip()[:80]
        carpeta = raiz_fotos / nombre
        previa = existentes.get(placa)
        if previa and previa.exists() and previa != carpeta:
            previa.rename(carpeta)  # cambió la descripción (llegaron los datos oficiales)
            cuenta["renombradas"] += 1
        if not ids and not carpeta.exists():
            continue
        carpeta.mkdir(exist_ok=True)
        deseados = {f"{i + 1:02d}-{ident[:8]}.jpg": ident for i, ident in enumerate(ids)}
        for f in list(carpeta.glob("*.jpg")):
            if f.name in deseados:
                continue
            ident8 = f.stem[3:11]
            nuevo = next((n for n, i in deseados.items() if i[:8] == ident8), None)
            if nuevo and not (carpeta / nuevo).exists():
                f.rename(carpeta / nuevo)  # otro orden en el catálogo
                cuenta["renombradas"] += 1
            elif not nuevo:
                a_quitados(f, placa)  # foto quitada del vehículo (sigue en los puntos de restauración)
        for n, ident in deseados.items():
            origen, final = r.datos / "fotos" / placa / f"{ident}.jpg", carpeta / n
            if origen.is_file() and not (final.exists() and final.stat().st_size == origen.stat().st_size):
                parcial = final.with_name(final.name + ".parcial")
                shutil.copyfile(origen, parcial)
                os.replace(parcial, final)
                cuenta["copiadas"] += 1
    # Copias completas más recientes, sin secretos (se restauran con «autopublicador importar»). Una copia completa no
    # cambia después de creada: si ya está aquí (con su nombre final) no se vuelve a copiar.
    carpeta_resp = destino / "respaldos"
    carpeta_resp.mkdir(parents=True, exist_ok=True)
    completas = sorted(r.raiz.parent.glob("autopublicador-*.tar.gz"), reverse=True)[:copias]
    cuenta["respaldosConProblemas"] = []
    for a in completas:
        final = carpeta_resp / a.name
        if final.exists():
            continue
        try:
            copia_sin_secretos(a, final)
        except (tarfile.TarError, EOFError, OSError, zlib_error) as e:
            cuenta["respaldosConProblemas"].append(f"{a.name}: no se pudo leer ({e.__class__.__name__}); se omite")
    nombres = {a.name for a in completas}
    for viejo in carpeta_resp.glob("autopublicador-*.tar.gz"):
        if viejo.name not in nombres:
            viejo.unlink()  # copia de una copia completa que ya tiene una más nueva aquí y su original en el servidor
    # Lista legible (Excel abre bien las tildes con la marca BOM y el punto y coma)
    filas = ["placa;vehiculo;precio;estado;fotos"] + [
        f"{p};{resumen_vehiculo(u).replace(';', ',')};{u.get('precio', '')};{u.get('estado', '')};{len(fotos.get(p, []))}" for p, u in sorted(unidades.items())]
    escribir_atomico(destino / "vehiculos.csv", ("﻿" + "\n".join(filas) + "\n").encode("utf-8"))
    escribir_atomico(destino / "LEEME.txt", LEEME_VISIBLE.encode("utf-8"))
    return {"destino": str(destino), "vehiculos": len(unidades), "fotos": sum(len(x) for p, x in fotos.items() if p in unidades),
            "respaldos": [a.name for a in completas], **cuenta}


def metricas(r: Rutas, ahora: datetime | None = None) -> dict:
    """Tamaños REALES (nada estimado a ojo): base de datos, fotos originales, puntos, disco, crecimiento medido con los
    puntos de los últimos 30 días y lo que liberaría la retención con los puntos ya vencidos."""
    ahora = ahora or datetime.now()
    lista = manifiestos(r)
    ocupado = sum(f.stat().st_size for f in r.objetos.glob("*/*")) if r.objetos.is_dir() else 0
    ocupado += sum(f.stat().st_size for f in r.puntos.glob("*.json")) if r.puntos.is_dir() else 0
    try:
        disco = shutil.disk_usage(r.raiz if r.raiz.exists() else r.base)
        libre, total = disco.free, disco.total
    except OSError:
        libre = total = None
    db = r.datos / "autopublicador.db"
    fotos = [f for f in (r.datos / "fotos").glob("*/*.jpg")] if (r.datos / "fotos").is_dir() else []
    _, vencidos, sobran = _plan_poda(r, lista, ahora) if lista else (set(), [], [])
    recientes = [m for m in lista if datetime.fromisoformat(m["fecha"]) >= ahora - timedelta(days=30)]
    dias = max(1.0, (ahora - min(datetime.fromisoformat(m["fecha"]) for m in recientes)).total_seconds() / 86400) if recientes else None
    nuevo = sum(m["resumen"].get("nuevos", 0) for m in recientes)  # bytes que de verdad ocupó cada punto (sin lo repetido)
    dias_ret, semanas, meses = _retencion()
    return {"puntos": len(lista), "ultimo": resumen(lista[0]) if lista else None, "ocupado": ocupado,
            "sinDeduplicar": sum(m["resumen"]["bytes"] for m in lista), "libre": libre, "total": total,
            "baseDatos": db.stat().st_size if db.is_file() else 0,
            "fotosOriginales": {"cantidad": len(fotos), "bytes": sum(f.stat().st_size for f in fotos)},
            "crecimientoDiario": round(nuevo / dias) if dias else None,
            "vencidos": len(vencidos), "liberable": sum(f.stat().st_size for f in sobran) if vencidos else 0,
            "ultimoEnsayo": ultimo_ensayo(r),
            "retencion": {"dias": dias_ret, "semanas": semanas, "meses": meses}}


# ───────────────────────── consola ─────────────────────────
def tam(b: int | None) -> str:
    if b is None:
        return "—"
    for unidad, n in (("GB", 1e9), ("MB", 1e6), ("KB", 1e3)):
        if b >= n:
            return f"{b / n:.1f} {unidad}"
    return f"{b} B"


def texto(orden: str, x) -> str:
    """Salida para la persona en la consola del teléfono (el panel usa las funciones directamente)."""
    linea = lambda p: f"{p['id']}  {p['motivo']:<22} {p['unidades']} vehículos · {p['fotos']} fotos · {tam(p['bytes'])} (nuevo: {tam(p['nuevos'])})"  # noqa: E731
    if orden == "crear":
        t = f"✔ Punto de restauración {x['id']}: {x['unidades']} vehículos y {x['fotos']} fotos · ocupó {tam(x['nuevos'])}"
        t += " (sin cambios desde el anterior)." if x["sinCambios"] else "."
        if x.get("poda", {}).get("puntosBorrados"):
            t += f"\n  Se ralearon {len(x['poda']['puntosBorrados'])} puntos viejos y se liberaron {tam(x['poda']['bytesLiberados'])}."
        return t
    if orden == "lista":
        return "\n".join(linea(p) for p in x) or "Aún no hay puntos de restauración («autopublicador punto» crea uno)."
    if orden == "metricas":
        ret = x["retencion"]
        e = x.get("ultimoEnsayo")
        ensayo_txt = ("aún no hay ensayo de restauración" if not e else
                      f"último ensayo de restauración {e['fecha'][:16].replace('T', ' ')}: {'correcto' if e['ok'] else 'CON PROBLEMAS'}")
        return (f"{x['puntos']} puntos de restauración · ocupan {tam(x['ocupado'])} (sin deduplicar serían {tam(x['sinDeduplicar'])}) · "
                f"libre en el teléfono: {tam(x['libre'])} · se conservan {ret['dias']} días completos, {ret['semanas']} semanas y {ret['meses']} meses.\n"
                f"  Base de datos {tam(x['baseDatos'])} · {x['fotosOriginales']['cantidad']} fotos originales {tam(x['fotosOriginales']['bytes'])} · "
                f"crecimiento ≈ {tam(x['crecimientoDiario'])} por día · {ensayo_txt}.")
    if orden == "copia-visible":
        texto = (f"✔ Copia visible al día en {x['destino']}: {x['vehiculos']} vehículos, {x['fotos']} fotos "
                 f"({x['copiadas']} copiadas ahora, {x['renombradas']} reordenadas, {x['aQuitados']} a «quitados») y "
                 f"{len(x['respaldos']) - len(x['respaldosConProblemas'])} copias completas (sin la clave ni las contraseñas).")
        return texto + "".join(f"\n⚠ {p}" for p in x["respaldosConProblemas"])
    if orden == "ensayo":
        if x["ok"]:
            return (f"✔ Ensayo de restauración del punto {x['id']}: {x['unidades']} vehículos y {x['fotosVerificadas']} de {x['fotos']} fotos "
                    f"verificadas en un servidor aparte ({x['segundos']} s). Producción no se tocó.")
        return f"✖ El ensayo del punto {x['id']} encontró problemas:\n" + "\n".join(f"   - {p}" for p in x["problemas"])
    if orden == "verificar":
        if x["ok"]:
            return f"✔ Punto {x['id']} verificado: sus {x['archivos']} archivos están íntegros."
        return f"✖ Punto {x['id']} con problemas:\n" + "\n".join(f"   - {p}" for p in x["problemas"])
    if orden == "contenido":
        return "\n".join(f"{v['placa']:<9} {v['vehiculo']:<32} {v['fotos']} fotos" for v in x) or "Ese punto no tiene vehículos."
    if orden == "extraer":
        return f"✔ {x['archivos']} archivos del punto {x['id']} listos y verificados{'' if x.get('conClave') else ' (sin la clave del negocio: se conserva la actual)'}."
    if orden == "restaurar-vehiculo":
        f = x["fotos"]
        return (f"✔ {x['placa']} restaurado desde el punto {x['punto']}: datos y {f['restauradas']} fotos ({f['yaEstaban']} ya estaban"
                f"{f', ' + str(f['parecidas']) + ' casi iguales a otras' if f['parecidas'] else ''}{', ' + str(f['fallidas']) + ' no se pudieron' if f['fallidas'] else ''}).\n"
                f"  Para deshacerlo: autopublicador restaurar {x['puntoPrevio']} --placa {x['placa']}")
    if orden == "podar":
        return f"✔ Retención aplicada: {len(x['puntosBorrados'])} puntos viejos fuera, {tam(x['bytesLiberados'])} liberados."
    return json.dumps(x, ensure_ascii=False, indent=1)


def main(argv: list[str]) -> int:
    os.umask(0o077)
    for flujo in (sys.stdout, sys.stderr):  # consolas que no son UTF-8 (Windows): nunca fallar por un «✔»
        try:
            flujo.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    r = Rutas()
    como_json = "--json" in argv
    argv = [a for a in argv if a != "--json"]
    orden = argv[0] if argv else ""
    try:
        if orden == "crear":
            motivo = argv[argv.index("--motivo") + 1] if "--motivo" in argv else "manual"
            salida = crear(r, motivo)
            if "--podar" in argv:
                salida["poda"] = podar(r)
        elif orden == "lista":
            salida = listar(r)
        elif orden == "verificar" and len(argv) == 2:
            salida = verificar(r, argv[1])
        elif orden == "contenido" and len(argv) == 2:
            salida = contenido(r, argv[1])
        elif orden == "extraer" and len([a for a in argv if not a.startswith("--")]) == 3:
            pos = [a for a in argv if not a.startswith("--")]
            salida = extraer(r, pos[1], Path(pos[2]), con_clave="--sin-clave" not in argv)
        elif orden == "ensayo" and len(argv) <= 2:
            salida = ensayo(r, argv[1] if len(argv) == 2 else None)
        elif orden == "copia-visible" and len(argv) <= 2:
            destino = argv[1] if len(argv) == 2 else os.environ.get("AP_COPIA_VISIBLE") or str(Path.home() / "storage" / "shared" / "AutoPublicador")
            salida = copia_visible(r, Path(destino))
        elif orden == "restaurar-vehiculo" and len(argv) == 3:
            salida = restaurar_vehiculo(r, argv[1], argv[2])
        elif orden == "podar":
            salida = podar(r)
        elif orden == "metricas":
            salida = metricas(r)
        else:
            print(__doc__.split("Uso:")[1].strip(), file=sys.stderr)
            return 2
    except ErrorRespaldo as e:
        print(f"✖ {e}", file=sys.stderr)
        return 1
    except OSError as e:
        print(f"✖ No se pudo leer o escribir en la carpeta de respaldos ({e.strerror or 'error de disco'}).", file=sys.stderr)
        return 1
    print(json.dumps(salida, ensure_ascii=False, indent=1) if como_json else texto(orden, salida))
    if orden in ("verificar", "ensayo") and not salida["ok"]:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
