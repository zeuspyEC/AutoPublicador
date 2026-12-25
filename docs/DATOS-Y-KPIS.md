# Datos, auditoría e indicadores (desde la v0.25.0, 2026-12-03)

> Vigente en v0.54.0 (comprobado el 2026-12-25 contra `datos.py`, `uso.ts` y `Datos.tsx`). Lo que se sumó desde la v0.25: los errores que ve la persona en la app (`error`, v0.39);
> **quién** hizo cada cosa, «Administrador» o el nombre del vendedor (`usuario`, v0.43); los datos de ingreso y los vendedores creados o revocados (`ingreso`, `vendedor`, v0.43);
> las fotos con precio (`tarjeta`, v0.45) y los datos del negocio (`negocio`, v0.46). Desde los roles, esta pantalla y las descargas son **solo del administrador**.
> El precio mínimo (`minimo`, v0.54) queda solo aquí y en su tabla: el historial que lee el equipo dice que cambió, sin el monto. Copiar un título o una descripción anota la placa (v0.54).
> El evento `pdf-generado` anota vehículos, hojas, si lleva hoja de fotos, cómo se entregó (compartido, descargado, app) y los MB.

Todo lo que pasa en el catálogo y en las tres apps queda en una **bitácora permanente** con fecha y hora. De ella salen los
indicadores del negocio, que se pueden ver en el teléfono y descargar para auditar en Excel.

- **Dónde se ve:** Catálogo → «Datos y auditoría» (abajo de todo; aparece cuando está conectado al servidor del negocio).
- **Dónde vive:** en el servidor del teléfono, dentro de la misma base (`autopublicador.db`, tabla `eventos`). Entra en las
  copias completas, en los puntos de restauración y en el ensayo semanal, igual que el catálogo.
- **El código, en un solo lugar:** `servidor-local/datos.py` (bitácora, cálculos y exportación) y
  `src/servicios/uso.ts` (lo que anotan las apps). La pantalla es `src/catalogo/Datos.tsx`.

## Cómo se usa

1. Abre el Catálogo y despliega **Datos y auditoría**.
2. Elige el período: 7 días, 30 días, 90 días o todo.
3. Revisa los indicadores: inventario de hoy, ingresos y ventas, días hasta la venta, rebajas, marcas, calidad de las fichas y
   uso del equipo.
4. **Descargar Excel completo** entrega un libro con 10 hojas. Si necesitas una sola tabla, elígela y descárgala en CSV (se abre
   en Excel con las tildes bien) o en JSON (para otras herramientas).

Cada descarga también queda en la bitácora: quién la pidió y desde qué teléfono, cuándo, en qué formato y de qué
período.

## Tablero y «Por atender» (v0.54)

Siempre con los datos de hoy, sea cual sea el período elegido. El color va con su palabra: Bien, Atento o Actúa.

| Regla | Bien | Atento | Actúa |
|---|---|---|---|
| Días en venta (mediana de los disponibles) | menos de 30 | 30 a 45 | más de 45 |
| Disponibles con más de 60 días | 0 a 2 | 3 a 5 | más de 5 |
| Placas consultadas a mano en los últimos 30 días | menos de 5 | 5 a 15 | más de 15 |
| Fotos por vehículo disponible | más de 10 | 8 a 10 | menos de 8 |
| Fotos marcadas «Revisar», de las ya preparadas | menos de 5 % | 5 a 15 % | más de 15 % |
| Disponibles sin precio mínimo que sirva | 0 | 1 a 5 | más de 5 |

Los límites los propuso el dueño (2026-12-25) y están en `REGLAS` (`datos.py`). Al abrir la pantalla se guarda la lectura de la semana (tabla `meta`, clave
`tablero`, las 26 últimas) y se muestra al lado la de la anterior. Una semana en que nadie la abre no deja lectura.

**«Por atender»** junta los disponibles que piden una decisión:
- **Estancado (30, 60 o 90 días):** lleva ese tiempo en venta **y** con el mismo precio. Una rebaja vuelve a empezar la cuenta; corregir el precio y dejarlo igual, no.
- **Rebaja para pensar:** la mediana de las rebajas propias, solo si hay 5 o más en la historia, y nunca por debajo del precio mínimo. Nada cambia solo.
- **Anuncio viejo:** hace 15 días o más que se generó o copió su texto. La app no sabe si se llegó a publicar en Facebook, y de un vehículo sin ese registro no se avisa nada.

**Quién cargó cada ficha y qué tan completa está** sale en «Calidad». En la hoja Vehículos hay tres columnas nuevas: días con el mismo precio, último texto de
anuncio y quién lo cargó. Lo que entró antes de los roles, o solo por la carpeta, no tiene nombre.

## El libro de Excel

| Hoja | Una fila por | Para qué sirve |
|---|---|---|
| Resumen | indicador | Los 33 indicadores del período, cada uno con su unidad y cómo se calcula |
| Diario | día | Ingresados, vendidos, reservados, quitados, rebajas, fotos, consultas, PDF, publicaciones, teléfonos activos y cuántos había en el catálogo al cierre |
| Vehículos | vehículo que pasó por el catálogo (también los quitados) | Ingreso, reserva, venta, días en el catálogo, precio inicial y actual, rebajas, fotos, ficha completa %… |
| Ventas | vehículo vendido en el período | Días hasta la venta, precio inicial y de venta, rebaja |
| Precios | cambio de precio (consolidado) | Antes, después, diferencia, variación y cuántas ediciones se juntaron |
| Marcas | marca | Ingresados, vendidos, en el catálogo, precio promedio, días hasta venderse y conversión |
| Consultas | placa consultada por el equipo | Primera y última consulta, veces, y si llegó al catálogo |
| Bitácora | hecho | Todo, tal cual pasó: número correlativo, fecha y hora de Ecuador, tipo, placa, vehículo, campo, antes, después, dispositivo, app y versión, origen del registro y momento UTC exacto |
| Diccionario | columna | Qué significa cada columna de cada hoja, su tipo y su clave en CSV/JSON |
| Tipos | tipo de hecho | Qué significa cada código de la bitácora |

**Calidad de los datos:**
- **Tipos reales en Excel:** las fechas son fechas, el dinero va en dólares y los porcentajes son porcentajes, así que se puede
  filtrar, ordenar y armar tablas dinámicas sin convertir nada.
- **Formato del libro:** cada hoja tiene el encabezado fijo y el filtro activado.
- **CSV:** sale en UTF-8 con BOM, separado por «;» y con coma decimal, que es lo que espera Excel en español. Cualquier texto
  que empiece con `=`, `+`, `-` o `@` lleva un apóstrofo delante, para que nada se ejecute como fórmula al abrirlo.
- **Horas:** todas van en la hora de Ecuador (UTC-5, sin horario de verano). La bitácora guarda además el momento exacto en
  UTC.
- **Correlativo:** el número de la bitácora nunca se reutiliza; un hueco en la numeración delataría una fila borrada.
- **Datos reconstruidos:** lo anterior a la bitácora (historial de cambios, fechas de alta y consultas del equipo) se
  reconstruyó una sola vez y viene marcado como «reconstruido», para no confundirlo con lo registrado en vivo.
- **Precios consolidados:** el precio se guarda mientras el vendedor escribe. Con datos reales se vio el caso de corregir
  16 500 por 15 900, que dejó 16500 → 1 → 139 → 15900 en 6 segundos. Para los indicadores, los cambios seguidos del mismo
  vehículo (con menos de 5 minutos entre uno y otro) cuentan como uno solo; la bitácora conserva cada paso.
- **Sin duplicados:** un vehículo quitado y vuelto a agregar cuenta una sola vez como ingreso, igual en el Resumen y en el
  Diario.
- **Sin datos personales:** el dispositivo es un identificador al azar del teléfono, que se exporta recortado a 8 caracteres.
  Lo que mandan las apps pasa por una lista cerrada de tipos y campos.

## Las 100 ideas y las 34 elegidas

**✔** = hecha de inicio a fin, con prueba (34 en la v0.25; las posteriores dicen su versión) · **◐** = en parte. Se eligieron las que **dan datos confiables desde hoy**: lo que
no se registra ahora ya no se puede medir después. Las que dependen de datos que todavía no se guardan (visitas de clientes,
costos) o de servicios externos quedan para después.

### A. Captura: qué se guarda y cómo (la base de todo)

| # | Idea | |
|---|---|---|
| 1 | Bitácora permanente que no se recorta (el historial para sincronizar sí guarda solo 20 000) | ✔ |
| 2 | Una fila por campo cambiado, con antes y después (datos ordenados, no un texto libre) | ✔ |
| 3 | Fecha y hora de Ecuador más el momento UTC exacto | ✔ |
| 4 | El vehículo (marca, modelo y año) en cada hecho, aunque ya no esté en el catálogo | ✔ |
| 5 | Teléfono que hizo cada acción (identificador anónimo) | ✔ |
| 6 | Reconstrucción de lo anterior (cambios, fechas de alta, consultas), marcado «reconstruido» | ✔ |
| 7 | Precio y estado con tipo propio, para medirlos | ✔ |
| 8 | Al quitar un vehículo, guardar cómo estaba (precio, estado, ficha) | ✔ |
| 9 | Fotos agregadas, quitadas y reordenadas | ✔ |
| 10 | Conflictos entre teléfonos | ✔ |
| 11 | Consultas de placas del equipo | ✔ |
| 12 | Salud de las fuentes oficiales: resultado y tiempo de respuesta del SRI, la ATM y la AMT | ✔ |
| 13 | Uso de las apps: aperturas, publicaciones generadas, textos copiados, PDF (vehículos, hojas, MB, cómo se entregó), lista por WhatsApp | ✔ |
| 14 | Cola sin conexión para el uso y reintentos que no duplican (identificador por evento) | ✔ |
| 15 | Lista cerrada de tipos y apps, campos validados y recortados, reloj del teléfono mal puesto | ✔ |
| 16 | Auditoría de la auditoría: cada exportación queda registrada | ✔ |
| 17 | Motivo al quitar un vehículo (vendido fuera, error, duplicado) | |
| 18 | Motivo de cada rebaja (negociación, tiempo, competencia) | |
| 19 | Quién hizo cada cosa: administrador o nombre del vendedor (v0.43, con los roles) | ✔ |
| 20 | Canal por el que llegó el cliente | |
| 21 | Precio final real de la venta (distinto del publicado) | |
| 22 | Costo de compra y gastos de cada vehículo (margen) | ◐ cómo ingresó y los montos, privados del administrador (v0.43, CAT-09); falta el margen |
| 23 | Visitas y preguntas de clientes por vehículo | |
| 24 | Dónde se publicó cada vehículo (Marketplace, grupos) y cuándo | ◐ cuándo se preparó su último texto (v0.54); falta dónde y si se publicó |
| 25 | Cuántas veces se envió cada vehículo en un PDF | |
| 26 | Firma encadenada de la bitácora (cada fila con la huella de la anterior: detecta cambios a mano) | |
| 27 | Copia de la bitácora fuera del teléfono | |
| 28 | Duración de cada sesión en las apps | |
| 29 | Errores de las apps: qué falló y dónde (v0.39, OBS-10) | ✔ |
| 30 | Tiempo que tarda en generarse cada PDF | |

### B. Indicadores

| # | Idea | |
|---|---|---|
| 31 | Inventario de hoy por estado, valor total, precio promedio y mediano, carros y motos | ✔ |
| 32 | Antigüedad del inventario y vehículos estancados (más de 30, 60 y 90 días) | ✔ |
| 33 | Ingresados por día y vendidos por semana | ✔ |
| 34 | Días hasta la venta (promedio y mediana) | ✔ |
| 35 | Conversión: vendidos sobre ingresados | ✔ |
| 36 | Rebajas: cuántas, cuánto en promedio, monto y vendidos que tuvieron rebaja (consolidadas) | ✔ |
| 37 | Reservas que volvieron a disponible | ✔ |
| 38 | Por marca: ingresados, vendidos, en el catálogo, precio, días hasta venderse, conversión | ✔ |
| 39 | Calidad de las fichas: completas %, sin fotos (qué placas), pocas fotos, sin consulta, sin kilometraje | ✔ |
| 40 | Consultas de placas que terminan en el catálogo | ✔ |
| 41 | Actividad por hora, día de la semana y teléfono | ✔ |
| 42 | Inventario al cierre de cada día | ✔ |
| 43 | Rotación por rango de precio | |
| 44 | Rotación por año del vehículo | |
| 45 | Rotación por tipo de carrocería | |
| 46 | Efecto de la rebaja: días hasta venderse después de rebajar | |
| 47 | Precio pedido frente al de mercado (sin fuentes externas no se puede) | |
| 48 | Margen por vehículo (necesita la idea 22) | |
| 49 | Embudo: consulta → catálogo → PDF → venta | |
| 50 | Vehículos que más se envían en PDF y no se venden | |
| 51 | Cumplimiento de la ficha por vendedor (v0.54) | ✔ |
| 52 | Tiempo entre la consulta de la placa y el ingreso al catálogo | |
| 53 | Temporada: ventas por mes del año | |
| 54 | Pronóstico de ventas del mes | |
| 55 | Valor del inventario en el tiempo | |
| 56 | Cuántos días pasa un vehículo reservado | |
| 57 | Fotos promedio de los vendidos frente a los que no se venden | |
| 58 | Efecto de tener consulta oficial en la venta | |
| 59 | Duplicados detectados y unidos | |
| 60 | Uso por app y por versión (quién tiene la app desactualizada) | |

### C. Exportación y calidad de los datos

| # | Idea | |
|---|---|---|
| 61 | Libro de Excel con tipos reales, encabezado fijo, filtros y anchos | ✔ |
| 62 | Diccionario de datos y hoja de tipos dentro del libro | ✔ |
| 63 | CSV para Excel en español (BOM, «;», coma decimal) y sin fórmulas escondidas | ✔ |
| 64 | JSON con el esquema de columnas y la zona horaria | ✔ |
| 65 | Filtro por período | ✔ |
| 66 | Exportación programada (cada lunes, al correo) | |
| 67 | Exportar a Google Sheets (descartada: sin Google) | |
| 68 | Gráficos dentro del Excel | |
| 69 | Tabla dinámica ya armada | |
| 70 | Exportar a PDF el informe de indicadores | |
| 71 | Firma (huella SHA-256) de cada archivo exportado | |
| 72 | Exportación desde el panel de administración | |
| 73 | Parquet para análisis grande | |
| 74 | Endpoint de solo lectura para Power BI o Metabase | |
| 75 | Archivo de la bitácora por mes (rotación) | |
| 76 | Validación automática de consistencia (por ejemplo, vendidos sin fecha) | |
| 77 | Corrección asistida de datos raros (precio 1, km 0) | |
| 78 | Detección de precios atípicos | |
| 79 | Normalización de colores y combustibles escritos distinto | |
| 80 | Catálogo de marcas con alias unificados en las exportaciones | |

### D. Pantalla y avisos

| # | Idea | |
|---|---|---|
| 81 | Pantalla «Datos y auditoría» con indicadores, gráfico diario o semanal, marcas y descargas | ✔ |
| 82 | En la app instalada, el archivo se comparte con el menú de Android | ✔ |
| 83 | Aviso de vehículos estancados: 30, 60 y 90 días («Por atender», v0.54) | ✔ |
| 84 | Aviso de fichas incompletas a quien las cargó | ◐ el administrador ve cuáles y de quién (v0.54); falta avisarle a la persona |
| 85 | Meta mensual de ventas con avance | |
| 86 | Comparar con el período anterior | |
| 87 | Ver la historia de un vehículo (su línea de tiempo) desde su ficha (v0.54) | ✔ |
| 88 | Ranking de vendedores (necesita la idea 19) | |
| 89 | Mapa de calor por hora y día | |
| 90 | Widget del inventario en la pantalla de inicio | |
| 91 | Informe semanal por WhatsApp | |
| 92 | Alerta cuando una fuente oficial falla seguido | |
| 93 | Alerta de inventario bajo | |
| 94 | Modo «dueño» con más detalle que el de los vendedores (v0.43: esta pantalla es solo del administrador) | ✔ |
| 95 | Panel de datos en la PC (panel de administración) | |
| 96 | Búsqueda en la bitácora por placa, fecha o tipo | |
| 97 | Comparar dos vehículos parecidos | |
| 98 | Sugerencia de precio según la historia propia | ◐ rebaja sugerida a los estancados (v0.54); el precio inicial necesita más ventas |
| 99 | Exportar un vehículo con toda su historia para el comprador | |
| 100 | Recordatorio de exportar el mes para la contabilidad | |

## Cómo se comprobó

- **Servidor (`pruebas_datos.py`, 18 pruebas):**
  - antes y después de cada cambio;
  - lo quitado guarda cómo estaba;
  - reconstrucción una sola vez;
  - uso validado y sin duplicados;
  - reloj mal puesto;
  - precio escrito de a poco (el caso real);
  - indicadores con datos conocidos;
  - libro de Excel con XML válido (tildes, «&» y caracteres de control);
  - todas las columnas tipadas;
  - rutas con clave, exportaciones registradas y pedidos mal formados.
- **App (`uso.test.ts`):** cola sin servidor, lotes de 100 con la clave, nada se pierde si el servidor falla, tope de 300,
  fecha de Ecuador y agrupación por semana.
- **Teléfono real (`prueba_real.sh`):** el uso, los ingresos y las consultas llegan a los indicadores, y el libro sale con sus
  10 hojas.
- **Datos reales:**
  - Con una copia de la base del teléfono, la reconstrucción dio 402 hechos de 26 vehículos y 4 placas consultadas.
  - El libro se abrió en **Excel de verdad** sin reparaciones: fechas, `$3.900` y `71,4%` se ven bien.
  - En los datos reales aparecieron el precio escrito de a poco y los ingresos contados dos veces. Los dos quedaron
    corregidos y con prueba.
