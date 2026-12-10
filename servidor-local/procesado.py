"""Cadena de procesamiento de las fotos para Marketplace (v0.35).

Cada foto del catálogo pasa, en segundo plano, por una cadena de PASOS independientes. El resultado es una COPIA lista
para publicar («foto para Marketplace»); la original nunca se toca. La descarga del ZIP entrega siempre el resultado
final de la cadena, así que un paso nuevo (luz, nitidez, perspectiva…) mejora solo todas las fotos sin otro mecanismo:

    analisis  → dónde están el vehículo protagonista y las personas (YOLOX, el mismo detector y criterio del encuadre)
    encuadre  → recorte inteligente: el vehículo entero y centrado en proporción 4:3, moviendo el recorte para dejar
                fuera a las personas cuando se puede; sin vehículo claro (interior, motor, detalle) → foto completa
    personas  → decide ANTES de tocar la foto, por etapas (v0.38; regla: ante la duda, no se borra):
                1. entiende la escena: personas candidatas y objetos protegidos (vehículos, bicis y todo objeto que no sea
                   persona ni algo que ella lleve), una pasada YOLOX; si está instalado, D-FINE-S busca además personas
                   que YOLOX no ve (D-FINE nunca decide qué se protege);
                2. confirma a cada candidata con una segunda mirada de cerca (YOLOX sobre esa zona ampliada): si de cerca
                   resulta ser un vehículo se descarta; si no se confirma ni se explica, queda «Revisar». Un objeto solo
                   cuenta si lo ven las DOS miradas en el mismo lugar (de lejos, el muro o la reja del patio pueden parecer
                   «tren» o «camión»; de cerca no, y al revés);
                3. solo para las confirmadas corre SAM 2.1: máscara de cada persona (con lo que lleva: paraguas, bolso…),
                   de cada objeto confirmado cercano y de todo vehículo o bici que se vea cerca; la que se mezcla con uno
                   (no se pudo separar) o está DELANTE de uno (borrarla sería inventarlo) no se toca;
                4. LaMa rellena solo los píxeles de la persona; los protegidos vuelven byte a byte de la original;
                5. comprueba cada borrado de cerca: si la persona sigue ahí (aunque sea débil) o algún vehículo/bici dejó
                   de verse, ese borrado se DESHACE y la foto queda «Revisar»;
                6. pasadas siguientes (hasta 3): busca de nuevo en la foto ya editada, entera y en 4 zonas que se solapan
                   (una persona chica o cortada se ve con el doble de detalle). Lo ya visto no se reprocesa; lo que
                   aparece SOBRE un borrado es un rastro: ese borrado se deshace entero y la foto queda «Revisar»; las
                   personas nuevas pasan por las mismas etapas 2-5.
                Los modelos caros solo corren cuando hace falta: sin candidatas en el recorte no corren SAM ni LaMa.
    tamano    → aplica el recorte, lado mayor de 2048 px como máximo (nunca se agranda), JPEG sin metadatos

Agregar un paso = una clase con `nombre`, `version`, `descripcion` y `aplicar(trabajo, contexto)` en la lista PASOS.
Activarlo, desactivarlo o cambiar su versión cambia la FIRMA de la cadena: el servidor vuelve a procesar solo, una vez,
las fotos hechas con otra firma (lo mismo cuando se instala el modelo de relleno). Cada foto guarda qué hizo cada paso.

Nada se calcula dos veces (v0.38, cache_fotos.py): la foto final se guarda por el contenido del archivo y la firma (la
misma foto en otro vehículo sale al instante), la foto al terminar cada paso se guarda por el original y los pasos hasta
ahí (cambiar o agregar un paso no repite los anteriores) y cada operación de un modelo (detector, máscara de SAM, relleno de LaMa)
se guarda por sus entradas EXACTAS: si cambia una regla, solo se recalcula lo que esa regla cambió. Reutilizar un
resultado guardado da exactamente la misma foto que calcularlo.

Reglas del dueño que respeta (CONTEXTO §6): nada a mano, nunca un recorte equivocado (sin vehículo claro no se recorta),
la foto original nunca se toca, sin servicios externos (todo corre en el propio servidor).
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import struct
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

import cache_fotos as cf
import encuadre as enc

try:  # dependencias opcionales: sin ellas la cadena no corre y las fotos quedan «pendientes» (el catálogo sigue igual)
    import numpy as np
    from PIL import Image, ImageFilter, ImageOps, __version__ as VERSION_PIL
except ImportError:  # pragma: no cover - depende del equipo
    np = Image = ImageFilter = ImageOps = None  # type: ignore[assignment]
    VERSION_PIL = ""

# LaMa (Suvorov et al., Samsung AI; Apache-2.0), exportado a ONNX por Carve (huggingface.co/Carve/LaMa-ONNX, lama_fp32.onnx).
# Opcional: pesa 208 MB y necesita ~1 GB de memoria. Sin él, las personas que no se pueden dejar fuera del recorte quedan
# visibles y anotadas; al instalarlo cambia la firma y las fotos se vuelven a procesar solas.
RELLENO_SHA256 = "1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6"
RELLENO_URL = "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx"
LADO_RELLENO = 512  # el modelo trabaja en 512 × 512
CONTEXTO_RELLENO = 2.2  # LaMa mira un cuadrado 2,2 × el hueco: necesita fondo real alrededor para inventar bien
# SAM 2.1 Hiera-tiny (Meta, Apache-2.0), exportado a ONNX por cstr (huggingface.co/cstr/sam2.1-hiera-tiny-ONNX; conversión
# de formato verificada contra PyTorch). Va en modelos/sam2.1-tiny/. Opcional, junto con el relleno: sin él, el borrado
# usa cajas y no toca a las personas junto al vehículo. Elegido tras compararlo con Grounding DINO, detectron2, YOLO-seg y
# MobileSAM (licencias, peso y CPU): bitácora v0.36.0.
SEGMENTADOR_SHA256 = {"encoder.onnx": "4fda6e68561e27808cedffa8689749a622bba5f11ba66f4ca4e3a8a9f6360db5",
                      "decoder.onnx": "0ae944e08e55814c19afa4d143ef07b1a3dbad2decd77c15ec3ab220b9f57247"}
SEGMENTADOR_URL = "https://huggingface.co/cstr/sam2.1-hiera-tiny-ONNX/resolve/main/"
CELDAS_MASCARA = 256  # SAM devuelve la máscara en 256 × 256: en una foto de 1600 px cada celda son ~6 px de precisión
LADO_SEGMENTACION = 1024  # el codificador ve la foto a 1024 × 1024
MEDIA_SAM, DESVIO_SAM = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)

PROPORCION = (4, 3)  # ancho : alto de las fotos con vehículo (Marketplace las muestra apaisadas)
PERSONA_CHICA = 0.06  # menos del 6 % del alto de la foto final: la app avisa que está lejos (solo es texto)
LADO_MAXIMO = 2048
CALIDAD_JPEG = 90
ACERCAMIENTO_MAXIMO = 2.0  # el recorte nunca es menor que la mitad de la foto (no se pixela)
AIRE = (0.82, 0.80)  # el vehículo ocupa como mucho el 82 % del ancho y el 80 % del alto del recorte (que respire)
ROCE_MAXIMO = 0.25  # una persona que apenas roza la caja del vehículo (≤ 25 % de ella dentro) se borra igual, sin tocar el vehículo
PUNTAJE_PERSONA = 0.45  # medido con las 317 fotos reales: por debajo aparecen asientos y sombras
# Etapas 2 y 5 (mirada de cerca). Convenciones generales de detección, no ajustadas a nuestras fotos: misma persona = IoU
# > 0,5 (criterio COCO); «es ese vehículo» = son el mismo objeto: cada caja cubre al menos la mitad de la otra (una persona
# chica delante de un carro grande NO cuenta: el carro la cubre, pero ella no cubre al carro → queda «Revisar»).
MISMO_OBJETO = 0.5
CERCA_LADO = 2.0  # la zona que se mira de cerca: un cuadrado de 2 × el lado mayor de la persona, centrado en ella
# Etapa 3. SAM separa limpio a una persona de un vehículo (medido: ≤ 1,3 % de solape) o no los separa en absoluto
# (motos tomadas por personas: 85-99 %). Cualquier valor entre ~15 % y ~80 % da las mismas decisiones; se usa uno bajo.
SOLAPE_DUDOSO = 0.05  # más del 5 % de la persona dentro de algún objeto protegido: no se separaron; no se toca
TAPA_VEHICULO = 0.03  # más del 3 % de la persona con vehículo a ambos lados (fila o columna): está DELANTE del carro
# Confianza propia de SAM sobre su máscara (el IoU que predice): el valor por defecto que publica Meta para SAM 2 (0,8).
# Una máscara poco fiable no se borra. (La «estabilidad» que Meta usa para filtrar máscaras de una rejilla de puntos se
# probó y no sirve con cajas: en COCO rechazaba 59 de 78 personas bien recortadas; bitácora v0.37.0.)
SAM_IOU_MINIMO = 0.8
MAX_PIXELES = enc.MAX_PIXELES
# D-FINE-S (Peng et al., Apache-2.0), exportado a ONNX por onnx-community (huggingface.co/onnx-community/dfine_s_coco-ONNX,
# onnx/model.onnx, 41,5 MB). Opcional y SOLO para encontrar personas que YOLOX-tiny no ve (oscuras, chicas, de espaldas):
# nunca decide qué objetos se protegen (probado: sus objetos sueltos bloqueaban borrados buenos; bitácora v0.38.0).
DETECTOR_PERSONAS_SHA256 = "cd8a49a945feda6d28c6304ae8ae85c2759ba1d78a5a83a22c5ce8db82ef7238"
DETECTOR_PERSONAS_URL = "https://huggingface.co/onnx-community/dfine_s_coco-ONNX/resolve/main/onnx/model.onnx"
LADO_DETECTOR_PERSONAS = 640
PUNTAJE_DFINE = 0.5  # umbral habitual de los detectores DETR
RODADOS = {1, 2, 3, 5, 7}  # bici, carro, moto, bus, camión (COCO): lo que una persona puede tapar y no se puede inventar
PUNTAJE_DEBIL = 0.25  # etapa 5: una persona que se sigue viendo aunque sea débil = el borrado no quedó limpio
MARGEN_ANGOSTO, MARGEN_ANCHO = 0.03, 0.07  # borde que se borra alrededor de la persona (fracción de su alto); dentro de
#   la caja de un vehículo u objeto protegido solo el angosto (el ancho dejaba manchas de la carrocería: foto real 15)
PASADAS_MAXIMAS = 3  # etapa 6: detección → borrado → nueva detección → validación, hasta 3 veces
SOLAPE_ZONAS = 0.25  # las 4 zonas de la búsqueda se solapan un 25 % (nadie queda partido justo en el borde)
PEDAZO = 0.6  # una caja con >= 60 % de su área dentro de una ya vista es un pedazo de esa persona (no es otra)
INDICIO = 0.05  # D-FINE en la foto entera: desde este puntaje hay «indicio» de una persona y se busca de cerca en su zona
#   (medido en las 317 reales: con 0,05 las búsquedas por zona bajan 46 % y no se pierde ninguna de las 20 personas que
#   solo se ven por zonas; con 0,10 ya se perdían 2 y con 0,15, 5)
RASTRO = 0.10  # una «persona» con > 10 % de su caja sobre píxeles ya borrados es el rastro de ese borrado
# Cada etapa tiene SU versión y solo invalida lo suyo. OPERACIONES: cómo se prepara la entrada o se lee la salida de un modelo
# (subirla descarta los resultados guardados de esa operación y de ninguna otra). REGLAS: lo que se decide con esos resultados
# (subirla vuelve a decidir las fotos, pero ningún modelo corre de nuevo salvo que la regla le pida algo distinto).
OPERACIONES = {"deteccion": 1, "mascara": 1, "relleno": 1}
REGLAS = {"deteccion": 1, "proteccion": 1, "borrado": 1, "validacion": 1}
VERSION_ESTADO = 1  # forma en que se guarda la foto al terminar cada paso (guardar_estado)
ETAPAS = {  # lo que la app muestra mientras se prepara una foto: cada una corresponde a una operación real
    "abriendo": "Analizando la fotografía",
    "detectando": "Detectando el vehículo, personas y objetos",
    "encuadrando": "Optimizando el encuadre",
    "confirmando": "Confirmando cada persona de cerca",
    "separando": "Separando personas y vehículos",
    "borrando": "Eliminando personas y reconstruyendo el fondo",
    "verificando": "Verificando que los vehículos estén intactos",
    "buscando": "Buscando personas que hayan quedado",
    "guardando": "Guardando la fotografía lista",
}


# Cada persona candidata termina en UN destino (QuitarPersonas lo anota en «detalle»): «borrada», «vehiculo» (de cerca era
# un vehículo u otro objeto), «descartada» (de cerca no hay persona), «fuera» (la sacó el encuadre final) o «visible», con
# uno de estos motivos. La clave es la cuenta del registro que sube; el texto es lo que muestra la app en «Por revisar».
MOTIVOS = {
    "noConfirmadas": "Podría ser una persona: no se distingue con seguridad",
    "juntoVehiculo": "Persona detrás, delante o dentro de un vehículo: borrarla podría dañarlo",
    "dudosas": "Persona pegada a un vehículo u otro objeto: no se pudo separar con seguridad",
    "tapanVehiculo": "Persona delante del vehículo: borrarla obligaría a inventar la carrocería",
    "tapaOtroVehiculo": "Persona delante de otro vehículo: borrarla obligaría a inventarlo",
    "sinFondo": "Persona muy grande o cortada por el borde: no hay fondo para rellenar",
    "sinModelo": "Persona en la foto: este servidor no tiene instalado el modelo que las borra",
    "personaSigue": "Se probó a borrarla, pero quedaba parte de la persona: se dejó como estaba",
    "objetoPerdido": "Se probó a borrarla, pero se dañaba un objeto: se dejó como estaba",
    "rastro": "Se borró, pero quedaba una marca: se devolvió la foto original en ese lugar",
    "sinVehiculo": "Se ve a alguien: en fotos de interior o de detalle no se borra a nadie",
}


def disponible() -> bool:
    return np is not None and Image is not None


# ───────────────────────────── Datos que recorren la cadena ─────────────────────────────

Caja = tuple[float, float, float, float]  # x1, y1, x2, y2 en píxeles de la foto (ya girada según su EXIF)


class Interrumpido(Exception):
    """Se pidió parar entre dos operaciones. No es un fallo de la foto: se retoma después, con lo ya calculado."""


@dataclass
class Trabajo:
    imagen: Any  # PIL.Image en RGB, girada según su EXIF
    vehiculo: Caja | None = None  # caja del vehículo protagonista (sin margen)
    foco: Caja | None = None  # lo que siempre debe verse (vehículo con margen, como el encuadre de la app)
    personas: list[tuple[Caja, float]] = field(default_factory=list)
    protegidos: list[Caja] = field(default_factory=list)  # vehículos y demás objetos de la escena: el borrado nunca los toca
    recorte: Caja | None = None  # None = foto completa
    registro: list[dict] = field(default_factory=list)  # qué hizo cada paso (se guarda con la foto)
    rodados: list[Caja] = field(default_factory=list)  # bicis, carros, motos, buses y camiones que ve la foto entera
    avisar: Any = None  # avisar({"etapa": …}): progreso real para la app (None: sin aviso)
    detener: Any = None  # threading.Event: el servidor se apaga (se corta entre operaciones; lo hecho ya está en la caché)
    candidatas: list[Caja] = field(default_factory=list)  # las candidatas de la última pasada del paso «personas»
    ya_vistas: list[Caja] = field(default_factory=list)  # personas de pasadas anteriores que se dejaron (etapa 5 no las confunde)

    def etapa(self, nombre: str, **detalle) -> None:
        if self.detener is not None and self.detener.is_set():
            raise Interrumpido("el servidor se está apagando")
        if self.avisar:
            self.avisar({"etapa": nombre, "texto": ETAPAS[nombre], **detalle})

    @property
    def ancho(self) -> int:
        return self.imagen.width

    @property
    def alto(self) -> int:
        return self.imagen.height


class Contexto:
    """Lo que los pasos comparten y se carga UNA vez (en el hilo de la cadena): los modelos y la caché.

    residentes: SAM y LaMa quedan cargados entre fotos (equipo con memoria de sobra, p. ej. la PC: ahorra ~7 s por foto
    con personas). En el teléfono no: no caben junto al detector (medido en el S7: Android cerró el proceso) y se
    sueltan después de cada uso. cache: cache_fotos.CacheFotos (None: una en memoria, solo para este proceso)."""

    def __init__(self, ruta_detector: Path | None, ruta_relleno: Path | None = None, hilos: int = 2, ruta_segmentador: Path | None = None,
                 ruta_personas: Path | None = None, cache: "cf.CacheFotos | None" = None, residentes: bool = False, juntos: bool = False):
        self.ruta_detector = ruta_detector if ruta_detector and ruta_detector.exists() and enc.disponible() else None
        self.ruta_relleno = ruta_relleno if ruta_relleno and ruta_relleno.exists() and disponible() else None
        self.ruta_segmentador = ruta_segmentador if ruta_segmentador and all((ruta_segmentador / n).exists() for n in SEGMENTADOR_SHA256) and disponible() else None
        self.ruta_personas = ruta_personas if ruta_personas and ruta_personas.exists() and enc.disponible() else None
        # juntos (el servidor): SAM, LaMa y D-FINE se instalan como un conjunto. Si hay uno y falta otro (se borró, una descarga
        # a medias), NO se sigue con un método peor: la foto que necesite el que falta espera (ErrorModelo) hasta repararlo
        partes = [(p, p.exists()) for r in (ruta_relleno, ruta_personas, *((ruta_segmentador / n for n in SEGMENTADOR_SHA256) if ruta_segmentador else ()))
                  if (p := r)]
        if juntos and disponible() and any(hay for _, hay in partes) and not all(hay for _, hay in partes):
            self.ruta_relleno, self.ruta_segmentador, self.ruta_personas = ruta_relleno, ruta_segmentador, ruta_personas
        self.hilos = hilos
        self.cache = cache if cache is not None else cf.CacheFotos(None)
        self.residentes = residentes
        self.detener = threading.Event()
        self._detector = None
        self._relleno = None
        self._segmentador = None
        self._personas = None

    @property
    def hay_detector_personas(self) -> bool:
        return self.ruta_personas is not None

    def detector_personas(self):
        if self._personas is None and self.ruta_personas:
            try:
                self._personas = DetectorPersonas(self.ruta_personas, self.hilos)
            except Exception as ex:
                raise enc.ErrorModelo(f"detector de personas: {ex}") from ex
        return self._personas

    def modelo(self, cual: str):
        return self.detector() if cual == "yolox" else self.detector_personas()

    def id_modelo(self, cual: str) -> str:
        """Qué modelo exacto da un resultado (para la caché): su SHA-256, la versión de ONNX Runtime y los hilos (con otra
        versión u otros hilos los decimales pueden cambiar: no se mezclan). Los modelos de las pruebas, por objeto."""
        obj = {"yolox": self._detector, "dfine": self._personas, "sam": self._segmentador, "lama": self._relleno}[cual]
        real = {"yolox": enc.Detector, "dfine": DetectorPersonas, "sam": Segmentador, "lama": Relleno}[cual]
        if obj is not None and not isinstance(obj, real):
            return f"prueba:{type(obj).__name__}:{id(obj)}"
        sha = {"yolox": enc.MODELO_SHA256, "dfine": DETECTOR_PERSONAS_SHA256, "sam": ",".join(sorted(SEGMENTADOR_SHA256.values())),
               "lama": RELLENO_SHA256}[cual]
        return f"{cual}:{sha}:{getattr(enc.ort, '__version__', '')}:{self.hilos}"

    def rellenar(self, imagen, quitar, proteger):
        return rellenar(imagen, quitar, proteger, self.relleno, self.cache, self.id_modelo("lama"))

    @property
    def hay_segmentador(self) -> bool:
        return self.ruta_segmentador is not None

    @property
    def hay_detector(self) -> bool:
        return self.ruta_detector is not None

    @property
    def hay_relleno(self) -> bool:
        return self.ruta_relleno is not None

    def detector(self):
        if self._detector is None and self.ruta_detector:
            try:
                self._detector = enc.Detector(self.ruta_detector, hilos=self.hilos)
            except Exception as ex:  # memoria, archivo dañado: no es culpa de la foto (se reintenta después)
                raise enc.ErrorModelo(f"detector: {ex}") from ex
        return self._detector

    def relleno(self):
        if self._relleno is None and self.ruta_relleno:
            try:
                self._relleno = Relleno(self.ruta_relleno, self.hilos, liviana=not self.residentes)
            except Exception as ex:
                raise enc.ErrorModelo(f"relleno: {ex}") from ex
        return self._relleno

    def liberar_pesados(self) -> None:
        """Suelta SAM y LaMa (~1 GB juntos). Solo ~8 % de las fotos los usa: en el teléfono no pueden quedar cargados junto al
        detector (medido en el S7: con los tres a la vez Android cerró el proceso). Se vuelven a cargar cuando hagan falta.
        Con modelos residentes (PC) no se sueltan."""
        if self.residentes:
            return
        self._segmentador = self._relleno = None
        import gc
        gc.collect()

    def liberar_todo(self) -> None:
        """Sin trabajo pendiente (o en pausa), el teléfono recupera también la memoria de los detectores (~350 MB en el S7).
        Volver a cargarlos cuesta un par de segundos. Con modelos residentes (PC) no se sueltan."""
        if not self.residentes:
            self._detector = self._personas = None
            self.liberar_pesados()

    def memoria_minima(self) -> int:
        """Lo que tiene que haber libre para empezar una foto sin arriesgar que Android cierre el servidor."""
        return 0 if self.residentes else MEMORIA_BORRADO if self.hay_segmentador and self.hay_relleno else MEMORIA_SIMPLE

    def segmentador(self):
        if self._segmentador is None and self.ruta_segmentador:
            try:
                self._segmentador = Segmentador(self.ruta_segmentador, self.hilos, residente=self.residentes)
            except Exception as ex:
                raise enc.ErrorModelo(f"segmentador: {ex}") from ex
        return self._segmentador


class Paso(Protocol):
    nombre: str
    version: int
    descripcion: str

    def aplicar(self, t: Trabajo, ctx: Contexto) -> None: ...


# ───────────────────────────── Pasos ─────────────────────────────

class Analisis:
    nombre, version = "analisis", enc.VERSION_ENCUADRE  # mismo criterio que el encuadre de la app: si sube, se rehace
    descripcion = "Busca el vehículo protagonista y las personas (YOLOX, en el propio servidor)"
    modelos = ("yolox",)

    def config(self) -> dict:
        return {"operaciones": {"deteccion": OPERACIONES["deteccion"]}}

    def aplicar(self, t: Trabajo, ctx: Contexto) -> None:
        det = ctx.detector()
        if det is None:
            t.registro.append({"paso": self.nombre, "resultado": "sin detector: foto completa"})
            return
        t.etapa("detectando")
        # El detector ve la foto a 832 px como mucho, igual que encuadre.analizar() (mismas cajas que el encuadre de la app)
        chica = t.imagen.copy()
        chica.thumbnail((det.lado * 2, det.lado * 2))
        k = t.ancho / chica.width
        vehiculos, personas, protegidos = Vista(ctx, chica).escena()
        p = enc.protagonista(vehiculos, chica.width, chica.height)
        if p is not None:
            t.vehiculo = (p.x1 * k, p.y1 * k, p.x2 * k, p.y2 * k)
            f = enc.foco_de(p, chica.width, chica.height)
            t.foco = (f["x"] * t.ancho, f["y"] * t.alto, (f["x"] + f["w"]) * t.ancho, (f["y"] + f["h"]) * t.alto)
        t.personas = [((d.x1 * k, d.y1 * k, d.x2 * k, d.y2 * k), d.puntaje) for d in personas if d.puntaje >= PUNTAJE_PERSONA]
        t.protegidos = [(d.x1 * k, d.y1 * k, d.x2 * k, d.y2 * k) for d in protegidos]
        t.rodados = [(d.x1 * k, d.y1 * k, d.x2 * k, d.y2 * k) for d in protegidos if d.clase in RODADOS]
        t.registro.append({"paso": self.nombre, "vehiculo": enc.VEHICULOS[p.clase] if p else None,
                           "puntaje": round(p.puntaje, 3) if p else None, "personas": len(t.personas)})


class Encuadre:
    nombre, version = "encuadre", 1
    descripcion = "Recorta y centra el vehículo entero en 4:3, dejando fuera a las personas cuando se puede"

    def __init__(self, proporcion: tuple[int, int] = PROPORCION):
        self.proporcion = proporcion

    def config(self) -> dict:
        return {"proporcion": list(self.proporcion)}

    def aplicar(self, t: Trabajo, ctx: Contexto) -> None:
        t.etapa("encuadrando")
        if t.foco is None:
            t.registro.append({"paso": self.nombre, "resultado": "foto completa (sin vehículo claro: interior, motor o detalle)"})
            return
        t.recorte = recorte_inteligente(t.ancho, t.alto, t.foco, [c for c, _ in t.personas], self.proporcion[0] / self.proporcion[1], t.vehiculo)
        x1, y1, x2, y2 = t.recorte
        fuera = sum(1 for c, _ in t.personas if area(interseccion(c, t.recorte)) == 0)
        t.registro.append({"paso": self.nombre, "recorte": [round(x1 / t.ancho, 4), round(y1 / t.alto, 4), round((x2 - x1) / t.ancho, 4), round((y2 - y1) / t.alto, 4)],
                           "personasFuera": fuera})


class QuitarPersonas:
    nombre, version = "personas", 4
    descripcion = ("Borra personas solo cuando está seguro: entiende la escena, confirma a cada persona de cerca, separa píxel a "
                   "píxel personas y vehículos (SAM 2.1), rellena solo la persona (LaMa), comprueba el resultado y vuelve a "
                   "buscar en la foto ya editada (hasta 3 pasadas); si duda, no borra")
    modelos = ("yolox", "dfine", "sam", "lama")

    def config(self) -> dict:
        return {"operaciones": dict(OPERACIONES), "reglas": dict(REGLAS)}

    def aplicar(self, t: Trabajo, ctx: Contexto) -> None:
        """Pasada 1 (etapas 1-5) y, con relleno instalado, las pasadas siguientes (etapa 6): detección → borrado → nueva
        detección → validación, hasta que una búsqueda no encuentra nada nuevo o se llega a PASADAS_MAXIMAS. Al final, si
        alguien sigue visible, se prueba si otro encuadre del vehículo entero lo deja fuera."""
        original = np.asarray(t.imagen)
        if not t.foco:
            t.registro.append(self._sin_vehiculo(t, ctx))
            return
        r = self._pasada(t, ctx, None)
        r["pasadas"] = 1
        t.registro.append(r)
        if not ctx.hay_relleno:
            return
        vistas = list(t.candidatas)
        revisada = None  # huella de la foto en la última búsqueda
        for paso in range(2, PASADAS_MAXIMAS + 1):
            actual = huella_imagen(t.imagen)
            if actual == revisada:
                break  # la foto no cambió desde la última búsqueda: buscar otra vez daría exactamente lo mismo
            revisada = actual
            t.etapa("buscando", pasada=paso)
            cambiado = (np.asarray(t.imagen) != original).any(axis=2)
            nuevas, rastros = personas_restantes(t, ctx, vistas, cambiado, r)
            if rastros:
                self._deshacer(t, r, original, cambiado, rastros)
                vistas += rastros
            if not nuevas:
                break
            t.ya_vistas = list(vistas)
            try:
                r2 = self._pasada(t, ctx, nuevas)
            finally:
                t.ya_vistas = []
            r["metodo"] = r["metodo"] or r2["metodo"]
            r["detalle"] += [{**d, "pasada": paso} for d in r2.pop("detalle")]
            for e, cuentas in r2.pop("etapas").items():
                for c2, v in cuentas.items():
                    if c2 != "v":
                        r["etapas"][e][c2] += v
            for c2, v in r2.items():
                if isinstance(v, int) and c2 != "visibles":
                    r[c2] = r.get(c2, 0) + v
            r["pasadas"] = paso
            r.setdefault("porPasada", {})[str(paso)] = {c2: v for c2, v in r2.items() if isinstance(v, int) and v}
            vistas += nuevas
        if visibles(r):
            self._reencuadrar(t, ctx, r, vistas, original)
        r["visibles"] = len(visibles(r))

    @staticmethod
    def _nuevo(t: Trabajo) -> dict:
        return {"paso": "personas", "metodo": None, "candidatas": 0, "quitadas": 0, "vehiculos": 0, "noConfirmadas": 0,
                "tapanVehiculo": 0, "dudosas": 0, "sinVerificar": 0, "visibles": 0, "detalle": [], "tamano": [t.ancho, t.alto],
                "etapas": {"deteccion": {"v": REGLAS["deteccion"], "candidatas": 0, "confirmadas": 0},
                           "proteccion": {"v": REGLAS["proteccion"], "revisadas": 0, "separables": 0},
                           "borrado": {"v": REGLAS["borrado"], "intentos": 0},
                           "validacion": {"v": REGLAS["validacion"], "aprobados": 0, "deshechos": 0}}}

    def _sin_vehiculo(self, t: Trabajo, ctx: Contexto) -> dict:
        """Interior, motor o detalle: no se borra a nadie. Con D-FINE (que no confunde los asientos con personas tanto como
        YOLOX), si ve a alguien y de cerca se confirma, queda anotado para «Revisar»: antes nadie miraba estas fotos."""
        r = self._nuevo(t)
        if not ctx.hay_detector or not ctx.hay_detector_personas:
            return r
        for c in personas_dfine(t, ctx, PUNTAJE_DFINE):
            r["candidatas"] += 1
            m = mirar_de_cerca(ctx, t.imagen, c)
            anotar(r, c, *(("visible", "sinVehiculo") if m.persona else ("descartada",)))
        r["visibles"] = len(visibles(r))
        return r

    @staticmethod
    def _deshacer(t: Trabajo, r: dict, original, cambiado, rastros: list[Caja]) -> None:
        """Un rastro sobre un borrado: ese borrado no quedó limpio → se deshace ENTERO (toda la región editada que toca el
        rastro vuelve, píxel a píxel, a la original) y las personas de ahí dejan de contar como borradas: «Revisar»."""
        region = np.zeros_like(cambiado)
        for b in rastros:
            region[int(max(0, b[1])):int(min(t.alto, b[3])), int(max(0, b[0])):int(min(t.ancho, b[2]))] = True
        region &= cambiado
        while True:
            mayor = dilatar(region, 3) & cambiado
            if mayor.sum() == region.sum():
                break
            region = mayor
        arr = np.asarray(t.imagen).copy()
        arr[region] = original[region]
        t.imagen = Image.fromarray(arr)
        devueltas = 0
        for d in r["detalle"]:
            if d["destino"] != "borrada":
                continue
            x1, y1, x2, y2 = (int(max(0, v)) for v in d["caja"])
            tocado = cambiado[y1:y2 + 1, x1:x2 + 1]
            if tocado.any() and region[y1:y2 + 1, x1:x2 + 1].sum() >= 0.5 * tocado.sum():
                d["destino"], d["motivo"] = "visible", "rastro"
                devueltas += 1
        r["quitadas"] -= devueltas
        r["rastro"] = r.get("rastro", 0) + devueltas
        r["fantasmas"] = r.get("fantasmas", 0) + len(rastros)
        r["borradosDeshechos"] = r.get("borradosDeshechos", 0) + devueltas

    @staticmethod
    def _reencuadrar(t: Trabajo, ctx: Contexto, r: dict, vistas: list[Caja], original) -> None:
        """El encuadre se eligió antes de conocer a todas las personas. Con las que quedaron, ¿hay otro recorte del mismo
        tamaño, con el vehículo entero, que deje a alguna fuera? Solo se usa si saca a alguien, no mete a nadie conocido
        y una búsqueda en ese recorte no encuentra a nadie nuevo."""
        paso = next((p for p in t.registro if p.get("paso") == "encuadre"), None)
        if not t.recorte or not t.foco or paso is None or not paso.get("recorte"):
            return
        quedan = visibles(r)
        dentro = lambda c, z: area(interseccion(tuple(c), z)) > 0.01 * area(tuple(c))
        afuera = [c for c, _ in t.personas if not dentro(c, t.recorte)]
        w, h = t.recorte[2] - t.recorte[0], t.recorte[3] - t.recorte[1]
        nuevo = recorte_inteligente(t.ancho, t.alto, t.foco, [tuple(d["caja"]) for d in quedan] + afuera, w / h, t.vehiculo)
        sacadas = [d for d in quedan if area(interseccion(tuple(d["caja"]), nuevo)) == 0]  # ni un pedazo de ella
        if not sacadas or any(dentro(c, nuevo) for c in afuera):
            return
        anterior, t.recorte = t.recorte, nuevo
        if any(personas_restantes(t, ctx, vistas, (np.asarray(t.imagen) != original).any(axis=2), r)):
            t.recorte = anterior  # en lo que entraría a la foto hay alguien más: se queda el encuadre de siempre
            return
        for d in sacadas:
            d["destino"] = "fuera"
        r["sacadasPorEncuadre"] = len(sacadas)
        x1, y1, x2, y2 = nuevo
        paso["recorte"] = [round(x1 / t.ancho, 4), round(y1 / t.alto, 4), round((x2 - x1) / t.ancho, 4), round((y2 - y1) / t.alto, 4)]
        paso["personasFuera"] = paso.get("personasFuera", 0) + len(sacadas)

    def _pasada(self, t: Trabajo, ctx: Contexto, forzadas: list[Caja] | None) -> dict:
        """Etapas 1-5 sobre la foto actual. forzadas: las personas nuevas de una búsqueda (pasadas 2+), en vez de la escena."""
        r = self._nuevo(t)
        # Etapa 1: la escena. Solo cuentan las candidatas que quedan dentro del recorte (las de afuera ya las sacó el encuadre)
        zona = t.recorte or (0.0, 0.0, float(t.ancho), float(t.alto))
        candidatas = [c for c, _ in t.personas if area(interseccion(c, zona)) > 0.01 * area(c)] if forzadas is None else []
        solo_otro = list(forzadas or [])  # personas que la detección principal (YOLOX, foto entera) no vio
        if forzadas is None and ctx.hay_detector_personas:
            for b in personas_dfine(t, ctx, PUNTAJE_DFINE):
                if all(iou(b, c) <= MISMO_OBJETO for c, _ in t.personas) and area(interseccion(b, zona)) > 0.01 * area(b):
                    solo_otro.append(b)
        candidatas += solo_otro
        r["candidatas"] = len(candidatas)
        t.candidatas = list(candidatas)
        if not candidatas:
            return r
        # Etapa 2: segunda mirada de cerca a cada candidata (barata: el mismo YOLOX ya cargado, en una zona chica)
        t.etapa("confirmando")
        confirmadas: list[tuple[Caja, Mirada]] = []
        for c in candidatas:
            m = mirar_de_cerca(ctx, t.imagen, c)
            m.objetos = objetos_confirmados(t, m)
            if c in solo_otro:
                # La vio solo D-FINE o una pasada siguiente. Si su centro cae en la caja de un vehículo puede ser una moto, un
                # asiento o un dibujo en el vidrio… o una persona de verdad detrás del carro (foto real: un hombre en
                # la puerta): no se borra, pero si de cerca se ve una persona, aunque sea débil, SIEMPRE queda «Revisar»
                centro = ((c[0] + c[2]) / 2, (c[1] + c[3]) / 2)
                en_vehiculo = any(q[0] <= centro[0] <= q[2] and q[1] <= centro[1] <= q[3] for q in m.rodados + m.rodados_d)
                if m.persona and not en_vehiculo:
                    confirmadas.append((c, m))
                    r["dfine"] = r.get("dfine", 0) + 1
                elif m.persona:
                    anotar(r, c, "visible", "juntoVehiculo")
                elif m.posible:
                    anotar(r, c, "visible", "noConfirmadas")
                else:
                    anotar(r, c, "vehiculo" if en_vehiculo else "descartada")
                continue
            if m.persona:
                confirmadas.append((c, m))
            elif any(area(interseccion(p, c)) >= MISMO_OBJETO * max(area(c), area(p)) for p in m.objetos):
                anotar(r, c, "vehiculo")  # de cerca era un vehículo u otro objeto: no es persona (ni se borra ni pide revisión)
            else:
                anotar(r, c, "visible", "noConfirmadas")  # ni persona ni vehículo con seguridad: no se toca y queda «Revisar»
        r["etapas"]["deteccion"].update(candidatas=len(candidatas), confirmadas=len(confirmadas))
        if confirmadas and not ctx.hay_relleno:
            for c, _ in confirmadas:
                anotar(r, c, "visible", "sinModelo")
        elif confirmadas and ctx.hay_segmentador and t.vehiculo:
            self._con_mascaras(t, ctx, confirmadas, candidatas, r)
        elif confirmadas:
            self._con_cajas(t, ctx, confirmadas, candidatas, r)
        if len(r["detalle"]) != r["candidatas"]:  # pragma: no cover - error de programación
            raise RuntimeError("una persona candidata quedó sin destino")
        r["visibles"] = len(visibles(r))
        return r

    def _con_mascaras(self, t: Trabajo, ctx: Contexto, confirmadas: list[tuple[Caja, "Mirada"]], candidatas: list[Caja], r: dict) -> None:
        r["metodo"] = "mascaras"
        try:
            borrar, proteger = self._proteger(t, ctx, confirmadas, r)
            # Etapas 4 y 5 por GRUPO: las personas que se superponen se borran juntas (borrando una, la otra quedaría y la
            # comprobación la vería «todavía ahí»)
            for grupo in agrupar(borrar):
                quitar = np.zeros_like(proteger)
                for _, _, q in grupo:
                    quitar |= q
                if len(grupo) > 1 and not hay_fondo_alrededor(quitar):
                    for c, _, _ in grupo:
                        anotar(r, c, "visible", "sinFondo")
                    continue
                t.etapa("borrando")
                self._borrar_y_comprobar(t, ctx, [(c, m) for c, m, _ in grupo], candidatas,
                                         lambda im: ctx.rellenar(im, quitar, proteger), proteger, r)
        finally:
            ctx.liberar_pesados()

    @staticmethod
    def _proteger(t: Trabajo, ctx: Contexto, confirmadas: list[tuple[Caja, "Mirada"]], r: dict) -> tuple[list, Any]:
        """Etapa 3, protección: no toca la foto. Devuelve a quién se puede borrar sin dañar nada (persona, mirada, píxeles que
        se quitarían) y los píxeles protegidos; a las demás les anota por qué no."""
        # Máscaras de las personas confirmadas y de todo lo protegido cerca de ellas (el protagonista siempre).
        # SAM se carga, se usa y se suelta antes de LaMa: en el teléfono no caben los dos a la vez. Las máscaras que ya
        # están en la caché (misma foto, misma caja, mismo modelo) no hacen correr SAM.
        t.etapa("separando")
        cercanos: list[Caja] = []
        for _, m in confirmadas:
            cercanos += [p for p in m.objetos if all(iou(p, q) <= 0.7 for q in cercanos)]
        mascaras = Mascaras(ctx, t.imagen)
        objetos = [mascaras.mascara(p) for p in cercanos]
        protegido = np.zeros((t.alto, t.ancho), bool)
        for o in objetos:
            protegido |= o
        personas = []
        for c, mi in confirmadas:
            mp, cal = mascaras.mascara_y_calidad(c)
            for a in mi.accesorios:  # lo que lleva (paraguas, bolso, mochila) se va con ella: SAM, con su caja, lo deja afuera
                if area(interseccion(a, c)) >= 0.5 * area(a):
                    mp = mp | mascaras.mascara(a)
            personas.append((c, mi, mp, cal))
        # Todo vehículo o bici que se vea cerca (una mirada basta, caja entera): delante de uno no se borra aunque no
        # esté confirmado (un carro real borroso de fondo no se puede inventar: fotos reales 03 y 12)
        otros: list[tuple[Caja, Any]] = []
        vistos: list[Caja] = []
        for _, m in confirmadas:
            vistos += [q for q in t.rodados if interseccion(q, m.zona)] + m.rodados
        for q in vistos:
            if all(iou(q, o) <= 0.7 for o in cercanos + [o2 for o2, _ in otros]):
                otros.append((q, mascaras.mascara(q)))  # sin mínimo de calidad: para NO borrar basta la sospecha
        mascaras.soltar()
        proteger = dilatar(protegido, max(2, round(t.ancho / 800)))  # 2-3 px de colchón alrededor de la carrocería
        borrar: list[tuple[Caja, Mirada, Any]] = []
        for c, mirada, m, calidad in personas:
            n = int(m.sum())
            if n == 0 or calidad < SAM_IOU_MINIMO or (m & protegido).sum() > SOLAPE_DUDOSO * n:
                anotar(r, c, "visible", "dudosas")  # máscara poco fiable o mezclada con un vehículo/bici: no se separaron con seguridad
                continue
            # Delante de UN objeto = ese objeto a ambos lados (de dos objetos distintos, uno a cada lado, solo está entre
            # ellos). Solo cuentan los píxeles que se borrarían: los que la máscara de la persona pisa de un objeto (un
            # espejo junto a ella) nunca se tocan y no significan que lo tape
            if any(encerrados(m & ~proteger, o).sum() > TAPA_VEHICULO * n for o in objetos):
                anotar(r, c, "visible", "tapanVehiculo")
                continue
            if any((m & mq).sum() > SOLAPE_DUDOSO * n for _, mq in otros):
                anotar(r, c, "visible", "dudosas")  # mezclada con un vehículo/bici visto: SAM no los separó
                continue
            if any(encerrados(m & ~proteger & ~mq, mq).sum() > TAPA_VEHICULO * n for _, mq in otros):
                anotar(r, c, "visible", "tapaOtroVehiculo")  # delante de otro vehículo: borrarla lo inventaría
                continue
            alto = c[3] - c[1]
            angosto = dilatar(m, max(3, round(alto * MARGEN_ANGOSTO)))
            # El borde de la máscara no es más preciso que su celda: en una persona chica, 3 px dejaban el contorno del pelo o
            # la gorra (dos fotos reales)
            celda = -(-max(t.ancho, t.alto) // CELDAS_MASCARA)
            ancho = dilatar(m, max(celda, round(alto * MARGEN_ANCHO))) & ~mascara_de_cajas(t.ancho, t.alto, cercanos)
            quitar = (angosto | ancho) & ~proteger  # su borde, nunca lo protegido
            for _, mq in otros:
                quitar &= ~(mq & ~m)  # lo que el borde pisaría de un vehículo/bici visto no se toca
            if (m & ~quitar).sum() > SOLAPE_DUDOSO * n:
                # Lo pegado a un vehículo no se borra: si es más que un borde, quedaría un pedazo de persona flotando (fotos
                # reales: media mujer junto a una furgoneta). Es todo o nada
                anotar(r, c, "visible", "dudosas")
                continue
            if not hay_fondo_alrededor(quitar):
                anotar(r, c, "visible", "sinFondo")
                continue
            borrar.append((c, mirada, quitar))
        r["etapas"]["proteccion"].update(revisadas=len(confirmadas), separables=len(borrar))
        return borrar, proteger

    def _con_cajas(self, t: Trabajo, ctx: Contexto, confirmadas: list[tuple[Caja, "Mirada"]], candidatas: list[Caja], r: dict) -> None:
        """Sin segmentación: se borra la caja de la persona menos las cajas de lo protegido; la que pisa la caja del
        vehículo más que un roce no se toca (sin máscara no se sabe si lo tapa)."""
        r["metodo"] = "cajas"
        try:
            for c, mirada in confirmadas:
                if t.vehiculo and area(interseccion(c, t.vehiculo)) > ROCE_MAXIMO * area(c):
                    anotar(r, c, "visible", "dudosas")
                    continue
                cajas = list(mirada.objetos)
                if not hay_fondo_alrededor(mascara_de_cajas(t.ancho, t.alto, [c])):
                    anotar(r, c, "visible", "sinFondo")
                    continue
                t.etapa("borrando")
                self._borrar_y_comprobar(t, ctx, [(c, mirada)], candidatas, lambda im: borrar_caja(ctx, im, c, cajas),
                                         mascara_de_cajas(t.ancho, t.alto, cajas), r)
        finally:
            ctx.liberar_pesados()

    @staticmethod
    def _borrar_y_comprobar(t: Trabajo, ctx: Contexto, grupo: list[tuple[Caja, "Mirada"]], candidatas: list[Caja], borrar,
                            proteger, r: dict) -> None:
        """Etapas 4 y 5 para un grupo de personas: se borra, se valida (validar_borrado) y, si algo no cuadra, se deshace."""
        r["etapas"]["borrado"]["intentos"] += 1
        previa = t.imagen
        nueva = borrar(previa)
        if not np.array_equal(np.asarray(previa)[proteger], np.asarray(nueva)[proteger]):  # pragma: no cover - error de programación
            raise RuntimeError("el borrado cambió píxeles protegidos")
        t.etapa("verificando")
        problema = validar_borrado(ctx, nueva, grupo, candidatas + t.ya_vistas)
        r["etapas"]["validacion"]["deshechos" if problema else "aprobados"] += 1
        if problema is None:
            t.imagen = nueva
        for c, _ in grupo:  # con un problema la foto queda como estaba (y anotado por qué)
            anotar(r, c, *(("visible", problema) if problema else ("borrada",)))


def validar_borrado(ctx: Contexto, nueva, grupo: list[tuple[Caja, "Mirada"]], conocidas: list[Caja]) -> str | None:
    """Etapa 5: mira de cerca la foto ya editada y dice si el borrado se acepta (None) o por qué no. No edita nada.
    «personaSigue»: el detector ve una persona (aunque sea débil) en el lugar de alguna del grupo (sin contar a las
    conocidas que no se iban a borrar: las otras candidatas y las de pasadas anteriores que se dejaron).
    «objetoPerdido»: un objeto confirmado que la mirada de cerca VEÍA antes ya no se ve."""
    cajas = [c for c, _ in grupo]
    todo = (min(c[0] for c in cajas), min(c[1] for c in cajas), max(c[2] for c in cajas), max(c[3] for c in cajas))
    despues = mirar_de_cerca(ctx, nueva, todo)
    otras = [c for c in conocidas if all(iou(c, g) <= MISMO_OBJETO for g in cajas)]
    if any(any(c[0] <= (p[0] + p[2]) / 2 <= c[2] and c[1] <= (p[1] + p[3]) / 2 <= c[3] for c in cajas)
           and all(iou(p, o) <= MISMO_OBJETO for o in otras) for p in despues.personas + despues.debiles):
        return "personaSigue"
    for _, antes in grupo:
        vistos = [q for q in antes.protegidos if any(iou(q, recortar(p, antes.zona)) > MISMO_OBJETO for p in antes.objetos)]
        if any(all(iou(q, recortar(d, antes.zona)) <= MISMO_OBJETO for d in despues.protegidos) for q in vistos):
            return "objetoPerdido"
    return None


def anotar(r: dict, c: Caja, destino: str, motivo: str | None = None) -> None:
    """El destino de UNA candidata: sube su cuenta y queda en el detalle (dónde está y por qué). Ninguna se calla."""
    if destino == "visible":
        cuenta = {"personaSigue": "sinVerificar", "objetoPerdido": "sinVerificar"}.get(motivo, motivo)
        r[cuenta] = r.get(cuenta, 0) + 1
        if cuenta != motivo:
            r[motivo] = r.get(motivo, 0) + 1
    else:
        cuenta = {"borrada": "quitadas", "vehiculo": "vehiculos", "descartada": "descartadas"}[destino]
        r[cuenta] = r.get(cuenta, 0) + 1
    r["detalle"].append({"caja": [round(float(v), 1) for v in c], "destino": destino, **({"motivo": motivo} if motivo else {})})


def visibles(r: dict) -> list[dict]:
    return [d for d in r.get("detalle") or [] if d["destino"] == "visible"]


def motivos_para_revisar(pasos: list[dict]) -> list[dict]:
    """Para la app: cada persona que sigue en la foto final, con el motivo y su caja (x, y, ancho y alto en fracciones de la
    foto FINAL). Un registro de una versión anterior, sin detalle, da la lista vacía."""
    por = {p.get("paso"): p for p in pasos}
    per = por.get("personas") or {}
    tam = per.get("tamano")
    if not tam:
        return []
    rx, ry, rw, rh = (por.get("encuadre") or {}).get("recorte") or (0, 0, 1, 1)
    salida = []
    for d in visibles(per):
        x1, y1, x2, y2 = (v / tam[i % 2] for i, v in enumerate(d["caja"]))
        x1, x2 = (min(1.0, max(0.0, (v - rx) / rw)) for v in (x1, x2))
        y1, y2 = (min(1.0, max(0.0, (v - ry) / rh)) for v in (y1, y2))
        salida.append({"motivo": d["motivo"], "texto": MOTIVOS[d["motivo"]] + (" (muy pequeña, al fondo)" if y2 - y1 < PERSONA_CHICA else ""),
                       "caja": [round(x1, 4), round(y1, 4), round(x2 - x1, 4), round(y2 - y1, 4)]})
    return sorted(salida, key=lambda m: -m["caja"][2] * m["caja"][3])  # primero la que más se ve


def personas_dfine(t: Trabajo, ctx: Contexto, umbral: float) -> list[Caja]:
    """Personas que D-FINE ve en la foto entera (a 832 px, como la mira YOLOX)."""
    chica = t.imagen.copy()
    chica.thumbnail((ctx.detector().lado * 2, ctx.detector().lado * 2))
    k = t.ancho / chica.width
    return [(d.x1 * k, d.y1 * k, d.x2 * k, d.y2 * k) for d in Vista(ctx, chica, "dfine").sel([enc.PERSONA], umbral)]


def personas_restantes(t: Trabajo, ctx: Contexto, vistas: list[Caja], cambiado, r: dict | None = None) -> tuple[list[Caja], list[Caja]]:
    """Etapa 6: (nuevas, rastros) en la foto ya editada. Se mira la foto entera (como la pasada 1) y 2 × 2 zonas del recorte
    que se solapan, cada una a su propia resolución. No vuelve lo ya visto: la misma caja (IoU > 0,5) o un pedazo de ella
    (las cortadas por el borde de una zona). Lo que cae sobre píxeles ya borrados es un rastro de ese borrado.
    Cada imagen se mira con la caché: una zona que no cambió desde la búsqueda anterior no vuelve a correr ningún modelo.
    Una zona solo se mira si hay motivo: en ella se editó algo (hay que comprobar que quedó limpio) o D-FINE, en la foto
    entera, sospecha de alguien que todavía no se vio (INDICIO). Sin D-FINE no hay de dónde sacar indicios: se miran todas."""
    zona = t.recorte or (0.0, 0.0, float(t.ancho), float(t.alto))
    modelos = ["yolox"] + (["dfine"] if ctx.hay_detector_personas else [])
    cajas: list[Caja] = []

    def personas_de(img) -> list:
        salida = [d for d in Vista(ctx, img).sel([enc.PERSONA], 0.35) if d.puntaje >= PUNTAJE_PERSONA]
        if "dfine" in modelos:
            salida += Vista(ctx, img, "dfine").sel([enc.PERSONA], PUNTAJE_DFINE)
        return salida

    chica = t.imagen.copy()
    chica.thumbnail((ctx.detector().lado * 2, ctx.detector().lado * 2))
    k = t.ancho / chica.width
    cajas += [(d.x1 * k, d.y1 * k, d.x2 * k, d.y2 * k) for d in personas_de(chica)]
    ya = lambda b, otras: any(iou(b, v) > MISMO_OBJETO or area(interseccion(b, v)) >= PEDAZO * area(b) for v in otras)
    indicios = [b for b in personas_dfine(t, ctx, INDICIO) if not ya(b, vistas)] if "dfine" in modelos else None
    w, h = zona[2] - zona[0], zona[3] - zona[1]
    tw, th = w / (2 - SOLAPE_ZONAS), h / (2 - SOLAPE_ZONAS)
    for i in range(2):
        for j in range(2):
            x0, y0 = zona[0] + i * (w - tw), zona[1] + j * (h - th)
            z = (round(x0), round(y0), round(x0 + tw), round(y0 + th))
            con_motivo = (indicios is None or bool(cambiado[max(0, z[1]):z[3], max(0, z[0]):z[2]].any())
                          or any(area(interseccion(b, z)) >= 0.5 * area(b) for b in indicios))
            if r is not None:
                cuenta = "zonasMiradas" if con_motivo else "zonasSinIndicio"
                r[cuenta] = r.get(cuenta, 0) + 1
            if not con_motivo:
                continue
            cajas += [(d.x1 + z[0], d.y1 + z[1], d.x2 + z[0], d.y2 + z[1]) for d in personas_de(t.imagen.crop(z))]
    nuevas: list[Caja] = []
    rastros: list[Caja] = []
    for b in cajas:
        if area(interseccion(b, zona)) <= 0.01 * area(b):
            continue
        if ya(b, vistas + nuevas + rastros):
            continue
        x1, y1, x2, y2 = (int(max(0, b[0])), int(max(0, b[1])), int(min(t.ancho, b[2])), int(min(t.alto, b[3])))
        if x2 > x1 and y2 > y1 and cambiado[y1:y2, x1:x2].mean() > RASTRO:
            rastros.append(b)
        else:
            nuevas.append(b)
    return nuevas, rastros


def agrupar(items: list) -> list[list]:
    """Agrupa (caja, …) cuyas cajas se tocan, también en cadena (A toca B y B toca C → un grupo)."""
    grupos: list[list] = []
    for it in items:
        juntos = [g for g in grupos if any(interseccion(it[0], o[0]) for o in g)]
        nuevo = [it] + [o for g in juntos for o in g]
        grupos = [g for g in grupos if g not in juntos] + [nuevo]
    return grupos


class Tamano:
    nombre, version = "tamano", 1
    descripcion = "Aplica el recorte y deja el lado mayor en 2048 px como máximo, sin metadatos"

    def __init__(self, lado_maximo: int = LADO_MAXIMO):
        self.lado_maximo = lado_maximo

    def config(self) -> dict:
        return {"ladoMaximo": self.lado_maximo}

    def aplicar(self, t: Trabajo, ctx: Contexto) -> None:
        t.etapa("guardando")
        if t.recorte:
            t.imagen = t.imagen.crop(tuple(round(v) for v in t.recorte))
        if max(t.imagen.size) > self.lado_maximo:
            escala = self.lado_maximo / max(t.imagen.size)
            t.imagen = t.imagen.resize((round(t.imagen.width * escala), round(t.imagen.height * escala)), Image.LANCZOS)
        t.registro.append({"paso": self.nombre, "ancho": t.imagen.width, "alto": t.imagen.height})


# El orden importa: un paso nuevo (p. ej. luz o nitidez) va antes de «tamano».
PASOS: list[Paso] = [Analisis(), Encuadre(), QuitarPersonas(), Tamano()]


# ───────────────────────────── Configuración y firma ─────────────────────────────

def leer_config(carpeta_datos: Path) -> dict:
    """Ajustes opcionales en datos/procesado.json, p. ej. {"pasos": {"personas": false}}. Mal escrito = por defecto."""
    try:
        c = json.loads((carpeta_datos / "procesado.json").read_text(encoding="utf-8"))
        return c if isinstance(c, dict) else {}
    except (OSError, ValueError):
        return {}


def pasos_activos(config: dict) -> list[Paso]:
    """Los pasos de PASOS que no se apagaron, con sus ajustes de datos/procesado.json («ajustes»: {"encuadre":
    {"proporcion": [1, 1]}, "tamano": {"ladoMaximo": 1600}}). Un ajuste fuera de rango se ignora (queda el de siempre)."""
    apagados = {k for k, v in (config.get("pasos") or {}).items() if v is False}
    ajustes = config.get("ajustes") if isinstance(config.get("ajustes"), dict) else {}
    activos = []
    for p in PASOS:
        if p.nombre in apagados and p.nombre not in ("analisis", "tamano"):  # sin esos dos no hay foto
            continue
        a = ajustes.get(p.nombre) if isinstance(ajustes.get(p.nombre), dict) else {}
        prop = a.get("proporcion")
        lado = a.get("ladoMaximo")
        if isinstance(p, Encuadre) and isinstance(prop, list) and len(prop) == 2 and all(isinstance(x, int) and 1 <= x <= 32 for x in prop):
            p = Encuadre(tuple(prop))
        elif isinstance(p, Tamano) and isinstance(lado, int) and 320 <= lado <= 8192:
            p = Tamano(lado)
        activos.append(p)
    return activos


def firma(pasos: list[Paso], ctx: Contexto) -> str:
    """Identifica la cadena: pasos activos, sus versiones y ajustes, y qué modelos hay. Si cambia, se reprocesa (lo que no
    cambió sale de la caché). La caché y los modelos residentes no entran: no cambian el resultado."""
    partes = [{"paso": p.nombre, "v": p.version, **(p.config() if hasattr(p, "config") else {})} for p in pasos]
    partes.append({"detector": ctx.hay_detector, "relleno": ctx.hay_relleno, "segmentador": ctx.hay_segmentador,
                   **({"personas": True} if ctx.hay_detector_personas else {})})
    return hashlib.sha256(json.dumps(partes, sort_keys=True).encode()).hexdigest()[:16]


def describir(pasos: list[Paso], ctx: Contexto) -> list[dict]:
    """Para la app y el panel: qué pasos corren y si les falta algo."""
    falta = {"analisis": None if ctx.hay_detector else "falta el modelo del detector",
             "personas": "sin modelo de relleno: las personas que no quedan fuera del recorte se ven" if not ctx.hay_relleno
             else "sin segmentación: las personas junto al vehículo no se borran" if not ctx.hay_segmentador
             else None if ctx.hay_detector_personas else "sin el segundo detector (D-FINE): algunas personas oscuras o chicas no se ven"}
    return [{"nombre": p.nombre, "version": p.version, "descripcion": p.descripcion, "aviso": falta.get(p.nombre)} for p in pasos]


# ───────────────────────────── Procesar una foto ─────────────────────────────

def abrir(ruta: Path):
    im = Image.open(ruta)
    if im.width * im.height > MAX_PIXELES:
        im.close()
        raise ValueError("la foto tiene demasiados píxeles")
    im = ImageOps.exif_transpose(im)
    return im.convert("RGB")


CAMPOS_ESTADO = ("vehiculo", "foco", "personas", "protegidos", "recorte", "registro", "rodados")


def clave_estado(sha: str, pasos: list[Paso], ctx: Contexto) -> str:
    """La foto original + los pasos hasta aquí: versión y ajustes de cada uno y los modelos que ESE paso usa. Cambiar un paso
    (o un modelo) invalida su estado y los que vienen después; los de antes siguen valiendo."""
    hay = {"yolox": ctx.hay_detector, "dfine": ctx.hay_detector_personas, "sam": ctx.hay_segmentador, "lama": ctx.hay_relleno}
    return cf.huella("estado", VERSION_ESTADO, VERSION_PIL, sha, [
        {"paso": p.nombre, "v": p.version, "config": p.config() if hasattr(p, "config") else {},
         "modelos": [ctx.id_modelo(m) for m in getattr(p, "modelos", ()) if hay[m]]} for p in pasos])


def guardar_estado(clave: str, t: Trabajo, original, ctx: Contexto) -> None:
    """Lo que sabe la cadena en este punto y, si la foto ya cambió, solo el rectángulo que cambió (PNG, sin pérdida)."""
    datos: dict[str, Any] = {c: getattr(t, c) for c in CAMPOS_ESTADO}
    parche = b""
    if t.imagen is not original:
        cambio = (np.asarray(t.imagen) != np.asarray(original)).any(axis=2)
        if cambio.any():
            ys, xs = np.nonzero(cambio.any(axis=1))[0], np.nonzero(cambio.any(axis=0))[0]
            zona = [int(xs[0]), int(ys[0]), int(xs[-1]) + 1, int(ys[-1]) + 1]
            salida = io.BytesIO()
            t.imagen.crop(tuple(zona)).save(salida, "PNG", compress_level=3)
            datos["zona"], parche = zona, salida.getvalue()
    cabeza = json.dumps(datos).encode()
    ctx.cache.guardar("estado", clave, len(cabeza).to_bytes(4, "big") + cabeza + parche)


def retomar_estado(clave: str, t: Trabajo, ctx: Contexto) -> bool:
    guardado = ctx.cache.leer("estado", clave)
    if guardado is None:
        return False
    n = int.from_bytes(guardado[:4], "big")
    d = json.loads(guardado[4:4 + n])
    caja = lambda c: tuple(c) if c is not None else None
    t.vehiculo, t.foco, t.recorte = caja(d["vehiculo"]), caja(d["foco"]), caja(d["recorte"])
    t.personas = [(tuple(c), p) for c, p in d["personas"]]
    t.protegidos, t.rodados = [tuple(c) for c in d["protegidos"]], [tuple(c) for c in d["rodados"]]
    t.registro = d["registro"]
    if d.get("zona"):
        t.imagen = t.imagen.copy()
        with Image.open(io.BytesIO(guardado[4 + n:])) as im:
            t.imagen.paste(im.convert("RGB"), tuple(d["zona"][:2]))
    return True


def prioridad_baja() -> None:
    """El hilo de la cadena (y los que abren los modelos, que la heredan) cede el procesador a todo lo demás: las consultas
    del catálogo pasan primero. Solo Linux/Android, donde la prioridad es de cada hilo."""
    try:
        if hasattr(os, "setpriority"):
            os.setpriority(os.PRIO_PROCESS, threading.get_native_id(), PRIORIDAD)
    except OSError as ex:
        print(f"Fotos para Marketplace: no se pudo bajar la prioridad ({ex}).", flush=True)


def procesar(origen: Path, destino: Path, pasos: list[Paso], ctx: Contexto, avisar=None) -> dict:
    """Corre la cadena y guarda la foto para Marketplace en «destino» (escritura atómica). Devuelve lo que hizo cada paso y
    cuántas operaciones de modelos salieron de la caché («reutilizado»). avisar({"etapa", "texto", …}): progreso real.
    enc.ErrorModelo si un modelo no carga (no es culpa de la foto); cualquier otra excepción = la foto no se pudo."""
    inicio = time.monotonic()
    ctx.cache.reiniciar_cuentas()
    if avisar:
        avisar({"etapa": "abriendo", "texto": ETAPAS["abriendo"]})
    t = Trabajo(imagen=abrir(origen), avisar=avisar, detener=ctx.detener)
    original, sha = t.imagen, cf.suma_de(origen)
    hechos = 0
    try:
        # Se sigue desde el último paso cuyo resultado todavía vale. El último no se guarda: su resultado es la foto final
        claves = [clave_estado(sha, pasos[:i + 1], ctx) for i in range(len(pasos) - 1)]
        for i in reversed(range(len(claves))):
            if retomar_estado(claves[i], t, ctx):
                hechos = i + 1
                break
        for i, p in enumerate(pasos[hechos:], hechos):
            p.aplicar(t, ctx)
            if i < len(claves):
                guardar_estado(claves[i], t, original, ctx)
    finally:
        ctx.cache.confirmar()  # lo calculado queda guardado aunque la foto falle después (el reintento lo aprovecha)
    destino.parent.mkdir(parents=True, exist_ok=True)
    parcial = destino.with_name(f"{destino.name}.{uuid.uuid4().hex[:8]}.parcial")
    try:
        with parcial.open("wb") as f:
            t.imagen.save(f, "JPEG", quality=CALIDAD_JPEG, optimize=True, progressive=True)  # sin exif: sin GPS ni datos del teléfono
            f.flush()
            os.fsync(f.fileno())  # un apagón no puede dejar el nombre final con el contenido a medias
        parcial.replace(destino)
    finally:
        parcial.unlink(missing_ok=True)  # disco lleno u otro fallo: no queda basura (si salió bien, ya no existe)
    return {"pasos": t.registro, "ancho": t.imagen.width, "alto": t.imagen.height, "bytes": destino.stat().st_size,
            "suma": cf.suma_de(destino), "original": sha, "pasosReutilizados": [p.nombre for p in pasos[:hechos]],
            "ms": round((time.monotonic() - inicio) * 1000), "reutilizado": ctx.cache.reiniciar_cuentas()}


# ───────────────────────────── Geometría ─────────────────────────────

def area(c: Caja | None) -> float:
    return 0.0 if c is None else max(0.0, c[2] - c[0]) * max(0.0, c[3] - c[1])


def interseccion(a: Caja, b: Caja) -> Caja | None:
    x1, y1, x2, y2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    return (x1, y1, x2, y2) if x2 > x1 and y2 > y1 else None


def iou(a: Caja, b: Caja) -> float:
    i = area(interseccion(a, b))
    return i / (area(a) + area(b) - i) if i else 0.0


# ───────────────────────────── Máscaras ─────────────────────────────

def dilatar(m, r: int):
    """Agranda una máscara r píxeles en todas direcciones (cuadrado de lado 2r+1, igual que MaxFilter). Separable y solo en
    la ventana de la máscara: en una foto de 12 MP es cientos de veces más rápido que filtrar la foto entera."""
    if r <= 0 or not m.any():
        return m
    ys, xs = np.nonzero(np.any(m, axis=1))[0], np.nonzero(np.any(m, axis=0))[0]
    y1, y2 = max(0, ys[0] - r), min(m.shape[0], ys[-1] + r + 1)
    x1, x2 = max(0, xs[0] - r), min(m.shape[1], xs[-1] + r + 1)
    v = m[y1:y2, x1:x2]
    h = v.copy()
    for d in range(1, r + 1):  # horizontal
        h[:, d:] |= v[:, :-d]
        h[:, :-d] |= v[:, d:]
    w = h.copy()
    for d in range(1, r + 1):  # vertical
        w[d:, :] |= h[:-d, :]
        w[:-d, :] |= h[d:, :]
    salida = np.zeros_like(m)
    salida[y1:y2, x1:x2] = w
    return salida


def encerrados(persona, vehiculo):
    """Píxeles de la persona con vehículo a ambos lados en su columna o en su fila: la persona está DELANTE del vehículo
    (lo tapa). Detrás o al lado, el vehículo queda de un solo lado."""
    arriba = np.maximum.accumulate(vehiculo, axis=0)
    abajo = np.maximum.accumulate(vehiculo[::-1], axis=0)[::-1]
    izquierda = np.maximum.accumulate(vehiculo, axis=1)
    derecha = np.maximum.accumulate(vehiculo[:, ::-1], axis=1)[:, ::-1]
    return persona & ((arriba & abajo) | (izquierda & derecha))


@dataclass
class Mirada:
    """Lo que el detector ve en la zona de una persona candidata, en coordenadas de la foto."""
    zona: Caja
    persona: bool  # de cerca sigue siendo una persona (la misma caja)
    personas: list[Caja]
    protegidos: list[Caja]  # lo que ve de cerca (sin confirmar)
    objetos: list[Caja] = field(default_factory=list)  # confirmados por las dos miradas (+ el protagonista): los que se protegen
    rodados: list[Caja] = field(default_factory=list)  # vehículos y bicis que YOLOX ve de cerca (sin confirmar)
    rodados_d: list[Caja] = field(default_factory=list)  # los que ve D-FINE de cerca (solo para descartar candidatas)
    accesorios: list[Caja] = field(default_factory=list)  # paraguas, bolsos, mochilas, maletas, corbatas
    debiles: list[Caja] = field(default_factory=list)  # personas desde PUNTAJE_DEBIL (etapa 5)
    posible: bool = False  # de cerca algún detector ve una persona ahí, aunque sea débil (desde PUNTAJE_DEBIL)


def mirar_de_cerca(ctx: Contexto, imagen, c: Caja) -> Mirada:
    """Segunda mirada: el detector ve solo la zona de la candidata (un cuadrado de 2 × su lado mayor), así que la ve con
    más detalle que en la foto entera. Medido en las fotos reales: las motos que de lejos parecían personas, de cerca son
    motos (persona 0 en las 6); las personas reales siguen siéndolo (0,72-0,91)."""
    lado = max(c[2] - c[0], c[3] - c[1]) * CERCA_LADO
    cx, cy = (c[0] + c[2]) / 2, (c[1] + c[3]) / 2
    zona = (max(0.0, cx - lado / 2), max(0.0, cy - lado / 2), min(float(imagen.width), cx + lado / 2), min(float(imagen.height), cy + lado / 2))
    recorte = imagen.crop(tuple(round(v) for v in zona))
    vista = Vista(ctx, recorte)  # UNA corrida de YOLOX: escena, accesorios y personas débiles salen de la misma salida
    _, ps, prot = vista.escena()
    mover = lambda d: (d.x1 + zona[0], d.y1 + zona[1], d.x2 + zona[0], d.y2 + zona[1])
    personas = [mover(d) for d in ps if d.puntaje >= PUNTAJE_PERSONA]
    protegidos = [mover(d) for d in prot]  # todo objeto que el detector vea (desde 0,25): mejor proteger de más
    m = Mirada(zona=zona, persona=False, personas=personas, protegidos=protegidos,
               rodados=[mover(d) for d in prot if d.clase in RODADOS],
               accesorios=[mover(d) for d in vista.sel(sorted(enc.ACCESORIOS), 0.25)],
               debiles=[mover(d) for d in vista.sel([enc.PERSONA], PUNTAJE_DEBIL)])
    if ctx.hay_detector_personas:  # D-FINE también confirma personas (y dice qué vehículos ve, solo para descartar candidatas)
        vista_d = Vista(ctx, recorte, "dfine")
        _, ps2, prot2 = vista_d.escena(PUNTAJE_DFINE, PUNTAJE_DFINE)
        m.personas += [mover(d) for d in ps2]
        m.rodados_d = [mover(d) for d in prot2 if d.clase in RODADOS]
    m.persona = any(iou(p, c) > MISMO_OBJETO for p in m.personas)
    debiles_d = [mover(d) for d in vista_d.sel([enc.PERSONA], PUNTAJE_DEBIL)] if ctx.hay_detector_personas else []
    m.posible = any(iou(p, c) > MISMO_OBJETO for p in m.debiles + debiles_d)
    return m


def huella_imagen(img) -> str:
    """Identidad exacta de una imagen: sus píxeles, tamaño y modo (dos imágenes con la misma huella son la misma)."""
    return cf.huella(img.mode, list(img.size), img.tobytes())


class Vista:
    """Lo que un detector («yolox» o «dfine») ve en UNA imagen. El modelo corre a lo sumo una vez por imagen, aunque se
    pidan varias selecciones (vehículos, personas, objetos, accesorios, personas débiles…), y no corre nunca si la caché ya
    tiene la selección pedida para esos mismos píxeles con ese mismo modelo."""

    def __init__(self, ctx: Contexto, img, cual: str = "yolox"):
        self.ctx, self.img, self.cual = ctx, img, cual
        self._huella: str | None = None
        self._crudo = None
        self._escena = None

    def escena(self, minimo: float = 0.25, minimo_personas: float = 0.35):
        """(vehículos, personas, protegidos), como Detector.detectar_escena."""
        return (self.sel(sorted(enc.VEHICULOS), minimo), self.sel([enc.PERSONA], minimo_personas), self.sel(enc.PROTEGIDOS, minimo))

    def sel(self, clases: list[int], umbral: float) -> list:
        if self._huella is None:
            self._huella = huella_imagen(self.img)
        clave = cf.huella("deteccion", OPERACIONES["deteccion"], self.ctx.id_modelo(self.cual), self._huella, list(clases), umbral)
        guardado = self.ctx.cache.leer("deteccion", clave)
        if guardado is not None:
            return [enc.Deteccion(*d) for d in json.loads(guardado)]
        modelo = self.ctx.modelo(self.cual)
        if hasattr(modelo, "crudo"):
            if self._crudo is None:
                self._crudo = modelo.crudo(self.img)
            dets = enc.seleccionar(self._crudo, clases, umbral)
        else:  # detectores de las pruebas (solo detectar_escena): se elige de su escena por clase y puntaje
            if self._escena is None:
                self._escena = modelo.detectar_escena(self.img, 0.0, 0.0)
            grupo = (self._escena[0] if list(clases) == sorted(enc.VEHICULOS) else self._escena[1] if list(clases) == [enc.PERSONA]
                     else self._escena[2])
            dets = [d for d in grupo if d.clase in clases and d.puntaje >= umbral]
        self.ctx.cache.guardar("deteccion", clave, json.dumps([[d.x1, d.y1, d.x2, d.y2, d.puntaje, d.clase] for d in dets]).encode())
        return dets


class Mascaras:
    """Máscaras de SAM de UNA imagen. Las que la caché ya tiene (mismos píxeles, misma caja, mismo modelo) no hacen correr
    SAM; si falta alguna, SAM se carga y mira la foto una sola vez para todas las que faltan."""

    def __init__(self, ctx: Contexto, imagen):
        self.ctx, self.imagen, self.seg = ctx, imagen, None
        self.huella = huella_imagen(imagen)

    def mascara(self, caja: Caja):
        return self.mascara_y_calidad(caja)[0]

    def mascara_y_calidad(self, caja: Caja):
        clave = cf.huella("mascara", OPERACIONES["mascara"], self.ctx.id_modelo("sam"), LADO_SEGMENTACION, self.huella, [float(v) for v in caja])
        guardado = self.ctx.cache.leer("mascara", clave)
        if guardado is not None:
            with Image.open(io.BytesIO(guardado[8:])) as im:
                return np.asarray(im.convert("1")), struct.unpack(">d", guardado[:8])[0]
        if self.seg is None:
            self.seg = self.ctx.segmentador()
            self.seg.codificar(self.imagen)
        m, calidad = self.seg.mascara_y_calidad(caja)
        salida = io.BytesIO()
        Image.fromarray(np.asarray(m, bool)).save(salida, "PNG")
        self.ctx.cache.guardar("mascara", clave, struct.pack(">d", calidad) + salida.getvalue())
        return m, calidad

    def soltar(self) -> None:
        """Después de las máscaras, SAM se suelta (salvo con modelos residentes): LaMa necesita la memoria."""
        if self.seg is not None and not self.ctx.residentes:
            self.seg.soltar()
            self.ctx._segmentador = None
        self.seg = None


class DetectorPersonas:
    """D-FINE-S en ONNX (salida: 300 cajas con su puntaje por clase de COCO). Misma interfaz que encuadre.Detector."""

    def __init__(self, ruta: Path, hilos: int = 2):
        if not modelo_esperado(ruta, DETECTOR_PERSONAS_SHA256):
            raise ValueError(f"{ruta.name} no es el modelo esperado (SHA-256)")
        import onnxruntime as ort
        opciones = ort.SessionOptions()
        opciones.intra_op_num_threads = hilos
        opciones.inter_op_num_threads = 1
        self.sesion = sesion_de(ruta, DETECTOR_PERSONAS_SHA256, opciones)
        self.lado = LADO_DETECTOR_PERSONAS

    def crudo(self, img) -> "enc.Crudo":
        img = img.convert("RGB")
        W, H = img.size
        x = np.asarray(img.resize((self.lado, self.lado), Image.BICUBIC), np.float32).transpose(2, 0, 1)[None] / 255.0
        logits, cajas = self.sesion.run(None, {"pixel_values": x})
        p = 1 / (1 + np.exp(-logits[0]))
        c = cajas[0]
        xyxy = np.stack([(c[:, 0] - c[:, 2] / 2) * W, (c[:, 1] - c[:, 3] / 2) * H, (c[:, 0] + c[:, 2] / 2) * W, (c[:, 1] + c[:, 3] / 2) * H], 1)
        return enc.Crudo(np.clip(xyxy, 0, [W, H, W, H]), p, [W, H, W, H])

    def detectar_escena(self, img, minimo: float = 0.25, minimo_personas: float = 0.35):
        crudo = self.crudo(img)
        return (enc.seleccionar(crudo, sorted(enc.VEHICULOS), minimo), enc.seleccionar(crudo, [enc.PERSONA], minimo_personas),
                enc.seleccionar(crudo, enc.PROTEGIDOS, minimo))


def recortar(c: Caja, zona: Caja) -> Caja:
    return (max(c[0], zona[0]), max(c[1], zona[1]), min(c[2], zona[2]), min(c[3], zona[3]))


def objetos_confirmados(t: Trabajo, m: Mirada) -> list[Caja]:
    """Objetos que se protegen alrededor de una candidata: el vehículo protagonista (siempre) y los que ven LAS DOS miradas
    en el mismo lugar (caja de la foto entera recortada a la zona vs. caja de cerca, IoU > 0,5). Medido en las fotos
    reales: de cerca, el muro del patio salía «tren» y, de lejos, la reja salía «camión»; tomados por objetos, sus máscaras
    (el muro, la reja) envolvían a la persona y nada se borraba. Un objeto real se ve igual de lejos y de cerca."""
    salida = [t.vehiculo] if t.vehiculo and interseccion(t.vehiculo, m.zona) else []
    for p in t.protegidos:
        if interseccion(p, m.zona) and any(iou(recortar(p, m.zona), q) > MISMO_OBJETO for q in m.protegidos) and all(iou(p, q) <= 0.7 for q in salida):
            salida.append(p)
    return salida


def hay_fondo_alrededor(quitar) -> bool:
    """¿LaMa tendrá fondo real alrededor del hueco? El hueco no toca el borde de la foto (si no, lo que hay que inventar
    sigue afuera de la foto) y el cuadrado de contexto que usa el relleno (CONTEXTO_RELLENO × el hueco) entra en la foto.
    Una persona que llena media foto o que la foto corta no se borra: queda «Revisar» (medido en COCO: un retrato que
    tocaba el borde dejó un fantasma)."""
    if not quitar.any():
        return False
    alto, ancho = quitar.shape
    ys, xs = np.nonzero(np.any(quitar, axis=1))[0], np.nonzero(np.any(quitar, axis=0))[0]
    if ys[0] == 0 or xs[0] == 0 or ys[-1] == alto - 1 or xs[-1] == ancho - 1:
        return False
    return max(ys[-1] - ys[0] + 1, xs[-1] - xs[0] + 1) * CONTEXTO_RELLENO <= min(ancho, alto)


def mascara_de_cajas(ancho: int, alto: int, cajas: list[Caja]):
    m = np.zeros((alto, ancho), bool)
    for x1, y1, x2, y2 in cajas:
        m[int(max(0, y1)):int(min(alto, y2 + 1)), int(max(0, x1)):int(min(ancho, x2 + 1))] = True
    return m


class Segmentador:
    """SAM 2.1 tiny: el codificador mira la foto una vez y el decodificador da la máscara de cada caja (vehículo o persona)."""

    def __init__(self, carpeta: Path, hilos: int = 2, residente: bool = False):
        self.residente = residente  # con modelos residentes el codificador no se suelta después de usarlo
        for nombre, sha in SEGMENTADOR_SHA256.items():
            if not modelo_esperado(carpeta / nombre, sha):
                raise ValueError(f"{nombre} no es el modelo esperado (SHA-256)")
        self.carpeta, self.hilos = carpeta, hilos
        self.codificador, self.decodificador = (sesion_de(carpeta / n, SEGMENTADOR_SHA256[n], opciones_livianas(hilos))
                                                for n in ("encoder.onnx", "decoder.onnx"))
        self._vista = None

    def soltar(self) -> None:
        self.codificador = self.decodificador = self._vista = None

    def codificar(self, imagen) -> None:
        self.ancho, self.alto = imagen.size
        chica = imagen.copy()
        chica.thumbnail((LADO_SEGMENTACION, LADO_SEGMENTACION))
        self.chica = chica.size
        x = np.asarray(chica.resize((LADO_SEGMENTACION, LADO_SEGMENTACION), Image.BILINEAR), np.float32) / 255.0
        x = ((x - np.array(MEDIA_SAM, np.float32)) / np.array(DESVIO_SAM, np.float32)).transpose(2, 0, 1)[None].astype(np.float32)
        self._vista = self.codificador.run(None, {"image": x})
        if not self.residente:
            self.codificador = None  # ya no hace falta (110 MB): las máscaras solo usan el decodificador

    def mascara(self, caja: Caja):
        """Máscara (bool, tamaño de la foto) del objeto de esa caja."""
        return self.mascara_y_calidad(caja)[0]

    def mascara_y_calidad(self, caja: Caja):
        """(máscara, IoU que SAM predice para ella: su propia confianza en la máscara)."""
        e, h0, h1 = self._vista
        sx, sy = LADO_SEGMENTACION / self.ancho, LADO_SEGMENTACION / self.alto
        puntos = np.array([[[caja[0] * sx, caja[1] * sy], [caja[2] * sx, caja[3] * sy]]], np.float32)
        logits, iou_predicho = self.decodificador.run(None, {"image_embed": e, "high_res_0": h0, "high_res_1": h1, "point_coords": puntos,
                                                             "point_labels": np.array([[2, 3]], np.int64)})
        chica = Image.fromarray((logits[0, 0] > 0).astype(np.uint8) * 255).resize(self.chica, Image.BILINEAR)
        return np.asarray(chica.resize((self.ancho, self.alto), Image.BILINEAR)) > 127, float(np.ravel(iou_predicho)[0])


def recorte_inteligente(ancho: int, alto: int, foco: Caja, personas: list[Caja], proporcion: float, vehiculo: Caja | None = None) -> Caja:
    """El recorte más chico de esa proporción que contiene el foco ENTERO (nunca corta el vehículo) y deja aire alrededor
    del vehículo (AIRE), sin acercar más de 2×; si la foto no da para esa proporción, la más cercana posible. Dentro del
    margen que queda, se elige la posición que deja fuera más superficie de personas (a igualdad, la más centrada)."""
    fx1, fy1, fx2, fy2 = foco
    fw, fh = fx2 - fx1, fy2 - fy1
    vw, vh = ((vehiculo[2] - vehiculo[0]) / AIRE[0], (vehiculo[3] - vehiculo[1]) / AIRE[1]) if vehiculo else (0.0, 0.0)
    w = max(fw, fh * proporcion, vw, vh * proporcion, ancho / ACERCAMIENTO_MAXIMO, alto * proporcion / ACERCAMIENTO_MAXIMO)
    h = w / proporcion
    if w > ancho:
        w = float(ancho)
        h = min(float(alto), max(fh, w / proporcion))
    if h > alto:
        h = float(alto)
        w = min(float(ancho), max(fw, h * proporcion))
    w, h = max(w, fw), max(h, fh)

    def opciones(lo: float, hi: float, centrado: float) -> list[float]:
        if hi <= lo:
            return [lo]
        return sorted({min(hi, max(lo, centrado)), *[lo + (hi - lo) * i / 20 for i in range(21)]})

    xs = opciones(max(0.0, fx2 - w), min(fx1, ancho - w), (fx1 + fx2) / 2 - w / 2)
    ys = opciones(max(0.0, fy2 - h), min(fy1, alto - h), (fy1 + fy2) / 2 - h / 2)
    cx, cy = (fx1 + fx2) / 2, (fy1 + fy2) / 2
    mejor, costo = None, None
    for x in xs:
        for y in ys:
            r = (x, y, x + w, y + h)
            c = (sum(area(interseccion(p, r)) for p in personas), abs(x + w / 2 - cx) + abs(y + h / 2 - cy))
            if costo is None or c < costo:
                mejor, costo = r, c
    return mejor  # type: ignore[return-value]


# ───────────────────────────── Relleno (LaMa) ─────────────────────────────

_VERIFICADOS: set[tuple[str, int, int, str]] = set()


def modelo_esperado(ruta: Path, sha: str) -> bool:
    """¿El archivo es el modelo esperado (SHA-256)? Se comprueba una vez por archivo (tamaño y fecha): SAM y LaMa se
    cargan de nuevo en cada foto que los usa y volver a leer 340 MB cada vez costaría segundos en el teléfono."""
    st = ruta.stat()
    clave = (str(ruta), st.st_size, st.st_mtime_ns, sha)
    if clave not in _VERIFICADOS:
        h = hashlib.sha256()
        with open(ruta, "rb") as f:
            for bloque in iter(lambda: f.read(1 << 20), b""):
                h.update(bloque)
        if h.hexdigest() != sha:
            return False
        _VERIFICADOS.add(clave)
    return True


def opciones_livianas(hilos: int):
    """Sesión de ONNX Runtime que devuelve la memoria al terminar (sin la reserva que se queda con el pico) y en pocos hilos."""
    import onnxruntime as ort
    opciones = ort.SessionOptions()
    opciones.intra_op_num_threads = hilos
    opciones.inter_op_num_threads = 1
    opciones.enable_cpu_mem_arena = False
    opciones.enable_mem_pattern = False
    return opciones


def ruta_optimizada(ruta: Path, sha: str) -> Path:
    """Depende del modelo exacto, de la versión de ONNX Runtime y del procesador: si algo cambia, se vuelve a hacer."""
    import platform
    import onnxruntime as ort
    return ruta.parent / "optimizados" / f"{ruta.stem}-{sha[:12]}-{ort.__version__}-{platform.machine().lower()}.onnx"


def sesion_de(ruta: Path, sha: str, opciones):
    """Abre un modelo ya comprobado. La primera vez, ONNX Runtime reorganiza el modelo y eso es casi todo el tiempo de
    carga; el resultado se guarda y las siguientes se abre directo. Medido en el S7: LaMa 15 → 2,7 s, SAM 6,6 → 1,0 s con
    230 MB menos de pico, y la salida es idéntica. En el teléfono se cargan en cada foto que los usa. Ocupa lo mismo que el
    modelo; si no hay sitio o falla, se usa el original."""
    import onnxruntime as ort
    cpu = ["CPUExecutionProvider"]
    lista = ruta_optimizada(ruta, sha)
    marca = lista.with_suffix(".sha256")  # la suma con que se guardó: un modelo dañado puede abrir igual y dar mal las máscaras
    if lista.exists() and not (marca.exists() and modelo_esperado(lista, marca.read_text().strip())):
        print(f"Modelo optimizado {lista.name}: sin comprobar o dañado; se vuelve a hacer.", flush=True)
        lista.unlink(missing_ok=True)
    if lista.exists():
        normal = opciones.graph_optimization_level
        try:
            opciones.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL  # ya viene hecho
            return ort.InferenceSession(str(lista), opciones, providers=cpu)
        except Exception as ex:
            print(f"Modelo optimizado {lista.name}: no abre ({str(ex)[:120]}); se vuelve a hacer.", flush=True)
            lista.unlink(missing_ok=True)
        finally:
            opciones.graph_optimization_level = normal
    parcial = lista.with_suffix(".parcial")
    try:
        lista.parent.mkdir(exist_ok=True)
        if shutil.disk_usage(lista.parent).free < DISCO_OPTIMIZAR + ruta.stat().st_size:
            return ort.InferenceSession(str(ruta), opciones, providers=cpu)
        for vieja in lista.parent.glob(f"{ruta.stem}-*"):  # de otra versión o de un corte
            vieja.unlink(missing_ok=True)
        opciones.optimized_model_filepath = str(parcial)
        opciones.log_severity_level = 3  # avisa que sirve solo en este procesador: por eso el nombre lo lleva
        sesion = ort.InferenceSession(str(ruta), opciones, providers=cpu)
        with parcial.open("rb+") as f:
            os.fsync(f.fileno())
        marca.write_text(cf.suma_de(parcial))  # antes de ponerle su nombre: si se corta aquí, la marca no coincide y se rehace
        parcial.replace(lista)
        return sesion
    except Exception as ex:
        print(f"Modelo {ruta.name}: no se pudo guardar optimizado ({str(ex)[:120]}); se usa el original.", flush=True)
        parcial.unlink(missing_ok=True)
        opciones.optimized_model_filepath = ""
        return ort.InferenceSession(str(ruta), opciones, providers=cpu)


class Relleno:
    def __init__(self, ruta: Path, hilos: int = 2, liviana: bool = True):
        """liviana: sin la reserva de memoria de ONNX Runtime (el teléfono). Con modelos residentes (PC) la reserva queda:
        medido, cada relleno tarda ~30 % menos (9,3 → 6,5 s en la PC) y no cambia el resultado."""
        if not modelo_esperado(ruta, RELLENO_SHA256):
            raise ValueError(f"{ruta.name} no es el modelo esperado (SHA-256)")
        opciones = opciones_livianas(hilos)
        if not liviana:
            opciones.enable_cpu_mem_arena = opciones.enable_mem_pattern = True
        self.sesion = sesion_de(ruta, RELLENO_SHA256, opciones)

    def borrar(self, imagen, persona: Caja, protegidas: list[Caja]):
        return borrar_caja(None, imagen, persona, protegidas, self)

    def borrar_mascara(self, imagen, quitar, proteger):
        return rellenar(imagen, quitar, proteger, lambda: self)

    def mezclar(self, region, q, p):
        """La región (cuadrado alrededor del hueco) con el hueco «q» relleno por LaMa y los píxeles «p» intactos."""
        lado = region.width
        hueco_im = Image.fromarray(q.astype(np.uint8) * 255)
        entrada = np.asarray(region.resize((LADO_RELLENO, LADO_RELLENO), Image.BICUBIC), np.float32).transpose(2, 0, 1)[None] / 255.0
        hueco = (np.asarray(hueco_im.resize((LADO_RELLENO, LADO_RELLENO), Image.BILINEAR)) > 0).astype(np.float32)[None, None]
        salida = self.sesion.run(None, {"image": entrada, "mask": hueco})[0][0]
        if salida.max() <= 1.5:  # algunas exportaciones devuelven 0–1 y otras 0–255
            salida = salida * 255.0
        relleno = Image.fromarray(np.clip(salida.transpose(1, 2, 0), 0, 255).astype(np.uint8)).resize((lado, lado), Image.BICUBIC)
        alfa = np.asarray(hueco_im.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(1.5)), np.float32) / 255.0
        alfa[p] = 0.0
        base = np.asarray(region)
        mezcla = (np.asarray(relleno, np.float32) * alfa[..., None] + base.astype(np.float32) * (1 - alfa[..., None])).round().astype(np.uint8)
        mezcla[p] = base[p]  # el vehículo, byte a byte
        return mezcla


def rellenar(imagen, quitar, proteger, modelo, cache: "cf.CacheFotos | None" = None, id_modelo: str = ""):
    """Rellena SOLO los píxeles de «quitar» con el fondo que los rodea; los de «proteger» vuelven byte a byte de la
    original. Trabaja en un cuadrado 2,2× alrededor del hueco, reducido a 512 px, con un borde suavizado. modelo(): el
    Relleno (se pide solo si hace falta: un relleno ya guardado en la caché —misma región, mismo hueco, mismos píxeles
    protegidos, mismo modelo— no carga LaMa)."""
    W, H = imagen.size
    ys, xs = np.nonzero(quitar)
    x1, x2, y1, y2 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
    lado = min(min(W, H), max(160, int(max(x2 - x1, y2 - y1) * CONTEXTO_RELLENO)))
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    rx = int(min(max(0, cx - lado / 2), W - lado)); ry = int(min(max(0, cy - lado / 2), H - lado))
    region = imagen.crop((rx, ry, rx + lado, ry + lado))
    q, p = quitar[ry:ry + lado, rx:rx + lado], proteger[ry:ry + lado, rx:rx + lado]
    clave = cf.huella("relleno", id_modelo, OPERACIONES["relleno"], LADO_RELLENO, huella_imagen(region), list(q.shape),
                      np.packbits(q).tobytes(), np.packbits(p).tobytes()) if cache is not None else None
    guardado = cache.leer("relleno", clave) if cache is not None else None
    if guardado is not None:
        with Image.open(io.BytesIO(guardado)) as im:
            mezcla = np.asarray(im.convert("RGB"))
    else:
        mezcla = modelo().mezclar(region, q, p)
        if cache is not None:
            salida = io.BytesIO()
            Image.fromarray(mezcla).save(salida, "PNG", compress_level=3)
            cache.guardar("relleno", clave, salida.getvalue())
    imagen = imagen.copy()
    imagen.paste(Image.fromarray(mezcla), (rx, ry))
    return imagen


def borrar_caja(ctx: "Contexto | None", imagen, persona: Caja, protegidas: list[Caja], modelo=None):
    """Sin segmentación: borra la caja de la persona (un poco agrandada) menos las cajas protegidas, que no se tocan."""
    W, H = imagen.size
    x1, y1, x2, y2 = persona
    pw, ph = x2 - x1, y2 - y1
    quitar = np.zeros((H, W), bool)
    quitar[int(max(0, y1 - ph * 0.06)):int(min(H, y2 + ph * 0.06 + 1)), int(max(0, x1 - pw * 0.12)):int(min(W, x2 + pw * 0.12 + 1))] = True
    proteger = mascara_de_cajas(W, H, protegidas)
    quitar &= ~proteger
    if not quitar.any():
        return imagen
    return ctx.rellenar(imagen, quitar, proteger) if ctx is not None else rellenar(imagen, quitar, proteger, lambda: modelo)


# ───────────────────────────── Fotos que entran: sin la ubicación del teléfono ─────────────────────────────

def sin_ubicacion(datos: bytes) -> bytes:
    """La misma foto JPEG sin la ubicación GPS ni el XMP de la cámara, SIN volver a comprimirla (solo se reescribe el
    bloque de metadatos; los píxeles quedan byte a byte iguales y la orientación se conserva). Regla del dueño: el cliente
    nunca ve la dirección exacta del patio. Si no es JPEG o no tiene nada que quitar, se devuelve igual."""
    if datos[:2] != b"\xff\xd8" or Image is None:
        return datos
    salida, i, cambio = bytearray(b"\xff\xd8"), 2, False
    while i + 4 <= len(datos) and datos[i] == 0xFF:
        marca = datos[i + 1]
        if marca == 0xDA:  # inicio de la imagen comprimida: de aquí en adelante, tal cual
            break
        largo = int.from_bytes(datos[i + 2:i + 4], "big")
        segmento = datos[i:i + 2 + largo]
        cuerpo = segmento[4:]
        if marca == 0xE1 and cuerpo.startswith(b"http://ns.adobe.com/xap/"):  # XMP (puede traer la ubicación)
            cambio = True
        elif marca == 0xE1 and cuerpo.startswith(b"Exif\x00\x00"):
            exif = Image.Exif()
            exif.load(cuerpo)
            if 0x8825 in exif:  # GPSInfo
                del exif[0x8825]
                nuevo = exif.tobytes()
                salida += b"\xff\xe1" + (len(nuevo) + 2).to_bytes(2, "big") + nuevo
                cambio = True
            else:
                salida += segmento
        else:
            salida += segmento
        i += 2 + largo
    return bytes(salida + datos[i:]) if cambio else datos


def sin_ubicacion_segura(datos: bytes) -> bytes:
    try:
        return sin_ubicacion(datos)
    except Exception:  # metadatos raros: se guarda sin ningún metadato (se vuelve a comprimir casi sin pérdida)
        with Image.open(io.BytesIO(datos)) as im:
            salida = io.BytesIO()
            ImageOps.exif_transpose(im).save(salida, "JPEG", quality=95)
            return salida.getvalue()


def ruta_modelo_relleno(carpeta_datos: Path) -> Path | None:
    if os.environ.get("AP_RELLENO", "1") == "0":
        return None
    return Path(os.environ.get("AP_MODELO_RELLENO", str(carpeta_datos.parent / "modelos" / "lama_fp32.onnx")))


def ruta_segmentador(carpeta_datos: Path) -> Path | None:
    if os.environ.get("AP_SEGMENTACION", "1") == "0":
        return None
    return Path(os.environ.get("AP_MODELO_SEGMENTACION", str(carpeta_datos.parent / "modelos" / "sam2.1-tiny")))


def ruta_detector_personas(carpeta_datos: Path) -> Path | None:
    if os.environ.get("AP_DETECTOR_PERSONAS", "1") == "0":
        return None
    return Path(os.environ.get("AP_MODELO_PERSONAS", str(carpeta_datos.parent / "modelos" / "dfine_s_coco.onnx")))


def memoria_total() -> int:
    """Memoria física del equipo en bytes (0 si no se sabe)."""
    try:
        if os.name == "nt":
            import ctypes

            class Estado(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong), ("ullTotalPhys", ctypes.c_ulonglong),
                            ("ullAvailPhys", ctypes.c_ulonglong), ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong), ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            e = Estado()
            e.dwLength = ctypes.sizeof(e)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(e))
            return int(e.ullTotalPhys)
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    except (OSError, ValueError, AttributeError):
        return 0


def memoria_disponible() -> int | None:
    """Bytes que Linux/Android puede dar ahora sin cerrar procesos (None donde no se sabe, p. ej. Windows)."""
    try:
        for linea in Path("/proc/meminfo").read_text().splitlines():
            if linea.startswith("MemAvailable:"):
                return int(linea.split()[1]) * 1024
    except (OSError, ValueError, IndexError):
        pass
    return None


def temperatura_bateria() -> float | None:
    try:
        return int(Path("/sys/class/power_supply/battery/temp").read_text()) / 10  # Android: décimas de grado
    except (OSError, ValueError):
        return None


DISCO_OPTIMIZAR = 1000 * 1024 ** 2  # espacio que tiene que SOBRAR para guardar un modelo optimizado
DISCO_MINIMO = 300 * 1024 ** 2  # con menos espacio no se procesa: lo libre queda para las fotos originales y la base
BATERIA_CALIENTE, BATERIA_FRESCA = 43.0, 40.0  # °C: se pausa al llegar a la primera y se sigue al bajar de la segunda


# Medido en el S7: borrar una persona baja la memoria disponible ~700 MB; una foto sin borrado, ~300 MB
MEMORIA_BORRADO, MEMORIA_SIMPLE = 1000 * 1024 ** 2, 400 * 1024 ** 2


def freno(carpeta: Path, pausado: bool = False, memoria: int = 0) -> str | None:
    """¿Conviene esperar antes de la próxima foto? Devuelve el motivo para la app, o None. Se mira entre fotos: cuesta nada."""
    try:
        if shutil.disk_usage(carpeta).free < DISCO_MINIMO:
            return "El servidor casi no tiene espacio libre: las fotos se siguen preparando cuando se libere"
    except OSError:
        pass
    grados = temperatura_bateria()
    if grados is not None and grados >= (BATERIA_FRESCA if pausado else BATERIA_CALIENTE):
        return f"El servidor está caliente ({grados:.0f} °C): descansa y sigue solo"
    libre = memoria_disponible()
    if libre is not None and libre < memoria:
        return f"El servidor tiene poca memoria libre ({libre // 1024 ** 2} MB): las fotos siguen cuando se desocupe"
    return None


def hilos_de_modelos() -> int:
    """Núcleos para los modelos (AP_HILOS manda). En el teléfono, que solo hace de servidor, hasta 4: medido en el S7 con 14
    fotos reales, 853 → 614 s, el servidor responde igual y la batería no pasa de 33 °C. En una PC que se está usando, 2."""
    try:
        return max(1, min(16, int(os.environ["AP_HILOS"])))
    except (KeyError, ValueError):
        return 2 if modelos_residentes() else min(4, os.cpu_count() or 2)


PRIORIDAD = 10  # «nice» del hilo de la cadena (0 = normal, 19 = la más baja)
MEMORIA_RESIDENTES = 6 * 1024 ** 3  # con 6 GB o más, SAM y LaMa quedan cargados (el S7 tiene 3,7 GB: se sueltan)


def modelos_residentes() -> bool:
    """¿SAM y LaMa quedan cargados entre fotos? AP_MODELOS_RESIDENTES=1/0 manda; si no, según la memoria del equipo."""
    v = os.environ.get("AP_MODELOS_RESIDENTES")
    if v in ("0", "1"):
        return v == "1"
    return memoria_total() >= MEMORIA_RESIDENTES
