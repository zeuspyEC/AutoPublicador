# Monitor independiente de las pruebas

Comprueba con evidencia propia que agregar y quitar vehículos funciona de verdad. **Solo corre en la PC de desarrollo, con un servidor y datos
temporales:** no está en la app ni en el servidor, no se instala en el teléfono y no agrega dependencias (usa Node 24 o posterior y Chrome).

Principio: una operación no está demostrada porque la app diga que terminó, sino cuando se puede reconstruir qué pasó y ver que el resultado existe.

## Piezas

| Archivo | Qué hace |
|---|---|
| `vehiculos.cjs` | **Ejecutor.** Abre Chrome y el servidor de prueba y toca los botones. No juzga nada |
| `monitor.cjs` | **Monitor**, en otro proceso. Anota lo que pasa en la red, en la pantalla y en la base |
| `observador.js` | Lo que el monitor inyecta en la página para ver clics, la cola del teléfono, la lista y los errores |
| `registro.cjs` | Archivo de eventos que solo crece, con cadena de hashes, y su cierre |
| `veredicto.cjs` | Decide leyendo **solo** el archivo. También reconstruye un caso |
| `red.cjs` | Retrasa la lista y provoca los fallos de red. Es del ejecutor, no del monitor |
| `provocados.cjs` | Valida el monitor: provoca cada fallo y exige que se note |

```
Chrome ──► monitor (intermediario de red) ──► red.cjs (demoras y fallos) ──► servidor de prueba ──► SQLite
   └── protocolo de Chrome, conexión propia ──► monitor ◄── solo lectura ───────────────────────────────┘
```

## Los momentos que se prueban

- **17 momentos**, de 100 ms antes a 100 ms después de que llegue la lista, con entrada real del navegador (toque de pantalla).
- **`hueco`**: el toque cae justo entre que la app lee su cola y dibuja (RC-20). Ahí el clic tiene que ser por código.
- **`aceptado`**: la lista se pidió antes del toque y llega cuando el servidor ya aceptó el cambio (RC-21). Entrada real del navegador.

## Cómo se usa (antes: `npm run build`)

```bash
node pruebas/auditoria/vehiculos.cjs --etiqueta definitivo          # 68 de agregar + 34 de quitar
node pruebas/auditoria/vehiculos.cjs --etiqueta hueco --agregar 0 --quitar 0 --hueco 20 --aceptado 20
node pruebas/auditoria/veredicto.cjs pruebas/auditoria/registros EJECUCION       # vuelve a juzgar desde el archivo
node pruebas/auditoria/veredicto.cjs pruebas/auditoria/registros EJECUCION 12    # reconstruye el caso 12, evento por evento
node pruebas/auditoria/provocados.cjs --sin-correccion RUTA         # valida el monitor (RUTA: una versión con los defectos RC-20 y RC-21)
```

Salidas: 0 APROBADO · 1 FALLIDO · 2 INCONCLUSO. `registros/` no se sube al repositorio.

## Qué se exige en cada caso

Cada etapa queda en **sí** (hay evidencia y coincide), **no** (hay evidencia y contradice) o **falta** (no hay evidencia). Un solo «no» es FALLIDO;
un solo «falta» es INCONCLUSO; solo con todas en «sí» es APROBADO. INCONCLUSO nunca suma.

| Etapa | Evidencia |
|---|---|
| previo | La pantalla y la base coinciden antes de tocar |
| toque | Un solo clic, en ese botón y para esa placa, producido por el navegador |
| recarga | La lista se volvió a pedir durante el caso (sin eso no se probó nada). Guarda a cuántos ms de llegar cayó de verdad el toque |
| anotada | Después del clic, el cambio entró en la cola del teléfono con su identificador |
| enviada | Ese identificador (`X-Operacion`) salió por la red hacia esa placa |
| recibida | El servidor anotó ese identificador en su tabla `operaciones` |
| procesada | El historial del servidor (`cambios`) tiene una sola alta o baja |
| confirmada | La respuesta de ese identificador llegó completa y fue correcta |
| persistida | La base tiene (o ya no tiene) el vehículo, con la misma edición que dijo la respuesta |
| visible | La pantalla muestra exactamente lo mismo que la base |
| reabierta | Igual después de volver a abrir la app |
| sinVaiven | Lo agregado no desapareció ni lo quitado volvió, ni un instante |
| terminada | Al mirar no quedaban peticiones ni cambios pendientes |
| sinErrores | Sin errores de la página ni interrupciones |

El caso entero también exige: estar en el plan, ejecutarse una sola vez, terminar, y que el código no cambie durante la medición.

## El registro

- `registros/EJECUCION.jsonl`: un evento por línea. Cada línea lleva el hash de la anterior; al terminar queda de solo lectura.
- `registros/cierres.jsonl`: un cierre por ejecución, también encadenado: cantidad de eventos, último hash, hash del archivo, resultado de cada caso,
  versión, commit y huella de la compilación. Sin cierre, la ejecución es INCONCLUSA.
- Nunca se anotan la clave del negocio ni el contenido de los vehículos.

## Lectura de la base

Conexión de solo lectura (`readOnly` y `query_only`) y transacciones cortas. El servidor usa WAL: quien lee ve una foto consistente y no frena a quien
escribe. Se lee cuando la base avisa que cambió (`PRAGMA data_version`, cada 20 ms).

## Límites

- Cubre agregar y quitar vehículos. Fotos, PDF, AMT y sincronización entre teléfonos siguen en `pruebas/e2e`, con el criterio común (`pruebas/criterio.cjs`).
- El hash demuestra que el archivo no cambió por accidente. No protege de alguien que rehaga a propósito el registro y el cierre.
- El monitor es un intermediario de red: agrega una fracción de milisegundo por petición. Por eso se mide con y sin él.
- Es Chrome de escritorio con pantalla de celular y procesador frenado 4×, no el teléfono real.
