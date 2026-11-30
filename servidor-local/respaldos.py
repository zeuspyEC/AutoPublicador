"""Puntos de restauración del servidor: respaldos incrementales con deduplicación por contenido (SHA-256).

Cada punto es un MANIFIESTO con todos los archivos de ese momento (la base de datos copiada en caliente, las fotos, la clave
de la app y los ajustes), pero cada archivo se guarda UNA sola vez por su contenido en «objetos/»: un punto nuevo solo ocupa
lo que cambió. Por eso caben muchos (3 al día) sin llenar el teléfono, y cualquiera de ellos se restaura completo.

  <respaldos>/incremental/objetos/ab/<sha256>[.gz]   contenido (la base y los textos comprimidos; las fotos JPEG tal cual)
  <respaldos>/incremental/puntos/<id>.json            manifiesto: archivos, tamaños, resumen y suma de control
  <respaldos>/incremental/indice.json                 caché (tamaño, fecha) → sha256 de las fotos, para no releerlas

Reglas: un manifiesto se escribe solo cuando todos sus objetos ya están guardados (si se corta la luz, no queda un punto
roto); nunca se borra un objeto que use algún punto; antes de restaurar se crea un punto de lo actual.

Uso: python respaldos.py crear [--motivo M] [--podar] | lista | verificar ID | contenido ID | extraer ID CARPETA |
     restaurar-vehiculo ID PLACA | podar | metricas        (--json: salida para programas)
Variables: AP_DATOS, AP_BASE, AP_RESPALDOS, AP_PUERTO, AP_RET_DIAS (7), AP_RET_SEMANAS (4), AP_RET_MESES (6)
"""
from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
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
def extraer(r: Rutas, ident: str, carpeta: Path) -> dict:
    """Arma en CARPETA los datos completos del punto (verificando cada archivo). La restauración completa la hace después
    «autopublicador restaurar», que apaga el servidor, aparta los datos actuales y pone estos."""
    m = leer_punto(r, ident)
    carpeta = Path(carpeta)
    if carpeta.exists() and any(carpeta.iterdir()):
        raise ErrorRespaldo("La carpeta de destino debe estar vacía.")
    for a in m["archivos"]:
        copiar_verificando(r, a, carpeta / a["ruta"])
    return {"id": ident, "archivos": len(m["archivos"]), "carpeta": str(carpeta)}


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
        if estado == 201:
            cuenta["restauradas"] += 1
        elif estado == 200 and resp.get("estado") == "parecida":
            cuenta["parecidas"] += 1
        elif estado == 200:
            cuenta["yaEstaban"] += 1
        else:
            cuenta["fallidas"] += 1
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


def podar(r: Rutas, ahora: datetime | None = None) -> dict:
    """Aplica la retención y libera los objetos que ya no usa ningún punto."""
    if not r.puntos.is_dir():
        return {"puntosBorrados": [], "objetosBorrados": 0, "bytesLiberados": 0}
    ahora = ahora or datetime.now()
    with Cerrojo(r.cerrojo):
        lista = manifiestos(r)
        quedan = a_conservar(lista, ahora, int(os.environ.get("AP_RET_DIAS", 7)), int(os.environ.get("AP_RET_SEMANAS", 4)),
                             int(os.environ.get("AP_RET_MESES", 6)))
        borrados = [m["id"] for m in lista if m["id"] not in quedan]
        for ident in borrados:
            (r.puntos / f"{ident}.json").unlink(missing_ok=True)
        usados = {r.objeto(a["sha256"], bool(a.get("gz"))) for m in lista if m["id"] in quedan for a in m["archivos"]}
        # Un manifiesto ilegible protege TODOS sus objetos posibles: si hay alguno, no se libera nada (mejor ocupar de más)
        ilegibles = len(list(r.puntos.glob("*.json"))) - len(quedan)
        n = liberados = 0
        if ilegibles <= 0:
            for f in r.objetos.glob("*/*"):
                viejo_parcial = f.name.endswith(".parcial") and time.time() - f.stat().st_mtime > 3600
                if (f not in usados and not f.name.endswith(".parcial")) or viejo_parcial:
                    liberados += f.stat().st_size
                    f.unlink(missing_ok=True)
                    n += 1
    return {"puntosBorrados": borrados, "objetosBorrados": n, "bytesLiberados": liberados, "conservados": len(quedan)}


def metricas(r: Rutas) -> dict:
    lista = manifiestos(r)
    ocupado = sum(f.stat().st_size for f in r.objetos.glob("*/*")) if r.objetos.is_dir() else 0
    ocupado += sum(f.stat().st_size for f in r.puntos.glob("*.json")) if r.puntos.is_dir() else 0
    try:
        libre = shutil.disk_usage(r.raiz if r.raiz.exists() else r.base).free
    except OSError:
        libre = None
    return {"puntos": len(lista), "ultimo": resumen(lista[0]) if lista else None, "ocupado": ocupado,
            "sinDeduplicar": sum(m["resumen"]["bytes"] for m in lista), "libre": libre,
            "retencion": {"dias": int(os.environ.get("AP_RET_DIAS", 7)), "semanas": int(os.environ.get("AP_RET_SEMANAS", 4)),
                          "meses": int(os.environ.get("AP_RET_MESES", 6))}}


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
        return (f"{x['puntos']} puntos de restauración · ocupan {tam(x['ocupado'])} (sin deduplicar serían {tam(x['sinDeduplicar'])}) · "
                f"libre en el teléfono: {tam(x['libre'])} · se conservan {ret['dias']} días completos, {ret['semanas']} semanas y {ret['meses']} meses.")
    if orden == "verificar":
        if x["ok"]:
            return f"✔ Punto {x['id']} verificado: sus {x['archivos']} archivos están íntegros."
        return f"✖ Punto {x['id']} con problemas:\n" + "\n".join(f"   - {p}" for p in x["problemas"])
    if orden == "contenido":
        return "\n".join(f"{v['placa']:<9} {v['vehiculo']:<32} {v['fotos']} fotos" for v in x) or "Ese punto no tiene vehículos."
    if orden == "extraer":
        return f"✔ {x['archivos']} archivos del punto {x['id']} listos y verificados."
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
        elif orden == "extraer" and len(argv) == 3:
            salida = extraer(r, argv[1], Path(argv[2]))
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
    if orden == "verificar" and not salida["ok"]:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
