# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# AutoPublicador: por dónde empezar

Este archivo solo señala el camino; el contenido vive en un único lugar. Lo de abajo es un resumen para orientarse: si
algo no coincide, manda [CONTEXTO.md](CONTEXTO.md).

1. [CONTEXTO.md](CONTEXTO.md): §0 (dónde estamos), §3 (arquitectura), §6 (reglas), §8 (pruebas), §9 (cómo trabajar) y la
   primera fila de §11 (bitácora).
2. **Antes de cambiar cualquier comportamiento:** el método de CONTEXTO §9, «Diagnosticar antes de modificar», y el historial de causas en
   [docs/AUDITORIA-Y-PLAN.md §11](docs/AUDITORIA-Y-PLAN.md).
3. Antes de crear algo: [docs/MEJORAS.md](docs/MEJORAS.md) y [docs/REVISION-DUPLICADOS.md](docs/REVISION-DUPLICADOS.md); al terminar,
   `node herramientas/duplicados/analizar.cjs`.

Reglas que no admiten excepción: responder en español claro; commits en español sin atribución de IA; el repositorio es público, así que nunca van
placas, precios, claves ni fotos del inventario; no publicar, subir ni tocar el teléfono sin el visto bueno del dueño; decir solo lo comprobado.

## Comandos

```bash
npm run dev                         # http://localhost:5173/AutoPublicador/ (el CSS y el código NO son los publicados)
npm run build && npx vite preview   # la app compilada, igual que la publicada (puerto 4173): PDF, rendimiento y sin conexión se prueban aquí
npm run lint                        # oxlint
npm test                            # pruebas de la app (vitest)
npx vitest run src/dominio/formato.test.ts      # un solo archivo; añadir -t "nombre" para una sola prueba
npm run test:integracion            # contra Wikipedia real
node pruebas/e2e/placas-historial.cjs           # una prueba de punta a punta (Chrome real a 390 px)
npm run verificar                   # lo que corre el gancho pre-push (.githooks/pre-push): criterio, tipos, app, servidor, comandos del teléfono
npm run verificar -- --completa     # además compila y corre las de punta a punta y el monitor (~25 min), EN PRIMER PLANO
npm run verificar -- --completa --continuar  # si el sistema la cortó por memoria: repite solo lo que falta, con el mismo código
```

- `git push` a `main` **despliega**: GitHub Actions prueba, compila y publica en GitHub Pages, y el teléfono-servidor se actualiza solo a esa
  versión. Por eso subir requiere el visto bueno del dueño.
- Las pruebas del servidor (`servidor-local/pruebas.py`) usan el `.venv` de `servidor-local` si existe.
- `catalogo-servidor`, `amt-app` y `placas` consultan la AMT de verdad, que solo atiende de lunes a viernes de 7:00 a 22:00: fuera de ese horario
  fallan sin defecto y se repiten dentro del horario, nunca se dan por buenas.

## Lo que cuesta ver leyendo un solo archivo

- **Criterio único de aprobado** (`pruebas/criterio.cjs`): cada prueba es APROBADA, FALLIDA o INCONCLUSA y solo aprueba si hizo exactamente las
  comprobaciones que declara (`comprobar('nombre', cantidad)`). Al agregar o quitar una comprobación hay que cambiar la cantidad, y una prueba
  nueva de `pruebas/e2e` debe ir en la lista `E2E` o `APARTE` de `pruebas/verificar.mjs`, o la batería se detiene.
- **Contrato único** `src/contrato.json`: lo que la app espera del servidor del teléfono (`servidor-local/servidor.py`) y de la puerta de
  Cloudflare (`servidor/src`). Se cambia ahí primero; esos dos tienen copias y `src/contrato.test.ts` / `pruebas_servidor.py` fallan si se desfasan.
  Su `version` sube cuando la app necesita algo nuevo del servidor.
- **Tres páginas, una compilación** (`vite.config.ts`, `base: /AutoPublicador/`): la app de publicaciones (`index.html`, `src/App.tsx`), la
  consulta de placas (`placas/`, `src/placas`) y el catálogo con PDF (`catalogo/`, `src/catalogo`). Lógica pura y probada en `src/dominio`;
  datos externos y persistencia en `src/servicios`.
- **Catálogo local o servidor con la misma interfaz:** `src/catalogo/repositorio.ts` decide, guarda la cola sin conexión y resuelve conflictos.
- **Sin conexión:** `public/sw.js` guarda todos los archivos de la versión según `archivos-app.json`, que genera el complemento de `vite.config.ts`.
- **Servidor del negocio** (`servidor-local/`, Python + aiohttp + SQLite): corre 24/7 en un Galaxy S7 con Termux detrás de un túnel y la puerta
  de Cloudflare; procesa y encuadra las fotos, rehace solo el catálogo en PDF (`dibujante.py` abre la propia app sin ventana) y guarda puntos de restauración. Lo que usan varios módulos va en `servidor-local/comun.py`.
- **Grafo del código:** servidor MCP `grafo-codigo` para quién llama a qué y qué afecta un cambio; es un mapa, no la prueba (CONTEXTO §9).
