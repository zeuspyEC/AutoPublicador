# Catálogo de mejoras — AutoPublicador / Tu Primer Carro

261 mejoras con su problema, beneficio, componentes, dependencias, riesgo, prueba y estado (212 hechas, 11 a medias, 11 pendientes, 23 en plan y 4 descartadas). Contexto y fases en
[AUDITORIA-Y-PLAN.md](AUDITORIA-Y-PLAN.md). Revisado entero: 2026-12-24 (v0.53.1); las de la 0.54.0, el 2026-12-25; FOT-43, el 2026-12-28.

**Estados:** ✔ hecho (versión) · ◐ parcial · ○ pendiente (falta una acción concreta) · ◇ plan (fase futura) · ✖ descartada o quitada (con el motivo).
**Riesgo:** de introducir el cambio (B bajo, M medio, A alto).
**Componentes:** App = la página (React) · Cat = catálogo · Srv = `servidor.py` · Pan = panel `admin.py` · Cmd = comando `autopublicador` · Res = `respaldos.py` · Wkr = Worker (puerta) · Doc = documentación.

## MIG · Pasar datos de los teléfonos al servidor

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| MIG-01 | El pase pisaba los datos del servidor (guardado completo) | Completa campos vacíos sin pisar | App (migracion.ts), Srv (`modo=completar`) | — | M | E2E migracion | ✔ 0.22 |
| MIG-02 | El pase recomprimía las fotos y el servidor no las reconocía | Sube el archivo original con su sha256 | App | FOT-01 | B | E2E migracion | ✔ 0.22 |
| MIG-03 | Repetir el pase duplicaba | Idempotente: compara antes de subir | App, Srv | MIG-01/02 | M | E2E: 2.º pase sin nada nuevo | ✔ 0.22 |
| MIG-04 | No se sabía qué pasó | Informe: vehículos, fotos, conflictos, errores | App (Revision.tsx) | — | B | E2E | ✔ 0.22 |
| MIG-05 | Un corte dejaba el pase a medias | Reanudable: informe guardado por vehículo | App | MIG-03 | B | E2E (repetir) | ✔ 0.22 |
| MIG-06 | Placas con y sin 0 duplicaban vehículos | Quedan «para revisar» | App, Srv | — | B | Srv + E2E | ✔ 0.22 |
| MIG-07 | No había forma segura de unir duplicados | Unión confirmada, con copia previa de la base | Srv, App | RES-10 | M | Srv + E2E | ✔ 0.22 |
| MIG-08 | El servidor descartaba precio anterior y correcciones manuales | Ya no se pierden | Srv | — | B | Srv + E2E | ✔ 0.22 |
| MIG-09 | Las diferencias de datos eran invisibles | Se conserva el del servidor y se informa | App, Srv (historial) | MIG-01 | B | E2E (conflicto de precio) | ✔ 0.22 |
| MIG-10 | «Pasar N» seguía apareciendo después de pasar | «Pasar de nuevo» + aviso de que no duplica | App | MIG-04 | B | E2E | ✔ 0.22 |
| MIG-11 | Navegador y app instalada guardan aparte | Aviso de datos solo locales | App | — | B | Manual | ◐ (aviso al conectar; falta en modo local) |
| MIG-12 | Lo local se acumula para siempre | Quitar la copia local solo si está verificada en el servidor y la persona lo pide | App | MIG-03 | A | E2E nuevo | ◇ B |
| MIG-13 | Unir vehículos distintos por error | Aviso si los datos oficiales no coinciden | Srv, App | MIG-07 | B | Srv | ✔ 0.22 |
| MIG-14 | Deshacer una unión requiere consola | Botón «Deshacer unión» (desde la copia previa) | Srv, App | RES-10 | M | Srv nuevo | ◇ E |
| MIG-15 | El informe no se puede compartir | Copiar el informe como texto | App | MIG-04 | B | Unitaria | ◇ E |

## FOT · Fotos

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| FOT-01 | Fotos sin identidad por contenido | sha256 por foto (y relleno de las antiguas) | Srv | — | B | Srv | ✔ 0.22 |
| FOT-02 | La misma foto en otro tamaño no se reconocía | Huella visual por bloques, medida con fotos reales | App (huellas.ts), Srv | — | M | Unitaria + E2E | ✔ 0.22 |
| FOT-03 | Fotos incompletas por cortes de red | Verificación con `X-Sha256` | Srv, App | FOT-01 | B | Srv | ✔ 0.22 |
| FOT-04 | Un corte dejaba archivos a medias | Escritura atómica (`.parcial` + renombrar) | Srv | — | B | Srv | ✔ 0.22 |
| FOT-05 | Fotos repetidas en un vehículo | Revisión lado a lado y «Quitar esta» | App, Srv | FOT-02 | B | E2E | ✔ 0.22 |
| FOT-06 | Fotos antiguas sin huella | Se completan solas al revisar | App | FOT-02 | B | E2E (producción: 125/125) | ✔ 0.22 |
| FOT-07 | Todos ven y usan las mismas fotos | Repertorio compartido + selección propia de cada vendedor | Srv, App, Cat | SEG-10 | A | Srv + E2E nuevos | ✔ 0.24 (cada vendedor deja fuera o dentro de SU PDF cada foto; `miSeleccion.ts`) |
| FOT-08 | No se ve de dónde vino cada foto | Procedencia visible (dispositivo, fecha) | App | FOT-07 | B | E2E | ◐ (se guarda; falta mostrarla) |
| FOT-09 | El límite de 15 fotos se descubre al fallar | Aviso antes de subir | App | — | B | Unitaria | ✔ ya estaba (revisado el 2026-12-20): el gestor de fotos del catálogo muestra «Fotos (x/15)», al elegir más de las que caben avisa «Se agregan N de M: máximo 15» antes de subir y el botón se desactiva al llegar a 15 (desde el 2026-11-28; las fotos solo se suben desde el catálogo) |
| FOT-10 | Orden de fotos distinto entre teléfonos | Orden guardado en el servidor | Srv, App | — | B | Srv | ✔ (anterior) |
| FOT-11 | Fotos pesadas en datos móviles | Miniaturas para la lista | Srv, App | — | M | Srv + E2E | ✔ 0.29 (`?lado=360`: ~45 KB en vez de ~400 KB) |
| FOT-13 | En muchas fotos el vehículo queda pequeño, abajo o a un lado | Encuadre automático (YOLOX-tiny en el teléfono) en miniaturas, vista previa y PDF | Srv, App, Cat, Cmd | FOT-11 | M | Srv (53) + unitarias + producción (302 fotos) | ✔ 0.31 |
| FOT-14 | Ningún detector acierta siempre | ~~«Ajustar encuadre» por foto~~ → reemplazado en 0.33 por FOT-15 (el dueño no quiere pasos a mano) | App, Srv | FOT-13 | B | — | ✖ quitado 0.33 |
| FOT-15 | Interiores, motores y vehículos de fondo daban un recorte falso | Foto de cerca → completa; vehículo cortado en el borde y lejos del centro → no cuenta; grande, entero y central desde 0,45 | Srv | FOT-13 | M | 302 fotos reales: 32 cambian, todas bien; 270 iguales | ✔ 0.33 |
| FOT-16 | Fotos devueltas de «Quitados» esperaban hasta 10 min su análisis | Se analizan al instante, como las subidas | Srv | FOT-13 | B | Srv | ✔ 0.33 |
| FOT-17 | Pasar las fotos de la cámara al catálogo era a mano, vehículo por vehículo | Carpeta compartida (Syncthing) vigilada por el servidor: crea el vehículo, no duplica, quita el GPS | Srv, Cmd, App | FOT-01 | M | Entrada + Automatizacion | ✔ 0.35; encendida en el S7 el 2026-12-20 (○ enlazar el Xiaomi del dueño) |
| FOT-35 | La carpeta compartida exigía la placa en el nombre y el precio se ponía a mano | Leer la placa en las fotos (2 o más, con todas leídas) y el precio en el nombre; «Precio pendiente» si falta | Srv, Cmd, App | FOT-17 | M | CarpetaSinPlaca + carpeta | ✔ 0.44 |
| FOT-36 | Las fotos con precio vivían solo en el teléfono: Órbita (la app de WhatsApp) no podía mandarlas | La app las prepara en segundo plano y las sube; el servidor guarda una por vehículo y solo anuncia y entrega la vigente (mismo precio, disponible y sobre su foto principal) | App, Srv | — | M | FotosConPrecio + tarjetas | ✔ 0.45 |
| FOT-37 | El nombre del negocio, el asesor, el teléfono y la ubicación vivían solo en el teléfono: Órbita los tenía escritos a mano | La app del administrador los sube al servidor (al abrir, al cambiar el perfil o los ajustes y cada 10 minutos); salen en «negocio» de /catalogo y /catalogo/cambios | App, Srv | FOT-36 | S | DatosDelNegocio + tarjetas | ✔ 0.46 |
| FOT-38 | Órbita mandaba un catálogo en PDF dibujado por ella, con motos y la hoja de fotos de cada vehículo, y sin la ficha de AutoPublicador | La app arma con el diseño del catálogo el PDF general (solo carros a la venta, sin hoja de fotos) y la ficha de cada vehículo, y los sube; Órbita los pide en `/catalogo/pdfs` y los baja por su dirección; se rehacen solos al cambiar un precio, un estado o la foto principal | App, Srv | FOT-36 | M | pruebas del servidor + `ParaOrbita.test.ts` + E2E `pdfs` | ✔ 0.47 |
| FOT-39 | El catálogo general nunca llegó al servidor (413 por el tope de una foto) y nadie lo sabía; al cambiar un precio, Órbita se quedaba sin nada que mandar | Tope propio para cada PDF; `GET /catalogo/pdfs?anterior=1` con `vigente` y `cambios`; aviso en la app con el avance y el motivo si falla | App, Srv | FOT-38 | S | pruebas del servidor + E2E `pdfs` con 34 carros | ✔ 0.50 |
| FOT-40 | Los PDF para Órbita y las fotos con precio solo se armaban con la app abierta en algún teléfono: tras una venta, un cliente se quedó sin catálogo; y si se corregía un color, un modelo o una transmisión, la ficha y la foto viejas seguían valiendo | El propio S7 los rehace solo cuando cambia algo que se ve: abre la página de siempre en un navegador sin ventana (`dibujante.py`), con su clave de vendedor «PC catálogo»; si falla, queda lo anterior, avisa y la app abierta toma el relevo | Srv, App | FOT-39 | A | servidor (11) + E2E `dibujante` (20) + banco en el S7 | ✔ 0.53.0 |
| FOT-42 | El PDF general vencía por cambios que no salen en él (motos, vendidos, reservados) y Órbita se quedaba sin catálogo (RC-40) | Su firma lleva solo los carros disponibles, igual en la app y en el servidor; el guardado y el de una app sin actualizar siguen valiendo | App, Srv | FOT-39 | A | `paridad.general` + servidor + E2E `pdfs` | ✔ 0.52.0 |
| FOT-41 | Una carpeta compartida sin placa en el nombre se quedaba esperando aunque la placa se viera en varias fotos (RC-39) | Una lectura segura se confirma con otra de 0,8 o más; se reevalúa al arrancar; aviso visible en el catálogo | Srv, Cat | RF43 | S | medición con 443 fotos reales + servidor + E2E `carpeta` | ✔ 0.50.1 |
| FOT-43 | Una carpeta de moto se quedaba esperando con la placa clara en una sola foto (RC-44) | Una foto de cerca, centrada y firme basta; con 2 o más, como siempre | Srv | FOT-41 | M | 483 fotos reales de 39 vehículos y la moto: 37 bien, 0 mal, 3 sin decidir; 12 000 carpetas al azar, 0 equivocadas; en el S7, 17 fotos en 10 s | ✔ 0.54.1 |
| FOT-18 | Cada foto había que recortarla y limpiarla para Marketplace | Cadena de pasos en segundo plano: encuadre 4:3 adaptado a cada foto, personas fuera o borradas, tamaño final, con registro por foto | Srv | FOT-13 | M | Procesado + 317 fotos reales (PC y S7: 317 listas, 0 errores, 0,94 s/foto) | ✔ 0.35 |
| FOT-19 | Bajar las fotos una por una para publicarlas | ZIP por vehículo solo con las listas, nombres ordenados | Srv, App | FOT-18 | B | Automatizacion | ✔ 0.35 |
| FOT-20 | Borrar personas pesa (SAM 2.1 + LaMa) | Opcional con `autopublicador relleno`; modelos cargados de a uno y soltados tras cada foto | Cmd, Srv | FOT-18 | M | S7 (carpeta de prueba): pico 1,1 GB, 85-175 s por foto con personas | ◐ 0.36 medido; instalar lo decide el dueño |
| FOT-21 | Personas junto al vehículo quedaban (la máscara era una caja) | SAM 2.1 tiny: máscara del vehículo y de cada persona; se borra solo la persona; vehículo restaurado byte a byte; la que lo tapa no se borra («Revisar») | Srv | FOT-18 | A | 26 fotos reales: 18 borradas (antes 11), 0 píxeles del vehículo cambiados + PersonasConMascaras | ✔ 0.36 |
| FOT-22 | Motos tomadas por «personas» (y borradas) | ~~Regla IoU > 0,4 con una moto~~ (0.36, ajustada a nuestras fotos) → reemplazada por la segunda mirada de cerca (FOT-24) | Srv | FOT-21 | B | 6 casos reales + COCO | ✔ 0.37 |
| FOT-23 | ¿Encuadrar con la máscara del vehículo en vez de la caja? | Medido en 231 fotos: ningún recorte actual corta el vehículo (ni 0,1 %) | Srv | FOT-21 | B | 231 fotos reales | ✖ no hace falta |
| FOT-24 | Se detectaba y borraba todo a la vez: falsos positivos y daños en fotos nuevas | Borrado por etapas: escena → segunda mirada de cerca → objetos confirmados por las dos miradas → SAM por objeto → LaMa → comprobación que deshace; ante la duda, no borra | Srv | FOT-21 | A | 26 reales + COCO (130 diseño, 126 reserva nunca vistas): 0 personas a medias sin aviso | ✔ 0.37 |
| FOT-25 | Vehículo de fondo que una sola mirada detecta puede quedar rehecho tras borrar a una persona | Protegerlo igual (más seguro, ~la mitad de borrados) o dejarlo así | Srv | FOT-24 | M | Fotos reales 03 y 12 | ○ siguiente: confirmado también un auto de fondo BORRADO (AUDITORIA §10, C11); medir el costo de protegerlo |
| FOT-26 | Cualquier cambio volvía a correr los modelos en todas las fotos | Caché por contenido y por etapa, con suma de comprobación; la misma foto en otro vehículo no se repite | Srv | FOT-24 | M | 317 fotos: 0 diferencias; cambio de regla 1389 → 120 s, 0 operaciones | ✔ 0.38 (en el S7: las 340 fotos rehechas al publicar, 0 errores) |
| FOT-27 | Un corte, un modelo o un archivo dañado podía frenar la cola o dejar una foto mala | Escritura completa o nada, comprobación al arrancar, espera solo la foto afectada, pausa por calor, memoria o espacio | Srv, Cmd | FOT-26 | M | Srv (104) + fallos reales en el S7 | ✔ 0.38 |
| FOT-28 | No se sabía qué hacía el servidor con las fotos | Conteos, etapa en curso, motivo de la pausa y miniatura mejorada sola | App, Srv | FOT-18 | B | Unitarias + punta a punta | ✔ 0.38 (conteos y estado en `estado`, `revisar` y la app) |
| FOT-29 | Quedan restos (gorra, mano) o se borran piezas finas del vehículo (antena) sin que la comprobación lo note | Detectarlo y conservar la original | Srv | FOT-24 | A | Casos C6, C7, C11 y C13 de AUDITORIA §10 | ○ |
| FOT-30 | Relleno borroso o cuadriculado aceptado como bueno | Control de calidad: si no queda limpio, original + «Revisar» | Srv | FOT-24 | A | Casos C1, C2, C5 y C8; «falta de detalle» sola no sirve (rechaza buenos) | ○ |
| FOT-31 | Personas junto al vehículo no se intentan, y si se borran bien la validación lo revierte por una falsa alarma | Decidir con la silueta y comparar con el vehículo confirmado (RC-01 y RC-02, AUDITORIA §11) | Srv | — | M | 35 fotos donde puede actuar: 3 cambian (C20 con reparo), el resto idénticas | ◐ probada en copia, sin integrar |
| FOT-32 | Al reabrir la app se volvían a bajar las fotos, y tras un corte quedaban rotas | Guardarlas en el teléfono, pedir primero las que se ven y reintentar solo las que fallaron (RC-15 y RC-16, AUDITORIA §13) | App | — | A | Reabrir: 22 → 4 s y 24 → 0 MB; corte de 100 s: 252 rotas → 0. `fotos-guardadas.cjs` | ◐ 0.38 publicada: al reabrir baja 0 MB (antes 26 MB, medido en la PC con la app publicada); falta medirla en el celular del dueño |
| FOT-33 | Tocar una foto mientras se sube no hacía nada, caía en otra o se perdía | Identificador real, una sola vez cada foto y toma de la cola en un paso (RC-13, RC-14 y RC-17) | App | — | A | `fotos-subiendo.cjs` y barrido de 14 momentos (AUDITORIA §11) | ✔ 0.38 |
| FOT-34 | Las fotos mejoradas se volvían a consultar al S7 cada vez que se abría la app | Se guardan si la versión de la dirección es la vigente; con otra o sin ella, se pregunta siempre | Srv | — | B | Srv + medición: 1,8 → 0,14 s (AUDITORIA §13) | ✔ 0.38 |
| FOT-12 | Fotos sin archivo o archivos sin registro pasaban inadvertidos | Detectados en la revisión | Srv | — | B | Srv | ✔ 0.22 |

## RES · Respaldos y recuperación

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| RES-01 | Cada copia completa ocupaba 55 MB | Puntos incrementales: cada archivo una sola vez (2.º punto real: 0 B) | Res | — | M | pruebas_respaldos | ✔ 0.22 |
| RES-02 | Un respaldo alterado podía restaurarse | Manifiesto con suma de control y rutas validadas | Res | RES-01 | B | pruebas_respaldos | ✔ 0.22 |
| RES-03 | Un solo respaldo al día | 03, 13 y 20 h, y al volver si estaba apagado | Cmd, Res | RES-01 | B | Turnos probados + teléfono | ✔ 0.22 |
| RES-04 | Retención fija de 14 copias | 7 días + 4 semanas + 6 meses | Res | RES-01 | M | Retencion | ✔ 0.22 |
| RES-05 | No se sabía si un respaldo servía | Verificación byte a byte | Res, Pan | RES-02 | B | pruebas_respaldos + teléfono (129 archivos) | ✔ 0.22 |
| RES-06 | Restaurar todo era manual | Restauración completa con copia previa | Cmd, Pan | RES-05 | M | pruebas_admin | ✔ 0.22 |
| RES-07 | Para un vehículo había que restaurar todo | Restaurar un vehículo, al instante y con punto previo | Res, Srv, Pan | RES-01 | M | Restauración real | ✔ 0.22 |
| RES-08 | Respaldos sin panel propio | «Respaldos y recuperación» con métricas | Pan | RES-01 | B | pruebas_admin + Chrome 390 px | ✔ 0.22 |
| RES-09 | Restaurar nunca se había probado | Prueba automática de restauración real | Res | RES-07 | B | pruebas_respaldos | ✔ 0.22 |
| RES-10 | Unir duplicados no tenía vuelta atrás | Copia de la base antes de unir | Srv | — | B | Srv | ✔ 0.22 |
| RES-11 | Todo vive en un solo teléfono | Copia independiente fuera del teléfono (tarjeta SD o segundo equipo por Tailscale) | Cmd, Res | RES-01 | M | Restauración desde la copia | ◐ 0.23 (copia visible en el almacenamiento compartido; falta fuera del teléfono: decidir destino) |
| RES-12 | Un objeto dañado se descubre tarde | Verificación automática semanal | Cmd, Res | RES-05 | B | Unitaria | ◇ F |
| RES-13 | Un respaldo programado fallido pasaba inadvertido | Alerta en el teléfono y aviso en «revisar» y en el panel | Cmd, Pan | RES-03 | B | Manual | ✔ 0.22 |
| RES-14 | Una copia fuera del teléfono podría leerse | Cifrado de la copia externa | Res | RES-11 | M | Unitaria | ◇ F |

## SEG · Seguridad y credenciales

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| SEG-01 | Una app con la clave vieja bloqueaba a todos | Freno por claves distintas | Srv | — | B | Srv | ✔ 0.21 |
| SEG-02 | La clave viajaba en la dirección | Solo en el fragmento (`#clave=`) | App | — | B | E2E | ✔ 0.21 |
| SEG-03 | Cualquiera podría registrar un túnel | Puerta con secreto en tiempo constante | Wkr | — | B | Wkr | ✔ 0.21 |
| SEG-04 | La IP del servidor era visible | Dirección fija https | Wkr, Cmd | SEG-03 | M | E2E puerta + producción | ✔ 0.21 |
| SEG-05 | Panel y SSH expuestos | Solo por Tailscale o red local | Pan, Cmd | — | B | pruebas_admin | ✔ 0.20 |
| SEG-06 | La clave podría quedar en registros | Nunca en registros ni historial | Srv | — | B | E2E migracion | ✔ 0.22 |
| SEG-07 | Una clave filtrada no tenía arreglo | `clave-nueva` | Cmd | — | B | Manual | ✔ 0.21 |
| SEG-08 | Una «foto» podría ser contenido activo | `nosniff` + CSP sandbox | Srv | — | B | Srv | ✔ 0.21 |
| SEG-09 | Un manifiesto preparado podría escribir fuera | Rutas validadas | Res | RES-02 | B | pruebas_respaldos | ✔ 0.22 |
| SEG-10 | Una sola clave para todo el equipo | Roles (decidido por el dueño el 2026-12-20): la clave de siempre es la del **administrador**; cada **vendedor** tiene su enlace, que el administrador crea y revoca en el catálogo («Vendedores»; el servidor guarda solo la huella SHA-256 de la clave, que se muestra una vez). El vendedor agrega vehículos y fotos, cambia precios y marca reservado o vendido; quitar, «Quitados», unir duplicados, «Datos y auditoría», los vendedores y los ingresos son solo del administrador (403 en el servidor, escondido en la app). Revocar cierra su conexión en vivo al instante. La bitácora anota quién («usuario») | Srv, App, Cmd | — | A | Srv (`Roles`) + E2E `roles` | ✔ 0.43 |
| SEG-11 | La dirección de servicio muestra un nombre personal | Subdominio neutro del negocio | Wkr | Acción del dueño en Cloudflare | B | Producción | ○ |
| SEG-12 | La clave del negocio no caduca | Rotación programada con aviso | Cmd | SEG-10 | M | Manual | ◇ C |
| SEG-13 | Intentos fallidos poco visibles | Resumen en el panel | Pan | — | B | pruebas_admin | ◐ (auditoría del panel) |
| SEG-14 | El servidor aceptaba placas fuera de formato, textos sin límite, precios absurdos y valores inventados | Validación con lista blanca y límites del contrato, igual en la app | Srv, App | — | B | Srv (`Proteccion`) + pentest | ✔ 0.39 |
| SEG-15 | La app servida por el S7 sin CSP ni protección contra marcos; `Server` con versiones | Cabeceras de seguridad en todas las respuestas | Srv | — | B | Srv (`CspDeLaApp`) + E2E | ✔ 0.39 |
| SEG-16 | Nada impedía publicar con una vulnerabilidad conocida o una clave en el repositorio | Trabajo `seguridad` en GitHub (Bandit, pip-audit, npm audit, búsqueda de claves) | CI | — | B | Flujo de GitHub | ✔ 0.39 (corridas 49972084871 y 49981539585) |
| SEG-17 | `puppeteer-core` 23.11.1 (solo pruebas, no llega a la app publicada) con 9 avisos altos | Pasar a la 26 | Pruebas | — | M | Batería completa | ○ |

## SRV · Servidor, operación y portabilidad

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| SRV-01 | El servidor no volvía solo | Arranque automático + resucitador cada 15 min | Cmd | — | B | Teléfono | ✔ 0.20 |
| SRV-02 | Diagnosticar requería conocimiento técnico | `revisar` revisa y repara | Cmd | — | B | Teléfono | ✔ 0.21 |
| SRV-03 | Cambiar de equipo era difícil | `exportar` / `importar --con-ajustes` | Cmd | — | M | E2E simulado | ✔ 0.21 |
| SRV-04 | Una actualización rota dejaba el servicio caído | Reversión automática | Cmd | — | M | Teléfono | ✔ 0.20 |
| SRV-05 | Cambios de esquema arriesgados | Migración del esquema con relleno | Srv | — | M | Srv (`EsquemaAnterior`) | ✔ 0.22 |
| SRV-06 | Historial sin límite | Se conservan los últimos 20 000 cambios | Srv | — | B | Srv | ✔ 0.22 |
| SRV-07 | No se sabía qué versión corría | Versión del servidor y del panel (1.2.0) | Srv, Pan | — | B | Manual | ✔ 0.22 |
| SRV-08 | La migración no se probó en otro equipo real | Ensayo completo en un segundo equipo | Cmd | SRV-03 | M | Manual | ◇ F |
| SRV-09 | Un servidor más grande exige reinstalar a mano | Mismo comando en Linux (servicio) | Cmd | SRV-03 | M | E2E | ◇ F |
| SRV-10 | El arranque automático no se activó en el último encendido | Termux:Boot abierto una vez y sin restricción de batería | Teléfono | Acción del dueño | B | `revisar` | ✔ comprobado en el S7 el 2026-12-24: «Termux:Boot arrancó todo en el último encendido» |
| SRV-11 | Nadie se entera si la dirección fija cae | Aviso externo | Wkr | — | B | Manual | ◇ F |
| SRV-12 | El espacio se acaba sin aviso | Aviso con menos de 10 % libre | Pan | — | B | pruebas_admin | ◐ (falta proyección) |
| SRV-13 | Con la base de la caché ocupada, sin permiso, sin espacio o imposible de abrir, se trataba como dañada y se intentaba borrar entera. Al empezar otra, las fotos guardadas quedaban sin control | Solo se borra si está dañada de verdad; si no, se trabaja en memoria y se reintenta cada minuto. Las fotos sin su fila se quitan | Srv | FOT-26 | B | 5 pruebas con bloqueo real entre dos conexiones; 4 fallan con el código anterior | ◐ en el S7 desde la 0.38; la base de la caché dañada u ocupada solo se probó en la PC |
| SRV-14 | Si la app se cerraba justo al conectarse, el servidor la seguía contando como conectada hasta el siguiente aviso (la actualización sola espera a que no haya nadie, hasta 12 h) y dejaba un error en el registro | El tiempo real limpia siempre y calla lo que es normal | Srv | — | B | `test_tiempo_real_si_el_telefono_se_va_antes_de_leer` | ✔ 0.53.0 |
| SRV-15 | Dos actualizaciones a la vez (la automática y una a mano) se reiniciaban el servidor una a la otra y dejaban `revertir` sin a dónde volver (RC-43) | Una a la vez, y la versión anterior solo cambia si cambia la versión | Cmd | — | M | `pruebas_comando.sh` (21) | ✔ 0.53.1 |
| SRV-16 | Volver atrás a mano se deshacía solo a los 10 minutos: el vigilante volvía a instalar la versión publicada | La que se deja no se reinstala sola; una más nueva sí, y `actualizar` a mano también | Cmd | SRV-15 | B | `pruebas_comando.sh` | ✔ 0.53.1 |

## SYN · Sin conexión y sincronización

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| SYN-01 | Sin señal no se puede trabajar en lo compartido | Cola persistente de cambios (IndexedDB) | App | — | A | E2E nuevo | ✔ 0.23 |
| SYN-02 | Se descarga todo cada vez | Sincronización incremental desde una versión | Srv, App | SYN-03 | M | Srv + E2E | ✔ 0.23 |
| SYN-03 | En ediciones simultáneas gana el último | Versión por vehículo y detección de conflicto | Srv | — | M | Srv | ✔ 0.23 |
| SYN-04 | Los conflictos no se ven | Pantalla para elegir campo por campo | App | SYN-03 | M | E2E | ✔ 0.23 |
| SYN-05 | Fotos perdidas si se corta la subida | Fotos en cola con reintento | App | SYN-01 | M | E2E | ✔ 0.23 |
| SYN-06 | No se sabe qué falta por subir | Indicador «N cambios pendientes» | App | SYN-01 | B | E2E | ✔ 0.23 |
| SYN-07 | Sin señal no se ve el catálogo compartido | Copia de lectura en el teléfono | App | — | M | E2E | ✔ 0.23 |
| SYN-08 | La conexión en tiempo real se cortaba | Reconexión automática | App | — | B | E2E tiempo-real | ✔ (anterior) |
| SYN-09 | Una clave cambiada parecía «sin conexión» | Estado «clave del negocio no es correcta» | App | — | B | E2E | ✔ 0.21 |
| SYN-10 | «Gana el último» en general | Nunca gana el último: conservar e informar | Srv, App | SYN-03/04 | M | E2E | ✔ 0.23 (versión por vehículo y conflicto campo por campo) |
| SYN-11 | La carpeta compartida no reconoce una foto recomprimida | Huella visual al recibir, con el umbral medido en fotos reales de WhatsApp | Srv | — | M | Medición + Srv | ◇ |
| SYN-12 | Con el servidor colgado (no apagado), el catálogo tardaba más de 30 s en verse | A los 2,5 s se trabaja con la copia del teléfono, sin perder lo que se cambia mientras tanto (RC-18) | App | SYN-07 | M | E2E `catalogo-lento` | ✔ 0.38 |
| SYN-13 | Sin espacio en el teléfono, un cambio se perdía sin aviso | Se avisa «No se guardó…» (RC-19) | App | — | B | E2E `fotos-guardadas` | ✔ 0.38 |
| SYN-14 | Al agregar o quitar un vehículo justo cuando se redibuja la lista, la pantalla quedaba con la lista vieja | La lista espera el cambio que se está anotando (RC-20) | App | SYN-07 | M | E2E `catalogo-recarga` | ✔ 0.38 |
| SYN-15 | Lo recién quitado volvía a verse un instante, y lo agregado desaparecía, si llegaba una lista pedida antes | Antes de dibujar una respuesta vieja se le suma lo ocurrido desde entonces (RC-21) | App | SYN-14 | M | `pruebas/auditoria` (`aceptado`) | ✔ 0.38 |

## UI · Diseño y uso

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| UI-01 | AutoPublicador no se parece al PDF | Identidad del PDF (azul marino y amarillo) | App | UI-05 | M | apariencia + capturas | ✔ 0.23 |
| UI-02 | El catálogo no se parece al PDF | Misma identidad | Cat | UI-05 | M | apariencia | ✔ 0.23 |
| UI-03 | Consulta de placas con otro estilo | Misma identidad | App | UI-05 | M | apariencia | ✔ 0.23 |
| UI-04 | El panel tiene otro estilo | Misma identidad | Pan | UI-05 | B | Chrome 390 px | ✔ 0.23 |
| UI-05 | Colores repetidos en cada archivo | Paleta única compartida (tokens) | App, Cat, Pan | — | M | apariencia (contraste) | ✔ 0.23 |
| UI-06 | Contraste no verificado | Contraste medido en pruebas | App | — | B | apariencia.cjs | ✔ (anterior; repetir tras D) |
| UI-07 | Informe técnico difícil de leer | Informe del pase en lenguaje claro, en celular | App | MIG-04 | B | E2E 390 px | ✔ 0.22 |
| UI-08 | Duplicados difíciles de comparar | Fotos lado a lado con «Quitar esta» | App | FOT-05 | B | E2E | ✔ 0.22 |
| UI-09 | La interfaz mostraba detalles internos | Sin carpetas, puertos ni IP | App | — | B | Revisión de textos | ✔ 0.21 |
| UI-10 | Opciones de Google confusas | Quitadas | App | — | B | vitest | ✔ 0.22 |
| UI-11 | Errores crípticos (401, 429, 503) | Mensajes claros en español | App | — | B | Unitaria | ✔ 0.21 |
| UI-12 | Modo oscuro sin revisar en las vistas nuevas | Revisión y ajustes | App | UI-05 | B | Capturas | ✔ 0.23 |
| UI-13 | Revisión del catálogo con teclado | Foco y orden de tabulación | App | — | B | E2E | ◇ D |
| UI-14 | Las cifras del informe necesitan explicación | Ayuda breve junto a cada cifra | App | MIG-04 | B | Manual | ◇ E |
| UI-15 | El historial de cambios solo se ve por la API | «Historia de este vehículo» en su ficha (solo el administrador): curva del precio y quién hizo cada cosa | App, Srv | OBS-01 | B | Srv + E2E roles | ✔ 0.54.0 |
| UI-16 | Títulos «vagos y simples» (pedido del dueño, 2026-12-20): casi todos eran gancho + vehículo + año + precio | 7 tipos nuevos (Con ventajas, Llama la atención, Listo para rodar, Precio al frente, Año primero, Ideal para…, Estrena) + «VENDO FLAMANTE», «MODELO AÑO VENDO O CAMBIO» y «TODO AL DÍA» del estudio de Marketplace Ecuador; ventajas solo de los datos y notas del vendedor; ≈70–75 títulos en 21 tipos | App | — | B | sincronia.test + E2E negritas | ✔ 0.40.0 |
| UI-17 | Elegir entre 70 títulos sin saber cuál conviene | Pestaña «⭐ Recomendados» (abre la primera vez): 6 de tipos distintos, con su motivo («Destaca el bajo kilometraje y…»), puntaje por ventajas reales, largo, emojis y modelo en los primeros 40 caracteres | App | UI-16 | B | sincronia.test + E2E negritas | ✔ 0.40.0 |
| UI-18 | Las publicaciones no resaltan en Facebook (no acepta formato al pegar) | «Negritas al copiar»: Lo importante (recomendado: gancho, precio, encabezados y etiquetas; marca, modelo y año normales), Todo o Sin negritas; letras Unicode que se conservan al pegar; teléfono y enlaces nunca cambian; también en el historial y la feria | App, Cat | — | B | formato.test + E2E negritas (portapapeles real) + Bloc de notas de Windows | ✔ 0.40.0 |

## CAT · Catálogo y PDF

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| CAT-01 | El mismo vehículo dos veces en el PDF | Revisión y unión antes de exportar | Cat | MIG-07 | B | E2E | ✔ 0.22 (falta la unión por el dueño) |
| CAT-02 | Vehículos sin fotos en el PDF | Aviso antes de exportar | Cat | — | B | E2E | ✔ 0.41.0: sobre el PDF, «N vehículos no tienen foto y salen sin ella en el PDF: Kia Rio 2016, …» (hasta 5 nombres); E2E `feria` |
| CAT-03 | La portada es siempre la primera foto | Portada elegida por cada vendedor | Cat | FOT-07 | M | E2E | ◇ C |
| CAT-04 | El PDF lleva siempre el mismo contacto | Contacto del vendedor desde su perfil local | Cat | — | B | E2E | ✔ cada vendedor sale con el suyo (perfil local); el catálogo que rehace el servidor lleva el del negocio (0.53) |
| CAT-05 | Elegir qué va al PDF es lento | Filtros rápidos (disponibles, con fotos) | Cat | — | B | E2E | ◇ D |
| CAT-06 | El PDF no muestra la rebaja | Precio anterior tachado (ahora que el servidor lo guarda) | Cat | MIG-08 | B | E2E | ✔ 0.23 |
| CAT-07 | Un vehículo con datos de consulta incompletos (p. ej., guardado por una versión anterior) dejaba en blanco todo el catálogo | Se normaliza al leerlo del teléfono, del servidor y del tiempo real: la fuente que falte cuenta como «no encontrada» | App (inventario.ts, repositorio.ts) | — | B | inventario.test + captura real | ✔ 0.22 |
| CAT-08 | El catálogo abría en «Todos» (pedido del dueño, 2026-12-16) | Abre en «Carros» (`FILTRO_INICIAL`); «Quitar filtros» vuelve a «Carros»; ir a un vehículo oculto muestra «Todos» | Cat | — | B | inventario.test + E2E catalogo y catalogo-casos | ✔ 0.39 |
| CAT-09 | No se registra cómo ingresó cada vehículo (pedido del dueño, 2026-12-16; se hace después del cierre en curso) | Forma de ingreso interna (nunca en el PDF ni en el anuncio) para carros, camionetas y motos: **compra** (del patio), **consignación** (comisión fija de hasta $300 sobre el valor final, adelanto opcional, pago al dueño a los 40 días de la venta con recordatorio) o **parte de pago** (placa del vehículo por el que se cambió y diferencia pagada; en lo descargado solo la placa y una etiqueta «parte de pago»); casilla **devolución** combinable con consignación o parte de pago. Traspaso de papeles: $150 que paga el comprador. Todo queda en la bitácora para indicadores; más adelante se enlaza con la página de Tu Primer Carro | Contrato, Srv, App, Cat | SEG-10 | M | Contrato + Srv + E2E + S7 real | ✔ 0.43 (privado del administrador, decidido por el dueño: tabla `ingresos` aparte, rutas `/catalogo/ingresos`; «Cómo ingresó» en la ficha y «Ingresos y pagos a dueños» con la fecha y el monto a pagar a los 40 días; nunca en el catálogo, el PDF ni el anuncio. Falta: enlazarlo con la página de Tu Primer Carro) |
| CAT-10 | No había cómo publicar todos los carros juntos (pedido del dueño, 2026-12-20) | Feria de vehículos (en el catálogo en la 0.40; desde la 0.41 en AutoPublicador, pestaña «General», con TODOS los disponibles y separada en Carros —por defecto— y Motos, cada una con sus textos: «FERIA DE MOTOS», «TU MOTO», «MOTOS USADAS», en femenino): títulos de feria («desde $X», zona, negociables), descripción con «Estos son algunos de los vehículos que disponemos ahora mismo» (modelo · motor · año ➜ precio, de menor a mayor), invitación a pedir el catálogo completo por WhatsApp y el contacto de siempre; fotos principales juntas para subirlas | Cat | — | B | sincronia.test + E2E feria | ✔ 0.40.0 · 0.41.0 |
| CAT-11 | Cuando un cliente escribe por la feria («tengo $5.000, busco camioneta») el vendedor arma la respuesta a mano | «Responder a un cliente»: presupuesto y tipo → mensaje de WhatsApp con los disponibles que encajan (y los que pasan un poco), con la misma línea de la feria, parte de pago si aplica y el contacto de siempre; abre el chat con su número | App | CAT-10 | B | sincronia.test | ✔ 0.41.0 → ⏸ 0.42.0: el dueño la quitó de la pestaña «General» (no sirve para publicar en Facebook); `respuestaCliente()` queda en `plantillas.ts` con sus pruebas para su otra app de WhatsApp |
| CAT-12 | Para subir los carros a Facebook las fotos iban sin precio ni contacto (pedido del dueño, 2026-12-20) | «Fotos con precio»: la foto principal de cada disponible en 1080 × 1350 con el marco de Tu Primer Carro, diseño «Portada» elegido por el dueño entre tres: cabecera con el logo y «DISPONIBLE», la foto grande sin tapar el vehículo, nombre y año sobre un degradado, el precio en una placa amarilla inclinada (número marino, como en el catálogo; el dueño descartó el amarillo con borde blanco y el relieve) con «PRECIO NEGOCIABLE» o «ANTES $X» tachado, km y transmisión, y el pie amarillo con «MÁS INFORMACIÓN POR WHATSAPP», el número y el sector. Se dibuja en el teléfono (`catalogo/tarjeta.ts`), sin servicios externos; se comparten juntas o se descargan | App | CAT-10 | B | E2E feria (1080 × 1350, JPEG, orden, solo se rehace la que cambia) | ✔ 0.41.0; ✔ 0.42.0: se preparan solas y quedan guardadas (solo se rehacen las que cambian), con los turnos, el tamaño justo, el encuadre y el almacén del PDF; cada una se descarga aparte. Con el servidor real: de 30 s a 11 s, 2 a 3 s al volver, 27 de 27 descargadas |
| CAT-13 | Un vehículo que entra solo al catálogo no tenía desde dónde copiar sus títulos y descripciones (pedido del dueño, 2026-12-21) | Botón «Títulos y descripciones para publicar» en el catálogo y sección «Del catálogo, por publicar» en el Historial, con los datos oficiales ya guardados | Cat, App | — | B | E2E ficha-catalogo | ✔ 0.48.0 |
| CAT-14 | De un vendido, Órbita solo puede decir «reservado», también cuando el dueño prefiere que se diga que se vendió (pedido del dueño, 2026-12-23) | Casillero «Se les puede decir a los clientes que se vendió» debajo de «Estado» (`decirVendido`, contrato 12) | Cat, Srv | — | B | Srv + E2E roles, sin-conexion y migracion | ✔ 0.51.0 |
| CAT-15 | Un modelo oficial con la «I» de inyección pegada al motor («1.4I») no se lee, y sale el cilindraje calculado del impuesto ambiental, que puede ser otro (un caso en el catálogo: 1.6) | Leerlo como el motor registrado | App (analizador) | — | B | `inventario.test` (lo escrito a mano manda) | ✖ descartada: el dueño confirmó que ese carro es 1.6; el nombre oficial era el equivocado |
| CAT-16 | Un vehículo reservado se seguía ofreciendo: salía en la lista, el PDF, WhatsApp y las sugerencias (pedido del dueño, 2026-12-24) | Se trata como un vendido en todo lo que se muestra o se comparte (`seOfrece`); casillero «Mostrar reservados y vendidos»; vuelve solo si la reserva se cae | App, Cat | — | A | inventario, sincronia y E2E feria, ficha-catalogo, pdfs | ✔ 0.52.0 |
| CAT-17 | Al abrir los títulos de un vehículo desde el catálogo se veían, mientras cargaba, los del anterior, listos para copiar (RC-42) | «Abriendo los títulos y descripciones de…» y nada para copiar hasta que llega el pedido | App | CAT-13 | B | E2E ficha-catalogo (11) | ✔ 0.53.0 |
| CAT-18 | No se guardaba cuándo se vendió un vehículo: había que buscarlo en la bitácora, y Órbita no podía saberlo (pedido del dueño, 2026-12-25) | `vendidoEl`, que sella el servidor, y `recienVendidos` (48 h, `AP_VENTANA_VENDIDO_H`). Los de antes toman su fecha de la bitácora; si ahí no está, quedan sin fecha | Srv | OBS-01 | M | Srv + E2E roles | ✔ 0.54.0 |
| CAT-19 | Órbita no sabía hasta dónde se puede bajar un precio (pedido del dueño, 2026-12-25) | Precio mínimo privado del administrador, en su propia tabla: nunca viaja con el vehículo, al vendedor ni al PDF | Cat, Srv | SEG-10 | M | Srv + E2E roles | ✔ 0.54.0 |
| CAT-20 | A «¿tiene golpes?», «¿lo puedo ver?», «¿me lo deja manejar?» o «¿solo contado?» no había de dónde contestar (pedido del dueño, 2026-12-25) | «Para contestar a los clientes» en la ficha: detalles, visita, prueba de manejo y solo contado. Sin anotar = no se sabe | Cat, Srv | — | B | Srv, repositorio.test y E2E roles | ✔ 0.54.0 |
| CAT-21 | Nada decía qué vehículos piden una decisión (pedido del dueño, 2026-12-25) | «Tablero» de seis semáforos y «Por atender»: estancados a 30, 60 y 90 días con el mismo precio, rebaja según la historia propia y anuncios viejos | Cat, Srv, App | OBS-01, CAT-19 | B | pruebas_datos + E2E roles | ✔ 0.54.0 |
| CAT-22 | No se sabe por qué precio se venden mejor ni cuánto se gana (pedido del dueño, 2026-12-25) | Precio inicial sugerido, rotación por precio, año y carrocería, y margen | Cat, Srv | CAT-09 | B | pruebas_datos | ◇ con unas 12 ventas los promedios engañan, y el margen necesita anotar los gastos |

## PDF · Rendimiento y calidad del PDF del catálogo (v0.26 a v0.30)

Medido con el catálogo real (24 vehículos, 302 fotos, 52 hojas) por la puerta pública; detalle y cifras en la bitácora de
[CONTEXTO.md](../CONTEXTO.md).

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| PDF-01 | PDF de 35 MB (24 vehículos) | Dos capas: texto 2× / 0,8 y fotos 1,5× / 0,75 → 19 MB sin diferencia visible | Cat | — | B | Comparación a 400 ppp | ✔ 0.26 |
| PDF-02 | Nombre del archivo genérico; tildes cambiadas por «_» en WhatsApp | «Catalogo para Juan Perez - Tu Primer Carro - 5 dic 2026.pdf» sin tildes; «Catálogo general» o «Para un cliente» | Cat | — | B | Unitaria | ✔ 0.27 |
| PDF-03 | Riesgo de publicar la dirección exacta | Solo el sector; aviso si se escribe una dirección (`pareceDireccion`) | Cat | — | B | Unitaria | ✔ 0.26.1 |
| PDF-04 | El cliente escribía sin decir qué vehículo | WhatsApp con mensaje ya escrito (vehículo y placa) en cada ficha | Cat | — | B | Unitaria | ✔ 0.26 |
| PDF-05 | Textos que se salían o partían (número, pie, portada) | Portada y pie se miden y ajustan en la hoja real | Cat | — | B | Medición en Chrome | ✔ 0.27 |
| PDF-06 | Compartir dibujaba las 50 hojas al tocar | Hojas preparadas por adelantado y guardadas por la huella de su HTML | Cat | — | M | Medición | ✔ 0.27 |
| PDF-07 | Al reabrir la app se dibujaba todo otra vez | Hojas guardadas en IndexedDB (`ap.pdf`) | Cat | PDF-06 | B | Medición (0,5 s) | ✔ 0.28 |
| PDF-08 | El dibujo rápido fallaba SIEMPRE en producción (CSS compilado con «<») | CSS en CDATA y aviso en la consola si se usa el lento | Cat | — | B | App compilada + catálogo real | ✔ 0.29 |
| PDF-09 | Fotos de 1600 px por internet para el PDF y las miniaturas | `?lado=N` en el servidor (Pillow, caché fuera de `datos`) | Srv, Cat, Cmd | — | M | Srv (foto real) + medición | ✔ 0.29 |
| PDF-10 | Fotos que fallaban quedaban rotas en el PDF | Reintentos a los 2, 4 y 8 s | Cat | — | B | Medición (0 rotas) | ✔ 0.29 |
| PDF-11 | ~290 fotos pedidas a la vez; el túnel rechaza más de ~200 | De a 8, en el orden de la página (desde la 0.38, primero las que se ven: FOT-32) (`FotoServidor.tsx`) | Cat | — | B | Medición (0 rotas) | ✔ 0.30 |
| PDF-12 | Fotos como base64 dentro del SVG (~3,3 s por hoja de fotos en celular) | Recortadas con `createImageBitmap` fuera del hilo principal y pintadas encima | Cat | — | M | Traza + comparación con la foto original | ✔ 0.30 |
| PDF-13 | Compresión JPEG en el hilo principal | Trabajador en otro núcleo; lienzo entregado sin copiar | Cat | — | M | Traza | ✔ 0.30 |
| PDF-14 | Armar el PDF tardaba más que la ventana de Chrome para compartir | PDF completo armado por adelantado; si tarda, «PDF listo: tocar para compartir» | Cat | PDF-06 | B | Medición (0,4 s) | ✔ 0.28 |
| PDF-15 | El teléfono se actualizaba en pleno uso (fotos fallaban ~30 s) | Espera mientras alguien guarda o carga fotos, como mucho 10 min; tener la app abierta ya no la detiene (RC-45) | Cmd, Srv | — | B | pruebas_comando + servidor | ✔ 0.29 · 0.54.2 |
| PDF-16 | Página abierta antes de publicar: «Failed to fetch … jspdf» | El trabajador sin conexión guarda todos los archivos y conserva la versión anterior; recarga si falta uno | App | — | B | Compilación + manual | ✔ 0.29 |
| PDF-17 | Cifras medidas en PC (con CPU 4× lenta), no en el celular del dueño | Medir en su teléfono con el catálogo real | Cat | Acción del dueño | B | Manual | ○ |
| PDF-18 | El túnel gratuito limita los pedidos simultáneos y no tiene garantía | Túnel con nombre (dominio propio) | Wkr, Cmd | Acción del dueño (dominio) | M | Producción | ◇ F |
| PDF-19 | En el PDF solo el número abría WhatsApp (25-35 % del ancho de la franja azul) | La franja entera de cada hoja es el enlace: el mismo número y el mismo mensaje, sin cambiar el diseño | Cat | — | B | E2E catalogo (mide la zona en el PDF) + catálogo real: 0 de 103 680 puntos sin enlace, páginas idénticas píxel a píxel | ✔ 0.38 |

## OBS · Registros y auditoría

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| OBS-01 | No se sabía quién cambió qué | Historial con dispositivo (`/cambios`) | Srv | — | B | Srv + E2E | ✔ 0.22 |
| OBS-02 | Acciones del panel sin rastro | Auditoría del panel | Pan | — | B | pruebas_admin | ✔ 0.20 |
| OBS-03 | No se sabía desde qué teléfono se pasaron datos | Origen anotado en cada foto y cambio | Srv, App | — | B | Srv | ✔ 0.22 |
| OBS-04 | El historial no se ve en la app | Vista de historial, por vehículo (UI-15); el de todo el catálogo se descarga en «Datos y auditoría» | App | OBS-01 | B | E2E roles | ✔ 0.54.0 |
| OBS-05 | Los registros no se pueden llevar | Exportar registros desde el panel | Pan | — | B | pruebas_admin | ◇ E |
| OBS-06 | Fallas sin aviso | Notificaciones en el teléfono-servidor | Cmd | — | B | Teléfono | ✔ 0.20 |
| OBS-07 | La tarea de las fotos puede terminar sin avisar | Un vigilante único para las 5 tareas: causa, aviso, reintento con espera y una sola ejecución (`tareas.py`) | Srv | FOT-27 | B | Fallo provocado en las tareas | ◐ en el S7 desde la 0.38 (hoy 5: fotos, encuadre, placas, carpeta y catálogo); falta ver allí una caída real |
| OBS-08 | `revisar` no mira las fotos | Pendientes, la más antigua, errores, pausa y tareas vivas | Srv, Cmd | OBS-07 | B | Srv + réplica en el S7 | ◐ estado verdadero y tareas en `estado` y `revisar` (0.38); falta la edad de la más antigua |
| OBS-09 | No se sabe cuánto tarda cada etapa ni se comparan versiones sin un programa aparte | Tiempo por etapa e informe único | Srv, Cmd | FOT-26 | M | 317 fotos: 0 diferencias | ◇ decide el dueño |
| OBS-10 | Los errores que la app le muestra al vendedor («Failed to fetch», «jsPDF.scale»…) solo se veían en su pantalla (pedido del dueño, 2026-12-16) | Cada aviso de falla y cada error sin atrapar llega al servidor como evento `error` (sin la clave, sin repetirse en 30 s, con la cola sin conexión) y se escribe en el registro en vivo del panel | App (`servicios/uso.ts`), Srv (`datos.py`, `servidor.py`) | OBS-02 | B | `uso.test.ts` + `pruebas_datos` + Chrome real + S7 | ✔ 0.39 (falta ver un error real en el registro del S7) |
| OBS-11 | El registro del S7 juntaba avisos «never awaited» (31): consultas al SRI creadas y sin usar | Se eligen antes de crearlas | Srv | — | B | `test_no_crea_consultas_que_no_va_a_hacer` | ✔ 0.53.0 |
| OBS-12 | «Datos y auditoría» tarda 4,1 s en calcularse en el S7 (medido el 2026-12-25, igual en la 0.53.1 y la 0.54.0), y el cálculo corre en el mismo hilo que atiende a todos | Leer la bitácora una sola vez por cálculo (hoy, 5) y hacerlo fuera de ese hilo | Srv | OBS-01 | B | pruebas_datos + medición en el S7 | ○ |

## PRU · Pruebas y calidad

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| PRU-01 | El pase no tenía prueba completa | E2E con dos «teléfonos» separados | App, Srv | MIG-* | B | migracion.cjs | ✔ 0.22 |
| PRU-02 | Integridad del servidor sin pruebas | Pruebas de duplicados, huellas y unión | Srv | — | B | pruebas_servidor | ✔ 0.22 |
| PRU-03 | Respaldos sin prueba real | Restauración real automatizada | Res | — | B | pruebas_respaldos | ✔ 0.22 |
| PRU-04 | Panel de respaldos sin pruebas | Pruebas de API y en Chrome a 390 px | Pan | — | B | pruebas_admin | ✔ 0.22 |
| PRU-05 | Placas reales en un repositorio público | Placas y precios de prueba inventados | Pruebas | — | B | Revisión | ✔ 0.22 |
| PRU-06 | El pase nuevo no se probó en la app instalada real | Prueba en el teléfono del dueño | App | Acción del dueño | B | Manual | ○ |
| PRU-07 | El panel no tiene E2E en el repositorio | E2E del panel en `pruebas/e2e` | Pan | — | B | E2E | ◇ E |
| PRU-08 | La restauración completa no se probó en el teléfono real | Ensayo en una carpeta aparte | Cmd, Res | — | M | Manual | ◇ F |
| PRU-09 | Umbral de huella medido con 125 fotos | Volver a medir con más fotos | App | — | B | Medición | ◇ C |
| PRU-10 | GitHub publica sin probar las fotos: 17 pruebas saltadas en la v0.37 y 40 en la v0.38 | Mismas versiones que el teléfono y fallo si se salta alguna ([§9](AUDITORIA-Y-PLAN.md)) | Pruebas | — | B | Rama aparte: 0 saltadas | ✔ 0.38 (GitHub, 2026-12-11: 191 del servidor, 0 omitidas) |
| PRU-11 | No se comprueba lo ya publicado | GitHub baja `version.txt` y `app.zip` y los compara con el commit | Pruebas | — | B | Publicación real | ◇ |
| PRU-12 | Tres pruebas de punta a punta fallaban desde diciembre sin que nadie lo viera (el gancho de `git push` corre solo las rápidas) | Esperaban un texto que el menú «Placas consultadas» cumplía al instante, un campo que pasó a estar tras «Para un cliente» y una dirección de foto que cambia. Además, un defecto real: contraste 4,38 en las marcas verdes | Pruebas, App | — | B | `npm run verificar -- --completa` | ✔ 0.38; desde la 0.45 la batería completa es obligatoria antes de publicar |
| PRU-13 | Una prueba podía aprobar sin comprobar nada, y quien actuaba decidía si salió bien | Criterio único de tres resultados y monitor independiente de agregar y quitar ([§14](AUDITORIA-Y-PLAN.md)) | Pruebas | — | B | 18 y 32 situaciones provocadas | ✔ 0.38 |
| PRU-14 | El monitor solo cubre agregar y quitar vehículos | Llevarlo a edición, fotos y sincronización entre teléfonos | Pruebas | PRU-13 | B | Fallos provocados | ◇ E |
| PRU-15 | «Pruebas contra Wikipedia real» falla en GitHub (5 de 8) y pasa en la PC (8 de 8); el registro no guarda la respuesta HTTP | Anotar código y cuerpo de la respuesta, y con eso decidir | Pruebas | — | B | Flujo de GitHub | ○ |
| PRU-16 | Las acciones de GitHub usan Node 20, en retiro | Pasar a las versiones con Node vigente | CI | — | B | Flujo de GitHub | ○ |
| PRU-17 | En Windows, las pruebas de la caché de fotos fallaron 2 veces por un archivo en uso (2026-12-16 y 17; WinError 5 y 32); el 2026-12-20, una vez `LlavesSsh` al renombrar `authorized_keys` (WinError 5), y repetida sola pasó 3 de 3 | Saber qué proceso lo tiene abierto. Al buscarlo no se repitió: 3 de 3 corridas completas y 1142 vueltas de la prueba (10 278 reemplazos) sin fallo; causa no demostrada. No se cambió ni la prueba ni el código. **2026-12-25:** `test_cortes_apagones_y_disco_lleno` falló 2 de 5 (WinError 5 al reemplazar) mientras corrían otras tareas; después, alternando la versión publicada y la nueva con la PC tranquila, 14 de 14 en cada una: no lo causa la 0.54. La causa sigue sin demostrarse | Pruebas | — | B | Repetición con registro de quién tiene el archivo | ○ |
| PRU-18 | `fotos-subiendo` falló 1 de 4 vueltas el 2026-12-20 con la PC sin memoria (1,2 GB libres): lee la pantalla en cuanto el servidor tiene las 2 fotos buenas, y el aviso de la foto ilegible apareció un instante después (sí apareció, en español). El código de fotos no cambió en v0.43 | Decidir con el dueño si la prueba espera el aviso unos segundos (no baja la exigencia: el aviso tiene que salir igual) | E2E | — | B | `fotos-subiendo` | ✔ 2026-12-20 (el dueño eligió que la prueba espere hasta 5 s; el aviso tiene que salir igual) |
| PRU-19 | Las pruebas de punta a punta dejaban su carpeta temporal en Windows: 1.030 carpetas y 1 GB entre el 11 y el 24-dic-2026, con el disco al 99 % | Un solo borrado, `borrarCarpeta()`, que insiste mientras Windows suelta la base y avisa si no pudo; las fotos generadas se borran al terminar | Pruebas | — | B | Cuatro pruebas de punta a punta seguidas: 0 carpetas | ✔ 0.53.1 |
| PRU-20 | Con la PC al 100 %, una prueba del catálogo automático falló al subir (2026-12-25): daba 6 s para arrancar el navegador simulado, que corre con prioridad mínima, y contar su primera pieza | El plazo corto empieza con la primera pieza contada. Reproducido con un arranque de 9 s: antes fallaba igual, ahora pasa. El servidor no cambió (en el S7 el plazo es de 240 s) | Pruebas | — | B | `CatalogoSolo` con arranque lento | ✔ 2026-12-25 |

## DOC · Documentación

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| DOC-01 | Sin auditoría escrita | Auditoría, diagnóstico, plan, escenarios y criterios | Doc | — | B | Revisión | ✔ 0.22 |
| DOC-02 | Mejoras dispersas | Este catálogo | Doc | — | B | Revisión | ✔ 0.22 |
| DOC-03 | Respaldos sin guía | «Respaldos y recuperación» en la guía del teléfono | Doc | RES-* | B | Revisión | ✔ 0.22 |
| DOC-04 | Flujos nuevos sin GIF | GIF del pase, la revisión y el panel (capturas reales con datos inventados) | Doc | — | B | Revisión | ✔ 0.22 |
| DOC-05 | Bitácora sin la v0.22 | Entrada v0.22.0 en CONTEXTO | Doc | — | B | Revisión | ✔ 0.22 |
| DOC-06 | El repositorio público no tenía licencia (nadie podía reutilizarlo legalmente) | MIT con titular zeuspyEC; el README aclara dependencias, fuentes, modelo y marcas | Doc | — | B | Licencias de las dependencias revisadas | ✔ 0.38 (docs) |
| DOC-07 | El GIF del catálogo no mostraba el PDF nuevo | `catalogo-pdf.gif` de la app real: elegir, preparar y ver índice, ficha y fotos | Doc | DOC-04 | B | Revisión de los cuadros | ✔ 0.38 (docs) |

---

**Resumen (contado de las filas, 2026-12-11, con las de AUD):** 213 mejoras · 162 hechas · 3 quitadas o descartadas · 13 parciales · 9 pendientes de una acción concreta · 26 en plan.

## AUD · Auditoría de punta a punta (v0.23)

Hallazgos de las cuatro revisiones de §0 de [AUDITORIA-Y-PLAN.md](AUDITORIA-Y-PLAN.md), corregidos y con prueba.

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| AUD-01 | La cola sin conexión descartaba cambios ante 401/429/5xx/503 | Se conservan y se reintentan; error de un vehículo no frena a los demás | App | SYN-01 | M | E2E sin-conexion (503, 500) | ✔ 0.23 |
| AUD-02 | Cambios ignorados en vehículos sin edición (anteriores a 1.2.0) | Se guardan o dan conflicto; nunca «ok» con lo viejo | Srv | SYN-03 | M | Srv + real | ✔ 0.23 |
| AUD-03 | Quitar borraba al instante y se llevaba cambios ajenos | Papelera 30 días + quitar con la versión que la persona veía | Srv, App | SYN-03 | M | Srv + E2E + real | ✔ 0.23 |
| AUD-04 | Lo no aceptado por el servidor se borraba | «No aceptados»: reintentar (operación nueva) o descartar | App | SYN-01 | B | E2E | ✔ 0.23 |
| AUD-05 | SRI incompleto mostrado como «sin valores pendientes» y guardado 6 h | Se marca incompleto, no se guarda y nunca dice «sin deudas» | Srv, App, Cat | — | B | SRI simulado + unitarias | ✔ 0.23 |
| AUD-06 | 403/429 del SRI informado como «la placa no existe» | Prueba el respaldo; «no existe» solo si el SRI lo dijo | Srv | — | B | SRI simulado | ✔ 0.23 |
| AUD-07 | Borrar foto con «../» salía de la carpeta del vehículo | Identificadores validados (reproducido y cerrado) | Srv | — | B | Srv + real | ✔ 0.23 |
| AUD-08 | La clave quedaba en registros que ve el rol lector | Tapada en registros, tareas y salidas que no son terminal | Pan, Cmd | — | B | Panel | ✔ 0.23 |
| AUD-09 | Importar no comprobaba nada (copia cortada, sin espacio) y revertía la clave | Cada paso comprobado, vuelve a lo de antes si falla, conserva la clave | Cmd | — | M | Comando (también en el teléfono) | ✔ 0.23 |
| AUD-10 | Copia diaria cortada pasaba por buena y se reintentaba cada minuto | Se escribe aparte, se lee de vuelta, reintento cada hora | Cmd | — | B | Real | ✔ 0.23 |
| AUD-11 | Detener se volvía a encender; túnel sin revivir; puerta «conectada» sin comprobar | Respeta lo pedido; revive el túnel; comprueba con un pedido real | Cmd | — | M | Real (parcial: puerta en producción) | ✔ 0.23 |
| AUD-12 | Vehículos fantasma tras restaurar el servidor | Generación de los datos: los teléfonos recargan todo | Srv, App, Cmd | SYN-02 | B | Comando + Srv | ✔ 0.23 |
| AUD-13 | Unir no subía la edición ni respetaba 15 fotos | Sube la edición; lo que sobra a «Quitados» | Srv | MIG-07 | B | Srv | ✔ 0.23 |
| AUD-14 | El pase resucitaba vehículos quitados y decía «Listo» con errores | No resucita; informe con los problemas | Srv, App | MIG-04 | B | Srv | ✔ 0.23 |
| AUD-15 | App y servidor se desfasaban al publicar | Contrato único versionado + verificación antes de subir + servidor que sigue a la versión publicada | App, Srv, Cmd | — | M | contrato.test.ts (mutación) + real (2 actualizaciones solas) | ✔ 0.23 |
| AUD-16 | Pruebas «simuladas» del teléfono | Prueba real en Android en una instalación aparte (32 comprobaciones) | Cmd | — | B | prueba_real.sh | ✔ 0.23 |
| AUD-17 | Copia visible llevaba la clave a la carpeta compartida | Copias sin la clave ni las contraseñas | Res | RES-11 | B | Respaldos + real | ✔ 0.23 |
| AUD-18 | PDF con fotos que no cargaron, sin aviso | Aviso de cuántas fotos faltaron para volver a generarlo | Cat | — | B | Revisión | ✔ 0.23 |
| AUD-19 | «Hacer principal» de una foto en subida no llegaba al servidor | El orden incluye las fotos en cola | App | SYN-05 | B | E2E sin-conexion | ✔ 0.23 |
| AUD-20 | Motos con «370.0 L», puertas y tracción | Moto o carro: cc, «Tipo», sin puertas ni tracción; sección y PDF de motos | App, Cat | — | B | Unitarias | ✔ 0.23 |
| AUD-21 | Caja de títulos que se agrandaba al deslizar | Variantes en su propia caja con barra; campos que crecen solos sin manija | App | — | B | Medido a 390 px | ✔ 0.23 |
| AUD-22 | Emoji como íconos y etiquetas en MAYÚSCULAS en la interfaz | Un solo juego de íconos de línea (pase unslop), mayúscula inicial | App, Cat, Pan | UI-05 | B | E2E apariencia | ✔ 0.23 |
| AUD-23 | La puerta reenviaba con el mismo secreto que sirve para registrarse | Marca derivada (HMAC): filtrarla no permite registrar otro túnel | Puerta, Srv | — | B | Puerta + Srv + producción | ✔ 0.24 |
| AUD-24 | «Puerta conectada» con solo tener una dirección guardada | Comprueba que el servidor responde por el túnel | Puerta | — | B | Puerta + producción | ✔ 0.24 |
| AUD-25 | Registro de la puerta sin freno | 10 intentos fallidos en 10 min por IP → 429 | Puerta | — | B | Puerta | ✔ 0.24 |
| AUD-26 | SRI incompleto o bloqueado en la puerta guardado en caché como «sin deudas» o «no existe» | Marca lo incompleto, no lo guarda y un bloqueo se informa como tal | Puerta | AUD-05 | B | Puerta | ✔ 0.24 |
| AUD-27 | Ningún vendedor podía armar su PDF sin quitar fotos al equipo | «En mi PDF» por foto, guardado en el teléfono; quitar para todos pide confirmación | Cat | — | B | E2E catalogo-casos | ✔ 0.24 |
| AUD-28 | Sin historial de placas del equipo | Una fila por placa en el servidor (fechas, veces, vehículo, procedencia) | Srv, App | — | B | Srv + real | ✔ 0.24 |
| AUD-29 | El autocompletado de placas solo existía en AutoPublicador | También en Consulta de placas y en «Agregar vehículos», con las placas del equipo | App, Cat, Placas | AUD-28 | B | E2E placas y catalogo-casos | ✔ 0.24 |
| AUD-30 | «Traer del historial» traía todas las publicaciones de golpe | Elegir una, varias o todas; borrar del historial lo que ya no sirve | Cat | — | B | E2E catalogo-historial | ✔ 0.24 |
| AUD-31 | La fecha de los puntos de restauración se partía a la mitad en el celular | Fecha y hora en dos líneas limpias | Pan | — | B | Visto a 390 px | ✔ 0.24 |
| AUD-32 | Una foto enorme o un JSON roto podían tumbar o dar 500 al servidor | Rechazo a tiempo (40 MP) y 400 claro | Srv | — | A | Defensas, test_cuerpos_rotos | ✔ 0.32 |
| AUD-33 | La tarea de encuadre podía morir en silencio y el modelo caído marcaba fotos para siempre | Sigue viva, reintenta con espera, no marca fotos | Srv | — | M | EncuadreEnElServidor | ✔ 0.32 |
| AUD-34 | Un corte de red bloqueaba la actualización del teléfono para siempre («versión fallida») | Solo se marca si falló después de aplicarla | Tel | — | M | pruebas_comando.sh | ✔ 0.32 |
| AUD-35 | Fotos del PDF que no llegaban salían como recuadro gris sin reintentar | Reintento solo, el PDF las espera y avisa si faltan | Cat | — | M | Vivo con servidor local | ✔ 0.32 |
| AUD-36 | Botones de la cola y conflictos fallaban sin decir nada | El error se ve junto al botón | Cat | — | B | Revisión React + vivo | ✔ 0.32 |
| AUD-37 | Encuadre con el servidor caído: diálogo congelado ~20 s | Sin efecto: el diálogo se quitó en 0.33 (FOT-15) | Cat | AUD-36 | B | — | ✖ quitado 0.33 |
| AUD-38 | Fuera de su horario (lunes a viernes, 7:00 a 22:00) la AMT responde 403 y la app dice que «no respondió» | Decir «la AMT está cerrada; abre a las 7:00» y que la actualización diaria espere a esa hora | Srv, App | — | B | Unitaria con la respuesta real | ✔ 0.42.1 / servidor 1.11.4. App (0.41.0): «La AMT de Quito está cerrada ahora… vuelve a abrir hoy / mañana / el lunes a las 7:00» (`amtCerrada()`, `informe.test`). Servidor: con la AMT cerrada la actualización diaria espera a que abra; con más de 72 h actualiza el SRI y la ATM y conserva la AMT anterior (`amt_abierta`, `esperar_amt`, `actualizar_una(con_amt)`; `ActualizacionDiaria`) |
| AUD-39 | Cloudflare borra el túnel tras un corte de red y nadie abría otro (RC-30) | El vigilante lo detecta en el registro de `cloudflared` y abre otro | Cmd | AUD-11 | B | Comando (PC); falta un corte real en el S7 | ✔ 0.39.2 |
| AUD-40 | La comprobación con el servidor parecía un pase hecho y pedía sin fin campos que el servidor no guarda (RC-31) | Dice que no envió nada, nombra el dato que falta y solo mira datos del vehículo | Cat, Srv | — | B | E2E migracion + Srv | ✔ 0.39.3 |
| AUD-41 | Una foto ilegible detenía a todas las que seguían (RC-32) | Suben las demás y se dice cuál no se pudo leer | Cat | — | B | E2E fotos-subiendo | ✔ 0.39.4 |
| AUD-42 | Un dato de tipo equivocado se guardaba y rompía indicadores, exportación y uniones de todos (RC-33) | Se rechaza al entrar con un 400 | Srv | — | B | Srv | ✔ 0.39.4 |
| AUD-43 | Lo guardado dañado dejaba la app en blanco, y un «200» que no era del servidor sacaba el cambio de la cola (RC-34) | La app abre igual, el cambio espera y hay red de seguridad al dibujar | App, Cat, Pla | — | M | E2E forzado + Unitaria | ✔ 0.39.4 |
