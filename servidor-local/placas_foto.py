"""Leer la placa en las fotos de un vehículo (v0.44): para las carpetas compartidas que no la llevan en el nombre.

Pedido del dueño (2026-12-20): «tomo las fotos, las pongo en una carpeta nueva y el sistema detecta de qué carro es por la
placa». Dos modelos pequeños en ONNX, los dos con licencia MIT, del mismo autor (ankandrew):
  · detector de placas YOLOv9-tiny 384 (open-image-models; 7,8 MB): dónde está la placa en la foto;
  · lector CCT-S v2 global (fast-plate-ocr; 5,3 MB): las letras y números de la placa recortada.
Corren con lo que el teléfono-servidor ya tiene (numpy, Pillow y ONNX Runtime): sin OpenCV ni servicios externos.

Una placa se da por buena SOLO si sale en 2 fotos o más de la misma carpeta (pedido del dueño) y le gana a cualquier otra;
al menos una de esas lecturas tiene que ser segura (CONF_MIN) y las demás pueden confirmarla (CONF_CONFIRMA).
En las fotos del patio salen otros carros, así que de cada foto cuenta solo la placa más grande, si es lo bastante grande
(el carro principal, no los del fondo) y si se leyó con confianza en cada carácter. Medido con las 428 fotos reales de los
35 vehículos del catálogo (2026-12-20): 32 bien, 0 mal y 3 sin decidir (2 motos y una sin placa visible); con 2 a 12 fotos
por carpeta tomadas al azar 25 000 veces, 0 equivocadas. Lo que no se decide queda como antes: «ponle la placa en el
nombre de la carpeta». Nunca se adivina.
"""
from __future__ import annotations

import io
import re
from collections import defaultdict
from pathlib import Path

from comun import placa_canonica  # «PJT512» = «PJT0512»

DETECTOR = "placas-yolo-v9-t-384.onnx"
DETECTOR_URL = "https://github.com/ankandrew/open-image-models/releases/download/assets/yolo-v9-t-384-license-plates-end2end.onnx"
DETECTOR_SHA256 = "888397b96d761c89db40bc9c305838e8652660f5e282c2cadebbe8d2951a77a8"
LECTOR = "placas-cct-s-v2.onnx"
LECTOR_URL = "https://github.com/ankandrew/cnn-ocr-lp/releases/download/arg-plates/cct_s_v2_global.onnx"
LECTOR_SHA256 = "384bbbd2cea3ef54761d3df70822ef3a349ee1a112aeafddbe0e3ba06bc6e47b"
VERSION = 1  # sube si cambia cómo se lee (las lecturas guardadas de otra versión se vuelven a hacer)

TAM = 384  # entrada del detector
ALFABETO = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_"  # el de cct_s_v2_global_plate_config.yaml: 10 casillas, «_» de relleno
LADO_MAX = 2048  # la foto se reduce a esto antes de buscar: la placa del carro principal sigue legible y cuesta 1/4
# Criterios medidos (ver arriba). Lecturas de la propia placa: área p10 2,7 ‰ de la foto, confianza p10 0,99; las de otros
# carros del patio: área mediana 1,0 ‰ o no son la más grande de la foto.
AREA_MIN = 1.5  # ‰ de la foto
CONF_MIN = 0.9  # la del carácter menos seguro
# Una segunda foto puede CONFIRMAR una placa ya leída con CONF_MIN aunque se lea algo peor (carro de lado). Medido con las 443
# fotos reales de 36 vehículos (2026-12-22) y 50 000 carpetas al azar: con 0,8, 0 equivocadas; con 0,7 ya salen
# (un número leído de más, F por E, I por T). No bajar sin volver a medir.
CONF_CONFIRMA = 0.8
FOTOS_MIN = 2

PATRON = re.compile(r"[A-Z]{3}\d{3,4}|[A-Z]{2}\d{3}[A-Z]")  # el mismo formato que placa_valida() del servidor


class Lector:
    """Los dos modelos, abiertos una vez (13 MB). disponible() dice si están y son los esperados (SHA-256)."""

    def __init__(self, carpeta_modelos: Path):
        self.detector = carpeta_modelos / DETECTOR
        self.lector = carpeta_modelos / LECTOR
        self._sesiones = None

    def disponible(self) -> bool:
        try:
            import numpy  # noqa: F401
            import onnxruntime  # noqa: F401
        except ImportError:
            return False
        return self.detector.is_file() and self.lector.is_file()

    def _abrir(self):
        if self._sesiones is None:
            import procesado as proc
            for ruta, sha in ((self.detector, DETECTOR_SHA256), (self.lector, LECTOR_SHA256)):
                if not proc.modelo_esperado(ruta, sha):
                    raise RuntimeError(f"{ruta.name} no es el modelo esperado (SHA-256)")
            self._sesiones = (proc.sesion_de(self.detector, DETECTOR_SHA256, proc.opciones_livianas(2)),
                              proc.sesion_de(self.lector, LECTOR_SHA256, proc.opciones_livianas(2)))
        return self._sesiones

    def leer(self, datos: bytes) -> list[dict]:
        """Las placas de una foto, de la más grande a la más chica (hasta 3): texto, confianza, área en ‰ y si es la mayor."""
        import numpy as np
        from PIL import Image, ImageOps
        detector, lector = self._abrir()
        with Image.open(io.BytesIO(datos)) as original:
            im = ImageOps.exif_transpose(original).convert("RGB")
        im.thumbnail((LADO_MAX, LADO_MAX), Image.BILINEAR)
        w, h = im.size
        r = min(TAM / w, TAM / h)
        nw, nh = round(w * r), round(h * r)
        dw, dh = (TAM - nw) / 2, (TAM - nh) / 2
        lienzo = Image.new("RGB", (TAM, TAM), (114, 114, 114))
        lienzo.paste(im.resize((nw, nh), Image.BILINEAR), (int(round(dw - 0.1)), int(round(dh - 0.1))))
        x = (np.asarray(lienzo, dtype=np.float32) / 255.0).transpose(2, 0, 1)[None]
        cajas = []
        for fila in detector.run(None, {detector.get_inputs()[0].name: x})[0]:  # [lote, x1, y1, x2, y2, clase, confianza]
            if fila[6] < 0.25:
                continue
            x1, y1 = max(0.0, float(fila[1] - dw) / r), max(0.0, float(fila[2] - dh) / r)
            x2, y2 = min(float(w), float(fila[3] - dw) / r), min(float(h), float(fila[4] - dh) / r)
            if x2 - x1 >= 8 and y2 - y1 >= 4:
                cajas.append((x1, y1, x2, y2))
        cajas = sorted(cajas, key=lambda c: (c[2] - c[0]) * (c[3] - c[1]), reverse=True)[:3]
        if not cajas:
            return []
        mayor = (cajas[0][2] - cajas[0][0]) * (cajas[0][3] - cajas[0][1])
        lecturas = []
        for x1, y1, x2, y2 in cajas:
            mw, mh = (x2 - x1) * 0.04, (y2 - y1) * 0.08  # un poco de aire: el detector a veces corta el borde
            recorte = im.crop((max(0, x1 - mw), max(0, y1 - mh), min(w, x2 + mw), min(h, y2 + mh))).resize((128, 64), Image.BILINEAR)
            p = lector.run(["plate"], {"input": np.asarray(recorte, dtype=np.uint8)[None]})[0][0]  # (10 casillas, 37)
            idx = p.argmax(1)
            texto = "".join(ALFABETO[i] for i in idx).rstrip("_")
            confianza = float(p.max(1)[: max(1, len(texto))].min())
            area = (x2 - x1) * (y2 - y1)
            lecturas.append({"texto": texto.replace("_", ""), "confianza": round(confianza, 3),  # tipos de Python: van a JSON
                             "area": round(float(1000 * area / (w * h)), 2), "mayor": bool(area >= mayor * 0.99)})
        return lecturas


def placa_de_lectura(lectura: dict, minima: float = CONF_MIN) -> str | None:
    """La placa (canónica) de una lectura si cuenta: la más grande de su foto, de buen tamaño, segura y con formato válido."""
    if not lectura.get("mayor") or lectura.get("area", 0) < AREA_MIN or lectura.get("confianza", 0) < minima:
        return None
    texto = str(lectura.get("texto") or "")
    m = PATRON.fullmatch(texto) if len(texto) <= 8 else None
    return placa_canonica(m.group()) if m else None


def decidir(lecturas_por_foto: dict[str, list[dict]]) -> tuple[str | None, str]:
    """{foto: [lecturas]} de una carpeta → (placa o None, por qué). Buena solo si está en FOTOS_MIN fotos o más y en más
    fotos que cualquier otra placa: ante un empate (otro carro del patio en tantas fotos como el propio) no se adivina.
    Si con las lecturas seguras no alcanza, una segura se puede confirmar con otras de CONF_CONFIRMA o más."""
    placa, por_que = _decidir_con(lecturas_por_foto, CONF_MIN)
    if placa is None:
        confirmada, motivo = _decidir_con(lecturas_por_foto, CONF_CONFIRMA)
        if confirmada and any(placa_de_lectura(lec) == confirmada for lecturas in lecturas_por_foto.values() for lec in lecturas):
            return confirmada, motivo
    return placa, por_que


def _decidir_con(lecturas_por_foto: dict[str, list[dict]], minima: float) -> tuple[str | None, str]:
    fotos: dict[str, set[str]] = defaultdict(set)
    for foto, lecturas in lecturas_por_foto.items():
        for lec in lecturas:
            if p := placa_de_lectura(lec, minima):
                fotos[p].add(foto)
    if not fotos:
        return None, f"no se leyó una placa clara en ninguna de las {len(lecturas_por_foto)} fotos"
    orden = sorted(((len(v), p) for p, v in fotos.items()), reverse=True)
    n, placa = orden[0]
    if n < FOTOS_MIN:
        return None, f"la placa se leyó en {n} foto de {len(lecturas_por_foto)} (hacen falta {FOTOS_MIN})"
    if len(orden) > 1 and orden[1][0] >= n:
        return None, f"dos placas distintas en {n} fotos cada una (otro carro en las fotos)"
    return placa, f"leída en {n} de {len(lecturas_por_foto)} fotos"
