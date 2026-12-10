"""Las tareas de fondo del servidor (fotos, encuadre, placas, carpeta compartida) no pueden morir calladas (v0.38).

Cada una corre bajo un vigilante, el ÚNICO que la enciende. Si termina sin que se le pida, falla o deja de dar señales:
anota la causa, avisa a la app y la vuelve a encender, cada vez más espaciado. Nunca hay dos a la vez: antes de encenderla
otra vez se comprueba que su hilo quedó libre. Un hilo atascado no se puede cortar desde Python: ahí lo único seguro es
reiniciar el servidor (lo decide servidor.py). Lo ya hecho no se repite: eso lo garantizan la base y la caché, no este archivo.
"""
from __future__ import annotations

import asyncio
import errno
import os
import sqlite3
import time
import traceback
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Awaitable, Callable

from comun import ahora_iso

ESPERAS_S = (30, 60, 120, 300, 600)  # antes de volver a encender, según los fallos seguidos
FALLIDA_TRAS = 3  # fallos sin ningún avance en medio: deja de decirse «recuperándose» (se sigue intentando)
SIN_SENALES_S = 900  # la operación más larga medida en el S7 dura 38 s; con el procesador frenado por calor, unos minutos
GRACIA_S = 90  # lo que se espera a que un hilo suelte lo que hacía
REVISAR_S = 5

CAUSAS = {
    "memoria": "se quedó sin memoria",
    "espacio": "se quedó sin espacio para guardar",
    "modelo": "un modelo no se pudo abrir",
    "base": "la base de datos no respondió",
    "bloqueo": "dejó de responder",
    "corte": "el servidor se cerró de golpe",
    "inesperado": "falló por algo inesperado",
}


def causa_de(ex: BaseException | None) -> str:
    """Qué pasó de verdad, mirando también el error que lo originó («no cargó el modelo» puede ser falta de memoria)."""
    causa, vistos = "inesperado", set()
    while ex is not None and id(ex) not in vistos:
        vistos.add(id(ex))
        texto = str(ex).lower()
        if isinstance(ex, MemoryError) or getattr(ex, "errno", None) == errno.ENOMEM or any(
                x in texto for x in ("bad_alloc", "bad allocation", "failed to allocate memory", "out of memory")):
            return "memoria"
        if getattr(ex, "errno", None) in (errno.ENOSPC, errno.EFBIG, getattr(errno, "EDQUOT", None)) or "disk is full" in texto:
            return "espacio"
        if type(ex).__name__ == "ErrorModelo":
            causa = "modelo"
        elif isinstance(ex, sqlite3.Error) and causa == "inesperado":
            causa = "base"
        ex = ex.__cause__ or ex.__context__
    return causa


def cerrar_hilos(lista, espera: float = 45) -> None:
    """Último paso al apagar, con la base ya cerrada: Python no termina hasta que cada hilo suelte, y uno atascado dejaría el
    proceso vivo ocupando la memoria junto al servidor nuevo. Pasada la espera (la operación más larga medida en el S7 dura 38 s)
    se corta: todo lo que se escribe va a un parcial, así que nada queda a medias."""
    hasta = time.monotonic() + espera
    for t in lista:
        for h in list(t.hilo._threads):
            h.join(max(0.0, hasta - time.monotonic()))
            if h.is_alive():
                print(f"Tarea «{t.nombre}»: su hilo no suelta; el proceso se cierra igual.", flush=True)
                os._exit(0)


class TareaDeFondo:
    """estado: "activa" · "recuperando" (falló y se vuelve a encender) · "fallida" (falla siempre, se sigue intentando) ·
    "bloqueada" (su hilo no suelta y no se puede reiniciar el servidor: hace falta una persona) · "apagada"."""

    def __init__(self, nombre: str, trabajo: Callable[["TareaDeFondo"], Awaitable[None]], *, al_cambiar: Callable[[], Awaitable[None]],
                 al_atascarse: Callable[["TareaDeFondo"], Awaitable[None]], soltar: Callable[[], None] | None = None,
                 liberar: Callable[[], None] | None = None, al_abrir_hilo: Callable[[], None] | None = None):
        """soltar: pide al hilo que deje lo que hace. liberar: suelta memoria (corre en el hilo, ya libre)."""
        self.nombre, self.trabajo = nombre, trabajo
        self._al_cambiar, self._al_atascarse, self._soltar, self._liberar = al_cambiar, al_atascarse, soltar, liberar
        self.hilo = ThreadPoolExecutor(1, thread_name_prefix=nombre, initializer=al_abrir_hilo)  # uno solo, siempre el mismo
        self.estado, self.causa, self.detalle = "apagada", None, None
        self.desde = ahora_iso()
        self.sucesos: deque[dict[str, Any]] = deque(maxlen=20)  # lo último que pasó, con su causa (para el panel y el registro)
        self.encendidas = 0
        self.atascada = False  # el vigilante la está cortando porque no da señales
        self._fallos = self._sin_avance = 0
        self._limite = 0.0
        self._vigilante: asyncio.Task | None = None

    # ── Lo que llama el trabajo ──
    def sigue(self, maximo: float | None = None) -> None:
        """Señal de vida: lo próximo se sabrá antes de «maximo» segundos (SIN_SENALES_S si no se dice). Se puede llamar desde el hilo."""
        self._limite = time.monotonic() + (SIN_SENALES_S if maximo is None else maximo)

    async def avanza(self) -> None:
        """Terminó algo de verdad (o comprobó que no hay nada por hacer): si venía de un fallo, ya está recuperada."""
        self._sin_avance = 0
        if self.estado != "activa":
            self._anotar("recuperada")
            await self._pasa("activa")

    async def en_hilo(self, funcion: Callable, *args) -> Any:
        return await asyncio.get_running_loop().run_in_executor(self.hilo, funcion, *args)

    async def viene_de_un_corte(self, detalle: str) -> None:
        """El proceso anterior murió a mitad de un trabajo: se dice hasta que termine el primero."""
        self._anotar("corte", detalle)
        await self._pasa("recuperando", "corte", detalle)

    # ── Encender y apagar ──
    def encender(self) -> None:
        if self._vigilante is not None and not self._vigilante.done():
            raise RuntimeError(f"la tarea «{self.nombre}» ya está encendida")
        self._vigilante = asyncio.create_task(self._vigilar(), name=f"vigilante-{self.nombre}")

    async def apagar(self) -> None:
        if self._soltar:
            self._soltar()  # la operación en curso termina y ahí se corta: el apagado no espera a toda la foto
        if self._vigilante is not None:
            self._vigilante.cancel()
            await asyncio.gather(self._vigilante, return_exceptions=True)
        self.estado = "apagada"
        self.hilo.shutdown(wait=False, cancel_futures=True)

    def resumen(self) -> dict:
        return {"estado": self.estado, "causa": self.causa, "detalle": self.detalle, "desde": self.desde, "encendidas": self.encendidas,
                "sucesos": list(self.sucesos)}

    # ── El vigilante ──
    async def _vigilar(self) -> None:
        await self._pasa("activa")
        while True:
            self.atascada = False
            self.encendidas += 1
            self.sigue()
            inicio = time.monotonic()
            hijo = asyncio.create_task(self.trabajo(self), name=self.nombre)
            try:
                while not hijo.done() and time.monotonic() < self._limite:
                    await asyncio.wait({hijo}, timeout=REVISAR_S)
                if not hijo.done():
                    self.atascada = True
                    if self._soltar:
                        self._soltar()
                    hijo.cancel()
                    await asyncio.wait({hijo}, timeout=REVISAR_S)
            except asyncio.CancelledError:  # se apaga el servidor
                hijo.cancel()
                await asyncio.gather(hijo, return_exceptions=True)
                raise
            if time.monotonic() - inicio >= ESPERAS_S[-1]:
                self._fallos = 0  # llevaba rato bien: este es un fallo nuevo
            ex = hijo.exception() if hijo.done() and not hijo.cancelled() else None
            causa = "bloqueo" if self.atascada else causa_de(ex)
            detalle = f"{type(ex).__name__}: {ex}"[:300] if ex else "sin señales" if self.atascada else "terminó sin que se le pidiera"
            if ex:
                traceback.print_exception(ex)
            self._fallos += 1
            self._sin_avance += 1
            self._anotar(causa, detalle)
            await self._pasa("recuperando" if self._sin_avance < FALLIDA_TRAS else "fallida", causa, detalle)
            if not (hijo.done() and await self._hilo_libre()):
                await self._al_atascarse(self)  # puede no volver (reinicia el servidor)
                await self._pasa("bloqueada", "bloqueo", detalle)
                while not (hijo.done() and await self._hilo_libre()):  # si un día suelta, se sigue sin ayuda
                    await asyncio.sleep(REVISAR_S)
                await self._pasa("recuperando", "bloqueo", detalle)
            if self._liberar:
                try:
                    await self.en_hilo(self._liberar)
                except Exception:
                    traceback.print_exc()
            await asyncio.sleep(ESPERAS_S[min(self._fallos, len(ESPERAS_S)) - 1])

    async def _hilo_libre(self) -> bool:
        try:
            await asyncio.wait_for(self.en_hilo(int), GRACIA_S)
            return True
        except TimeoutError:
            return False

    def _anotar(self, causa: str, detalle: str | None = None) -> None:
        self.sucesos.append({"momento": ahora_iso(), "causa": causa, "detalle": detalle})
        que = "se recuperó y sigue" if causa == "recuperada" else f"{CAUSAS[causa]} ({detalle})"
        print(f"Tarea «{self.nombre}»: {que}.", flush=True)

    async def _pasa(self, estado: str, causa: str | None = None, detalle: str | None = None) -> None:
        self.estado, self.causa, self.detalle, self.desde = estado, causa, detalle, ahora_iso()
        try:
            await self._al_cambiar()
        except Exception:  # avisar no puede tumbar al vigilante
            traceback.print_exc()
