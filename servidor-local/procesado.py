"""Cadena de procesamiento de las fotos para Marketplace (v0.35).

Cada foto del catálogo pasa, en segundo plano, por una cadena de PASOS independientes. El resultado es una COPIA lista
para publicar («foto para Marketplace»); la original nunca se toca. La descarga del ZIP entrega siempre el resultado
final de la cadena, así que un paso nuevo (luz, nitidez, perspectiva…) mejora solo todas las fotos sin otro mecanismo:

    analisis  → dónde están el vehículo protagonista y las personas (YOLOX, el mismo detector y criterio del encuadre)
    encuadre  → recorte inteligente: el vehículo entero y centrado en proporción 4:3, moviendo el recorte para dejar
                fuera a las personas cuando se puede; sin vehículo claro (interior, motor, detalle) → foto completa
    personas  → las que quedan dentro del recorte y NO tocan el vehículo se borran y se rellena el fondo (LaMa, opcional);
                las que tocan el vehículo no se tocan (nunca se inventa una parte del carro) y quedan anotadas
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

PROPORCION = (4, 3)  # ancho : alto de las fotos con vehículo (Marketplace las muestra apaisadas)
LADO_MAXIMO = 2048
CALIDAD_JPEG = 90
ACERCAMIENTO_MAXIMO = 2.0  # el recorte nunca es menor que la mitad de la foto (no se pixela)
AIRE = (0.82, 0.80)  # el vehículo ocupa como mucho el 82 % del ancho y el 80 % del alto del recorte (que respire)
ROCE_MAXIMO = 0.25  # una persona que apenas roza la caja del vehículo (≤ 25 % de ella dentro) se borra igual, sin tocar el vehículo
PUNTAJE_PERSONA = 0.45  # medido con las 317 fotos reales: por debajo aparecen asientos y sombras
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

    def __init__(self, ruta_detector: Path | None, ruta_relleno: Path | None = None, hilos: int = 2):
        self.ruta_detector = ruta_detector if ruta_detector and ruta_detector.exists() and enc.disponible() else None
        self.ruta_relleno = ruta_relleno if ruta_relleno and ruta_relleno.exists() and disponible() else None
        self.hilos = hilos
        self._detector = None
        self._relleno = None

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
        vehiculos, personas = det.detectar_todo(chica)
        p = enc.protagonista(vehiculos, chica.width, chica.height)
        if p is not None:
            t.vehiculo = (p.x1 * k, p.y1 * k, p.x2 * k, p.y2 * k)
            f = enc.foco_de(p, chica.width, chica.height)
            t.foco = (f["x"] * t.ancho, f["y"] * t.alto, (f["x"] + f["w"]) * t.ancho, (f["y"] + f["h"]) * t.alto)
        t.personas = [((d.x1 * k, d.y1 * k, d.x2 * k, d.y2 * k), d.puntaje) for d in personas if d.puntaje >= PUNTAJE_PERSONA]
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
    nombre, version = "personas", 1
    descripcion = "Borra a las personas que quedan en la foto sin tocar el vehículo y rellena el fondo (LaMa)"

    def aplicar(self, t: Trabajo, ctx: Contexto) -> None:
        if t.foco is None or not t.personas:  # sin vehículo no se toca nada: en interiores el detector ve «personas» en los asientos
            t.registro.append({"paso": self.nombre, "quitadas": 0, "visibles": 0})
            return
        zona = t.recorte or (0.0, 0.0, float(t.ancho), float(t.alto))
        dentro = [c for c, _ in t.personas if area(interseccion(c, zona)) > 0.01 * area(c)]
        # Si la persona está DELANTE o encima del vehículo, borrarla obligaría a inventar una parte del carro: se deja
        junto = [c for c in dentro if t.vehiculo and area(interseccion(c, t.vehiculo)) > ROCE_MAXIMO * area(c)]
        borrables = [c for c in dentro if c not in junto]
        quitadas = 0
        if borrables and ctx.hay_relleno:
            for c in borrables:
                t.imagen = ctx.relleno().borrar(t.imagen, c, t.vehiculo)
                quitadas += 1
        t.registro.append({"paso": self.nombre, "quitadas": quitadas, "juntoAlVehiculo": len(junto),
                           "sinModelo": 0 if ctx.hay_relleno else len(borrables), "visibles": len(dentro) - quitadas})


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
    partes.append({"detector": ctx.hay_detector, "relleno": ctx.hay_relleno})
    return hashlib.sha256(json.dumps(partes, sort_keys=True).encode()).hexdigest()[:16]


def describir(pasos: list[Paso], ctx: Contexto) -> list[dict]:
    """Para la app y el panel: qué pasos corren y si les falta algo."""
    falta = {"analisis": None if ctx.hay_detector else "falta el modelo del detector",
             "personas": None if ctx.hay_relleno else "sin modelo de relleno: las personas que no quedan fuera del recorte se ven"}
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

class Relleno:
    def __init__(self, ruta: Path, hilos: int = 2):
        if hashlib.sha256(ruta.read_bytes()).hexdigest() != RELLENO_SHA256:
            raise ValueError(f"{ruta.name} no es el modelo esperado (SHA-256)")
        import onnxruntime as ort
        opciones = ort.SessionOptions()
        opciones.intra_op_num_threads = hilos
        opciones.inter_op_num_threads = 1
        self.sesion = ort.InferenceSession(str(ruta), opciones, providers=["CPUExecutionProvider"])

    def borrar(self, imagen, persona: Caja, vehiculo: Caja | None):
        """Borra a la persona y rellena con el fondo que la rodea. Trabaja en un cuadrado alrededor de ella (el doble de su
        tamaño, reducido a 512 px): solo cambian los píxeles de la máscara, con un borde suavizado. Nunca entra en la caja
        del vehículo."""
        W, H = imagen.size
        x1, y1, x2, y2 = persona
        pw, ph = x2 - x1, y2 - y1
        m = (max(0.0, x1 - pw * 0.12), max(0.0, y1 - ph * 0.06), min(float(W), x2 + pw * 0.12), min(float(H), y2 + ph * 0.06))
        lado = min(min(W, H), max(160, int(max(m[2] - m[0], m[3] - m[1]) * 2.2)))
        cx, cy = (m[0] + m[2]) / 2, (m[1] + m[3]) / 2
        rx = int(min(max(0, cx - lado / 2), W - lado)); ry = int(min(max(0, cy - lado / 2), H - lado))
        region = imagen.crop((rx, ry, rx + lado, ry + lado))
        mascara = Image.new("L", (lado, lado), 0)
        caja = (int(m[0] - rx), int(m[1] - ry), int(m[2] - rx + 0.999), int(m[3] - ry + 0.999))
        mascara.paste(255, caja)
        v = None
        if vehiculo:  # lo que cae dentro del vehículo nunca se toca
            v = (int(vehiculo[0] - rx), int(vehiculo[1] - ry), int(vehiculo[2] - rx + 0.999), int(vehiculo[3] - ry + 0.999))
            mascara.paste(0, v)
        entrada = np.asarray(region.resize((LADO_RELLENO, LADO_RELLENO), Image.BICUBIC), np.float32).transpose(2, 0, 1)[None] / 255.0
        hueco = (np.asarray(mascara.resize((LADO_RELLENO, LADO_RELLENO), Image.NEAREST), np.float32) > 127).astype(np.float32)[None, None]
        salida = self.sesion.run(None, {"image": entrada, "mask": hueco})[0][0]
        if salida.max() <= 1.5:  # algunas exportaciones devuelven 0–1 y otras 0–255
            salida = salida * 255.0
        relleno = Image.fromarray(np.clip(salida.transpose(1, 2, 0), 0, 255).astype(np.uint8)).resize((lado, lado), Image.BICUBIC)
        suave = mascara.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(2))
        if v:
            suave.paste(0, v)
        imagen = imagen.copy()
        imagen.paste(Image.composite(relleno, region, suave), (rx, ry))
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
