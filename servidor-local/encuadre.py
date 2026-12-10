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
PERSONA = 0  # clase 0 de COCO: la usa procesado.py para quitar a las personas de las fotos para Marketplace
# Lo que el borrado de personas nunca puede tocar (procesado.py): TODO objeto que el detector reconozca (vehículos, bicis,
# animales, bancos, señales, macetas…), menos la persona y lo que la persona lleva puesto o en la mano (la supercategoría
# «accesorio» de COCO: mochila 24, paraguas 25, bolso 26, corbata 27, maleta 28), que se va con ella.
ACCESORIOS = {24, 25, 26, 27, 28}
PROTEGIDOS = sorted(set(range(80)) - {PERSONA} - ACCESORIOS)
VERSION_ENCUADRE = 3  # sube si cambia el criterio: las fotos se vuelven a analizar (una vez). 2: de cerca y de fondo · 3: de cerca desde 0,3
PUNTAJE_MINIMO = 0.6  # ver protagonista()
PUNTAJE_PRINCIPAL = 0.45  # vehículo grande, entero y central (ver protagonista())
PUNTAJE_DE_CERCA = 0.3  # basta para reconocer una foto de cerca (ver protagonista())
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
        return self.detectar_todo(img, minimo)[0]

    def detectar_todo(self, img: "Image.Image", minimo: float = 0.25, minimo_personas: float = 0.35) -> tuple[list[Deteccion], list[Deteccion]]:
        """(vehículos, personas) con UNA sola pasada del modelo. Los vehículos se eligen exactamente igual que antes (solo
        compiten las clases de vehículo); las personas se leen aparte de la misma salida (clase 0 de COCO), así el encuadre
        no cambia por buscar personas."""
        v, p, _ = self.detectar_escena(img, minimo, minimo_personas)
        return v, p

    def detectar_escena(self, img: "Image.Image", minimo: float = 0.25, minimo_personas: float = 0.35) -> tuple[list[Deteccion], list[Deteccion], list[Deteccion]]:
        """Como detectar_todo, más los objetos PROTEGIDOS (todo lo que no es persona ni accesorio) de la misma pasada."""
        crudo = self.crudo(img)
        return (seleccionar(crudo, sorted(VEHICULOS), minimo), seleccionar(crudo, [PERSONA], minimo_personas),
                seleccionar(crudo, PROTEGIDOS, minimo))

    def crudo(self, img: "Image.Image") -> "Crudo":
        """UNA corrida del modelo sobre la imagen. De la misma salida se eligen después las clases que se pidan (vehículos,
        personas, objetos, accesorios…) con seleccionar(): pedir otra clase u otro umbral no vuelve a correr el modelo."""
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
        # puntaje de cada caja para cada clase de COCO = objeto × clase (YOLOX)
        return Crudo(cajas, salida[:, 4:5] * salida[:, 5:], [img.width, img.height, img.width, img.height])


@dataclass
class Crudo:
    """Salida de una corrida de un detector: cajas (en píxeles de la imagen), puntaje por clase de COCO y límites."""
    cajas: "np.ndarray"
    puntajes: "np.ndarray"
    limite: list


def seleccionar(crudo: Crudo, clases, umbral: float) -> list[Deteccion]:
    """Las detecciones de esas clases con puntaje >= umbral, sin repetidas (NMS 0,45), de mayor a menor puntaje. Cada caja
    compite solo entre las clases pedidas (así el encuadre no cambia por buscar también personas u objetos)."""
    clases = np.array(clases)
    puntajes = crudo.puntajes[:, clases]
    mejor = puntajes.argmax(1)
    puntaje = puntajes[np.arange(len(mejor)), mejor]
    quedan = puntaje >= umbral
    c, p, k = crudo.cajas[quedan], puntaje[quedan], clases[mejor[quedan]]
    return [Deteccion(*map(float, np.clip(c[i], 0, crudo.limite)), float(p[i]), int(k[i])) for i in _nms(c, p, 0.45)]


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


BORDE = 0.03  # a menos de 3 % del borde, la caja «toca» ese borde de la foto


def bordes_tocados(d: Deteccion, ancho: int, alto: int) -> int:
    """Cuántos de los 4 bordes de la foto toca la caja (el vehículo sigue fuera de la foto por ese lado)."""
    return ((d.x1 < BORDE * ancho) + (d.y1 < BORDE * alto) + (d.x2 > (1 - BORDE) * ancho) + (d.y2 > (1 - BORDE) * alto))


def protagonista(detecciones: list[Deteccion], ancho: int, alto: int) -> Deteccion | None:
    """El vehículo que la foto quiere mostrar: grande, claro y cerca del centro. Un carro de fondo (pequeño o en el borde)
    no gana a uno grande del centro. None si no hay ninguno claro (p. ej., fotos del interior o del motor): entonces la
    foto se muestra completa y centrada, nunca con un recorte equivocado.

    Criterios medidos con las 302 fotos reales del catálogo (2026-12-05; hojas de contacto revisadas foto por foto):
    · Foto de cerca (interior, puerta abierta, tablero, motor, rueda): el modelo ve «un carro» que llena la foto y toca 3 o
      4 bordes y ocupa al menos la mitad (las 27 de cerca ocupan ≥ 75 %). Pasó en 27 fotos y las 27 eran de cerca; ninguna
      exterior entera toca más de 2 (la moto de frente y la camioneta en foto vertical tocan 2). Una puerta abierta junto
      al carro también toca 3 bordes pero ocupa poco: esa sola no cuenta. Basta puntaje 0,3: otras 29 fotos tenían una
      caja así con 0,27-0,57 y TODAS eran interiores o motores (ningún exterior tiene una). Con 0,6 dependía del margen:
      en el teléfono un carro visto por el parabrisas salió con 0,62 (en la PC, menos) y se recortaba mal. Esa foto queda completa y NO se busca otro vehículo dentro (sería uno visto por
      la ventana o el del fondo).
    · Vehículo cortado por el borde y lejos del centro (≥ 0,3): es de fondo o se ve por la ventana. Pasó en 5 fotos (3
      motores/interiores y 2 exteriores donde se elegía el carro de al lado): las 5 estaban mal; ningún vehículo
      principal bien elegido cumple las dos cosas a la vez.
    """
    for d in detecciones:  # foto de cerca: completa, sin recorte
        if d.puntaje >= PUNTAJE_DE_CERCA and bordes_tocados(d, ancho, alto) >= 3 and d.area >= 0.5 * ancho * alto:
            return None
    mejor, valor = None, 0.0
    for d in detecciones:
        fraccion = d.area / (ancho * alto)
        # Umbral medido con las 302 fotos reales (2026-12-05): los falsos «carro» en interiores, motor o el balde de una
        # camioneta (un carro visto por la ventana, el fondo) salen con puntaje 0,35–0,57; los vehículos de verdad, ≥ 0,6.
        # Si se rechaza uno verdadero, la foto queda centrada como antes: nunca peor que sin encuadre.
        cx, cy = (d.x1 + d.x2) / 2 / ancho, (d.y1 + d.y2) / 2 / alto
        al_centro = ((cx - 0.5) ** 2 + (cy - 0.5) ** 2) ** 0.5
        toca = bordes_tocados(d, ancho, alto)
        # Un vehículo grande (≥ 15 %), entero (no toca bordes) y en el centro se acepta desde 0,45: así se recuperó el carro
        # principal de una foto real (0,56) donde antes se elegía el de al lado; en las otras 301 no cambia nada
        claro = toca == 0 and fraccion >= 0.15 and al_centro < 0.2 and d.puntaje >= PUNTAJE_PRINCIPAL
        if (d.puntaje < PUNTAJE_MINIMO and not claro) or fraccion < 0.04:
            continue
        if toca and al_centro >= 0.3:
            continue  # cortado por el borde y lejos del centro: de fondo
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
