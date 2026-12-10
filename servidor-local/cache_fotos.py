"""Caché de la cadena de fotos para Marketplace (procesado.py): lo que ya se calculó no se vuelve a calcular.

Tres niveles, todos por CONTENIDO (no por nombre de archivo, placa ni vehículo):

  biblioteca → la foto final. Clave: sha256 del archivo original + firma de la cadena (pasos, versiones, ajustes y
               modelos). La misma foto en dos vehículos, subida otra vez o movida al unir dos registros se resuelve en
               milisegundos y el JPEG se guarda una sola vez (cada vehículo tiene un enlace al mismo archivo).

  estado     → cómo queda la foto al terminar CADA paso de la cadena (procesado.py: guardar_estado). Clave: la foto
               original + los pasos hasta ahí, con sus versiones, ajustes y modelos. Si cambia o se agrega un paso, los
               anteriores no se repiten: se sigue desde el último que todavía vale.

  memo       → cada operación cara de un modelo: una corrida de un detector sobre una imagen, la máscara de SAM de una
               caja, el relleno de LaMa de un hueco. Clave: sha256 de TODAS sus entradas exactas (los píxeles que ve el
               modelo, la caja, el hueco, los píxeles protegidos) + el modelo (su SHA-256) + los parámetros. Si se cambia
               una regla de decisión y eso no cambia lo que entra a un modelo, ese modelo no vuelve a correr; si cambia,
               solo se recalcula lo afectado. Un resultado guardado es exactamente el que daría calcularlo (mismas
               entradas, mismo modelo): reutilizarlo no cambia la foto.

Todo vive en <servidor>/cache-procesado/, FUERA de datos/ (como fotos-procesadas/): no entra en respaldos y, si se
borra, se vuelve a calcular. Cada resultado lleva su suma de comprobación: uno dañado se descarta y se calcula de nuevo
(nunca llega a una foto). Tiene un límite de tamaño: cuando se pasa, se descarta lo que hace más tiempo no se usa.
La caché nunca detiene el trabajo ni se borra por un fallo pasajero: solo se empieza otra base si la que hay está DAÑADA (o es
de otra forma). Ocupada, sin permiso o sin espacio: se trabaja en memoria y se vuelve a intentar abrirla cada minuto.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sqlite3
import threading
import time
import uuid
from pathlib import Path

from comun import sha256_archivo

ESQUEMA = 2  # forma de la base: si cambia, se empieza otra (todo se puede volver a calcular)
LIMITE_BYTES = int(os.environ.get("AP_CACHE_MB", "600")) * 1024 * 1024


def huella(*partes) -> str:
    """sha256 de una lista de partes (bytes, str o lo que json sepa escribir), sin ambigüedad entre partes."""
    h = hashlib.sha256()
    for p in partes:
        b = p if isinstance(p, (bytes, bytearray, memoryview)) else json.dumps(p, sort_keys=True, separators=(",", ":")).encode()
        h.update(len(b).to_bytes(8, "big"))
        h.update(b)
    return h.hexdigest()


SUMA = 16  # bytes de SHA-256 delante de cada resultado guardado


class OtraForma(sqlite3.DatabaseError):
    """La base es de otra versión de este archivo (ESQUEMA)."""


def danada(ex: Exception) -> bool:
    """¿La base está dañada de verdad? «Ocupada», «sin permiso», «no se puede abrir» y «disco lleno» también llegan como
    sqlite3.DatabaseError, pero lo guardado está bien: borrarlo tiraría horas de trabajo del teléfono."""
    codigo = getattr(ex, "sqlite_errorcode", None)
    if codigo is not None:
        return codigo & 0xFF in (sqlite3.SQLITE_CORRUPT, sqlite3.SQLITE_NOTADB)
    return isinstance(ex, sqlite3.DatabaseError) and any(t in str(ex) for t in ("malformed", "not a database", "corrupt"))


REINTENTO_S = 60  # cada cuánto se vuelve a intentar abrir una base que no se pudo usar
ESPERA_S = 1  # cuánto se espera a una base ocupada: con el cerrojo tomado, también esperaría la consulta de estado de la app
LIMITE_RAM = 64 * 1024 * 1024
CARAS = {"mascara", "relleno"}  # etapas que se escriben al disco apenas terminan (las demás, una vez por foto)


class CacheFotos:
    def __init__(self, carpeta: Path | None, limite_bytes: int | None = None):
        """carpeta None: solo en memoria mientras dure el proceso (pruebas), con un límite de LIMITE_RAM."""
        self.carpeta = carpeta
        self.limite = limite_bytes if limite_bytes is not None else LIMITE_BYTES if carpeta is not None else LIMITE_RAM
        self._cerrojo = threading.RLock()
        self._ram: dict[str, bytes] = {}
        self._ram_bytes = 0
        self.cuentas: dict[str, list[int]] = {}  # etapa → [reutilizados, calculados] desde el último reiniciar_cuentas()
        self.db = None
        self._cerrada = False
        self._reintentar = 0.0  # reloj monótono: antes de esto no se vuelve a intentar abrir la base
        if carpeta is not None:
            (carpeta / "biblioteca").mkdir(parents=True, exist_ok=True)
            for f in (carpeta / "biblioteca").glob("*.parcial"):  # de un corte a mitad de una copia
                f.unlink(missing_ok=True)
            self._disponible()

    def _disponible(self) -> bool:
        """Con el cerrojo tomado (o al crearla): ¿se puede usar la base? Si no está abierta, la abre, como mucho cada REINTENTO_S."""
        if self.db is None and self.carpeta is not None and not self._cerrada and time.monotonic() >= self._reintentar:
            try:
                try:
                    self._abrir()
                except sqlite3.DatabaseError as ex:
                    if not (isinstance(ex, OtraForma) or danada(ex)):
                        raise
                    self._empezar_otra(ex)  # dañada (apagón) o de otra forma: es regenerable
                self._ram.clear()
                self._ram_bytes = 0
            except (sqlite3.Error, OSError) as ex:
                self._sin_base(ex)
        return self.db is not None

    def _sin_base(self, motivo) -> None:
        print(f"Caché de fotos: no se puede usar por ahora ({motivo}); no se borra nada, se sigue en memoria y se reintenta.", flush=True)
        self._cerrar()
        self._reintentar = time.monotonic() + REINTENTO_S

    def _empezar_otra(self, motivo) -> None:
        print(f"Caché de fotos: se empieza otra base ({motivo}).", flush=True)
        self._cerrar()
        for f in ("cache.sqlite", "cache.sqlite-wal", "cache.sqlite-shm"):
            (self.carpeta / f).unlink(missing_ok=True)  # type: ignore[operator]
        self._abrir()

    def _fallo(self, que: str, ex: Exception) -> None:
        """Un error de la base nunca detiene el trabajo. Sin espacio: se sigue sin ella esta vez. Ocupada: se deja un rato (cada
        intento esperaría ESPERA_S). Dañada en marcha: se empieza otra; si no, fallaría en cada foto hasta reiniciar el servidor."""
        print(f"Caché de fotos: no se pudo {que} ({ex}); se calcula.", flush=True)
        if danada(ex):
            try:
                self._empezar_otra(ex)
            except (sqlite3.Error, OSError) as otra:
                self._sin_base(otra)
        elif (getattr(ex, "sqlite_errorcode", None) or 0) & 0xFF in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
            self._sin_base(ex)

    def _abrir(self) -> None:
        self.db = sqlite3.connect(self.carpeta / "cache.sqlite", timeout=ESPERA_S, check_same_thread=False)  # type: ignore[operator]
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=NORMAL")
        forma = self.db.execute("PRAGMA user_version").fetchone()[0]
        if forma not in (0, ESQUEMA):
            raise OtraForma(f"tiene la forma {forma}, no la {ESQUEMA}")
        self.db.execute(f"PRAGMA user_version={ESQUEMA}")
        self.db.executescript("""
        CREATE TABLE IF NOT EXISTS memo (clave TEXT PRIMARY KEY, etapa TEXT NOT NULL, valor BLOB NOT NULL, bytes INTEGER NOT NULL, usado REAL NOT NULL);
        CREATE INDEX IF NOT EXISTS memo_usado ON memo (usado);
        CREATE TABLE IF NOT EXISTS biblioteca (sha TEXT NOT NULL, firma TEXT NOT NULL, registro TEXT NOT NULL, suma TEXT NOT NULL,
                                               bytes INTEGER NOT NULL, usado REAL NOT NULL, PRIMARY KEY (sha, firma));
        """)
        self.db.commit()
        # Fotos guardadas sin su fila (base nueva, corte entre las dos escrituras): nadie las usaría ni contarían en el límite
        vigentes = {self.ruta_final(a, b).name for a, b in self.db.execute("SELECT sha, firma FROM biblioteca")}
        for f in (self.carpeta / "biblioteca").glob("*.jpg"):  # type: ignore[operator]
            if f.name not in vigentes:
                f.unlink(missing_ok=True)

    def _cerrar(self) -> None:
        if self.db is not None:
            self.db.close()
            self.db = None

    def cerrar(self) -> None:
        with self._cerrojo:
            self._cerrada = True
            self._cerrar()
            self._ram.clear()

    # ── memo de operaciones ──
    def reiniciar_cuentas(self) -> dict:
        with self._cerrojo:
            antes, self.cuentas = self.cuentas, {}
        return {k: {"reutilizados": v[0], "calculados": v[1]} for k, v in antes.items()}

    def contar(self, etapa: str, reutilizado: bool) -> None:
        with self._cerrojo:
            self.cuentas.setdefault(etapa, [0, 0])[0 if reutilizado else 1] += 1

    def leer(self, etapa: str, clave: str) -> bytes | None:
        with self._cerrojo:
            v = None
            if not self._disponible():
                v = self._ram.get(clave)
            else:
                try:
                    f = self.db.execute("SELECT valor FROM memo WHERE clave=?", (clave,)).fetchone()
                    if f and hashlib.sha256(f[0][SUMA:]).digest()[:SUMA] != f[0][:SUMA]:
                        print(f"Caché de fotos: un resultado guardado ({etapa}) estaba dañado; se calcula de nuevo.", flush=True)
                    elif f:
                        v = bytes(f[0][SUMA:])
                        self.db.execute("UPDATE memo SET usado=? WHERE clave=?", (time.time(), clave))
                except sqlite3.Error as ex:
                    self._fallo("leer", ex)
            if v is not None:
                self.contar(etapa, True)
            return v

    def guardar(self, etapa: str, clave: str, valor: bytes) -> None:
        with self._cerrojo:
            self.contar(etapa, False)
            if not self._disponible():
                if self._cerrada:
                    return
                self._ram_bytes += len(valor) - len(self._ram.pop(clave, b""))
                self._ram[clave] = valor
                while self._ram_bytes > min(self.limite, LIMITE_RAM) and self._ram:
                    self._ram_bytes -= len(self._ram.pop(next(iter(self._ram))))
            else:
                valor = hashlib.sha256(valor).digest()[:SUMA] + valor
                try:
                    self.db.execute("INSERT OR REPLACE INTO memo VALUES (?, ?, ?, ?, ?)", (clave, etapa, valor, len(valor), time.time()))
                    if etapa in CARAS:  # minutos de trabajo en el teléfono: si se corta ahí mismo, esto ya quedó
                        self.db.commit()
                except sqlite3.Error as ex:
                    self._fallo("guardar", ex)

    def confirmar(self) -> None:
        """Escribe al disco lo guardado (una vez por foto, no por operación) y respeta el límite de tamaño."""
        with self._cerrojo:
            if self.db is not None:
                try:
                    self.db.commit()
                    self._podar()
                except sqlite3.Error as ex:
                    self._fallo("escribir", ex)
                    if self.db is not None and self.db.in_transaction:
                        self.db.rollback()

    # ── biblioteca de fotos finales ──
    def ruta_final(self, sha: str, firma: str) -> Path:
        return self.carpeta / "biblioteca" / f"{sha}-{firma}.jpg"  # type: ignore[operator]

    def usar_final(self, sha: str | None, firma: str, destino: Path) -> dict | None:
        """Si esa foto ya se hizo con esa cadena, la deja en «destino» y devuelve lo que hizo la cadena; si no, None."""
        with self._cerrojo:
            if not sha or not self._disponible():
                return None
            try:
                f = self.db.execute("SELECT registro, suma FROM biblioteca WHERE sha=? AND firma=?", (sha, firma)).fetchone()
                if not f:
                    return None
                archivo = self.ruta_final(sha, firma)
                if not archivo.exists() or sha256_archivo(archivo) != f[1]:  # perdido, incompleto o dañado: se vuelve a hacer
                    print("Caché de fotos: una foto guardada faltaba o estaba dañada; se procesa de nuevo.", flush=True)
                    self.db.execute("DELETE FROM biblioteca WHERE sha=? AND firma=?", (sha, firma))
                    self.db.commit()
                    return None
                enlazar(archivo, destino)
                self.db.execute("UPDATE biblioteca SET usado=? WHERE sha=? AND firma=?", (time.time(), sha, firma))
                self.db.commit()
                return json.loads(f[0])
            except (sqlite3.Error, OSError, ValueError) as ex:
                self._fallo("reutilizar", ex)
                return None

    def guardar_final(self, sha: str | None, firma: str, archivo: Path, registro: dict) -> None:
        """Guarda la foto final (un enlace al mismo archivo, si el disco lo permite) y lo que hizo la cadena."""
        with self._cerrojo:
            if not sha or not self._disponible():
                return
            try:
                destino = self.ruta_final(sha, firma)
                enlazar(archivo, destino)
                self.db.execute("INSERT OR REPLACE INTO biblioteca VALUES (?, ?, ?, ?, ?, ?)",
                                (sha, firma, json.dumps(registro, ensure_ascii=False), sha256_archivo(archivo), destino.stat().st_size, time.time()))
                self.db.commit()
                self._podar()
            except (sqlite3.Error, OSError) as ex:
                self._fallo("guardar la foto final", ex)

    def conservar(self, shas: set[str]) -> int:
        """Se van de la biblioteca las fotos finales cuyo original ya no está en el catálogo ni en la papelera (una foto
        quitada para siempre no queda guardada aquí). Devuelve cuántas se fueron."""
        with self._cerrojo:
            if not self._disponible():
                return 0
            try:
                sobran = [(a, b) for a, b in self.db.execute("SELECT sha, firma FROM biblioteca").fetchall() if a not in shas]
                for a, b in sobran:
                    self.db.execute("DELETE FROM biblioteca WHERE sha=? AND firma=?", (a, b))
                    self.ruta_final(a, b).unlink(missing_ok=True)
                self.db.commit()
                return len(sobran)
            except (sqlite3.Error, OSError) as ex:
                self._fallo("limpiar", ex)
                return 0

    # ── tamaño ──
    def tamano(self) -> dict:
        with self._cerrojo:
            m, b = (len(self._ram), self._ram_bytes), (0, 0)
            if self.db is not None:
                try:
                    m = self.db.execute("SELECT COUNT(*), COALESCE(SUM(bytes), 0) FROM memo").fetchone()
                    b = self.db.execute("SELECT COUNT(*), COALESCE(SUM(bytes), 0) FROM biblioteca").fetchone()
                except sqlite3.Error as ex:
                    self._fallo("medir", ex)
        return {"operaciones": m[0], "bytesOperaciones": m[1], "fotos": b[0], "bytesFotos": b[1]}

    def _podar(self) -> None:
        """Con el cerrojo tomado: si se pasa del límite, se va lo que hace más tiempo no se usa (operaciones y fotos)."""
        m = self.db.execute("SELECT COALESCE(SUM(bytes), 0) FROM memo").fetchone()[0]
        b = self.db.execute("SELECT COALESCE(SUM(bytes), 0) FROM biblioteca").fetchone()[0]
        sobra = m + b - self.limite
        if sobra <= 0:
            return
        sobra += self.limite // 10  # un poco más de lo justo: no se poda en cada foto
        for tipo, a, b2, n, _ in self.db.execute("SELECT 'm', clave, '', bytes, usado FROM memo UNION ALL "
                                                 "SELECT 'b', sha, firma, bytes, usado FROM biblioteca ORDER BY 5").fetchall():
            if sobra <= 0:
                break
            if tipo == "m":
                self.db.execute("DELETE FROM memo WHERE clave=?", (a,))
            else:
                self.db.execute("DELETE FROM biblioteca WHERE sha=? AND firma=?", (a, b2))
                self.ruta_final(a, b2).unlink(missing_ok=True)
            sobra -= n
        self.db.commit()


def enlazar(origen: Path, destino: Path) -> None:
    """Deja en «destino» el mismo archivo que «origen»: un enlace duro (no ocupa el doble) o, si el sistema no lo permite,
    una copia. Siempre a un archivo aparte que luego reemplaza al destino: nunca se escribe DENTRO de un archivo que otra
    foto también usa."""
    destino.parent.mkdir(parents=True, exist_ok=True)
    parcial = destino.with_name(f"{destino.name}.{uuid.uuid4().hex[:8]}.parcial")
    try:
        try:
            os.link(origen, parcial)
        except (OSError, AttributeError, NotImplementedError):  # Android: Python ni siquiera trae os.link (medido en el S7)
            shutil.copyfile(origen, parcial)
        os.replace(parcial, destino)
    finally:
        parcial.unlink(missing_ok=True)  # (si los dos ya eran el mismo archivo, os.replace no quita el enlace parcial)
