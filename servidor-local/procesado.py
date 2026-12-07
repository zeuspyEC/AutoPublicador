"""Cadena de procesamiento de las fotos para Marketplace (v0.35).

Cada foto del catálogo pasa, en segundo plano, por una cadena de PASOS independientes. El resultado es una COPIA lista
para publicar («foto para Marketplace»); la original nunca se toca. La descarga del ZIP entrega siempre el resultado
final de la cadena, así que un paso nuevo (luz, nitidez, perspectiva…) mejora solo todas las fotos sin otro mecanismo:

    analisis  → dónde están el vehículo protagonista y las personas (YOLOX, el mismo detector y criterio del encuadre)
    encuadre  → recorte inteligente: el vehículo entero y centrado en proporción 4:3, moviendo el recorte para dejar
                fuera a las personas cuando se puede; sin vehículo claro (interior, motor, detalle) → foto completa
    personas  → decide ANTES de tocar la foto, por etapas (v0.37; regla: ante la duda, no se borra):
                1. entiende la escena: personas candidatas y objetos protegidos (vehículos, bicis y todo objeto que no sea
                   persona ni algo que ella lleve), una pasada YOLOX;
                2. confirma a cada candidata con una segunda mirada de cerca (YOLOX sobre esa zona ampliada): si de cerca
                   resulta ser un vehículo se descarta; si no se confirma ni se explica, queda «Revisar». Un objeto solo
                   cuenta si lo ven las DOS miradas en el mismo lugar (de lejos, el muro o la reja del patio pueden parecer
                   «tren» o «camión»; de cerca no, y al revés);
                3. solo para las confirmadas corre SAM 2.1: máscara de cada persona y de cada objeto confirmado cercano; la
                   que se mezcla con un objeto (no se pudo separar) o tapa alguno (borrarla sería inventarlo) no se toca;
                4. LaMa rellena solo los píxeles de la persona; los protegidos vuelven byte a byte de la original;
                5. comprueba cada borrado de cerca: si la persona sigue ahí o algún vehículo/bici dejó de verse, ese borrado
                   se DESHACE y la foto queda «Revisar».
                Los modelos caros solo corren cuando hace falta: sin candidatas en el recorte no corre nada más.
    tamano    → aplica el recorte, lado mayor de 2048 px como máximo (nunca se agranda), JPEG sin metadatos

Agregar un paso = una clase con `nombre`, `version`, `descripcion` y `aplicar(trabajo, contexto)` en la lista PASOS.
Activarlo, desactivarlo o cambiar su versión cambia la FIRMA de la cadena: el servidor vuelve a procesar solo, una vez,
las fotos hechas con otra firma (lo mismo cuando se instala el modelo de relleno). Cada foto guarda qué hizo cada paso.

Reglas del dueño que respeta (CONTEXTO §6): nada a mano, nunca un recorte equivocado (sin vehículo claro no se recorta),
la foto original nunca se toca, sin servicios externos (todo corre en el propio servidor).
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

import encuadre as enc

try:  # dependencias opcionales: sin ellas la cadena no corre y las fotos quedan «pendientes» (el catálogo sigue igual)
    import numpy as np
    from PIL import Image, ImageFilter, ImageOps
except ImportError:  # pragma: no cover - depende del equipo
    np = Image = ImageFilter = ImageOps = None  # type: ignore[assignment]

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
LADO_SEGMENTACION = 1024  # el codificador ve la foto a 1024 × 1024
MEDIA_SAM, DESVIO_SAM = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)

PROPORCION = (4, 3)  # ancho : alto de las fotos con vehículo (Marketplace las muestra apaisadas)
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


def disponible() -> bool:
    return np is not None and Image is not None


# ───────────────────────────── Datos que recorren la cadena ─────────────────────────────

Caja = tuple[float, float, float, float]  # x1, y1, x2, y2 en píxeles de la foto (ya girada según su EXIF)


@dataclass
class Trabajo:
    imagen: Any  # PIL.Image en RGB, girada según su EXIF
    vehiculo: Caja | None = None  # caja del vehículo protagonista (sin margen)
    foco: Caja | None = None  # lo que siempre debe verse (vehículo con margen, como el encuadre de la app)
    personas: list[tuple[Caja, float]] = field(default_factory=list)
    protegidos: list[Caja] = field(default_factory=list)  # vehículos y demás objetos de la escena: el borrado nunca los toca
    recorte: Caja | None = None  # None = foto completa
    registro: list[dict] = field(default_factory=list)  # qué hizo cada paso (se guarda con la foto)

    @property
    def ancho(self) -> int:
        return self.imagen.width

    @property
    def alto(self) -> int:
        return self.imagen.height


class Contexto:
    """Lo que los pasos comparten y se carga UNA vez (en el hilo de la cadena): el detector y el modelo de relleno."""

    def __init__(self, ruta_detector: Path | None, ruta_relleno: Path | None = None, hilos: int = 2, ruta_segmentador: Path | None = None):
        self.ruta_detector = ruta_detector if ruta_detector and ruta_detector.exists() and enc.disponible() else None
        self.ruta_relleno = ruta_relleno if ruta_relleno and ruta_relleno.exists() and disponible() else None
        self.ruta_segmentador = ruta_segmentador if ruta_segmentador and all((ruta_segmentador / n).exists() for n in SEGMENTADOR_SHA256) and disponible() else None
        self.hilos = hilos
        self._detector = None
        self._relleno = None
        self._segmentador = None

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
                self._relleno = Relleno(self.ruta_relleno, self.hilos)
            except Exception as ex:
                raise enc.ErrorModelo(f"relleno: {ex}") from ex
        return self._relleno

    def liberar_pesados(self) -> None:
        """Suelta SAM y LaMa (~1 GB juntos). Solo ~8 % de las fotos los usa: en el teléfono no pueden quedar cargados junto al
        detector (medido en el S7: con los tres a la vez Android cerró el proceso). Se vuelven a cargar cuando hagan falta."""
        self._segmentador = self._relleno = None
        import gc
        gc.collect()

    def segmentador(self):
        if self._segmentador is None and self.ruta_segmentador:
            try:
                self._segmentador = Segmentador(self.ruta_segmentador, self.hilos)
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

    def aplicar(self, t: Trabajo, ctx: Contexto) -> None:
        det = ctx.detector()
        if det is None:
            t.registro.append({"paso": self.nombre, "resultado": "sin detector: foto completa"})
            return
        # El detector ve la foto a 832 px como mucho, igual que encuadre.analizar() (mismas cajas que el encuadre de la app)
        chica = t.imagen.copy()
        chica.thumbnail((det.lado * 2, det.lado * 2))
        k = t.ancho / chica.width
        vehiculos, personas, protegidos = det.detectar_escena(chica)
        p = enc.protagonista(vehiculos, chica.width, chica.height)
        if p is not None:
            t.vehiculo = (p.x1 * k, p.y1 * k, p.x2 * k, p.y2 * k)
            f = enc.foco_de(p, chica.width, chica.height)
            t.foco = (f["x"] * t.ancho, f["y"] * t.alto, (f["x"] + f["w"]) * t.ancho, (f["y"] + f["h"]) * t.alto)
        t.personas = [((d.x1 * k, d.y1 * k, d.x2 * k, d.y2 * k), d.puntaje) for d in personas if d.puntaje >= PUNTAJE_PERSONA]
        t.protegidos = [(d.x1 * k, d.y1 * k, d.x2 * k, d.y2 * k) for d in protegidos]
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
        if t.foco is None:
            t.registro.append({"paso": self.nombre, "resultado": "foto completa (sin vehículo claro: interior, motor o detalle)"})
            return
        t.recorte = recorte_inteligente(t.ancho, t.alto, t.foco, [c for c, _ in t.personas], self.proporcion[0] / self.proporcion[1], t.vehiculo)
        x1, y1, x2, y2 = t.recorte
        fuera = sum(1 for c, _ in t.personas if area(interseccion(c, t.recorte)) == 0)
        t.registro.append({"paso": self.nombre, "recorte": [round(x1 / t.ancho, 4), round(y1 / t.alto, 4), round((x2 - x1) / t.ancho, 4), round((y2 - y1) / t.alto, 4)],
                           "personasFuera": fuera})


class QuitarPersonas:
    nombre, version = "personas", 3
    descripcion = ("Borra personas solo cuando está seguro: entiende la escena, confirma a cada persona de cerca, separa píxel a "
                   "píxel personas y vehículos (SAM 2.1), rellena solo la persona (LaMa) y comprueba el resultado; si duda, no borra")

    def aplicar(self, t: Trabajo, ctx: Contexto) -> None:
        r = {"paso": self.nombre, "metodo": None, "candidatas": 0, "quitadas": 0, "vehiculos": 0, "noConfirmadas": 0,
             "tapanVehiculo": 0, "dudosas": 0, "sinVerificar": 0}
        # Etapa 1: la escena. Sin vehículo protagonista no se toca nada (en interiores el detector ve «personas» en los
        # asientos); solo cuentan las candidatas que quedan dentro del recorte (las de afuera ya las sacó el encuadre)
        zona = t.recorte or (0.0, 0.0, float(t.ancho), float(t.alto))
        candidatas = [c for c, _ in t.personas if area(interseccion(c, zona)) > 0.01 * area(c)] if t.foco else []
        r["candidatas"] = len(candidatas)
        if not candidatas:
            t.registro.append({**r, "visibles": 0})
            return
        # Etapa 2: segunda mirada de cerca a cada candidata (barata: el mismo YOLOX ya cargado, en una zona chica)
        confirmadas: list[tuple[Caja, Mirada]] = []
        for c in candidatas:
            m = mirar_de_cerca(ctx, t.imagen, c)
            m.objetos = objetos_confirmados(t, m)
            if m.persona:
                confirmadas.append((c, m))
            elif any(area(interseccion(p, c)) >= MISMO_OBJETO * max(area(c), area(p)) for p in m.objetos):
                r["vehiculos"] += 1  # de cerca era un vehículo u otro objeto: no es persona (ni se borra ni pide revisión)
            else:
                r["noConfirmadas"] += 1  # ni persona ni vehículo con seguridad: no se toca y queda «Revisar»
        if confirmadas and not ctx.hay_relleno:
            r["sinModelo"] = len(confirmadas)
        elif confirmadas and ctx.hay_segmentador and t.vehiculo:
            self._con_mascaras(t, ctx, confirmadas, candidatas, r)
        elif confirmadas:
            self._con_cajas(t, ctx, confirmadas, candidatas, r)
        r["visibles"] = r["noConfirmadas"] + r["tapanVehiculo"] + r["dudosas"] + r["sinVerificar"] + r.get("sinFondo", 0) + r.get("sinModelo", 0)
        t.registro.append(r)

    def _con_mascaras(self, t: Trabajo, ctx: Contexto, confirmadas: list[tuple[Caja, "Mirada"]], candidatas: list[Caja], r: dict) -> None:
        r["metodo"] = "mascaras"
        # Etapa 3: máscaras de las personas confirmadas y de todo lo protegido cerca de ellas (el protagonista siempre).
        # SAM se carga, se usa y se suelta antes de LaMa: en el teléfono no caben los dos a la vez.
        cercanos: list[Caja] = []
        for _, m in confirmadas:
            cercanos += [p for p in m.objetos if all(iou(p, q) <= 0.7 for q in cercanos)]
        seg = ctx.segmentador()
        seg.codificar(t.imagen)
        objetos = [seg.mascara(p) for p in cercanos]
        protegido = np.zeros((t.alto, t.ancho), bool)
        for o in objetos:
            protegido |= o
        personas = [(c, m, *seg.mascara_y_calidad(c)) for c, m in confirmadas]
        seg.soltar()
        ctx._segmentador = None
        proteger = dilatar(protegido, max(2, round(t.ancho / 800)))  # 2-3 px de colchón alrededor de la carrocería
        borrar: list[tuple[Caja, Mirada, Any]] = []
        for c, mirada, m, calidad in personas:
            n = int(m.sum())
            if n == 0 or calidad < SAM_IOU_MINIMO or (m & protegido).sum() > SOLAPE_DUDOSO * n:
                r["dudosas"] += 1  # máscara poco fiable o mezclada con un vehículo/bici: no se separaron con seguridad
                continue
            # Delante de UN objeto = ese objeto a ambos lados (de dos objetos distintos, uno a cada lado, solo está entre
            # ellos). Solo cuentan los píxeles que se borrarían: los que la máscara de la persona pisa de un objeto (un
            # espejo junto a ella) nunca se tocan y no significan que lo tape
            if any(encerrados(m & ~proteger, o).sum() > TAPA_VEHICULO * n for o in objetos):
                r["tapanVehiculo"] += 1
                continue
            quitar = dilatar(m, max(3, round((c[3] - c[1]) * 0.03))) & ~proteger  # su borde, nunca lo protegido
            if not hay_fondo_alrededor(quitar):
                r["sinFondo"] = r.get("sinFondo", 0) + 1
                continue
            borrar.append((c, mirada, quitar))
        del personas, objetos
        try:
            # Etapas 4 y 5 por GRUPO: las personas que se superponen se borran juntas (borrando una, la otra quedaría y la
            # comprobación la vería «todavía ahí»)
            for grupo in agrupar(borrar):
                quitar = np.zeros_like(proteger)
                for _, _, q in grupo:
                    quitar |= q
                if len(grupo) > 1 and not hay_fondo_alrededor(quitar):
                    r["sinFondo"] = r.get("sinFondo", 0) + len(grupo)
                    continue
                self._borrar_y_comprobar(t, ctx, [(c, m) for c, m, _ in grupo], candidatas,
                                         lambda im: ctx.relleno().borrar_mascara(im, quitar, proteger), proteger, r)
        finally:
            ctx.liberar_pesados()

    def _con_cajas(self, t: Trabajo, ctx: Contexto, confirmadas: list[tuple[Caja, "Mirada"]], candidatas: list[Caja], r: dict) -> None:
        """Sin segmentación: se borra la caja de la persona menos las cajas de lo protegido; la que pisa la caja del
        vehículo más que un roce no se toca (sin máscara no se sabe si lo tapa)."""
        r["metodo"] = "cajas"
        try:
            for c, mirada in confirmadas:
                if t.vehiculo and area(interseccion(c, t.vehiculo)) > ROCE_MAXIMO * area(c):
                    r["dudosas"] += 1
                    continue
                cajas = list(mirada.objetos)
                if not hay_fondo_alrededor(mascara_de_cajas(t.ancho, t.alto, [c])):
                    r["sinFondo"] = r.get("sinFondo", 0) + 1
                    continue
                self._borrar_y_comprobar(t, ctx, [(c, mirada)], candidatas, lambda im: ctx.relleno().borrar(im, c, cajas),
                                         mascara_de_cajas(t.ancho, t.alto, cajas), r)
        finally:
            ctx.liberar_pesados()

    @staticmethod
    def _borrar_y_comprobar(t: Trabajo, ctx: Contexto, grupo: list[tuple[Caja, "Mirada"]], candidatas: list[Caja], borrar,
                            proteger, r: dict) -> None:
        """Etapas 4 y 5 para un grupo de personas: se borra, se mira de nuevo de cerca y, si algo no cuadra, se deshace.
        «Sigue ahí»: el detector ve una persona en el lugar de alguna del grupo (sin contar a las candidatas que no se
        iban a borrar). «Objeto perdido»: un objeto confirmado que la mirada de cerca VEÍA antes ya no se ve."""
        previa = t.imagen
        nueva = borrar(previa)
        if not np.array_equal(np.asarray(previa)[proteger], np.asarray(nueva)[proteger]):  # pragma: no cover - error de programación
            raise RuntimeError("el borrado cambió píxeles protegidos")
        cajas = [c for c, _ in grupo]
        todo = (min(c[0] for c in cajas), min(c[1] for c in cajas), max(c[2] for c in cajas), max(c[3] for c in cajas))
        despues = mirar_de_cerca(ctx, nueva, todo)
        otras = [c for c in candidatas if all(iou(c, g) <= MISMO_OBJETO for g in cajas)]
        sigue = any(any(c[0] <= (p[0] + p[2]) / 2 <= c[2] and c[1] <= (p[1] + p[3]) / 2 <= c[3] for c in cajas)
                    and all(iou(p, o) <= MISMO_OBJETO for o in otras) for p in despues.personas)
        perdido = False
        for _, antes in grupo:
            vistos = [q for q in antes.protegidos if any(iou(q, recortar(p, antes.zona)) > MISMO_OBJETO for p in antes.objetos)]
            perdido |= any(all(iou(q, recortar(d, antes.zona)) <= MISMO_OBJETO for d in despues.protegidos) for q in vistos)
        if sigue or perdido:
            r["sinVerificar"] += len(grupo)  # se deshace (y queda anotado por qué)
            motivo = "personaSigue" if sigue else "objetoPerdido"
            r[motivo] = r.get(motivo, 0) + len(grupo)
        else:
            t.imagen = nueva
            r["quitadas"] += len(grupo)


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
    """Identifica la cadena: pasos activos, sus versiones y ajustes, y qué modelos hay. Si cambia, se reprocesa."""
    partes = [{"paso": p.nombre, "v": p.version, **(p.config() if hasattr(p, "config") else {})} for p in pasos]
    partes.append({"detector": ctx.hay_detector, "relleno": ctx.hay_relleno, "segmentador": ctx.hay_segmentador})
    return hashlib.sha256(json.dumps(partes, sort_keys=True).encode()).hexdigest()[:16]


def describir(pasos: list[Paso], ctx: Contexto) -> list[dict]:
    """Para la app y el panel: qué pasos corren y si les falta algo."""
    falta = {"analisis": None if ctx.hay_detector else "falta el modelo del detector",
             "personas": "sin modelo de relleno: las personas que no quedan fuera del recorte se ven" if not ctx.hay_relleno
             else None if ctx.hay_segmentador else "sin segmentación: las personas junto al vehículo no se borran"}
    return [{"nombre": p.nombre, "version": p.version, "descripcion": p.descripcion, "aviso": falta.get(p.nombre)} for p in pasos]


# ───────────────────────────── Procesar una foto ─────────────────────────────

def abrir(ruta: Path):
    im = Image.open(ruta)
    if im.width * im.height > MAX_PIXELES:
        im.close()
        raise ValueError("la foto tiene demasiados píxeles")
    im = ImageOps.exif_transpose(im)
    return im.convert("RGB")


def procesar(origen: Path, destino: Path, pasos: list[Paso], ctx: Contexto) -> dict:
    """Corre la cadena y guarda la foto para Marketplace en «destino» (escritura atómica). Devuelve lo que hizo cada paso.
    enc.ErrorModelo si un modelo no carga (no es culpa de la foto); cualquier otra excepción = la foto no se pudo."""
    inicio = time.monotonic()
    t = Trabajo(imagen=abrir(origen))
    for p in pasos:
        p.aplicar(t, ctx)
    destino.parent.mkdir(parents=True, exist_ok=True)
    parcial = destino.with_name(f"{destino.name}.{uuid.uuid4().hex[:8]}.parcial")
    t.imagen.save(parcial, "JPEG", quality=CALIDAD_JPEG, optimize=True, progressive=True)  # sin exif: sin GPS ni datos del teléfono
    parcial.replace(destino)
    return {"pasos": t.registro, "ancho": t.imagen.width, "alto": t.imagen.height, "bytes": destino.stat().st_size,
            "ms": round((time.monotonic() - inicio) * 1000)}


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


def mirar_de_cerca(ctx: Contexto, imagen, c: Caja) -> Mirada:
    """Segunda mirada: el detector ve solo la zona de la candidata (un cuadrado de 2 × su lado mayor), así que la ve con
    más detalle que en la foto entera. Medido en las fotos reales: las motos que de lejos parecían personas, de cerca son
    motos (persona 0 en las 6); las personas reales siguen siéndolo (0,72-0,91)."""
    det = ctx.detector()
    lado = max(c[2] - c[0], c[3] - c[1]) * CERCA_LADO
    cx, cy = (c[0] + c[2]) / 2, (c[1] + c[3]) / 2
    zona = (max(0.0, cx - lado / 2), max(0.0, cy - lado / 2), min(float(imagen.width), cx + lado / 2), min(float(imagen.height), cy + lado / 2))
    recorte = imagen.crop(tuple(round(v) for v in zona))
    _, ps, prot = det.detectar_escena(recorte)
    mover = lambda d: (d.x1 + zona[0], d.y1 + zona[1], d.x2 + zona[0], d.y2 + zona[1])
    personas = [mover(d) for d in ps if d.puntaje >= PUNTAJE_PERSONA]
    protegidos = [mover(d) for d in prot]  # todo objeto que el detector vea (desde 0,25): mejor proteger de más
    return Mirada(zona=zona, persona=any(iou(p, c) > MISMO_OBJETO for p in personas), personas=personas, protegidos=protegidos)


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

    def __init__(self, carpeta: Path, hilos: int = 2):
        for nombre, sha in SEGMENTADOR_SHA256.items():
            if not modelo_esperado(carpeta / nombre, sha):
                raise ValueError(f"{nombre} no es el modelo esperado (SHA-256)")
        opciones = opciones_livianas(hilos)
        import onnxruntime as ort
        self.codificador = ort.InferenceSession(str(carpeta / "encoder.onnx"), opciones, providers=["CPUExecutionProvider"])
        self.decodificador = ort.InferenceSession(str(carpeta / "decoder.onnx"), opciones, providers=["CPUExecutionProvider"])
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


class Relleno:
    def __init__(self, ruta: Path, hilos: int = 2):
        if not modelo_esperado(ruta, RELLENO_SHA256):
            raise ValueError(f"{ruta.name} no es el modelo esperado (SHA-256)")
        import onnxruntime as ort
        self.sesion = ort.InferenceSession(str(ruta), opciones_livianas(hilos), providers=["CPUExecutionProvider"])

    def borrar(self, imagen, persona: Caja, protegidas: list[Caja]):
        """Sin segmentación: borra la caja de la persona (un poco agrandada) menos las cajas protegidas, que no se tocan."""
        W, H = imagen.size
        x1, y1, x2, y2 = persona
        pw, ph = x2 - x1, y2 - y1
        quitar = np.zeros((H, W), bool)
        quitar[int(max(0, y1 - ph * 0.06)):int(min(H, y2 + ph * 0.06 + 1)), int(max(0, x1 - pw * 0.12)):int(min(W, x2 + pw * 0.12 + 1))] = True
        proteger = mascara_de_cajas(W, H, protegidas)
        quitar &= ~proteger
        return self.borrar_mascara(imagen, quitar, proteger) if quitar.any() else imagen

    def borrar_mascara(self, imagen, quitar, proteger):
        """Rellena SOLO los píxeles de «quitar» con el fondo que los rodea; los de «proteger» vuelven byte a byte de la
        original. Trabaja en un cuadrado 2,2× alrededor del hueco, reducido a 512 px, con un borde suavizado."""
        W, H = imagen.size
        ys, xs = np.nonzero(quitar)
        x1, x2, y1, y2 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
        lado = min(min(W, H), max(160, int(max(x2 - x1, y2 - y1) * CONTEXTO_RELLENO)))
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        rx = int(min(max(0, cx - lado / 2), W - lado)); ry = int(min(max(0, cy - lado / 2), H - lado))
        region = imagen.crop((rx, ry, rx + lado, ry + lado))
        q, p = quitar[ry:ry + lado, rx:rx + lado], proteger[ry:ry + lado, rx:rx + lado]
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
        imagen = imagen.copy()
        imagen.paste(Image.fromarray(mezcla), (rx, ry))
        return imagen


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
