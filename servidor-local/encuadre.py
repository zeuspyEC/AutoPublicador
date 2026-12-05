"""Encuadre automático de las fotos del catálogo: dónde está el vehículo protagonista de cada foto.

Muchas fotos se toman con gran angular y deprisa: el vehículo queda pequeño, abajo o a un lado, con mucho cielo y piso.
Aquí se detecta el vehículo (carro, moto, bus, camioneta) con YOLOX —modelo abierto, licencia Apache-2.0, corre en el
propio teléfono con ONNX Runtime; sin servicios externos ni costos— y se guarda su «foco»: el rectángulo (en fracciones
de la foto) que siempre debe verse, con un margen. La foto original NO se toca: la app recorta al mostrarla (miniaturas,
vista previa y PDF) para que ese rectángulo quede centrado y se vea entero.

Si no hay un vehículo claro (interiores, motor, detalles) no se guarda foco y la foto se muestra centrada como siempre.
Todo es opcional: sin numpy, onnxruntime o el modelo, el catálogo funciona igual (sin encuadre).
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import warnings

try:  # dependencias opcionales (en el teléfono: paquetes ya compilados de Termux)
    import numpy as np
    from PIL import Image, ImageOps
    with warnings.catch_warnings():  # en Termux avisa «Unsupported platform (android)»: funciona igual (medido: 0,41 s/foto en el S7)
        warnings.simplefilter("ignore", UserWarning)
        import onnxruntime as ort
except ImportError:  # pragma: no cover - depende del equipo
    np = ort = Image = ImageOps = None  # type: ignore[assignment]

# Clases de COCO que son vehículos: 2 carro, 3 moto, 5 bus, 7 camión/camioneta
VEHICULOS = {2: "carro", 3: "moto", 5: "bus", 7: "camioneta"}
VERSION_ENCUADRE = 1  # sube si cambia el criterio: las fotos se vuelven a analizar
PUNTAJE_MINIMO = 0.6  # ver protagonista()
# YOLOX-tiny oficial (Megvii, release 0.1.1rc0). El comando del teléfono lo comprueba al bajarlo y el servidor al cargarlo.
MODELO_SHA256 = "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7"
MAX_PIXELES = 40_000_000


class ErrorModelo(Exception):
    """El modelo no se pudo cargar o usar: no es culpa de la foto (se reintenta más tarde, la foto no se marca)."""


@dataclass
class Deteccion:
    x1: float
    y1: float
    x2: float
    y2: float
    puntaje: float
    clase: int

    @property
    def area(self) -> float:
        return max(0.0, self.x2 - self.x1) * max(0.0, self.y2 - self.y1)


def disponible() -> bool:
    return np is not None and ort is not None and Image is not None


class Detector:
    """YOLOX en ONNX (salida sin decodificar, como la exporta el repositorio oficial)."""

    def __init__(self, ruta_modelo: Path | str, hilos: int = 2):
        if not disponible():
            raise RuntimeError("Faltan numpy, onnxruntime o Pillow")
        opciones = ort.SessionOptions()
        opciones.intra_op_num_threads = hilos
        opciones.inter_op_num_threads = 1
        self.sesion = ort.InferenceSession(str(ruta_modelo), opciones, providers=["CPUExecutionProvider"])
        entrada = self.sesion.get_inputs()[0]
        self.nombre_entrada = entrada.name
        self.lado = int(entrada.shape[2])
        # Rejillas de la salida (pasos 8, 16 y 32), una sola vez
        rejillas, pasos = [], []
        for paso in (8, 16, 32):
            n = self.lado // paso
            yv, xv = np.meshgrid(np.arange(n), np.arange(n), indexing="ij")
            rejillas.append(np.stack((xv, yv), 2).reshape(-1, 2))
            pasos.append(np.full((n * n, 1), paso))
        self.rejilla = np.concatenate(rejillas, 0).astype(np.float32)
        self.paso = np.concatenate(pasos, 0).astype(np.float32)

    def detectar(self, img: "Image.Image", minimo: float = 0.25) -> list[Deteccion]:
        """Vehículos de la imagen (coordenadas en píxeles de esa imagen), de mayor a menor puntaje."""
        img = img.convert("RGB")
        r = min(self.lado / img.width, self.lado / img.height)
        chica = img.resize((max(1, round(img.width * r)), max(1, round(img.height * r))), Image.BILINEAR)
        lienzo = np.full((self.lado, self.lado, 3), 114, np.uint8)  # relleno gris, como al entrenarlo
        lienzo[: chica.height, : chica.width] = np.asarray(chica)
        x = lienzo[:, :, ::-1].transpose(2, 0, 1)[None].astype(np.float32)  # BGR, canales primero (así se entrenó)
        salida = self.sesion.run(None, {self.nombre_entrada: np.ascontiguousarray(x)})[0][0]
        cajas = np.empty((salida.shape[0], 4), np.float32)
        centro = (salida[:, :2] + self.rejilla) * self.paso
        tam = np.exp(salida[:, 2:4]) * self.paso
        cajas[:, :2] = centro - tam / 2
        cajas[:, 2:] = centro + tam / 2
        cajas /= r
        clases = np.array(sorted(VEHICULOS))
        puntajes = salida[:, 4:5] * salida[:, 5 + clases]  # objeto × clase, solo vehículos
        mejor = puntajes.argmax(1)
        puntaje = puntajes[np.arange(len(mejor)), mejor]
        quedan = puntaje >= minimo
        cajas, puntaje, clase = cajas[quedan], puntaje[quedan], clases[mejor[quedan]]
        orden = _nms(cajas, puntaje, 0.45)
        return [Deteccion(*map(float, np.clip(cajas[i], 0, [img.width, img.height, img.width, img.height])), float(puntaje[i]), int(clase[i]))
                for i in orden]


def _nms(cajas, puntajes, umbral: float) -> list[int]:
    orden = puntajes.argsort()[::-1]
    quedan: list[int] = []
    areas = (cajas[:, 2] - cajas[:, 0]) * (cajas[:, 3] - cajas[:, 1])
    while orden.size:
        i = int(orden[0])
        quedan.append(i)
        xx1 = np.maximum(cajas[i, 0], cajas[orden[1:], 0]); yy1 = np.maximum(cajas[i, 1], cajas[orden[1:], 1])
        xx2 = np.minimum(cajas[i, 2], cajas[orden[1:], 2]); yy2 = np.minimum(cajas[i, 3], cajas[orden[1:], 3])
        inter = np.maximum(0, xx2 - xx1) * np.maximum(0, yy2 - yy1)
        iou = inter / (areas[i] + areas[orden[1:]] - inter + 1e-9)
        orden = orden[1:][iou <= umbral]
    return quedan


def protagonista(detecciones: list[Deteccion], ancho: int, alto: int) -> Deteccion | None:
    """El vehículo que la foto quiere mostrar: grande, claro y cerca del centro. Un carro de fondo (pequeño o en el borde)
    no gana a uno grande del centro. None si no hay ninguno claro (p. ej., fotos del interior o del motor)."""
    mejor, valor = None, 0.0
    for d in detecciones:
        fraccion = d.area / (ancho * alto)
        # Umbral medido con las 302 fotos reales (2026-12-05): los falsos «carro» en interiores, motor o el balde de una
        # camioneta (un carro visto por la ventana, el fondo) salen con puntaje 0,35–0,57; los vehículos de verdad, ≥ 0,6.
        # Si se rechaza uno verdadero, la foto queda centrada como antes: nunca peor que sin encuadre.
        if d.puntaje < PUNTAJE_MINIMO or fraccion < 0.04:
            continue
        cx, cy = (d.x1 + d.x2) / 2 / ancho, (d.y1 + d.y2) / 2 / alto
        cercania = 1 - min(1.0, ((cx - 0.5) ** 2 + (cy - 0.5) ** 2) ** 0.5 / 0.71) * 0.6
        v = fraccion ** 0.75 * d.puntaje * cercania
        if v > valor:
            mejor, valor = d, v
    return mejor


def foco_de(d: Deteccion, ancho: int, alto: int) -> dict:
    """Rectángulo que debe verse siempre (fracciones de la foto), con margen: algo más abajo para no cortar ruedas ni la
    sombra del piso, y a los lados para que respire."""
    w, h = d.x2 - d.x1, d.y2 - d.y1
    x1 = max(0.0, d.x1 - w * 0.06); x2 = min(float(ancho), d.x2 + w * 0.06)
    y1 = max(0.0, d.y1 - h * 0.08); y2 = min(float(alto), d.y2 + h * 0.10)
    return {"x": round(x1 / ancho, 4), "y": round(y1 / alto, 4), "w": round((x2 - x1) / ancho, 4), "h": round((y2 - y1) / alto, 4),
            "clase": VEHICULOS[d.clase], "puntaje": round(d.puntaje, 3), "v": VERSION_ENCUADRE}


def analizar(detector: Detector, ruta: Path | str) -> dict | None:
    """Foco del vehículo protagonista de la foto, o None si no hay uno claro."""
    with Image.open(ruta) as im:
        if im.width * im.height > MAX_PIXELES:  # no se decodifica una foto enorme (memoria del teléfono)
            return None
        im.draft("RGB", (detector.lado * 2, detector.lado * 2))  # JPEG: se decodifica ya reducida, basta para detectar
        im = ImageOps.exif_transpose(im)
        ancho, alto = im.size
        d = protagonista(detector.detectar(im), ancho, alto)
    return foco_de(d, ancho, alto) if d else None
