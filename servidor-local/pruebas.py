#!/usr/bin/env python3
"""TODAS las pruebas del servidor, sin que ninguna se pueda saltar en silencio. Lo usan igual GitHub, la PC («npm run
verificar») y el teléfono:  python pruebas.py

Antes GitHub no tenía Pillow, numpy ni ONNX Runtime y las pruebas de fotos se saltaban solas: la publicación salía en verde
(17 de 148 saltadas en la v0.37). Ahora falla, diciéndolo, si:
  · falta una dependencia o no es la versión declarada (requisitos.txt y requisitos-fotos.txt);
  · un archivo pruebas_*.py no aporta ninguna prueba;
  · se salta una prueba que no esté en SE_PUEDE_SALTAR.
"""
from __future__ import annotations

import importlib.metadata
import os
import sys
import unittest
from pathlib import Path

AQUI = Path(__file__).resolve().parent
SE_PUEDE_SALTAR = {"sin ssh-keygen"}  # motivo exacto. Ninguna de fotos: todas son obligatorias


def versiones() -> tuple[list[str], list[str]]:
    """(lo instalado, lo que falta o no coincide)"""
    hay, mal = [], []
    for archivo in ("requisitos.txt", "requisitos-fotos.txt"):
        for linea in (AQUI / archivo).read_text(encoding="utf-8").splitlines():
            if not (linea := linea.split("#")[0].strip()):
                continue
            nombre, pedida = linea.split("==")
            try:
                tiene = importlib.metadata.version(nombre)
            except importlib.metadata.PackageNotFoundError:
                tiene = None
            hay.append(f"{nombre} {tiene or 'FALTA'}")
            if tiene != pedida:
                mal.append(f"{nombre}: se necesita {pedida} y {'hay ' + tiene if tiene else 'no está instalado'} ({archivo})")
    return hay, mal


class Resultado(unittest.TextTestResult):
    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.aprobadas = 0

    def addSuccess(self, test):
        super().addSuccess(test)
        self.aprobadas += 1


def main() -> int:
    for flujo in (sys.stdout, sys.stderr):
        if hasattr(flujo, "reconfigure"):
            flujo.reconfigure(encoding="utf-8", errors="replace")
    hay, problemas = versiones()
    print(f"Python {sys.version.split()[0]} · {' · '.join(hay)}", flush=True)
    os.chdir(AQUI)
    sys.path.insert(0, str(AQUI))
    todas, por_archivo = unittest.TestSuite(), {}
    for archivo in sorted(AQUI.glob("pruebas_*.py")):
        s = unittest.defaultTestLoader.loadTestsFromName(archivo.stem)
        por_archivo[archivo.stem] = s.countTestCases()
        if not por_archivo[archivo.stem]:
            problemas.append(f"{archivo.name} no tiene ninguna prueba")
        todas.addTests(s)
    r = unittest.TextTestRunner(resultclass=Resultado, verbosity=1, buffer=True).run(todas)
    fallidas = len(r.failures) + len(r.errors) + len(r.unexpectedSuccesses)
    obligatorias = [(str(t), m) for t, m in r.skipped if m not in SE_PUEDE_SALTAR]
    problemas += [f"se saltó una prueba obligatoria: {t} — {m}" for t, m in obligatorias]
    if fallidas:
        problemas.append(f"{fallidas} pruebas fallaron")
    lineas = [f"Pruebas del servidor: {r.aprobadas} aprobadas · {fallidas} fallidas · {len(r.skipped)} omitidas ({len(obligatorias)} obligatorias)",
              "Por archivo: " + " · ".join(f"{k} {v}" for k, v in por_archivo.items())]
    lineas += [f"Omitida (permitida): {t} — {m}" for t, m in r.skipped if m in SE_PUEDE_SALTAR] + [f"✖ {p}" for p in problemas]
    lineas.append("NO se puede publicar." if problemas else "Todo lo obligatorio pasó.")
    print("\n" + "\n".join(lineas), flush=True)
    if resumen := os.environ.get("GITHUB_STEP_SUMMARY"):  # se ve en la página de la ejecución, sin abrir el registro
        with open(resumen, "a", encoding="utf-8") as f:
            f.write("### Servidor\n" + "\n".join(f"- {x}" for x in lineas) + "\n")
    return 1 if problemas else 0


if __name__ == "__main__":
    sys.exit(main())
