# Revisión de duplicados y caminos partidos — 2026-12-02

Primera revisión completa del código buscando funciones repetidas, funciones aisladas que usan el mismo recurso por
caminos distintos y nombres casi iguales. Todo lo encontrado quedó en **un solo lugar** o tiene aquí el motivo por el que
sigue separado. Para repetirla: ver «Cómo repetir» al final.

## Método

1. **Inventario automático** (`herramientas/duplicados/analizar.cjs`): lee con el compilador de TypeScript (app, puerta y
   panel) y con `ast` de Python (servidor, panel, respaldos) **todas** las funciones, también las internas y las flechas.
2. **Tres comparaciones**: cuerpos parecidos (Jaccard de fragmentos de 4 símbolos ≥ 0,55, con textos y números
   normalizados: compara la forma del código, no los nombres), mismo nombre en archivos distintos y nombres casi iguales
   (distancia de edición ≤ 2).
3. **Búsqueda manual de patrones** que no son funciones con nombre: lectura/escritura del almacenamiento del teléfono,
   cabeceras con la clave del negocio, formatos de fecha y dinero, limpieza de placas, temporizadores de pedidos.
4. **Segunda pasada por conceptos** (misma regla escrita distinto): equivalencia de placas, elección del servidor de
   consultas, código que ninguna pantalla usa.

| | Antes | Después |
|---|---|---|
| Funciones inventariadas | 881 (252 Python) | 854 (250 Python) |
| Pares de cuerpos parecidos | 41 | 9 (todos explicados abajo) |
| Mismo nombre en archivos distintos | 86 | 79 (clasificados abajo) |
| Lecturas/escrituras a mano del almacenamiento | 14 | 0 (todas por `almacen.ts`) |
| Cabeceras con la clave armadas a mano | 7 | 0 (todas por `cabecerasServidor`) |

## Unificado (una sola casa para cada cosa)

| # | Qué estaba repetido | Dónde estaba | Dónde queda | Prueba |
|---|---|---|---|---|
| 1 | Quitar tildes / comparar texto: `sinTildes` ×6, `plano` ×2, `comparable` | inventario, historial, FormVehiculo, Historial, analizador, etiquetas, marketplace, investigador, fusion | `src/dominio/formato.ts`: `plano`, `sinMarcas` | `formato.test.ts` |
| 2 | Miles con punto `miles` ×4, dinero ×2 (plantillas sin «$», informe con «$»), `precio`, `km`, fechas ×7 | FormVehiculo, Historial, Resultados, plantillas, informe, inventario, CampoPlaca, ConsultaPlacas | `src/dominio/formato.ts`: `miles`, `dinero`, `precio`, `km`, `fechaLarga`, `fechaCorta`, `fechaHora` | `formato.test.ts` (mismos resultados que las copias) |
| 3 | Leer/guardar en el teléfono con try/JSON copiado 14 veces (algunos callaban cuando no había espacio) | App, Catalogo, marca, migracion, miSeleccion, repositorio, Resultados, ConsultaPlacas, placasEquipo, registroPlacas, servidorPropio | `src/servicios/almacen.ts`: `leerJson`, `guardarJson`, `leerTexto`, `guardarTexto` (ahora TODOS avisan si no cabe) | unitarias + E2E |
| 4 | Cabeceras de la clave y pedidos al servidor: dos `pedir` idénticos (migracion, Revision) + 5 cabeceras a mano | migracion, Revision, repositorio ×2, placasEquipo, servidorPropio, placa | `src/servicios/servidorPropio.ts`: `cabecerasServidor`, `pedirJson` | E2E migracion, catalogo-servidor |
| 5 | **Copia que además era un error**: `placa.ts` leía la clave por su cuenta (`claveServidorPropio`) para no importar `servidorPropio` (ciclo), y se saltaba la corrección automática del nombre viejo de la puerta | `servicios/placa.ts` | `clavePara` de `servidorPropio`; `SERVIDOR_PLACAS` se mudó allí (rompe el ciclo) | unitarias placa |
| 6 | Limpieza de placa `limpia` = `normalizarPlaca` | sugerencias | `normalizarPlaca` (`servicios/placa.ts`) | sugerencias.test |
| 7 | Regla «ABC123 = ABC0123» escrita dos veces (`formas` y `placaCanonica`) | sugerencias, huellas | `servicios/placa.ts`: `placaCanonica`, `formasPlaca`; `mismaPlaca` compara canónicas | huellas.test, sugerencias.test, paridad |
| 8 | `si(x)` («S», «Sí», «true») | ConsultaPlacas, placa | `servicios/placa.ts` (exportado) | unitarias |
| 9 | Guardar una placa consultada: `App.registrarPlaca` repetía `registroPlacas.guardar` | App, registroPlacas | `guardarConsultaPlaca` (`registroPlacas.ts`) | E2E placas-historial |
| 10 | Pedido de consulta y de AMT con su propio temporizador cada uno | placas/consulta | un solo `pedir(ruta, …)` con `AbortSignal.timeout` | E2E placas |
| 11 | **Camino partido**: el servidor de consultas se elegía distinto en cada app (AutoPublicador miraba Ajustes; Consulta de placas y Catálogo no) | App, Ajustes, consulta | `servidorConsultas()`: Ajustes → servidor del negocio → dirección fija, igual en las tres | unitarias servidorPropio |
| 12 | Dato interpretado del SRI (`de(campo)`) copiado en dos funciones | inventario (`oficialesDe`, `fichaDe`) | `datoInterpretado(r)` | inventario.test |
| 13 | Respuesta JSON del Worker armada en dos archivos | puerta.js (`simple`), index.js (`json`) | `respuestaJson` en `puerta.js` (index.js ya lo importaba) | 27 de la puerta |
| 14 | Python: redes de Tailscale ×2, revisión de IP ×2 (`ip_permitida`, `cliente_permitido`), `json_r` ×2, `resumen_vehiculo` ×2 («igual que en servidor.py», decía el comentario) | admin.py, servidor.py, respaldos.py | `servidor-local/comun.py` (solo biblioteca estándar) | 95 del servidor, panel y respaldos |

## Código aislado que se quitó

| Qué | Por qué estaba aislado | Qué se hizo |
|---|---|---|
| `servicios/google.ts` (investigación con Gemini, 201 líneas) + `investigarGoogle` + su prueba | Ninguna pantalla lo llamaba desde que el negocio decidió no usar Google (v0.22) | Borrado. El ajuste `claveGemini` también; si quedó guardado de antes, el respaldo lo quita (E2E apariencia lo comprueba) |
| `investigarTextoPegado` (texto copiado de Google) | Sin ninguna llamada | Borrado (era además la segunda copia de `add`) |

El origen `'google'` sigue en el tipo `Origen` solo porque puede aparecer en publicaciones guardadas antes de v0.22.

## Gemelos entre lenguajes: ahora con prueba de paridad

Hay funciones que **deben** existir dos veces porque corren en sitios distintos (navegador, Worker de Cloudflare,
teléfono con Python). Antes nada garantizaba que dijeran lo mismo. Ahora `src/contrato.json` → `paridad` tiene los casos
y los comprueban **los dos lados**: `src/contrato.test.ts` (app y puerta) y `pruebas_servidor.py`
(`test_paridad_con_la_app_y_la_puerta`). Si una copia cambia y la otra no, falla antes de subir.

| Regla | TypeScript / JS | Python |
|---|---|---|
| Placa válida | `placaValida` (app y puerta) | `placa_valida` |
| Variantes con 0 | `variantesPlaca` (puerta) | `variantes_placa` |
| Placa canónica | `placaCanonica` (app) | `placa_canonica` |
| Distancia de huellas de fotos | `distanciaHuellas` | `distancia_huellas` |
| Marca de la puerta (HMAC) | `marcaPuerta` | `marca_puerta` |
| Sin datos personales | `sinDatosPersonales` (puerta) | `sin_datos_personales` |
| Marca, modelo, año y tipo de un vehículo (v0.25.0) | `oficialesDe`, `valorFicha`, `esMoto` (app; `TIPO_MOTO`, `PLACA_MOTO` en `dominio/tipos.ts`) | `datos.ficha` (indicadores y exportación; mismas expresiones, sin paridad automática todavía) |

El resto de la lectura del SRI/ATM/AMT existe en la puerta (`servidor/src/index.js`, respaldo cuando el teléfono no
responde) y en el teléfono (`servidor.py`); sus pruebas propias (`index.test.js`, `pruebas_sri.py`) cubren los mismos casos.

## Se mantienen separados a propósito (lo que el analizador todavía marca)

**Cuerpos parecidos (9):** `placaValida` app ⇄ puerta (gemelo con paridad) · decoradores y su función interna
(`idempotente`/`envuelto`, `con_clave`/`envuelto`, `requiere_admin`/`envuelto`: son la misma función vista por fuera y
por dentro) · `armarTitulo`/`armar` (igual: función e interna) · `generacion`/`ultimo_cambio` (consultas SQL distintas)
· `comparable` (sin tildes) ⇄ `min` de marketplace (conserva tildes: las etiquetas de Facebook se escriben con ellas) ·
`precio` ⇄ `dinero` en `formato.ts` (formatos distintos a propósito: sin y con centavos) · `crear_punto`/`verificar_punto`
del panel (dos acciones distintas con la misma forma de manejar la tarea).

**Mismo nombre en archivos distintos (79), por grupos:**
- *Botón de la pantalla → función del repositorio con su mismo nombre* (un solo camino, no copia): `reintentar`,
  `papelera`, `devolver`, `cargar`, `conectar`, `quitar`, `procesar`, `guardar`, `borrar`, `borrarFoto`, `ordenarFotos`.
- *Panel web → ruta del panel con su nombre* (cliente y servidor del mismo pedido): `crearPunto`, `verificarPunto`,
  `restaurarPunto`, `guardarConfig`, `revertirConfig`, `agregarLlave`, `restaurarVehiculo`, `cambiarClave`.
- *Gemelos entre lenguajes de la lectura de fuentes* (puerta ⇄ teléfono): `sinDatosPersonales`, `variantesPlaca`,
  `resumirPagos`, `leerAtm`, `medicionAmt`, `leerDetalleAmt`, `fechaValida`, `marcaPuerta`, `placaValida`, `opcional`,
  `detalle`, `dato`, `sinEtiquetas`, `pedirAmt`, `placaCanonica`, `distanciaHuellas`, `completarUnidad`.
- *Nombres genéricos con funciones distintas* (`aplicar`, `cambiar`, `agregar`, `lista`, `fecha` de informe —convierte
  «aaaa-mm-dd» del SRI—, `titulo`, `valor`, `json`, `buscar`, `init`, `verificar`, `resumen`, `pagina`, `servir`…).
- *Dos procesos Python separados* que comparten nombre por convención aiohttp: `crear_app`, `al_iniciar`, `al_cerrar`,
  `servir`, `pagina`. `ahora_iso` es distinto a propósito: el panel anota hora local con segundos (auditoría), el servidor
  UTC con milésimas (orden de cambios entre teléfonos).
- *Panel sin compilador* (`admin_web/panel.js` se sirve tal cual, con CSP estricta): su `hora()` y `vaciar()` no pueden
  importar los de la app.

**Nombres casi iguales (60):** revisados uno por uno; son palabras distintas que se parecen (`cambiar`/`combinar`,
`devolver`/`resolver`, `limpio`/`limpiar`, `ver_tarea`/`ver_tareas`…) y no comparten trabajo. Única pareja que sí
confundía: `borrarDelHistorial` (catálogo, pide confirmación) y `almacen.borrarDeHistorial` (lo hace): la primera usa
a la segunda, un solo camino.

## Después de esta revisión (v0.25.0)

La bitácora y los indicadores (`servidor-local/datos.py`) se escribieron reusando lo que ya había: `resumen_vehiculo` y
`ahora_iso` de `comun.py` (este último se mudó allí desde `servidor.py` para no copiarlo en `datos.py`), los pedidos con la
clave de `servidorPropio.ts`, el almacenamiento de `almacen.ts` y los formatos de `formato.ts`. Para entregar el Excel se
generalizó `entregarPdf` → `entregarArchivo` (`catalogo/pdf.ts`) en vez de escribir otra descarga.

## Después de v0.26 a v0.30 (PDF del catálogo, 2026-12-05)

Código nuevo y dónde vive cada cosa (una sola casa):

| Qué | Dónde | Lo usan |
|---|---|---|
| Foto del servidor con turno (de a 8), tamaño justo (`?lado=`) y reintentos | `src/catalogo/FotoServidor.tsx` | Hojas del PDF y miniaturas de la lista y del editor |
| Dirección de una foto al tamaño pedido; ids de las fotos guardadas en el teléfono (`blob:`) | `src/catalogo/objetos.ts` | `FotoServidor`, la huella de las hojas (`pdf.ts`) y `repositorio.ts` (crear y soltar direcciones `blob:`) |
| Dibujo, huella, caché en memoria y en IndexedDB, armado del PDF | `src/catalogo/pdf.ts` | `Catalogo.tsx` (`AvisoPreparado`, `Exportar`) |
| Compresión JPEG en otro núcleo | `src/catalogo/codificar.worker.ts` | `pdf.ts` |
| Recarga si falta un archivo tras publicar | `src/servicios/recargarSiFalta.ts` | Las tres páginas (`main.tsx`) |
| Versión reducida de una foto | `servidor.py` (`lado_pedido`, `reducir_foto`, `ruta_reducida`) | `GET /fotos/{placa}/{id}.jpg?lado=N` |

**Gemelos a propósito:** la compresión existe dos veces, en `codificar.worker.ts` y en `comprimirAqui` (`pdf.ts`), con
las mismas calidades (`CALIDAD`) y el mismo margen (`MARGEN_FOTO`, que el trabajador recibe en el mensaje): la segunda es el
respaldo para navegadores sin `OffscreenCanvas` o si el trabajador falla. El dibujo también: el rápido (SVG con las clases
de la app) y html-to-image como respaldo, que ahora avisa en la consola si se usa.

## Revisión de la v0.38 (2026-12-10)

Al agregar la caché y el borrado por etapas se habían repetido funciones. Inventario: 1208 funciones (510 Python), 14 pares parecidos (los mismos antes y después del vigilante de tareas).

| Qué estaba repetido | Dónde estaba | Dónde queda |
|---|---|---|
| Suma SHA-256 de un archivo ×3 (y dos lecturas enteras de un modelo en memoria) | `respaldos.py`, `cache_fotos.py` (`suma_de`), `procesado.py` (`modelo_esperado`), `servidor.py` | `comun.sha256_archivo` |
| Lectura de `/proc/meminfo` ×2 | `admin.py`, `procesado.py` | `comun.memoria_equipo` |
| Encender, proteger y apagar cada tarea de fondo ×4 (cuatro bucles, cuatro hilos, cuatro formas de fallar) | `servidor.py` | `tareas.TareaDeFondo` |
| Cuentas de fotos ×2 y estado de la pausa ×3 (servidor, app, comando) | `servidor.py`, `Catalogo.tsx`, `autopublicador` | `cuentas_procesado` y `procesamiento` |
| Lista de pruebas de Python escrita a mano ×2 | `desplegar.yml`, `verificar.mjs` | `pruebas.py` las descubre |
| Bucle de aviso a los teléfonos ×3 | `avisar`, `anunciar_pausa`, `difundir_progreso` en `servidor.py` | `difundir` |
| Ubicación de cada modelo ×3 (cuerpos idénticos) | `procesado.py` | `ruta_modelo` con la tabla `MODELOS_OPCIONALES` |
| Animación de espera ×2 (`giro`, `girar`) | `catalogo.css`, `placas.css` | `girar` en `index.css` |
| Criterio de aprobado ×23 (cada prueba de punta a punta contaba a su manera; 2026-12-11) | `pruebas/e2e/*.cjs` | `pruebas/criterio.cjs` |

El 2026-12-11, con el monitor (`pruebas/auditoria`) ya dentro: 1227 funciones (514 Python) y los mismos 14 pares. Nada nuevo repetido.

**Siguen separados, con motivo:** `avisar_etapa`/`aviso_de`/`en_el_bucle` (una función y sus internas: cruzan del hilo de las fotos al
bucle del servidor) · `consulta`/`amt` (dos rutas con la misma forma y distinta fuente) · `ruta_procesada`/`ruta_reducida` (una línea,
carpetas distintas) · `encuadre.analizar` y el paso `analisis` de la cadena: YOLOX mira la foto en los dos, con las mismas reglas
(`protagonista`, `foco_de`, una sola copia); el primero da el encuadre de miniaturas y PDF al instante aunque la cola de Marketplace
tarde o esté en pausa, y funciona con la cadena apagada (`AP_PROCESAR=0`) · las escrituras «a un parcial y renombrar»: cada una produce el contenido de otra forma (copiar,
comprimir, codificar una imagen) y comparte la regla, no el código.

## Cómo repetir

```bash
npm i --prefix herramientas/duplicados typescript@5.9.3   # una vez (TypeScript 7 del proyecto no trae la interfaz para JS)
node herramientas/duplicados/analizar.cjs                  # → herramientas/duplicados/informe.md
```

Comparar sus tres listas con las de arriba: todo lo nuevo debe unificarse o sumarse aquí con su motivo.

## Verificación

Unitarias de la app 466 · puerta y contrato 37 (con paridad) · servidor, panel, respaldos y SRI 95 (con paridad) ·
punta a punta 16 de 18 aquí: `amt-app` y `catalogo-servidor` fallan solo en la AMT, que hoy responde **403 a esta PC**
(bloqueo de la AMT a esta IP tras muchas consultas de prueba; el código de la AMT no se tocó y desde el teléfono responde
normal). No se intentó esquivar el bloqueo. Se repiten cuando la AMT vuelva a atender a esta PC.

## Revisión del 2026-12-16 (capturas del dueño y auditoría de software seguro)

Inventario: 1240 funciones (521 Python); los mismos 14 pares parecidos de la revisión anterior, ninguno nuevo. Lo agregado se hizo **en su sitio** en vez de en archivos nuevos:
- «¿Falta pasar algo?» es el mismo `migrarAlServidor` con `soloRevisar` (misma comparación por placa, sha256 y huella; `completarHuellas` con `guardar=false`), no una segunda comparación.
- «No se presentó» sale de una sola regla, `resumenRtv().pendiente` (con `plazoVencido`): la usan el informe, los avisos, la ficha y las alertas del catálogo, que antes miraban la primera fila cada uno por su lado.
- Los límites de los datos viven en `src/contrato.json` → `limites`; `servidor.py` tiene su copia y `contrato.test.ts` falla si se desfasan.
- Las pruebas nuevas entraron en archivos que ya existían (`catalogo-recarga.cjs`, `migracion.cjs`, `servidorPropio.test.ts`, `informe.test.ts`, `pruebas_servidor.py`).

Cierre de la v0.39 (noche): 1243 funciones (521 Python), los mismos 14 pares. El registro de errores (OBS-10) usa la bitácora de uso que ya existía (`anotarUso` → `/catalogo/uso` → `eventos`, tipo nuevo `error`) y el registro en vivo del panel; la relectura de ajustes (RC-28) reutiliza `leer_ajustes` en `tareas_del_minuto`, y su prueba entró en `pruebas_comando.sh`.

v0.40 (2026-12-20): 1280 funciones (521 Python), 15 pares. El único nuevo, `recomendar` ⇄ `puntos` (`plantillas.ts`), es una función dentro de la otra, como `idempotente` ⇄ `envuelto`; no es una copia. Lo que el análisis mostró repetido se unió antes de publicar: el selector «Negritas al copiar» y su guardado eran dos copias (publicación y feria) y quedaron en `SelectorNegritas` (`Copiar.tsx`) y `useModoNegrita` (`almacen.ts`); la feria reutiliza `beneficiosCoherentes`, los pagos, `paraMiPdf`, `oficialesDe`, `fichaDe` y `valorFicha` en vez de calcularlos de nuevo.
v0.41 (2026-12-20): 1302 funciones (521 Python), 15 pares, ninguno nuevo. La feria estaba en el catálogo y pasó a la pestaña «General» de AutoPublicador: la del catálogo se quitó (queda un enlace), no se dejó en dos lugares. Los nombres repetidos nuevos son coincidencias de nombre con otra función (`portada` de la foto con precio y la del PDF; `ajustar` el tamaño de letra y `ajustado` de los recuadros del PDF). Para entregar varias imágenes, la pestaña General reutiliza `entregarArchivo` (`pdf.ts`, que también usa la app instalada) en lugar de su propia descarga; solo agrega compartir todas juntas. `respuestaCliente` reutiliza `lineaFeria` y el contacto de la feria; las fotos con precio reutilizan `paraMiPdf`, `useFotosFuera`, `itemFeria`, `miles` y `formatearTelefono`. FOT-09 ya estaba hecho en el gestor de fotos y no se volvió a hacer.
v0.42 (2026-12-20): pedido expreso del dueño de no crear nada nuevo para las fotos con precio y usar lo que ya funciona. Se reutilizó: los turnos, el tamaño justo y los reintentos de `FotoServidor` (ahora también `traerFoto()`, en el mismo archivo, para pedir la foto como archivo), el encuadre `recorteFoto` del PDF (en lugar del desenfoque propio de `tarjeta.ts`), y el almacén `ap.pdf`, la huella cyrb53 y `respiro` de `pdf.ts` (la huella de las hojas pasó a `huellaTexto()`, que usan las hojas y las fotos con precio; `guardarEnDisco` guarda también esas imágenes con el prefijo `img:`). La descarga sigue en `entregarArchivo`. Se quitó la descarga propia de la pestaña General. Analizador: 1312 funciones (521 Python), 15 pares, ninguno nuevo.

v0.43 (2026-12-20, roles SEG-10 e ingresos CAT-09): antes de crear se buscó lo que ya había. El panel `admin.py` tiene usuarios y roles propios, pero es otro servicio (solo Tailscale o red local) para administrar el teléfono, no para el catálogo: no se mezcló. La clave de cada vendedor pasa por el mismo `revisar_clave` (con su freno de intentos) y el mismo `con_clave`; `solo_admin` lo envuelve. La bitácora reutiliza `datos.registrar` (columna nueva «usuario») y la venta sale de `datos.vehiculos()`. En la app: `pedirJson` y `configServidor` de `servidorPropio.ts`, `Copiar`, `precio` y `fechaCorta` de `formato.ts` (la propia que había escrito se quitó), y los estilos de «Quitados» para las listas nuevas. El analizador encontró que el `monto()` nuevo repetía la validación de precios de `problema_unidad`: quedó una sola función, `numero(v, maximo)`. Resultado: 1351 funciones (540 Python), 16 pares; el único nuevo es `solo_admin` con su función interna, el mismo patrón que `con_clave` y `requiere_admin`.

v0.43.1 (2026-12-20, fotos de la publicación general en un .zip): se buscó antes de crear. El único .zip existente lo arma el servidor (`armar_zip`, fotos para Marketplace de un vehículo) y las fotos con precio se dibujan en el teléfono, así que `crearZip` (sin compresión, con CRC-32) quedó dentro de `PublicacionGeneral.tsx`, sin archivo nuevo y entregando con el mismo `entregarArchivo`. El analizador encontró que la fecha de hoy en Ecuador estaba escrita dos veces (`hoyEc` en `Equipo.tsx` y la nueva `hoyArchivo`): las dos usan ahora `fechaHace(0)` de `Datos.tsx`, que ya existía. Resultado: 16 pares, ninguno nuevo.

v0.44.0 (2026-12-20, lector de placas de la carpeta compartida): solo el lector es nuevo (`placas_foto.py`); carga sus modelos con `sesion_de`, `opciones_livianas` y `modelo_esperado` de `procesado.py`, los baja con `bajar_modelo` del comando y la carpeta sigue en `entrada.py`. El analizador encontró que la conversión «PRB220 = PRB0220» quedó escrita tres veces (`placa_canonica` del servidor, más una copia en `entrada.py` y otra en `placas_foto.py`): ahora hay una sola, en `comun.py`. Queda un par nuevo que no es duplicación: `placa_leida` y `ya_recibida` (0,62) son dos consultas cortas a tablas distintas. Resultado: 17 pares.

v0.45.0 (2026-12-20, fotos con precio en el servidor): la preparación de las fotos con precio se **movió** de `PublicacionGeneral.tsx` a `src/catalogo/fotosConPrecio.ts` (no se copió: la pestaña ya no la tiene) para que también corra en segundo plano; el dibujo sigue siendo `tarjetaVehiculo`, el almacén y la huella los del PDF, y las fotos se piden con `traerFoto`. En el servidor, la entrega usa `lado_pedido`, `reducir_una_vez` y `guardar_entero` como las demás fotos. Resultado: 17 pares, ninguno nuevo.

v0.53.0 (2026-12-24, el servidor rehace solo el catálogo): 1494 funciones (625 Python); los pares y los nombres repetidos nuevos (`dibujar`, `huella`, `contar`, `pasa`…) son cosas distintas con el mismo nombre. Solo es nuevo `servidor-local/dibujante.py`, que abre, vigila y cierra el navegador: **no dibuja**. Las hojas, las fotos con precio, sus huellas y la subida son las de la app (`ParaOrbita.tsx`, `fotosConPrecio.ts`), que en ese modo hace una vuelta y avisa; la vigilancia y los reintentos de la tarea son los de `tareas.py`; la clave, la de los vendedores de siempre; la temperatura y la memoria, las de `procesado.py`. La página oculta de la app se queda como relevo, no como segunda copia: nunca trabajan las dos. La regla de qué se ofrece (`seOfrece`, v0.52) reemplazó una docena de comparaciones sueltas del estado.

v0.54.0 (2026-12-25, fecha de venta, precio mínimo, historia y tablero): 1529 funciones (647 Python). Se buscó antes de crear, y no hay archivos nuevos. La historia, los días sin mover el precio y la rebaja habitual salen de `vehiculos()`, `precios_netos()` y `es_rebaja()` de `datos.py`, que ya juntaban los precios escritos de a poco; el precio mínimo viaja por el mismo proveedor privado que los ingresos (`IngresosProveedor`) y usa las validaciones de precio de la ficha (`precioDeTexto`, `problemaPrecio`); los nombres de los datos (`NOMBRES_CAMPO`) se movieron de `Catalogo.tsx` a `inventario.ts` para que los avisos de conflicto y la historia usen los mismos; y el aviso «el servidor lo descartó» de `decirVendido` se amplió (`seDescarto`) en vez de repetirlo.
