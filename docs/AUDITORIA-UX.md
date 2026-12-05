# Auditoría de uso (ux-audit) — 2026-12-02

> Registro histórico de esa fecha. **Seguimiento 2026-12-05:** el PDF del catálogo se midió con el catálogo REAL
> (24 vehículos, 302 fotos) por la puerta pública y salieron fallas que esta auditoría no cubría (fotos rotas por el
> límite del túnel, dibujo rápido que fallaba solo en la versión publicada, fotos a 1600 px por internet). Causas, cifras
> y correcciones en la bitácora de [`CONTEXTO.md`](../CONTEXTO.md) (v0.29.0 y v0.30.0).

Habilidad: `ux-audit` de jezweb/claude-skills (elegida con `find-skills` entre los críticos de apps: exige usar la app de
verdad, con reglas que no se pueden rebajar). Se recorrió la app compilada servida por el servidor REAL en un puerto local,
con datos temporales y placas inventadas; producción no se tocó.

**Persona:** vendedor de autos usados en Quito, celular de 390 px, apurado entre clientes y a veces sin señal.

```
VEREDICTO inicial: FALLA  (1 crítico de axe + 4 altos)
VEREDICTO tras corregir y volver a recorrer: aprobado con observaciones en lo recorrido;
  INCOMPLETO según las reglas estrictas de la habilidad (ver «No cubierto»)

Superficies: AutoPublicador /, Consulta de placas /placas/, Catálogo /catalogo/ (con 2 y con 301 vehículos)
Reglas obligatorias (tras corregir):
  errores de consola 9 (9 en lista de ruido conocido: 401 de una consulta sin clave, sin red en la prueba sin señal) ·
  avisos 0 · 5xx 0 · desborde lateral 0 · axe crítico 0 (antes 1) · axe grave 0
Rendimiento en /: LCP 120 ms · CLS 0  (umbrales 4 s / 0,25)
Hallazgos (tras la revisión de un agente independiente): borrador 12 · se quedan 5 · genéricos 7 · repetidos 0
Recorrido: 4 rondas, ~90 acciones con hora, 27 capturas por ronda

LOS 5 PRIMEROS (impacto × facilidad)
  1. H-1 Precio mal escrito se publicaba como rebaja a $4,50 — dinero y confianza del cliente
  2. H-2 Doble toque en «Agregar» atascaba los cambios del propio teléfono — se perdían precios sin aviso
  3. H-3 «Cambios para revisar» falso, con fechas idénticas en formato de máquina — enseña a desconfiar de la app
  4. H-4 Consulta de placas sin clave decía «clave incorrecta» — el primer contacto termina en un callejón
  5. M-4 PDF de 300 vehículos sin aviso — el S7 se cuelga y WhatsApp no lo acepta
```

## Hallazgos (todos corregidos y verificados en el mismo recorrido)

| ID | Dónde | Reproducir | Observado | Ahora | Código |
|---|---|---|---|---|---|
| H-1 Alto | Catálogo, ficha, Precio | Escribir «4.5OO» (letra O; con la letra de la marca se ve igual que 4.500) | Se guardaba $4,50, aparecía «Bajó de precio: antes $3.990, ahora $4,50» y viajaba al PDF, WhatsApp y al equipo | No se guarda; aviso junto al campo «Solo números… Sigue el precio de $3.990». Montos menores a $100 piden el precio completo. El servidor rechaza precios negativos, infinitos o no numéricos | `problemaPrecio` en `src/catalogo/inventario.ts`; `servidor.py` `guardar_unidad` |
| H-2 Alto | Catálogo, «Agregar N vehículos» | Doble toque rápido | Dos tandas a la vez; el teléfono chocaba consigo mismo (409) y los precios cambiados después quedaban «por subir» con «conectado» | Una sola tanda (candado en `procesar`); el cambio sin señal llega al volver la red | `src/catalogo/Catalogo.tsx` `procesar` |
| H-3 Alto | «Cambios para revisar» | Consecuencia de H-2 | Pedía elegir entre dos «Fecha de alta» iguales a la vista, en ISO crudo, culpando a «otro teléfono sin señal» | Fecha de alta y consulta oficial nunca se preguntan (queda la más antigua y la del servidor); fechas legibles; texto que no inventa la causa | `combinar` en `src/catalogo/repositorio.ts` |
| H-4 Alto | Consulta de placas sin clave guardada | Abrir /placas/ por primera vez y consultar | «Clave de acceso incorrecta» sin haber escrito una clave | Explica que las consultas son del equipo y dónde poner la clave o el enlace; si la clave guardada caducó, lo dice | `src/placas/consulta.ts` |
| M-4 Medio | Catálogo, «Todos» con cientos | 301 vehículos → «Todos» | 316 hojas sin aviso | Aviso del tamaño y sugerencia de filtrar cuando pasan de 40 | `Exportar` en `Catalogo.tsx` |

Corregidos aunque el agente los marcó genéricos: títulos editables sin nombre accesible (axe crítico), `main` en Consulta
de placas y Catálogo, `h1` en AutoPublicador, pestañas de descripción en varias líneas en pantallas anchas.

Lo que salió bien con prueba: el texto escrito sobrevive a recargar a mitad; 25 tabulaciones con foco visible; 301
vehículos pintados en 1,3 s; quitar pide confirmación y va 30 días a «Quitados»; sin desborde lateral a 375/768/1280/1440.

## No cubierto (por eso el veredicto estricto es «incompleto»)

Panel de administración (tiene sus 31 pruebas propias, no se recorrió aquí) · rol de solo lectura y equipo con varios
teléfonos reales (escenarios 8 y 9) · datos repartidos en 30 días (11) · red lenta 3G, impresión, alto contraste.

## Quedarse con la app en la mano

Es una herramienta de mostrador, no un folleto: rápida (LCP 0,12 s), amarilla y marino como el PDF, y cuida lo que importa:
nada se borra solo y lo hecho sin señal llega cuando vuelve la red. Lo que la hacía frágil no era el diseño sino la
confianza: un dedo torpe podía publicar un auto a $4,50 y un doble toque convertía al propio teléfono en «otro» que
pedía explicaciones. Corregido eso, se siente como algo que un vendedor puede llevar en el bolsillo todo el día.
