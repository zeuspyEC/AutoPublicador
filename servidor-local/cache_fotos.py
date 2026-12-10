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
La caché nunca detiene el trabajo: si su base se daña o el disco se llena, se calcula como si no existiera.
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


def suma_de(archivo: Path) -> str:
    with open(archivo, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


CARAS = {"mascara", "relleno"}  # etapas que se escriben al disco apenas terminan (las demás, una vez por foto)


class CacheFotos:
    def __init__(self, carpeta: Path | None, limite_bytes: int | None = None):
        """carpeta None: solo en memoria mientras dure el proceso (pruebas), con un límite de 64 MB."""
        self.carpeta = carpeta
        self.limite = limite_bytes if limite_bytes is not None else LIMITE_BYTES if carpeta is not None else 64 * 1024 * 1024
        self._cerrojo = threading.RLock()
        self._ram: dict[str, bytes] = {}
        self._ram_bytes = 0
        self.cuentas: dict[str, list[int]] = {}  # etapa → [reutilizados, calculados] desde el último reiniciar_cuentas()
        self.db = None
        if carpeta is not None:
            (carpeta / "biblioteca").mkdir(parents=True, exist_ok=True)
            for f in (carpeta / "biblioteca").glob("*.parcial"):  # de un corte a mitad de una copia
                f.unlink(missing_ok=True)
            try:
                self._abrir()
            except sqlite3.DatabaseError as ex:  # base dañada (apagón) o de otra forma: es regenerable
                self._empezar_otra(ex)

    def _empezar_otra(self, motivo) -> None:
        print(f"Caché de fotos: se empieza otra base ({motivo}).", flush=True)
        self._cerrar()
        for f in ("cache.sqlite", "cache.sqlite-wal", "cache.sqlite-shm"):
            (self.carpeta / f).unlink(missing_ok=True)  # type: ignore[operator]
        self._abrir()

    def _fallo(self, que: str, ex: Exception) -> None:
        """Un error de la base nunca detiene el trabajo. Ocupada o sin espacio: se sigue sin ella esta vez. Dañada en
        marcha: se empieza otra; si no, fallaría en cada foto hasta que alguien reiniciara el servidor."""
        print(f"Caché de fotos: no se pudo {que} ({ex}); se calcula.", flush=True)
        if isinstance(ex, sqlite3.DatabaseError) and any(t in str(ex) for t in ("malformed", "not a database", "corrupt")):
            try:
                self._empezar_otra(ex)
            except (sqlite3.Error, OSError) as otra:
                print(f"Caché de fotos: no se pudo empezar otra base ({otra}); se sigue sin caché.", flush=True)
                self.db = None

    def _abrir(self) -> None:
        self.db = sqlite3.connect(self.carpeta / "cache.sqlite", check_same_thread=False)  # type: ignore[operator]
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=NORMAL")
        forma = self.db.execute("PRAGMA user_version").fetchone()[0]
        if forma not in (0, ESQUEMA):
            raise sqlite3.DatabaseError(f"tiene la forma {forma}, no la {ESQUEMA}")
        self.db.execute(f"PRAGMA user_version={ESQUEMA}")
        self.db.executescript("""
        CREATE TABLE IF NOT EXISTS memo (clave TEXT PRIMARY KEY, etapa TEXT NOT NULL, valor BLOB NOT NULL, bytes INTEGER NOT NULL, usado REAL NOT NULL);
        CREATE INDEX IF NOT EXISTS memo_usado ON memo (usado);
        CREATE TABLE IF NOT EXISTS biblioteca (sha TEXT NOT NULL, firma TEXT NOT NULL, registro TEXT NOT NULL, suma TEXT NOT NULL,
                                               bytes INTEGER NOT NULL, usado REAL NOT NULL, PRIMARY KEY (sha, firma));
        """)
        self.db.commit()

    def _cerrar(self) -> None:
        if self.db is not None:
            self.db.close()
            self.db = None

    def cerrar(self) -> None:
        with self._cerrojo:
            self._cerrar()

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
            if self.carpeta is None:
                v = self._ram.get(clave)
            elif self.db is not None:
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
            if self.carpeta is None:
                self._ram_bytes += len(valor) - len(self._ram.pop(clave, b""))
                self._ram[clave] = valor
                while self._ram_bytes > self.limite and self._ram:
                    self._ram_bytes -= len(self._ram.pop(next(iter(self._ram))))
            elif self.db is not None:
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
        if self.db is None or not sha:
            return None
        with self._cerrojo:
            try:
                f = self.db.execute("SELECT registro, suma FROM biblioteca WHERE sha=? AND firma=?", (sha, firma)).fetchone()
                if not f:
                    return None
                archivo = self.ruta_final(sha, firma)
                if not archivo.exists() or suma_de(archivo) != f[1]:  # perdido, incompleto o dañado: se vuelve a hacer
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
        if self.db is None or not sha:
            return
        with self._cerrojo:
            try:
                destino = self.ruta_final(sha, firma)
                enlazar(archivo, destino)
                self.db.execute("INSERT OR REPLACE INTO biblioteca VALUES (?, ?, ?, ?, ?, ?)",
                                (sha, firma, json.dumps(registro, ensure_ascii=False), suma_de(archivo), destino.stat().st_size, time.time()))
                self.db.commit()
                self._podar()
            except (sqlite3.Error, OSError) as ex:
                self._fallo("guardar la foto final", ex)

    def conservar(self, shas: set[str]) -> int:
        """Se van de la biblioteca las fotos finales cuyo original ya no está en el catálogo ni en la papelera (una foto
        quitada para siempre no queda guardada aquí). Devuelve cuántas se fueron."""
        if self.db is None:
            return 0
        with self._cerrojo:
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
            if self.db is None:
                return {"operaciones": len(self._ram), "bytesOperaciones": self._ram_bytes, "fotos": 0, "bytesFotos": 0}
            m = self.db.execute("SELECT COUNT(*), COALESCE(SUM(bytes), 0) FROM memo").fetchone()
            b = self.db.execute("SELECT COUNT(*), COALESCE(SUM(bytes), 0) FROM biblioteca").fetchone()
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
