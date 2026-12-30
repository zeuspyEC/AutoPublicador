# Auditoría, diagnóstico y plan — AutoPublicador / Tu Primer Carro

Qué versión está en producción lo dice siempre [CONTEXTO §0](../CONTEXTO.md); aquí se guarda el **porqué**. Revisado entero el 2026-12-24 (v0.53.1 · servidor 1.20.0 · contrato 14):
la auditoría original es del 2026-11-30 y lo posterior está marcado con su fecha.
Fases: **Auditoría → Diagnóstico → Plan → Respaldo y reversión → Implementación progresiva → Pruebas → Integración → Documentación**.
El catálogo de mejoras (más de 100, con estado) está en [MEJORAS.md](MEJORAS.md). Este repositorio es público: aquí solo
hay cifras, nunca placas, precios, claves ni direcciones del inventario real.

---

## 0. Auditoría de punta a punta con herramientas (2026-11-30)

**Cómo se hizo.** Cuatro revisiones independientes, cada una con un agente especializado que leyó el código completo
(y la de persistencia, además, **ejecutó** el servidor real en carpetas temporales para comprobar sus hallazgos):
flujos de punta a punta (consulta, catálogo, pase, clave, respaldos, arranque), fallas silenciosas (errores tragados y
valores «por defecto» que esconden un corte), seguridad y persistencia de datos. Cada hallazgo se verificó contra el
código antes de corregirlo; los que se pudieron reproducir se reprodujeron primero (p. ej., el borrado con `../`
**sí** borraba un archivo fuera del vehículo con la versión anterior).

**Dónde se cortaba el flujo o se devolvía algo «por defecto», y cómo quedó:**

| # | Corte encontrado | Efecto real | Estado |
|---|---|---|---|
| 1 | La cola sin conexión descartaba un cambio si el servidor respondía 401, 429, 500 o 503 (justo lo que responde la puerta con el teléfono reiniciándose) | Cambios perdidos en silencio | ✔ Se conservan y se reintentan; solo un dato inválido sale de la cola, y va a «No aceptados» (nunca se borra solo) |
| 2 | Un vehículo guardado antes de v1.2.0 no tenía número de edición: el servidor «completaba» y respondía bien | Cambios de precio y estado ignorados en silencio (los 20 de producción) | ✔ Se guardan; si otro teléfono lo cambió, conflicto para elegir. Probado en el teléfono real |
| 3 | Un «quitar» que llegaba tarde borraba lo que otro teléfono había cambiado o subido después, y borraba al instante | Pérdida de datos y fotos de otro vendedor | ✔ Quitar lleva la versión que la persona VEÍA; si cambió, no se quita. Lo quitado va a «Quitados» 30 días |
| 4 | Si el SRI fallaba en los valores pendientes, la respuesta seguía como completa y se guardaba 6 h | El PDF decía «Sin valores pendientes» sin saberlo | ✔ Se marca incompleto, no se guarda y nunca dice «sin deudas» |
| 5 | Un 403/429 del SRI se informaba como «la placa no existe» | Diagnóstico falso | ✔ Se prueba el respaldo; solo «no existe» si el SRI lo dijo |
| 6 | La copia visible del teléfono iba a la carpeta compartida con la clave del negocio | Cualquier app con permiso de almacenamiento podía leerla | ✔ Esas copias salen sin la clave ni las contraseñas |
| 7 | La clave del negocio quedaba en los registros que el rol «lector» del panel puede ver | Un lector podía tomar el control del catálogo | ✔ Tapada en registros, tareas y en lo que no es una terminal |
| 8 | Importar una copia cortada o sin espacio no comprobaba nada y decía «Datos restaurados» | Datos a medias tras restaurar | ✔ Cada paso se comprueba; si algo falla vuelve solo a lo de antes. Probado en el teléfono |
| 9 | Importar una copia completa revertía la clave del negocio | Teléfonos desconectados tras restaurar | ✔ Se conserva la vigente (`--con-clave` para traer la suya) |
| 10 | La copia diaria fallida se reintentaba cada minuto, dejando una copia cortada por intento | Disco lleno de copias inútiles | ✔ Se escribe aparte, se lee de vuelta y se reintenta cada hora |
| 11 | «Detener» a mano se volvía a encender solo a los 15 min; nadie revivía el túnel; «puerta conectada» se decía sin comprobarla | Servidor «sano» pero inalcanzable para el equipo | ✔ Detener respeta lo pedido; el resucitador revive el túnel; la puerta se comprueba con un pedido real |
| 12 | Tras restaurar el servidor, los teléfonos mezclaban su copia con lo restaurado | Vehículos «fantasma» | ✔ «Generación» de los datos: cambia al restaurar y los teléfonos recargan todo |
| 13 | Unir duplicados no subía la edición ni avisaba la baja; podía pasar de 15 fotos | Un teléfono viejo pisaba lo unido | ✔ Sube la edición, respeta las 15 fotos y lo que sobra queda en «Quitados» |
| 14 | El pase repetido resucitaba vehículos quitados; decía «Listo» con errores | Vehículos vendidos que volvían | ✔ No los resucita y el informe dice los problemas |
| 15 | La app nueva podía quedar adelante del servidor (se publica al subir, el teléfono se actualizaba a mano) | Cambios que el servidor no entendía | ✔ Contrato único versionado, la cola espera si el servidor quedó atrás y el teléfono se actualiza solo a la versión publicada (probado: se actualizó solo 2 veces) |
| 16 | «Hacer principal» de una foto que aún se subía no llegaba al servidor; la última edición se perdía al cerrar la app; el alta masiva pisaba ediciones; «Probar servidor» daba por bueno un 404 | Datos y orden que no quedaban | ✔ Corregido y con prueba |
| 17 | Borrar una foto con un identificador con `../` | Borraba archivos fuera del vehículo (con la clave) | ✔ Identificadores validados; reproducido y cerrado |
| 18 | El PDF ponía un recuadro gris si una foto no cargaba | PDF incompleto sin aviso | ✔ Avisa cuántas fotos no cargaron |

**Pendiente, con motivo** (no se oculta): copia automática **fuera** del teléfono (por decisión del
dueño, por ahora todo queda en el teléfono: copia visible en su almacenamiento y descarga desde el panel) · origen web
exclusivo para la clave (hoy comparte origen con otras páginas de la misma cuenta de GitHub). Hecho en v0.24: marca de la
puerta derivada del secreto, «conectada» comprobada, freno al registro, selección de fotos por vendedor e historial de
placas del equipo en el servidor. Detalle en §7 y en MEJORAS.md.

**Prueba real, no simulada.** `servidor-local/prueba_real.sh` corre en el teléfono (Android, Termux) el comando, el
servidor, el panel y los respaldos de verdad en una instalación aparte (otros puertos y carpeta) y comprueba que
producción quede intacta: **32/32** en el Galaxy S7 Edge (Android 8). La prueba del comando de respaldos también corre
en el teléfono: **10/10**.

**Para que no vuelva a pasar.** `src/contrato.json` es el contrato único entre app, servidor, puerta y pruebas
(cabeceras, rutas, base del teléfono, límites, versión); `src/contrato.test.ts` falla si alguna pieza se desfasa
(comprobado con una mutación). `npm run verificar` corre todo y el gancho de `git push` no deja subir si algo falla;
GitHub no publica si fallan las pruebas del servidor.

---

## 1. Auditoría: dónde vive cada dato

| Entorno | Qué guarda | Dónde | Se pierde si… |
|---|---|---|---|
| **Navegador del teléfono** (la página publicada) | Vehículos sin conectar (`ap.catalogo`), perfil del vendedor (`ap.perfil`), datos del negocio y plantillas (`ap.ajustes`), publicaciones generadas (`ap.historial`, `ap.borrador`), consultas de placas (`ap.placas`, `ap.placas.recientes`), conexión con el servidor (`ap.servidor`: dirección y clave del negocio), identificador del dispositivo (`ap.dispositivo`), último informe del pase (`ap.migracion.ultima`), preferencias (`ap.vista`, `ap.catalogo.marca`, `ap.catalogo.seleccion`, `ap.grupoTitulo`, `ap.placas.tema`, `ap.placas.guardarConsultas`) | `localStorage` + IndexedDB `ap-catalogo` (almacén `imagenes`: las fotos sin conectar) | Se borran los datos del sitio o del navegador |
| **App instalada (APK)** | Lo mismo que el navegador: es la misma app (se actualiza sola desde la página publicada) | Almacenamiento **propio** del WebView, separado del navegador: lo guardado en uno no aparece en el otro | Se desinstala la app o se borran sus datos |
| **Servidor del negocio** (teléfono-servidor) | Vehículos (`unidades`), fotos (`fotos`, con `sha256`, `huella` y `origen`), historial de cambios (`cambios`), papelera, placas consultadas por el equipo, bitácora (`eventos`), vendedores (solo la huella de su clave), ingresos y precios mínimos privados del administrador (`ingresos`, `minimos`), fotos con precio (`tarjetas`), PDF para Órbita (`pdfs`), datos del negocio, caché de consultas; clave del administrador; ajustes; usuarios del panel (hash scrypt); secreto de la puerta; clave de vendedor del navegador propio; respaldos | SQLite `autopublicador.db` + `datos/fotos/<placa>/<id>.jpg` + `clave.txt` (600) + `ajustes.conf` + `admin/usuarios.json` + `puerta.conf` (600) + `navegador-clave.json` (600) + `respaldos/`. Fuera de los respaldos, porque se rehace solo: `fotos-reducidas/`, `fotos-procesadas/`, `fotos-tarjetas/`, `pdfs/`, `navegador/` | Solo con los respaldos (ver §5) |
| **Puerta** (Worker de Cloudflare) | La dirección del túnel vigente y el secreto de registro. **No** guarda vehículos, fotos ni la clave de la app | KV + secreto del Worker | Nada del negocio vive ahí |

**Además (desde v0.38):** cada teléfono guarda las fotos del catálogo al tamaño que muestra (almacén `ap-fotos` del trabajador sin conexión, hasta 1500;
RC-15); se borran solas al quitarlas del catálogo.

**Además (desde v0.28):** cada navegador guarda las hojas del PDF ya dibujadas en IndexedDB (`ap.pdf`, hasta 200, por la
huella de su HTML); se pueden borrar sin perder nada (se vuelven a dibujar). El servidor guarda las versiones reducidas de
las fotos en `~/autopublicador/fotos-reducidas/` (fuera de `datos`: no entran en respaldos; se regeneran solas).

**Consecuencia clave:** el navegador y la app instalada son **dos copias locales distintas**. Lo que se agrega sin
conexión en cada uno hay que pasarlo al servidor desde ese mismo lugar («Pasar de este teléfono al servidor»).

### Cifras reales (2026-12-24, sin datos identificables)

- Servidor: **39 vehículos** (28 disponibles, 1 reservado, 10 vendidos) y **463 fotos**; 226 MB de datos, 206 MB de versiones reducidas, 152 MB de fotos para
  Marketplace, 22 MB de PDF y 660 MB de copias. 11 781 hechos en la bitácora.
- Catálogo general para Órbita (sin hoja de fotos): **29 hojas**, ~10 MB; rehacerlo todo en el S7 (general, 29 fichas y 28 fotos con precio) toma 111 s.

### Cifras reales (2026-12-05, sin datos identificables)

- Servidor: **25 vehículos, 302 fotos (~120 MB; ~400 KB cada una, lado mayor 1600 px)** y 3 copias completas; las
  versiones reducidas para el PDF y las miniaturas ocupan ~32 MB aparte (`fotos-reducidas/`, regenerables).
- Catálogo completo con hoja de fotos: **52 hojas**, PDF de ~19 MB.
- Por la puerta pública, una foto tarda ~1 s y la vía da ~2 a 2,7 MB/s (medido desde la PC).

### Cifras reales (2026-11-30, sin datos identificables)

- Servidor: **18 vehículos, 125 fotos (52 MB)**, base de 36 KB, 10 GB libres.
- **1 posible duplicado**: el mismo vehículo registrado dos veces, con la placa antigua escrita con y sin el 0 (un registro con 11 fotos, el otro sin fotos).
- **1 foto repetida**: la misma imagen guardada en dos tamaños en un vehículo.
- **8 vehículos sin fotos.**
- **0 vehículos con «precio anterior» o correcciones manuales en el servidor**: el servidor descartaba esos campos (corregido en v0.22); las copias de los teléfonos todavía los tienen.
- Dos pases al servidor ese día: uno desde el navegador y otro desde la app instalada, que sobrescribió 9 vehículos y duplicó 1 foto.

### Credenciales, sesiones y perfiles

| Elemento | Qué es | Dónde vive | Vida | Control |
|---|---|---|---|---|
| Clave del negocio | Desde v0.43 es la del **administrador** (antes, compartida por todo el equipo) para el catálogo (cabecera `X-Clave`) | `clave.txt` del servidor (600) y `ap.servidor` de cada teléfono conectado | Hasta que se rota | `autopublicador clave-nueva`; freno: 10 claves **distintas** erradas en 10 min → espera (429); nunca va a registros ni al historial (probado) |
| Clave de cada vendedor (v0.43, SEG-10) | La crea el administrador en el catálogo; empieza por `v-` | En el servidor solo su huella SHA-256 (tabla `vendedores`); la clave se muestra una vez | Hasta que el administrador la revoca | Revocar: 401 al instante y su conexión en vivo se cierra; lo que es solo del administrador responde 403 (probado: `Roles` y E2E `roles`) |
| Enlace (`#clave=…`) | Forma de entregar la clave (del administrador o de un vendedor) | Fragmento de la dirección: el navegador no lo envía al servidor | Se guarda al abrirlo y se quita de la barra | Rotar la clave invalida los enlaces viejos |
| Secreto de la puerta | Registra el túnel del servidor en la dirección fija | `puerta.conf` (600) y secreto del Worker | Hasta que se cambia | Comparación en tiempo constante; sin él nadie puede apuntar la dirección a otro lado |
| Sesión del panel | Usuario y contraseña propios (scrypt) | Cookie HttpOnly + SameSite=Strict + CSRF | 12 h (2 h sin uso) | Solo por Tailscale o red local; bloqueo tras 5 fallos por IP o 10 por usuario; auditoría |
| SSH | Consola del servidor | Solo llaves públicas autorizadas | Hasta que se quita la llave | Puerto 8022 solo por Tailscale |
| Identificador del dispositivo | Número al azar (`ap.dispositivo`) | Cada teléfono | Permanente | **No es credencial**: solo anota de dónde vino cada cambio o foto |
| Perfil del vendedor | Nombre y contacto de quien vende | `ap.perfil`, en su teléfono | Permanente | El de un **vendedor** nunca se sube. El del **administrador** sí, desde la v0.46: nombre, teléfono y sector (y desde la v0.53, horario y ventajas) son los datos del negocio que usan Órbita y el PDF que rehace el servidor (`PUT /catalogo/negocio`, solo administrador). No se toca al conectar, desconectar ni pasar datos |
| Servicios de terceros | — | — | — | Ninguno: Google se quitó por completo en v0.22 |

## 2. Diagnóstico (causas raíz)

| # | Hallazgo | Causa raíz | Solución |
|---|---|---|---|
| D1 | Fotos duplicadas y vehículos pisados al pasar datos | El pase anterior hacía un guardado **completo** de cada vehículo y **recomprimía** las fotos: el servidor no podía reconocerlas | Pase nuevo: completa sin pisar y sube el archivo original con su huella (v0.22) |
| D2 | «Precio anterior» y correcciones manuales desaparecían | El servidor no tenía esos campos en su lista permitida y los descartaba en silencio | Campos agregados; el pase los completa desde los teléfonos (v0.22) |
| D3 | No se sabía quién cambió qué | Sin historial ni origen | Tabla `cambios` con dispositivo, por vehículo (v0.22) |
| D4 | Mismo vehículo dos veces | Las placas antiguas de 3 números se escriben con y sin 0 | Detección por forma canónica; unión solo confirmada (v0.22) |
| D5 | Un teléfono bueno quedó bloqueado | El freno contaba cada intento, y una app con la clave vieja reintentaba | Freno por claves distintas (v0.21) |
| D6 | «Se perdieron las fotos» | Estaban solo en el almacenamiento local de cada teléfono, sin pasar | Aviso claro en la app y pase seguro; nada se borra |
| D7 | Respaldos poco útiles | Una sola copia completa diaria (55 MB cada una), sin verificar ni restaurar por partes | Puntos de restauración incrementales, verificables y por vehículo (v0.22) |
| D8 | Dos verdades locales | Navegador y app instalada no comparten almacenamiento | Pase desde cada uno, idempotente; con servidor, cola sin conexión persistente y copia de lectura (v0.23) |
| D9 | En ediciones simultáneas gana el último guardado | No había versión por vehículo | Versión por vehículo, combinación de tres vías y conflicto campo por campo (v0.23) |
| D10 | Fallas que no se veían (ver §0) | Errores tragados y respuestas «por defecto» en cola, consultas, importación y respaldos | Corregidas con prueba; lo no aceptado queda a la vista |
| D11 | App, servidor y pruebas se desfasaban al cambiar algo | Cada pieza repetía por su cuenta las mismas definiciones | Contrato único + verificación antes de subir y de publicar + servidor que sigue a la versión publicada |

## 3. Plan y estado por fases

| Fase | Estado | Qué se hizo |
|---|---|---|
| 1. Auditoría | ✔ | §1: datos por entorno, cifras reales, credenciales |
| 2. Diagnóstico | ✔ | §2: causas raíz verificadas con los datos del servidor |
| 3. Plan | ✔ | Este documento + [MEJORAS.md](MEJORAS.md) |
| 4. Respaldo y reversión | ✔ | Copia completa previa (54,7 MB) guardada en el teléfono y fuera de él; copia de la base antes de cada unión; puntos de restauración antes de restaurar; `autopublicador revertir` para el código |
| 5. Implementación progresiva | ✔ v0.22 y v0.23 | v0.22: pase seguro, revisión de duplicados, historial, puntos de restauración y panel. v0.23: sin conexión (fase B), rediseño con la identidad del PDF (fase D), correcciones de la auditoría de punta a punta (§0), motos y carros por separado, papelera, contrato único |
| 6. Pruebas | ✔ | App 460 (+8 omitidas, incluye la de contrato), servidor 42, SRI simulado 5, panel 31, respaldos 14, comando del teléfono 10, Worker 24, 11 de punta a punta con navegadores reales (la de sin conexión: 10 escenarios con dos teléfonos) y **32 reales en el teléfono** |
| 7. Integración | ✔ | Teléfono-servidor al día (se actualiza solo a la versión publicada), página publicada, GitHub corre las pruebas del servidor antes de publicar |
| 8. Documentación | ✔ | Este documento, MEJORAS.md, LEEME del teléfono, CONTEXTO (bitácora v0.24.0) |

Las cifras de la fila 6 son de la v0.24. Hoy (v0.54.2): app 648, servidor, panel y respaldos 278, comando del teléfono 22, 29 de punta a punta y el monitor.

**Siguientes fases** (detalle en MEJORAS.md): **E** historial de cambios visible en la app · **F** copia automática fuera
del teléfono (cuando el dueño decida el destino). Hechas en v0.24: **C** fotos por vendedor y la puerta más segura.
De v0.26 a v0.30 (fuera de las fases): el PDF del catálogo, medido y corregido con el catálogo real (sección «PDF» de
MEJORAS.md).

## 4. Pase seguro de los teléfonos al servidor

1. **Nunca borra nada del teléfono.** Lo local se conserva aunque ya esté en el servidor.
2. **Repetible (idempotente) y reanudable**: si se corta, se vuelve a tocar y continúa; lo que ya está no se duplica. El informe se guarda después de cada vehículo.
3. **Completa sin pisar**: los campos vacíos del servidor se llenan con los del teléfono; si un dato es distinto, **se conserva el del servidor y la diferencia queda en el informe** (no gana el último).
4. **Fotos por contenido**: `sha256` para el archivo exacto y huella visual (dHash de 64 bits por bloques) para la misma foto guardada en otro tamaño o compresión. Medido con las 125 fotos reales (736 pares de fotos distintas del mismo carro): la misma foto recomprimida da 0–2 bits de diferencia; fotos distintas, 13 o más. Umbral: 4.
5. **Verificación**: cada foto viaja con su `sha256`; si llega incompleta, el servidor la rechaza.
6. **Placas escritas de dos formas** (con y sin 0): quedan «para revisar», nunca se unen solas.
7. **Revisión del catálogo**: muestra posibles duplicados (con «Se queda…» y aviso si los datos oficiales no coinciden) y fotos casi iguales lado a lado («Quitar esta»). Unir pide confirmación y antes guarda una copia de la base.
8. **Historial**: cada alta, cambio, conflicto, unión y foto queda anotada con el dispositivo de origen (sin claves).

## 5. Respaldos y recuperación

| Qué | Cuándo | Para qué |
|---|---|---|
| **Copia completa** (`.tar.gz`) | Diaria a la hora elegida, y antes de actualizar o restaurar | Descargar desde el panel o migrar a otro servidor |
| **Puntos de restauración** | 03:00, 13:00 y 20:00 (si el teléfono estaba apagado, en cuanto vuelve), a pedido y antes de cada restauración | Volver todo, o un solo vehículo, a un momento exacto |

- **Incrementales con deduplicación SHA-256**: cada archivo se guarda una sola vez por su contenido; cada punto es un manifiesto con suma de control que lista *todos* los archivos de ese momento. Medido en el teléfono: el primer punto ocupó 54,8 MB y el segundo **0 B**; los dos juntos ocupan 54,8 MB en lugar de 110 MB.
- **Seguros ante cortes**: los objetos se escriben aparte y se renombran al terminar; el manifiesto se escribe al final. Si la base no pasa `integrity_check`, no se crea el punto. Un solo respaldo a la vez.
- **Retención**: 7 días completos + el último punto de cada una de las 4 semanas más recientes + el último de cada uno de los 6 meses más recientes; luego se liberan los objetos que no usa ningún punto.
- **Restaurar todo**: verifica el punto, guarda lo actual (punto + copia completa), apaga, aparta los datos de ahora y enciende con los del punto (`autopublicador restaurar ID [--con-ajustes]` o el panel).
- **Restaurar un vehículo**: por la API del propio servidor (queda en el historial y el equipo lo ve al instante): vuelven sus datos y las fotos que falten; las que ya están no se duplican y las agregadas después se conservan. Antes guarda un punto, así que se puede deshacer.
- **Pruebas reales**: un vehículo borrado con sus fotos vuelve idéntico byte a byte (`pruebas_respaldos.py`); en el teléfono, el punto se verificó completo (129 archivos).
- **Ensayo semanal real**: el último punto se restaura en un servidor aparte (otro puerto, otra carpeta) y se comparan vehículos y el sha256 de cada foto; el resultado se ve en el panel.
- **Copias completas a prueba de cortes**: se escriben aparte, se leen de vuelta antes de llevar su nombre y, si fallan, se reintentan cada hora. Importar comprueba cada paso y el espacio libre, conserva la clave vigente y, si algo falla, vuelve a lo de antes.
- **Papelera («Quitados»)**: quitar un vehículo no borra; vuelve con sus fotos durante 30 días.
- **Copia visible en el teléfono** (Almacenamiento interno → AutoPublicador): fotos por vehículo en el orden del catálogo, las 3 copias completas más recientes **sin** la clave ni las contraseñas y la lista de vehículos; se pone al día sola tras cada punto. Sobrevive a desinstalar Termux, **no** a perder el teléfono.
- **Pendiente**: una copia automática **fuera** del teléfono (MEJORAS RES-11): falta decidir el destino (la PC por Tailscale o una nube). Mientras tanto, «Descargar» en el panel o copiar la carpeta visible a una computadora.

## 6. Escenarios (los 18 del §13 de la solicitud)

Para cada uno: el riesgo, lo que hace el sistema, cómo está resuelto y la prueba que lo demuestra. «Real» = probado en
el teléfono-servidor (Android); «E2E» = navegadores reales contra un servidor de prueba; «servidor»/«respaldos»/
«comando» = pruebas automáticas de esas partes.

| # | Escenario | Riesgo | Comportamiento | Solución técnica | Prueba |
|---|---|---|---|---|---|
| 1 | Dos usuarios registran a la vez la misma placa | Uno pisa al otro | El segundo recibe lo que ya está: lo distinto se combina solo o se elige campo por campo | Versión por vehículo: base 0 contra uno existente = conflicto (409), combinación de tres vías | servidor `test_misma_placa_registrada_en_dos_telefonos`; E2E `sin-conexion` |
| 2 | Dos usuarios agregan fotos al mismo vehículo | Fotos perdidas o repetidas | Quedan todas, una sola vez cada una; tope de 15 | sha256 por vehículo (la misma foto no se guarda dos veces); avisos en tiempo real | servidor `test_la_misma_foto_no_se_guarda_dos_veces`; E2E `tiempo-real`, `sincronia` |
| 3 | Una subida se interrumpe a mitad | Foto cortada o perdida | El servidor rechaza la foto incompleta; el teléfono la conserva y reintenta (hasta 3 veces, como operación nueva) | `X-Sha256` + cola persistente + `X-Operacion` | servidor `test_foto_incompleta_se_rechaza`; E2E `sin-conexion` |
| 4 | El servidor se reinicia durante una transferencia | Cambio perdido o aplicado dos veces | El cambio queda «por subir» y se envía al volver; un reintento no repite nada | Errores 5xx/503 se reintentan; idempotencia por operación | E2E `sin-conexion` (503); real: el vigilante lo enciende en segundos |
| 5 | El servidor se reinicia mientras se genera un PDF | PDF con fotos faltantes sin saberlo | El PDF se genera en el teléfono; si una foto no carga sale un recuadro gris **y se avisa** para volver a generarlo | Espera hasta 15 s cada foto y cuenta las que no cargaron | revisión de código; generación del PDF en E2E `catalogo` |
| 6 | Una actualización falla a medias | Servidor roto o desfasado de la app | Vuelve sola a la versión anterior; esa versión no se reintenta; la app espera si el servidor quedó atrás | `actualizar` compila todo, reinicia y comprueba lectura del catálogo y contrato; contrato versionado | real: 4 actualizaciones (2 automáticas); E2E «servidor atrasado» |
| 7 | Se restaura un respaldo antiguo | Clave vieja, teléfonos con datos fantasma | Se conserva la clave vigente; los teléfonos recargan todo | «Generación» de los datos; `--con-clave` solo a pedido | comando (clave, generación); real (`prueba_real.sh`) |
| 8 | Un dispositivo pasa días sin internet | Cambios perdidos o que pisan a otros | Trabaja con su copia; al volver se envía todo; lo que chocó se elige; un «quitar» tardío no borra lo ajeno | Cola persistente, copia de lectura, versión por vehículo, quitar con versión | E2E `sin-conexion` (10 escenarios, dos teléfonos) |
| 9 | El servidor cambia de IP | El equipo pierde el acceso | La dirección fija sigue igual; el túnel se vuelve a registrar solo | Puerta de Cloudflare + registro con reintento cada 2 min + comprobación real | producción; Worker 24 pruebas |
| 10 | Se agota el almacenamiento | Copias o restauraciones a medias | No se reemplaza nada a medias; avisa; las copias fallidas no ocupan espacio | Copias que se leen de vuelta, importar con chequeo de espacio, retención, métricas del panel (<10 % libre) | comando (copia cortada); respaldos (métricas) |
| 11 | Una foto o un vehículo se elimina por error | Pérdida | Un vehículo quitado vuelve desde «Quitados» con sus fotos (30 días); cualquier cosa, desde un punto de restauración | Papelera + restauración por vehículo con orden | servidor `test_quitar_va_a_la_papelera_y_se_devuelve`; respaldos (orden y foto principal); real |
| 12 | Una aplicación antigua intenta conectarse | Datos mezclados o rechazados | Sin las cabeceras nuevas funciona como antes; una app nueva con un servidor viejo espera y lo dice | Contrato versionado en `/salud`; compatibilidad hacia atrás | servidor (sin cabecera = como antes); E2E «servidor atrasado» |
| 13 | La clave caduca o cambia mientras se trabaja | Cambios perdidos | Los cambios esperan en el teléfono («La clave del negocio no es correcta»); con la clave nueva se envían | 401/429 se reintentan cada 2 min, nunca se descartan | revisión de código; servidor (401 y freno) |
| 14 | Se repite una operación por un reintento automático | Duplicados | Se responde lo mismo sin repetirla | `X-Operacion` recordada 30 días | servidor `test_operacion_repetida_no_duplica`; real |
| 15 | Hay datos locales y centrales diferentes | Pisar lo bueno | Lo que no choca se combina solo; lo que choca se elige; tras una restauración se recarga todo | Combinación de tres vías + conflicto campo por campo + generación | E2E `sin-conexion`; app `repositorio.test.ts` |
| 16 | Se intenta fusionar una placa escrita de dos formas | Unir dos vehículos distintos o perder fotos | Nunca se une sola; se confirma; copia previa; lo que no cabe queda en «Quitados» | Revisión del catálogo + unión confirmada que sube la edición | servidor `test_revision_y_union…`; E2E `migracion` |
| 17 | Se pierde la conexión durante una migración | Pase a medias o duplicado | Se repite y continúa sin duplicar; el informe dice los problemas | Pase idempotente y reanudable | E2E `migracion` |
| 18 | El navegador y el APK tienen datos distintos | Dos verdades | Cada uno pasa lo suyo; el servidor es la verdad común | Almacenamientos separados reconocidos; pase por cada entorno | E2E `migracion` (dos «teléfonos») |

Escenarios adicionales que también se cubren: Cloudflare no responde (Tailscale y modo sin conexión), se filtra la clave
(`autopublicador clave-nueva`; la copia vieja ya no la revierte), migrar a un servidor más grande (`exportar` →
`importar --con-ajustes`), la base se daña (no se crean puntos con una base dañada; `/salud` lo detecta y el vigilante
reinicia), se desinstala Termux (copia visible en el almacenamiento compartido).

## 7. Criterios de aceptación (los 25 del §16 de la solicitud)

✔ cumplido y demostrado · ◐ cumplido en parte (se dice qué falta) · ✘ pendiente.

| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| 1 | La clave del negocio se introduce y gestiona desde el bloque de conexión del catálogo | ✔ | «Clave del negocio» + «Guardar y reconectar»; «Probar» solo dice conectado si leyó el catálogo; E2E `catalogo-servidor` |
| 2 | El perfil local del vendedor se conserva | ✔ | Conectar, desconectar o pasar datos no lo tocan; el de un vendedor nunca se envía. El del administrador se copia al servidor desde la v0.46 (datos del negocio), sin cambiar el de su teléfono |
| 3 | Navegador, APK y servidor se identifican como almacenamientos distintos | ✔ | §1; la app dice «Solo en este teléfono» y el pase es por entorno |
| 4 | Los datos locales pueden migrarse sin perder información | ✔ | Pase que nunca borra ni pisa y no resucita lo quitado; E2E `migracion` |
| 5 | Las fotos llegan completas y quedan almacenadas | ✔ | sha256 de cada foto, reintento si llega cortada, copia de lectura, puntos y copia visible; real |
| 6 | Repetir una migración no genera duplicados | ✔ | E2E `migracion` (segundo pase sin nada nuevo) |
| 7 | Una placa ya registrada se reconoce y recibe fotos en el mismo vehículo | ✔ | Pase «completar»; fotos solo de vehículos que existen; servidor y E2E |
| 8 | Las coincidencias ambiguas no se fusionan ni eliminan solas | ✔ | Revisión del catálogo; unir pide confirmación y guarda copia; nada se une solo |
| 9 | Cada vendedor prepara su selección de fotos sin borrar el repertorio compartido | ✔ | El ojo de cada foto la deja fuera o dentro de MI PDF (se guarda en ese teléfono; las fotos nuevas entran solas) y quitar para todos pide confirmación; E2E `catalogo-casos` |
| 10 | Los dispositivos autorizados consultan la misma información central | ✔ | Servidor del negocio + tiempo real + contrato único; E2E `tiempo-real`, `sincronia` |
| 11 | La app trabaja localmente durante una interrupción | ✔ | Copia de lectura + app guardada en el teléfono; E2E `sin-conexion` |
| 12 | Los cambios pendientes se sincronizan al volver la conexión | ✔ | Cola persistente e idempotente; conflictos campo por campo; E2E `sin-conexion` |
| 13 | Reiniciar o trasladar el servidor no pierde datos | ✔ | Vigilante, resucitador, importación que comprueba cada paso, `exportar`/`importar`; real 32/32 |
| 14 | Las credenciales se renuevan de manera controlada | ✔ | `autopublicador clave-nueva`; los cambios esperan en el teléfono con la clave vieja (nada se pierde); restaurar no revierte la clave; clave tapada en registros |
| 15 | Los bloqueos no perjudican a dispositivos legítimos que reintentan una clave antigua | ✔ | Solo cuentan claves **distintas**; con la clave correcta se entra aunque la IP esté frenada; la app reintenta cada 2 min; servidor `Proteccion` |
| 16 | Los respaldos se restauran y verifican, con datos y fotos | ✔ | Puntos verificados, ensayo semanal real, restaurar todo y por vehículo; respaldos 15 y real |
| 17 | Historial acumulativo sin duplicados por consultas repetidas, con procedencia y cambios | ✔ | Historial de cambios por vehículo con dispositivo de origen; historial de placas del equipo en el servidor (una fila por placa con primera y última fecha, veces, vehículo y procedencia; una consulta sin respuesta no borra lo sabido); prueba del servidor y real en el teléfono |
| 18 | Desde la app se ven los puntos, su tamaño, contenido y verificación | ✔ | Panel: puntos, métricas reales, «Verificar», ensayo; `autopublicador puntos` |
| 19 | Restauración completa y selectiva de vehículos y fotos | ✔ | Restaurar todo; un vehículo (con su orden y foto principal); «Quitados» 30 días |
| 20 | La rotación conserva diarios, semanales y mensuales sin borrar la última copia válida | ✔ | 7 días / 4 semanas / 6 meses; podar verifica el punto más reciente antes de borrar; respaldos `Retencion` |
| 21 | Existe una copia independiente del servidor o se documenta por qué no | ◐ | Copia visible en el almacenamiento compartido (sobrevive a desinstalar Termux) y descarga desde el panel. Por decisión del dueño (2026-12-02) todo queda en el teléfono por ahora; la copia automática fuera se hará cuando elija el destino (§5) |
| 22 | Los registros permiten investigar operaciones y errores | ✔ | Historial de cambios con origen; errores inesperados con traza en el registro; auditoría del panel; registros rotados y sin la clave |
| 23 | Todas las apps tienen identidad coherente con los PDF | ✔ | Marino y amarillo, Barlow, cabecera con logo; pase de pulido unslop (íconos de un solo juego, sin emoji en la interfaz); E2E `apariencia` (contrastes) |
| 24 | Las pruebas existentes siguen funcionando y la cobertura nueva está documentada | ✔ | §3 (cifras) y §8; `npm run verificar` las corre todas |
| 25 | No se eliminaron funciones ni datos necesarios | ✔ | Nada se quitó; quitar un vehículo ahora es reversible |

## 8. Cómo comprobarlo

```bash
npm run verificar                    # rápida (2–4 min, 6 pasos): criterio, tipos, app + contrato, servidor (SRI, panel, respaldos), comando
npm run verificar -- --completa      # 37 pasos: además compila, las 29 de punta a punta con navegadores reales y el monitor (~40 min)
```

El gancho de `git push` corre la rápida y no deja subir si algo falla; GitHub corre las de la app y las del servidor antes
de publicar.

En el teléfono-servidor (de verdad, sin tocar producción):

```bash
bash ~/autopublicador/codigo/servidor-local/prueba_real.sh      # 32 comprobaciones de punta a punta en Android
bash ~/autopublicador/codigo/servidor-local/pruebas_comando.sh  # restaurar, importar y actualizar con datos de prueba (21)
```

Si Tailscale del teléfono está caído y la PC está en la misma Wi-Fi: `ssh autopublicador-casa` (SSH de rescate).

### Medir el PDF con el catálogo real (lo que hay que hacer antes de decir que el PDF «es rápido»)

Las pruebas con datos inventados y en `npm run dev` NO sirven para esto (en la v0.28 el PDF rápido funcionaba en desarrollo
y fallaba siempre publicado; sin fotos reales no se ven ni el límite del túnel ni el costo de las fotos). Procedimiento
usado el 2026-12-05:

1. `npm run build && npx vite preview --port 4173` (la app COMPILADA) o directamente la página publicada.
2. En Chrome, la conexión al servidor real por la puerta pública. La clave no se escribe en ningún comando ni mensaje:
   `scp autopublicador:autopublicador/datos/clave.txt` a una carpeta temporal, un `<input type=file>` en la página la lee
   y guarda `ap.servidor` = `{url: <puerta>, clave}`, y el archivo temporal se borra enseguida.
3. Borrar `ap.pdf` (IndexedDB), el trabajador sin conexión y sus cachés; recargar sin caché; «Todos».
4. Registrar cada 3–5 s desde la misma página (un `setInterval`, para que no se corte si la página está ocupada): hojas
   listas, fotos cargadas y rotas. Repetir con CPU 4× lenta (Chrome DevTools) como aproximación a un celular, y grabar una
   traza de rendimiento para saber QUÉ ocupa el hilo principal antes de cambiar nada.
5. Calidad: comparar cada foto del PDF con la foto ORIGINAL reescalada con calidad alta (error medio por píxel) y mirar
   los bordes con zoom; no basta con «se ve bien».
6. Al terminar: quitar `ap.servidor` del navegador de pruebas, borrar las bases de prueba y cerrar `vite` (en Windows queda
   un `node` escuchando en 4173/5173).

Resultado de referencia (v0.30.0, catálogo real, PC): 52 hojas listas en 18 s, 0 fotos rotas, compartir en 0,47 s; con
CPU 4× lenta ~70 s.

Y para el día a día: `autopublicador revisar` · `autopublicador puntos` · `autopublicador restaurar` (sin argumentos
muestra los puntos y cómo usarlo) · `autopublicador copia-visible`.

---

## 9. Comparación con OpenSRE (2026-12-10)

Estudio pedido por el dueño: qué vale la pena aprender de [OpenSRE](https://github.com/Tracer-Cloud/opensre) (agente de
diagnóstico de servidores, Apache 2.0, commit `736ee9f`). Se leyó su código por las partes que tocan lo nuestro
(observabilidad, errores, tareas, sincronización de archivos, diagnóstico, pruebas, GitHub, Ollama, telemetría, licencia),
**no sus 4 568 archivos**. Está clonado fuera de este repositorio y no se instaló ni se ejecutó nada suyo.
**Estado: los cambios 1 y 2 (§9.4), aprobados por el dueño el 2026-12-10, están en producción desde la v0.38 (2026-12-11): ver §9.6 y §9.7.
Lo demás sigue siendo propuesta.** Los apartados 9 y 10 se escribieron antes de esa publicación: donde dicen «sin publicar», se refieren a ese día.

**Conclusión:** no conviene traer código ni dependencias suyas. Lo valioso son cuatro hábitos (pruebas que no se pueden saltar
en silencio, tareas que no mueren calladas, un diagnóstico que mira todo, un informe comparable), que con nuestro código se
resuelven en pocas líneas. Aplicarlos como lista de control ya encontró dos fallos nuestros.

### 9.1 Lo que se encontró en AutoPublicador (comprobado)

| Hallazgo | Comprobación |
|---|---|
| **GitHub publica sin probar las fotos.** `requisitos.txt` no trae Pillow, numpy ni ONNX Runtime y esas pruebas se saltan solas: la publicación sale en verde | Registro real de la v0.37: `Ran 148 tests… OK (skipped=17)`. Con la v0.38, en las mismas condiciones: **40 de 171 saltadas** (máscaras, caché, «nadie se calla», automatización). En la PC sí corren (gancho de `git push`), pero GitHub es lo que autoriza la actualización del teléfono. Además usa Python 3.12 y el teléfono 3.14 |
| **La tarea de las fotos puede morir en silencio** (solo v0.38, sin publicar). La limpieza y la comprobación del arranque quedaron FUERA del bucle protegido de `procesar_fotos` | Reproducido provocando el error a mano (un `.parcial` que desaparece mientras se revisa): la tarea termina, `/salud` responde «ok», `/catalogo/automatizacion` dice activa y sin pausa, y no sale nada en el registro |
| **`autopublicador revisar` no mira las fotos** ni si sus tareas siguen vivas | Lectura del comando: revisa servidor, panel, SSH, túnel, Tailscale, batería y respaldos |
| **No se sabe cuánto tarda cada etapa.** Se guarda el total por foto, los aciertos de la caché y el motivo de «Revisar», pero nadie los junta | Para la tabla de abajo hubo que escribir un programa aparte |
| **La carpeta compartida no reconoce una foto recomprimida** (p. ej. llegada por WhatsApp): compara solo byte a byte | `recibir_archivo` llama a `repetida(…, None, False)`, sin huella visual. La app sí la usa al pasar datos |

**Dónde se va el tiempo (medido en el S7, instalación de prueba, una foto de cada tipo):**

| Operación | Foto con persona borrada (97 s) | Foto sin personas (9,4 s) |
|---|---|---|
| LaMa (rellenar) | 38,1 s · 39 % | — |
| SAM (separar) | 21,9 s · 23 % | — |
| D-FINE (personas) | 16,6 s · 17 % (10 pasadas) | **6,8 s · 73 %** (4 pasadas) |
| YOLOX | 5,3 s · 5 % (9 pasadas) | 1,4 s · 15 % (3 pasadas) |
| Abrir modelos | 7,1 s · 7 % | — (ya abiertos) |

En los 5 vehículos de la primera etapa (48 fotos), las 6 fotos con relleno se llevaron el **61 %** del tiempo. Recargar modelos
**no** es el problema: cuesta ~7 % y evita que Android cierre el servidor. Nada se cargó sin usarse en las fotos medidas.

### 9.2 Comparación por tema

| Tema | OpenSRE | AutoPublicador | Decisión |
|---|---|---|---|
| Pruebas que no corren | Falla si una carpeta de pruebas queda fuera de GitHub o si se recogen cero | Lista escrita a mano en dos sitios; los saltos no se notan | **Superior el suyo → adaptar la idea** |
| Errores tragados | Cada error atrapado se informa con su gravedad | Casi todo se anota; la excepción es el hallazgo 2 | Nuestro, corrigiendo ese punto |
| Diagnóstico | `doctor`: 7 comprobaciones, solo informa | `revisar`: muchas más y **arregla** lo que puede | **Superior el nuestro**; le faltan las fotos |
| Trazas y evidencia | Duración por operación e informe con p50/p90, versión y configuración | Motivos, aciertos y total por foto, sin informe | **Superior el suyo → adaptar la idea** |
| Cola y recuperación | Reservas con vencimiento para varios procesos | Un proceso, estado en la base, reintentos con límite, pausa por calor/memoria/espacio | Nuestro: lo suyo sería complejidad sin beneficio |
| Edad del pendiente más antiguo | Sí | No | Adaptar (un dato en `revisar`) |
| Publicación | Publica exactamente el commit probado y después instala lo publicado para comprobarlo | El mismo flujo prueba y publica; el teléfono comprueba al actualizar y vuelve solo a la anterior | Nuestro; la comprobación posterior, más adelante |
| Archivos entre equipos | Nube; en conflicto gana el último; nunca borra; ensayo previo | Conflicto campo por campo, SHA-256, idempotente, sin conexión | **Superior el nuestro**; sirve su ensayo previo |
| Agrupar vehículos | No tiene nada para imágenes: compara palabras | Placa en el nombre de la carpeta + huella visual | Nuestro |
| Arquitectura | Capas comprobadas en cada cambio, con excepciones anotadas | 8 módulos sin ciclos conocidos y analizador de duplicados | Nuestro: no hace falta otra herramienta |
| Modelos locales (Ollama) | Para conversar e interpretar texto | Modelos de visión propios, sin Ollama | No aplica: no mejora fotos y en el S7 no cabe junto a SAM/LaMa |

### 9.3 Las tres categorías

**Aprovechar ahora** (beneficio comprobado, riesgo bajo, sin dependencias nuevas en el teléfono): pruebas de fotos en GitHub;
tarea que no muere callada; fotos en `revisar`; un solo informe de tiempos y calidad.

**Adaptar posteriormente** (falta comprobar algo antes):
- Huella visual en la carpeta compartida. El umbral actual (4 de 64) está medido con fotos del mismo equipo; falta medirlo con fotos reales de WhatsApp. En el catálogo de hoy hay 0 fotos iguales o parecidas entre vehículos distintos.
- Ensayo previo de la carpeta compartida («entrarían 12, 3 repetidas, 1 sin placa») antes de recibir. Es parte de la carpeta inteligente, que va después de las marcas de agua.
- Comprobar lo ya publicado desde GitHub (`version.txt` y `app.zip` del commit correcto). Hoy coinciden sitio, `main` y teléfono; nunca ha fallado.
- Menos pasadas de D-FINE en fotos sin personas (no viene de OpenSRE, sale de la medición): es el 73 % de una foto normal, pero esas pasadas son las que encuentran a las personas difíciles. Solo si las 317 fotos dan las mismas decisiones.

**Descartar:** el agente y sus modelos de lenguaje, Ollama en el S7, LiteLLM, OpenTelemetry, Sentry, APScheduler, Kubernetes,
nube, reservas entre varios procesos, «gana el último», puntuaciones de correlación, telemetría y abrir incidencias solas (el
repositorio es público: expondría fallos del negocio).

### 9.4 Plan por prioridad

| # | Cambio | Archivos | Beneficio | Riesgo | Pruebas |
|---|---|---|---|---|---|
| 1 | Instalar en GitHub Pillow 13.0.0, numpy 2.5.5 y ONNX Runtime 1.32.0 (las del teléfono) con Python 3.14, descubrir las pruebas por su nombre y **fallar si se salta alguna de fotos** (`PRU-10`) | `.github/workflows/desplegar.yml`, `pruebas/verificar.mjs` | Nada de fotos llega al teléfono sin probarse | Bajo: publicar tarda algo más; falta ver que esas versiones se instalen en GitHub | Rama aparte sin publicar: 0 saltadas de fotos; romper una prueba a propósito y ver que no publica |
| 2 | Meter el arranque en el bucle protegido, avisar si una tarea termina sin que se le pidiera y volver a encenderla (`OBS-07`) | `servidor.py`, `pruebas_servidor.py` | La cola no se detiene sin que nadie lo sepa | Bajo | El caso reproducido arriba, para las 4 tareas; apagar no debe dar falsa alarma |
| 3 | En `revisar`: pendientes, edad de la más antigua, errores, pausa y tareas vivas (`OBS-08`) | `servidor.py` (`ver_automatizacion`), `android/autopublicador` | Un solo comando dice si las fotos avanzan | Bajo: solo lectura | Unitaria + réplica en el S7 con cola parada, en pausa y vacía |
| 4 | Guardar el tiempo por etapa y un informe único: p50/p90, caché, motivos de «Revisar» y comparación entre dos versiones o equipos, con commit y modelos (`OBS-09`) | `procesado.py`, `cache_fotos.py`, `autopublicador`; **reemplaza** los programas sueltos de la validación | Comparar versiones y PC↔S7 sin escribir un programa cada vez | Medio-bajo: no debe cambiar la firma (se rehacerían todas las fotos) | 317 fotos: 0 diferencias; suma de etapas ≈ total; informe de la PC contra el del S7 |

**1 y 2 deberían entrar antes de publicar la v0.38** («todas las pruebas propias superadas» no se cumple en GitHub hoy).
3 y 4 pueden ir después. Para deshacer cualquiera basta con revertir su commit: ninguno cambia datos ni contrato.

### 9.5 Licencia y privacidad

- **Apache 2.0** permite usar, modificar y vender. Si se copiara código habría que conservar la licencia y sus avisos, e indicar los archivos cambiados; no da derecho a usar su marca. No trae archivo `NOTICE`. Como solo se toman ideas y nada se copia, no hay obligaciones; si algún día se copia algo, se anota aquí con su origen.
- **Su telemetría viene encendida**: manda eventos a `app.opensre.com` (con un identificador de la instalación) y errores a Sentry. Se apaga con `OPENSRE_NO_TELEMETRY=1` o `DO_NOT_TRACK=1`. Es otra razón para no instalarlo junto a datos del negocio. El clon solo se leyó: no envió nada.

### 9.6 ¿Fallaba GitHub o fallábamos nosotros? (2026-12-10)

Se revisaron las **108 ejecuciones** del flujo (2026-11-23 → 2026-12-07 05:56 UTC), con sus trabajos, pasos y registros, y el historial
oficial de [githubstatus.com](https://www.githubstatus.com/history).

| Incidente oficial (UTC) | Qué afectó | ¿Coincide con alguna ejecución nuestra? |
|---|---|---|
| 25-nov 15:55–16:52 · 29-nov 03:22–03:48 | Actions | No (la más cercana, 2 h antes del día 29) |
| 2-dic 16:26–20:51 | Webhooks y Actions: algunos avisos de push no se procesaron | No; tampoco hubo commits de `main` en esa ventana |
| 4-dic 01:00–02:30 (real 00:25–01:37) | Actions: 11,85 % de ejecuciones demoradas | No |
| 7-dic 19:29–20:09 | Actions y Pages | No: nuestra última ejecución fue 13,5 h antes |

1. **Infraestructura de GitHub:** ningún fallo nuestro se explica por ella. Las 108 salieron bien al primer intento, esperaron máquina 3 s de mediana (máximo 6 s) y duraron 42 s de mediana (máximo 91 s).
2. **Nuestra configuración:** aquí sí había problemas, escondidos tras el verde. Las pruebas de fotos se saltaban (1 desde la v0.29, 17 en la v0.37; habrían sido 40 en la v0.38) y Python era 3.12 en vez de 3.14. Además, el paso «Wikipedia real» **falló en las 108** (casi siempre 5 de 8) sin que se notara, porque está permitido que falle. Las mismas 8 pasan desde la PC, así que no es el código; lo probable es que Wikipedia limite a las máquinas de GitHub, pero no está comprobado. Sigue sin bloquear (lo decide el dueño), pero desde el 2026-12-10 la ejecución muestra un aviso cuando falla; falta verlo en GitHub.
3. **Código de AutoPublicador:** la tarea que moría callada, solo en la v0.38 sin publicar.

### 9.7 Cambios 1 y 2: qué se hizo

| Pedido | Cómo quedó | Dónde |
|---|---|---|
| Ninguna prueba importante saltada en silencio | Un solo programa descubre todas las pruebas y sale con error si falta una dependencia, si no es la versión declarada, si un archivo no aporta pruebas o si se salta una obligatoria. Lo usan igual GitHub y `npm run verificar` | `servidor-local/pruebas.py` |
| Mismas versiones que el teléfono | Pillow 13.0.0, numpy 2.5.5, ONNX Runtime 1.32.0 y Python 3.14. Comprobado que existen para las máquinas de GitHub | `requisitos-fotos.txt`, `desplegar.yml` |
| Mismos modelos | Una prueba compara las sumas que baja el comando del teléfono con las que exige el servidor | `pruebas_servidor.py` (`MismosModelos`) |
| Una rama de prueba nunca publica | El trabajo que publica solo corre en `main`, y probar otra rama no cancela una publicación | `desplegar.yml` |
| Ninguna tarea muere callada | Las cuatro tareas bajo un vigilante único: causa, aviso, reintento con espera y una sola ejecución a la vez | `servidor-local/tareas.py` |
| Estado verdadero | `/salud` separa «el servidor responde» de cómo van las fotos; la app, el panel y `autopublicador estado`/`revisar` muestran lo mismo | `servidor.py` (`procesamiento`), `repositorio.ts` (`fotosDetenidas`) |

**Comprobado:** en un entorno sin las librerías de fotos (como GitHub hasta hoy), `pruebas.py` sale con error 1 y nombra cada librería y
cada prueba que falta; antes, lo mismo daba «OK».
**Límites:** el flujo nuevo no ha corrido en GitHub porque nada se ha subido (y tenía un error de sintaxis que lo habría impedido: RC-12). Las pruebas con fotos reales del negocio no pueden ir a un
repositorio público: se corren en la PC y en el S7.

## 10. Borrado de personas: comparación de versiones en los casos difíciles (2026-12-10)

Pedido del dueño: no dar por hecho que lo último es lo mejor, comparar con las versiones anteriores y no integrar nada que no demuestre
mejora sin daños. **El código del repositorio no cambió.** Cada versión corrió aislada, en la PC, un proceso por foto: pico 1,3 GB, memoria libre
mínima 1,5 GB. Los casos van numerados; la clave y las imágenes están fuera del repositorio (`AutoPublicador-evidencia/experimentos`).

**Estable:** v0.37 (producción). **Experimental:** v5F, v6b, la actual (v0.38, sin publicar) y las variantes de abajo.

### 10.1 Qué cambió de una versión a otra

| Versión | Qué añadió | Qué hacía bien | Qué hacía mal |
|---|---|---|---|
| v0.37 | Una pasada: YOLOX, segunda mirada, SAM y LaMa | Pocas decisiones, todas sobre personas grandes | No ve a las personas pequeñas; tocó el vehículo en C6 y borró una antena en C11 |
| v5F | D-FINE para encontrar personas, dos márgenes, veto delante de un vehículo | Encuentra más y no toca la silueta del vehículo | Borrados a medias (C9: quedaron piernas y una bolsa) |
| v6b | Hasta tres pasadas, con deshacer si el «hallazgo» es un rastro | Encuentra a las que tapaba otra | Los mismos borrados a medias |
| actual | Todo o nada, motivo por persona, margen mínimo de una celda de SAM | C9 queda intacta y marcada; C4 borra a las tres personas | Es la que más avisa, pero sus rellenos malos son los mismos |

### 10.2 Resultado en 20 fotos difíciles de seis vehículos

«Limpia» y «con defecto» se decidieron **mirando cada foto ampliada**, no con un número.

| Versión | Personas borradas | Avisadas en «Revisar» | Fotos editadas | Limpias | Con defecto |
|---|---|---|---|---|---|
| v0.37 | 13 | 1 | 8 | 4 | 4 |
| v5F | 15 | 8 | 12 | 6 | 6 |
| v6b | 16 | 11 | 13 | 6 | 7 |
| actual | 18 | 23 | 13 | 6 | 7 |

**Ninguna versión cumple la regla del dueño** (si no queda limpio, se conserva la original): en estos casos, elegidos por difíciles, cerca de la mitad
de las fotos editadas tiene un defecto visible. «Avisadas» cuenta también falsas alarmas. No es la tasa del catálogo.

Defectos de la versión actual:

| Caso | Defecto | Causa comprobada |
|---|---|---|
| C2 | Parche cuadriculado; queda otra persona | LaMa no reconstruye cables y rejas en un hueco pequeño; a la otra la frena el veto por un vehículo visto de cerca |
| C11 | **Desaparece un auto estacionado detrás** (también en v5F y v6b) | Nadie lo detectó con certeza, así que ni se protegió ni se echó en falta. Es FOT-25 |
| C13 | Queda la gorra | La gorra está fuera de la silueta de SAM |
| C7 | Queda un resto rojo de la ropa | Igual que C13 |
| C5 | Parte baja de la puerta oscurecida | Relleno |
| C8, C1 | Parche borroso | Relleno; en C1 la mejora es dudosa |

### 10.3 Variantes probadas (una corrección cada una)

| Variante | Qué cambia | Resultado | Decisión |
|---|---|---|---|
| `borde` | Margen mínimo de una celda de SAM también junto a vehículos | Quita la gorra de C13, pero deja una mancha oscura en su lugar; C14 empeora | No |
| `region` | LaMa ve al menos 384 px | Más nítido, no más fiel: con 40 huecos de verdad conocida el error pasa de 18,2 a 18,8 | No |
| `silueta` | Junto a un vehículo decide la silueta y no la caja | Sola no borra a nadie más y pierde un borrado en C20: la comprobación cree perdido un vehículo intacto | No |
| `silueta2` | Lo anterior, sin dar por perdido un objeto cuya silueta se restauró byte a byte | En 28 fotos (incluidas las 12 del catálogo donde podía cambiar algo) cambian 2: C16 borra a una persona más; en C20 borra a una y deja de borrar a otra. Quedan manchas leves en la columna | Sustituida por `silueta3` |
| `silueta3` | `silueta`, comparando en la validación con el vehículo confirmado (RC-01, §11) | 28 fotos: cambian 3 (C16, C20 y C21) y en las 3 se borra a la persona que quedaba. En C20 se deja de borrar a otra | **Candidata principal**, sin integrar: las 11 que faltaban salieron idénticas (§10.6) |
| `mismo` | El vehículo protegido, visto cortado de cerca, no cuenta como otro vehículo | Borra a más personas, pero **elimina la antena del vehículo en C11** y deja una mano y tela en C6 | **Descartada** |

Lo que enseñó `mismo`: el veto que parecía un error estaba evitando daños. Más personas borradas no es una mejora.

### 10.4 Lo que la comprobación automática no ve

- **Piezas finas** (antenas): SAM no las incluye en la silueta. La medida «píxeles cambiados dentro del vehículo» dio 0 en C11 con la antena ya borrada,
  porque usa la misma silueta que la protección. Ese número solo no demuestra que no hubo daño.
- **Vehículos que ningún detector confirmó** antes de borrar.
- **Calidad del relleno.** Solo se comprueba que no siga la persona ni falte un objeto. La señal «falta de detalle» rechazó 5 rellenos malos, pero también 3 buenos.
- **Restos fuera de la silueta** (gorra, mano, ropa).

### 10.5 Pasadas sucesivas

Revisado en los registros de las 20 fotos: ninguna pasó de la segunda pasada, ninguna persona rechazada se volvió a intentar y ningún resto de un
borrado se tomó por persona nueva. Lo que falta es lo contrario: la gorra de C13 queda y ninguna pasada la reconoce como resto.

### 10.6 Qué sigue, en orden

0. FOT-31 (RC-01 y RC-02): **no hace falta repetir las 317.** El cambio solo actúa en dos sitios: la persona `juntoVehiculo` y la validación tras un
   borrado. Según el registro de las 317, eso ocurre en 35 fotos. Las 24 primeras incluyen las 12 con `juntoVehiculo`; las 11 restantes se corrieron el
   2026-12-10 con las dos versiones, una vez con la caché del banco y otra desde cero: **0 píxeles distintos y las mismas decisiones en las 11**, miradas
   una por una. Ninguna queda peor. Falta que el dueño decida sobre C20 (borra a una persona y deja a otra) antes de integrar.
   Defecto visto en las dos versiones: en C22 hay dos personas juntas, se borra una y queda la pierna de la otra. Cae fuera del encuadre, así que no
   sale en la foto final, pero el registro la cuenta como bien borrada: es el tipo de resto que debe atrapar FOT-29.
1. FOT-25: proteger también los vehículos que vio una sola mirada. Se aplica la regla ya dada («tampoco elimines vehículos»); medir cuántos borrados buenos cuesta.
2. FOT-29: si lo borrado toca una pieza fina pegada al vehículo, o queda un resto junto a la silueta, conservar la original y marcarla.
3. FOT-30: control de calidad del relleno, solo si separa los buenos de los malos en estos casos.
4. Solo después: las 317 fotos por tandas, 10 vehículos y S7. No iniciados.

## 11. Historial de causas raíz

Se consulta **antes** de implementar y se amplía en el mismo commit que resuelve o descarta algo. El método está en CONTEXTO §9.
Estados: **aplicada** (en el código), **probada** (solo en copia aislada), **abierta**.

### 11.1 Caso de referencia: el borrado era correcto y la validación lo revertía (RC-01)

| | |
|---|---|
| **Se observaba** | En C16 y C20, una persona de pie junto al vehículo seguía en la foto |
| **Se esperaba** | Detectarla, borrarla, comprobar que el vehículo sigue ahí y aceptar el resultado |
| **Ocurría** | Dos bloqueos seguidos. **1)** En la v0.38, la persona se detecta, pero no se intenta borrar porque su centro cae en la caja del vehículo (`juntoVehiculo`). **2)** Al quitar ese bloqueo en una copia, se borró bien y la validación **deshizo el borrado** con una falsa alarma, `objetoPerdido` |
| **Etapa del error** | La validación posterior (`validar_borrado`). El primer bloqueo es de la confirmación (`_pasada`) |
| **Funcionaba bien** | Detección, silueta (calidad 0,92), protección del vehículo (0 píxeles cambiados en su silueta) y borrado |
| **Fallaba** | La comparación de «¿sigue el vehículo?». Usaba la caja que vio la mirada de cerca, no el vehículo confirmado |
| **Evidencia** | Antes de borrar, de cerca se veían dos cajas del mismo auto: «auto» y «tren». Después, solo «tren», más grande. El parecido entre «auto» y «tren» dio **0,471 (C16) y 0,467 (C20)**, con un mínimo de 0,5. Frente al vehículo confirmado, esa misma caja da **0,571 y 0,621**. La imagen editada, antes de revertirse, mostraba el vehículo intacto |
| **Corrección** | Una línea: buscar el **vehículo confirmado** en la foto editada, no la caja anterior. Sin umbrales ni mecanismos nuevos (`silueta3`) |
| **Comprobación** | 28 fotos: 25 idénticas; en C16, C20 y C21 se borra a la persona que quedaba. Con las cajas medidas: mismo auto con otra etiqueta → se acepta; auto desaparecido, otro objeto en otro sitio o solo un trozo → se sigue rechazando. 119 pruebas del servidor, bien |
| **Estado** | **Probada, no aplicada** |
| **Efectos a vigilar** | En C20, la otra persona, que la v0.38 borraba, pasa a «Revisar». Quedan manchas leves en la columna de C16 y C20 |
| **Falta** | Las 317 fotos por tandas, una prueba permanente con estas cajas y el visto bueno del dueño |

**Lo que enseña.** Parecía falta de detección, y la detección acertaba. La primera solución (`silueta2`) **añadía** una excepción para no mirar los objetos
restaurados; al buscar el número exacto se vio que la comparación usaba la caja equivocada. Corregirla cuesta una línea, funciona en una foto más y no apaga
ninguna comprobación. **Preguntar siempre qué etapa dio la primera salida incorrecta y qué valor exacto la produjo.**

### 11.2 Registro

| ID | Problema | Causa raíz | Causas descartadas | Versiones | Solución y prueba | Estado | No repetir |
|---|---|---|---|---|---|---|---|
| RC-01 | Persona bien borrada que reaparece | La validación compara con la caja equivocada (§11.1) | Detección, silueta y relleno | La comparación viene de la v0.37 | `silueta3`: en las 35 fotos donde actúa, 3 cambian y mejoran (C20 con reparo) | Probada, sin integrar | Añadir excepciones a la validación sin ver qué compara |
| RC-02 | Persona junto a un vehículo que no se intenta borrar | Decide la **caja** del vehículo, que incluye el espacio a su alrededor; nació en la v5F, en silencio, y la v0.38 solo le puso nombre | Detección | v5F a v0.38 | Decidir con la silueta; va junto con RC-01 | Probada | Descartar sin anotar el motivo |
| RC-03 | Persona vetada porque el mismo vehículo, visto cortado de cerca, cuenta como otro | Cierta, pero el veto también **protege** piezas que la silueta no incluye | | v5F a v0.38 | `mismo`: borra a más, pero elimina una antena (C11) y deja restos (C6) | **Descartada** | Quitar este veto sin proteger antes las piezas finas |
| RC-04 | Desaparece un auto estacionado detrás de una persona (C11) | Una sola mirada lo ve, así que ni se protege ni se echa en falta | Relleno | v5F a v0.38 | FOT-25 | Abierta | Dar por bueno «0 píxeles cambiados»: se mide con la misma silueta que protege |
| RC-05 | Rellenos borrosos o cuadriculados (C2, C8) | LaMa no reconstruye rejas y cables en huecos pequeños; nada mide la calidad | Falta de contexto: 384 px da más nitidez, no más fidelidad (error 18,2 → 18,8) | Todas | FOT-30 | Abierta | Elegir por nitidez sin comparar con una foto real conocida |
| RC-06 | Motos borradas como personas | Se detectaba y borraba sin confirmar | Usar la clase ganadora de YOLOX: no separa | 0.36 | Segunda mirada de cerca; casos reales y COCO | Aplicada 0.37 | Umbrales ajustados a nuestras fotos |
| RC-07 | Un modelo dañado frenaba todas las fotos | La cola esperaba por todas, no por la que lo necesita | | Rama 0.38 | Espera solo la afectada; fallos reales en el S7 | Aplicada 0.38, publicada | |
| RC-08 | Foto cortada que pasaba por buena con el disco lleno | Pillow escribía directo al archivo y la suma se calculaba sobre lo ya cortado | Fallo del disco | 0.37 | Componer en memoria y guardar entera o nada; medido en el S7 | Aplicada 0.38, publicada | Calcular la suma desde el archivo recién escrito |
| RC-09 | GitHub en verde sin correr las pruebas de fotos | Se saltaban en silencio (17 en la v0.37; habrían sido 40 de 171 en la v0.38) por faltar una dependencia | Fallo de GitHub (§9.6) | Hasta 0.37 | Falla si falta una dependencia o se salta una obligatoria | Aplicada 0.38, publicada | Leer «verde» sin mirar las omitidas |
| RC-10 | La caché se intentaba borrar entera si su base no se podía abrir | `CacheFotos` atrapaba `sqlite3.DatabaseError`, la familia de **todos** los errores de SQLite: ocupada, solo lectura, sin espacio o sin permiso contaban como «dañada». Windows impedía el borrado; Android y Linux no lo impiden | Base dañada: estaba íntegra | Rama 0.38 (la 0.37 no tiene caché) | Decide el código del error (`SQLITE_CORRUPT`, `SQLITE_NOTADB`). 5 pruebas con bloqueo real; 4 fallan con el código anterior | Aplicada 0.38, publicada; falta el S7 | Atrapar la familia entera de errores y actuar como si fuera uno solo |
| RC-11 | Fotos finales de la caché que nadie controla | Al empezar otra base se borraban sus filas y no los JPEG: no contaban en el límite de 600 MB ni se iban al quitar la foto del catálogo | | Rama 0.38 | Al abrir la base se quitan las que no tienen fila; la foto del vehículo no se toca. Con prueba | Aplicada 0.38, publicada; falta el S7 | Borrar el índice sin lo que el índice controla |
| RC-12 | El flujo de GitHub de la 0.38 no era YAML válido: GitHub lo habría rechazado entero, sin probar ni publicar | `--only-binary=:all: -r` sin comillas: «: » abre otra clave. Entró con el arreglo de RC-09 y no se notó porque nada se ha subido | | Rama 0.38 (el de producción es válido, comprobado) | Comillas, lectura con un analizador de YAML y una prueba en `contrato.test.ts` que falla si vuelve | Aplicada 0.38, publicada; falta correrlo en GitHub | Dar por bueno un flujo que ningún programa ha leído |
| RC-13 | Al subir varias fotos, una sale dos veces por 60-150 ms, las demás se corren y un toque cae en otra | El aviso del servidor llega antes de que la cola del teléfono sepa que esa foto ya se guardó | Prueba mal escrita: 2 de 5 corridas fallaban con la app de verdad | Todas, también la 0.37 | La foto de la cola con el mismo contenido (SHA-256) que una ya guardada no se suma. 3 unitarias y `fotos-subiendo.cjs` | Aplicada 0.38, publicada | Juntar dos listas sin preguntar si hablan de lo mismo |
| RC-14 | «Quitar» y «Hacer principal» sobre una foto que se está subiendo no hacían nada | El toque llevaba el identificador de la cola y al guardarse la foto pasa a tener el del servidor | | Todas | El cambio en cola se traduce al identificador real. `fotos-subiendo.cjs`: 8 de 8 comprobaciones fallaban antes | Aplicada 0.38, publicada | Guardar un identificador que va a cambiar |
| RC-15 | Al reabrir la app se vuelven a bajar las fotos, y otra vez al preparar el PDF (§13) | La app no guardaba sus fotos: dependía de la caché de Android, que en la app instalada puede ser de 20 MB. El catálogo pesa 43 | La 0.38, la caché SQLite y el procesado automático: la 0.37 mide lo mismo. Tiempo de render: 0,5 s | Siempre; se volvió grave con la **v0.31.0** (encuadre): 32 → 43 MB | El trabajador sin conexión guarda cada foto al tamaño mostrado. `fotos-guardadas.cjs` falla con la app anterior | Aplicada 0.38, publicada; falta medirla en el celular del dueño | Confiar en una caché ajena sin saber cuánto le cabe |
| RC-16 | Tras un corte del servidor o del túnel, las fotos quedan rotas hasta recargar; y quien baja a una hoja espera las de todas las anteriores (§13) | Agotados los 3 reintentos, solo se reintentaba si volvía la señal **del teléfono**. Y los turnos se daban de la portada al final | | Desde la v0.29.0 (reintentos) y la v0.30.0 (turnos) | Al volver a hablar con el servidor se piden solo las que fallaron; el turno es de la foto más cercana a la pantalla | Aplicada 0.38, publicada | Suponer que el único corte posible es el del teléfono |
| RC-17 | «Quitar» se pierde: la foto vuelve sola. Con el mismo hueco, una edición podía perderse y un vehículo quitado, revivir | Entre leer la cola y marcar el cambio para enviarlo, el envío **reescribía** la copia que había leído | Repetir hasta que pase: con 14 momentos no aparecía; hubo que ensanchar la ventana | Todas | Tomar un cambio es un solo paso sobre la cola (`tomarOp`): si ya no está, no se envía; si cambió, sale lo último. Antes: 2 de 12 en el relevo entre fotos; después, 0 de 12 | Aplicada 0.38, publicada | Leer y luego escribir lo leído, sin comprobar que siga vigente |
| RC-18 | Si el servidor acepta la conexión pero no contesta, el catálogo tarda **más de 30 s** en aparecer | La lista esperaba la respuesta hasta darla por perdida (30 s), aunque la copia ya estaba en el teléfono. Con el servidor **apagado** el fallo es inmediato y no se notaba | Las fotos, la base del teléfono y el dibujo de las hojas | Todas; medido en la 0.37: 31,9 s | Pasados 2,5 s se ve la copia. La respuesta que llega después no deshace lo que se cambió ni pisa lo que se escribe. `catalogo-lento.cjs`: quitando cualquiera de esas dos protecciones, falla | Aplicada 0.38, publicada | Probar «sin conexión» solo con el servidor apagado |
| RC-19 | Si el teléfono no tiene espacio, un cambio se pierde **sin aviso** | La base del teléfono avisa con `abort` y solo se escuchaba `error`: quien guardaba esperaba para siempre | | Todas | Se escuchan los dos y se avisa «No se guardó…». `fotos-guardadas.cjs` provoca ese `abort` (llenar el disco de verdad no se probó) | Aplicada 0.38, publicada | Esperar una respuesta sin prever que no llegue |
| RC-20 | Al agregar o quitar un vehículo en el instante en que la app vuelve a dibujar la lista, la pantalla queda con la lista vieja: lo agregado no sale o lo quitado sigue. El servidor queda bien | La lista se armaba leyendo la cola **antes** de que se anotara el cambio recién tocado, y al terminar pisaba la pantalla. Como los avisos de cambios propios no se atienden, nada lo corregía hasta volver a abrir | La AMT: la falla salió en `catalogo-servidor` a la hora de abrir, pero el servidor ya tenía sus datos. Regresión de la 0.38: no, la 0.37 también falla | Todas las medidas (0.37 y 0.38); ventana de unas centésimas de segundo | La lista espera lo que se está anotando y, si algo cambió mientras se armaba, se vuelve a armar (`alDia`, `repositorio.ts`); vale para la del servidor y para la copia del teléfono. `catalogo-recarga.cjs` falla con el código anterior | Aplicada 0.38, publicada | Dar por pasajera una falla porque al repetir pasa |
| RC-21 | Lo recién quitado volvía a verse (o lo agregado desaparecía) un instante, unos 70-100 ms, y se corregía solo | Una respuesta del servidor puede ser **más vieja** que algo que el teléfono ya sabe: se pidió la lista, se quitó el vehículo, el servidor lo aceptó (y el cambio salió de la cola) y después llegó la lista anterior. RC-20 solo protegía lo que seguía en la cola. En la sincronización incremental el hueco era igual y ahí nada lo habría corregido | El azar: apareció 1 vez en 34, y las pruebas anteriores no podían verlo porque solo miraban el final, que estaba bien. Lo detectó el monitor independiente (`pruebas/auditoria`), que sigue la pantalla todo el tiempo | Reteniendo la lista hasta que el servidor acepte el cambio: 10 de 10 fallan con el código anterior | Se cuenta cada novedad del servidor (`novedades`, `repositorio.ts`); si hubo alguna mientras se esperaba, se pide solo lo ocurrido desde entonces **antes** de dibujar. 20 de 20 con la corrección | Aplicada 0.38, publicada | Comprobar solo el estado final de algo que la persona está mirando |
| RC-23 | El PDF falla con «Invalid argument passed to jsPDF.scale» y, desde ese momento, falla siempre | Una hoja en espera de dibujo se desmonta (recarga del catálogo o cambio de vista); medida en 0×0, sus enlaces dan 0/0 = NaN. Como su HTML no cambió seguía «vigente» y se guardaba en memoria y en IndexedDB (`ap.pdf`), sin fotos | jsPDF y las fotos | Desde la caché de hojas en disco | No se dibuja ni se guarda una hoja fuera de pantalla; lo leído de disco con medidas inválidas se descarta y se rehace (`medidasValidas`, `pdf.ts`). `catalogo-recarga.cjs`: con el código anterior se reproduce el mensaje exacto a 1500 y 3000 ms | Aplicada, sin publicar | Guardar en caché algo sin comprobar que esté sano |
| RC-24 | La AMT marca «Pendiente · No se presentó» un período cuyo plazo aún no termina | La AMT lista el período en curso como «NO SE PRESENTÓ» antes de que venza; la app tomaba la primera fila sin mirar la fecha | Datos mal guardados: la AMT lo devuelve así | Todas | Solo cuenta como no presentado si el plazo ya pasó (`plazoVencido`, `resumenRtv` como regla única); el período en curso sale «Por presentar». Prueba RC-24: falla con el código anterior | Aplicada, sin publicar | Leer el estado de una fuente sin la fecha que le da sentido |
| RC-25 | «Failed to fetch» a la vista y pantallas que se quedan en «Conectando…», «Revisando…» o «Cargando el catálogo…» | `pedirJson` no tenía tiempo límite y mostraba el mensaje del navegador; en `repositorio.ts` el reloj de 30 s se paraba al llegar las cabeceras, así que un cuerpo cortado (674 KB con señal débil) esperaba para siempre; el tiempo real no tenía límite para el saludo | El servidor: respondía en 2,2-2,6 s por la puerta; el túnel tuvo cortes el 15/12 (registro del S7) | Todas | Tiempo límite que cubre también la lectura; mensaje en español; reintento si no llega el saludo en 20 s. Pruebas con un servidor HTTP real que corta a medias: fallan con el código anterior («fetch failed» y espera infinita) | Aplicada, sin publicar | Medir un tiempo límite solo hasta las cabeceras |
| RC-26 | «Tienes 9 vehículos solo en este teléfono» aunque ya estaban en el servidor | El aviso contaba lo guardado en el teléfono (`leerUnidadesLocales().length`) sin compararlo nunca con el servidor | Un pase fallido | Desde el pase (v0.22) | Al conectarse se compara sin enviar nada (`migrarAlServidor` con `soloRevisar`: placa, placa escrita de otra forma, fotos por sha256 o huella, quitados por el historial) y se dice qué falta de verdad. `migracion.cjs` 15/15; con el código anterior no llega a decirlo | Aplicada, sin publicar | Mostrar un conteo como si fuera una comprobación |
| RC-27 | El servidor guardaba una placa con comilla como otro vehículo, 1 MB de texto, un precio de 1e300 o un estado inventado; la app servida por el S7 no tenía CSP ni protección contra marcos | La placa se validaba normalizada pero se guardaba tal cual; no había límites de tamaño ni listas de valores; las cabeceras solo se ponían a las fotos | Inyección SQL: no explotable (todo parametrizado, comprobado con 71 casos) | Todas | §16. Placa canónica, `problema_unidad`, `sin_controles`, cabeceras en `on_response_prepare` con la huella del script en línea. Pentest 13 → 0 de 71; 4 pruebas en `Proteccion`/`CspDeLaApp` fallan con el código anterior | Publicada en la 0.39.0 | Validar una versión del dato y guardar otra |
| RC-28 | El S7 guardaba 7 copias completas de ~170 MB (disco al 94 %) aunque el panel decía «guardar 2» | El vigilante `_vigilar` lee `ajustes.conf` una sola vez, al arrancar (arrancó el 11/12 a las 14:14; `GUARDAR_RESPALDOS=2` se escribió a las 15:31). El panel solo reinicia al cambiar `PUERTO`, así que copias a guardar, horas de respaldo y «actualizar sola» quedaban guardadas pero sin aplicar | La poda: funciona, pero con el valor viejo (7) | Desde que el panel cambia ajustes | `tareas_del_minuto` vuelve a leer los ajustes con `leer_ajustes` antes de las tareas de cada minuto. `pruebas_comando.sh` ejecuta las funciones reales (respaldo de verdad de la base): 2 comprobaciones que fallan sin la relectura. En el S7 se borraron a mano, con visto bueno, las 5 copias repetidas y 7 carpetas de ensayo: de 94 % a 68 % (8,2 GB libres) | Publicada en la 0.39.0 y probada en el proceso en marcha del S7 (2026-12-16, 23:31-23:46): obedeció `ACTUALIZAR_SOLO` en 0 y en 1 sin reiniciarse | Leer la configuración solo al arrancar un proceso que vive semanas |
| RC-29 | La actualización diaria de los datos oficiales no avanzaba: 4652 avisos «sin respuesta completa del SRI (se reintenta)» contra 51 «al día» en el registro del S7 | El SRI responde **204** (consultado, sin datos) cuando un vehículo no tiene plan excepcional o valores pendientes. `sri_directo` y su gemela de la puerta solo aceptaban 200 y 404: marcaban «incompleto» y `actualizar_una` descartaba la respuesta entera, que se volvía a pedir cada hora. Medido con los 35 vehículos: plan 27 de 35 en 204, valores pendientes 7 de 35, pagos 35 de 35 en 200 | El SRI caído o bloqueando: respondía en 0,6-1,7 s. Que 204 escondiera una deuda: los 7 con 204 en valores pendientes ya figuraban sin deuda | Desde que se marca lo incompleto (anterior a la 0.39) | 204 = consultado y sin datos, en `servidor.py` y `servidor/src/index.js`; 503 y tiempo agotado se siguen marcando. Dos pruebas que fallan sin el cambio; `lote` 3/3 y `puerta` 18/18 | 0.39.1 / servidor 1.11.1. En el S7: 18 «al día» y 0 «sin respuesta completa» en los primeros 12 minutos. La puerta de Cloudflare se despliega aparte (`wrangler deploy`): pendiente | Tratar como falla un código HTTP correcto que no es 200 |
| RC-30 | El catálogo dice «Sin conexión» en todos los teléfonos con el servidor del S7 sano: casi 19 horas el 2026-12-18 | El S7 se quedó sin red (`network is unreachable`) y, al volver a las 00:50, Cloudflare ya había borrado el túnel gratuito. `cloudflared` sigue vivo y reintenta para siempre (4148 «Tunnel not found» en `tunel.log`). `_tunel` solo abría otro si el proceso moría, y cada 30 min volvía a registrar en la puerta la dirección muerta; el resucitador también mira solo el proceso | El servidor: `/salud` local respondía. La puerta: respondía y decía `conectado: false`. Internet del S7: 200 | Desde que existe `_tunel` (v0.21.0) | `tunel_perdido` en el comando: con 3 o más rechazos desde la última conexión, se cierra y se abre otro. Prueba en `pruebas_comando.sh` con la función real y un `cloudflared` de mentira: falla sin el cambio | 0.39.2. El corte se arregló a mano cerrando `cloudflared`: puerta conectada en 74 s. Que se recupere solo está probado en la PC, no con un corte real en el S7. El túnel gratuito sigue sin garantía (PDF-18) | Dar por sano un proceso porque está vivo, sin comprobar que hace su trabajo |
| RC-31 | El catálogo dice «Paso terminado sin problemas» y a la vez «faltan datos de 1 vehículo», y pasarlo no lo quitaría | (1) El dato era `foto`, una marca de la 0.17 que seguía en la copia del teléfono: la comprobación contaba cualquier campo y el servidor descarta los que no conoce (`CAMPOS_UNIDAD`), así que faltaba siempre. (2) El recuadro usaba el título del pase también para la comprobación automática (`soloRevision`), que no envía nada. (3) Al buscarla: `completar_unidad` devolvía `error` y `deudaAnterior`, que el servidor quita cuando se resuelven | Que se perdieran los cambios pendientes: llegaron todos. La primera hipótesis (solo los avisos viejos) era falsa: la captura del dueño nombraba `foto` | (1) y (2) desde RC-26 (3) desde la v0.22 | La comprobación mira una lista de datos del vehículo (`SE_COMPLETA`), título propio y `AVISOS_TEMPORALES` en `servidor.py`. `migracion.cjs` 17 de 17 y una prueba del servidor | 0.39.3 / servidor 1.11.2 | Comparar todos los campos en vez de los que el otro lado guarda |
| RC-32 | Al agregar varias fotos, si una no se puede leer no sube ninguna de las que siguen y sale «The source image could not be decoded.» | `subirFotos` preparaba las fotos en fila y la primera ilegible lanzaba el error del navegador y cortaba el resto | El servidor: no llegó a recibir nada. Visto en el registro del S7 el 2026-12-18 | Desde la subida de varias fotos | La ilegible se salta, las demás suben y el aviso nombra cuál fue. `fotos-subiendo` 19 de 19; sin el cambio llegaban 0 de 2 buenas | 0.39.4 | Un elemento malo no detiene el lote |
| RC-33 | Forzando el servidor con 656 pedidos basura, 112 respondían 500 | `problema_unidad` no miraba los datos que no escribe el vendedor: «consulta: -1» se guardaba y desde ahí fallaban los indicadores, la exportación y las uniones. Un JSON con miles de «[» daba `RecursionError` | Que ya hubiera datos así en el S7: los 36 vehículos reales tienen los tipos correctos | Todas | Tipos de `consulta`, `amt`, `deudaAnterior`, `agregado` y `error` validados al entrar; `RecursionError` responde 400. 656 pedidos y 0 respuestas 500. Prueba en `pruebas_servidor.py` | 0.39.4 / servidor 1.11.3 | Validar solo lo que escribe la persona |
| RC-34 | Forzando la app: 47 de 62 casos fallaban. Página en blanco con lo guardado dañado; mensajes técnicos; y un cambio podía perderse | (1) `leerJson` aceptaba cualquier JSON correcto aunque no fuera lo esperado (un número donde va una lista). (2) Cualquier respuesta «200» valía como un sí: si contestaba otra cosa (un portal de Wi-Fi, un aviso intermedio), el cambio salía de la cola sin guardarse, y un catálogo sin lista reemplazaba a la copia buena del teléfono. (3) Sin red de seguridad al dibujar | Que haya ocurrido con datos reales: no hay indicio, se provocó a propósito | Desde la cola sin conexión | `leerJson` exige la misma forma que el valor por defecto; `cuerpo`, `catalogoValido` y la placa en la respuesta confirman que contestó el servidor; `SinPantallaBlanca` en las tres páginas. `forzado` 45 de 45 y otras 17 pruebas de punta a punta aprobadas | 0.39.4 | Dar por bueno un «200» sin mirar qué dice |
| RC-35 | Las negritas al copiar se veían como cuadritos en las palabras con tilde o ñ («DÍA», «VEHÍCULO», «Año») al pegarlas en el Bloc de notas | La primera versión ponía la letra negrita y la tilde como marca combinada (𝗜 + ◌́): el texto llegaba completo y exacto (1315 caracteres idénticos), pero muchas fuentes no saben dibujar esa unión y cambian toda la palabra por cuadritos | Que se perdieran caracteres al copiar: no, el portapapeles de Windows y el Bloc de notas tenían el texto idéntico, carácter por carácter | Nunca publicado: lo mostró la prueba real del 2026-12-20 antes de subir | Las letras con tilde y la ñ quedan normales y el resto de la palabra en negrita (𝗗Í𝗔, 𝗔ñ𝗼): 0 marcas combinadas, Bloc de notas sin cuadritos (captura), `formato.test` y E2E `negritas` | 0.40.0 | Dar por buena una salida Unicode sin verla dibujada fuera del navegador |
| RC-36 | Con la feria, agregar un vehículo al catálogo tardaba ~1,1 s la primera vez (procesador frenado 4×; `catalogo-recarga` exige menos de 1 s) | La portada del PDF mide la página con `getBoundingClientRect` en cada dibujo, lo que obliga a recalcularla entera. El primer emoji de la página (🎪 en el encabezado de la feria) hacía que ese cálculo buscara y cargara la fuente de emojis: medido con el perfilador, 553–753 ms contra 233–587 ms en la 0.39.4 | Los cálculos de la feria y las negritas: memorizarlos y armar las negritas solo al copiar no lo bajó (1065–1113 ms). Las demás vueltas eran normales | Nunca publicado: lo detectó la batería completa del 2026-12-20 | Encabezado sin emoji: 304 y 401 ms, como la 0.39.4. Además, la feria abre cerrada y solo se calcula y dibuja al pedirla. `catalogo-recarga` aprobada (217–379 ms) | 0.40.0 | Agregar un emoji a la página del catálogo sin medir el primer dibujo |
| RC-37 | El mismo carro se llamaba distinto en el catálogo («Break 306 XR 1.6») y en los títulos («Break XR»); el PDF mostraba un kilometraje que los títulos descartaban; una publicación guardada conservaba la deuda y la matrícula del día en que se guardó | Había dos interpretaciones de la misma consulta oficial (`oficialesDe` con el texto crudo e `interpretarSri` recortando lo que no conocía) y `unidadAlHistorial` solo pasaba lo escrito a mano, no lo oficial | Una sola lectura para todo, `conOficial` para lo guardado y `diferenciasDe` para elegir cuando lo escrito contradice a la fuente | `sincronia.test.ts` («una sola lectura…», 14 descripciones reales) y comparación de los 36 vehículos reales. v0.49.0 | 0.49.0 / servidor 1.16.0 | Interpretar dos veces el mismo dato oficial |
| RC-38 | Órbita decía siempre que no había catálogo en PDF, también con la app abierta | `client_max_size` de aiohttp (6 MB, el tope de una foto) vale para toda la aplicación: el general real (10,5 MB) recibía 413 antes de llegar a su propio límite de 60 MB. La app reintentaba en silencio y la prueba usaba 2 carros | La red y la app en segundo plano: el servidor lo rechazaba siempre | Desde que existe el PDF para Órbita (0.47) | `recibir_pdf` lee con el tope de cada PDF; el aviso de la app muestra el avance y el motivo del fallo. Prueba: `CatalogoEnPdf` (18 MB) y E2E `pdfs` con un general de más de 6 MB | 0.50.0 / servidor 1.17.0, en el S7 | Probar con un archivo de juguete lo que en producción pesa 10 MB |
| RC-39 | Una carpeta compartida con la placa visible en 3 fotos no entró al catálogo, y nada lo decía a la vista | `decidir` pedía 0,9 de confianza en las dos fotos: una de lado leída igual con 0,85 no contaba. Lo que esperaba no se volvía a evaluar, y el motivo solo estaba dentro de «Fotos automáticas» | Que fuera un error del dueño: la carpeta estaba bien | 0.44 a 0.50.0 | `CONF_CONFIRMA` 0,8 para confirmar una lectura segura, `reevaluar_en_espera` al arrancar y aviso visible en el catálogo (`AvisosDelServidor`). Prueba: `test_decidir_la_placa_por_varias_fotos`, `test_al_arrancar_se_vuelve_a_decidir_lo_que_esperaba`, unitaria de `carpetasEnEspera` y E2E `carpeta` (17) | 0.50.1 / servidor 1.17.1, en el S7 | Guardar el motivo de una espera donde nadie lo mira |
| RC-40 | El catálogo en PDF se armó a las 7:20, entró una moto a las 7:22 y Órbita se quedó sin catálogo, aunque las motos no salen en él | La firma del general (`firmaDe` / `firma_pdf`) era de TODO el inventario: cualquier moto, vendido o reservado que cambiara lo vencía. Además, el redondeo de un precio con ,5 daba distinto en Python y en la app | Que la moto saliera en el PDF: el filtro ya las quitaba | 0.47 a 0.51 | La firma lleva solo lo que sale: carros disponibles, con la misma regla en los dos lados. Lo guardado con la firma vieja se convierte al encender. Prueba: `paridad.general` de `src/contrato.json` (app y servidor), `CatalogoEnPdf` y E2E `pdfs` (14) | 0.52.0 / servidor 1.19.0, en el S7 | Vigilar más de lo que el resultado muestra |
| RC-41 | Con la app abierta desde la dirección del propio servidor (Tailscale), los PDF para Órbita no se armaban nunca, y nada lo decía. Desde GitHub Pages sí | La auditoría de seguridad del 2026-12-16 puso `X-Frame-Options: DENY` y `frame-ancestors 'none'` también en las páginas de la app, que desde la 0.47 se enmarca a sí misma, oculta, para armarlos | La red: desde GitHub Pages funcionaba | 0.47 a 0.52 | En las páginas, solo la propia app (`SAMEORIGIN`, `frame-ancestors 'self'`); lo demás sigue en DENY. Prueba: `test_csp_con_huella_del_script`, `test_cabeceras_de_seguridad` y E2E `dibujante` (relevo de la app) | 0.53.0 / servidor 1.20.0, en el S7 | Endurecer una cabecera sin probar las páginas que se enmarcan a sí mismas |
| RC-42 | Al tocar «Títulos y descripciones» en el catálogo, mientras llegaba el vehículo pedido la app enseñaba la publicación del **anterior**, con «Copiar» y «Guardar» activos: se podía publicar un carro con los títulos y el precio de otro | La app arranca con el borrador guardado y el pedido (`?placa=`) se abre recién cuando llega el catálogo; nada decía que lo que se veía era otro vehículo. Dura lo que tarde el servidor | Que se guardara dos veces, como decía la prueba: lo guardado de más era el otro vehículo | 0.48 a 0.52 | Mientras hay un pedido no se enseñan resultados (`verResultados`) y se dice «Abriendo los títulos y descripciones de…»; si no está en el catálogo, vuelve lo que había. E2E `ficha-catalogo` (11) mira la pantalla cada 20 ms con el servidor lento: sin el cambio se ve el anterior, 2 de 2 | 0.53.0, antes de publicarla | Llamar «inestable» a una prueba que falla 1 de 37 veces: la causa era de la app |
| RC-43 | Al actualizar el S7 a la 0.53.0, `actualizar` dijo «se vuelve a la anterior» con la versión nueva sana, y `revertir` quedó apuntando a la misma versión | Dos actualizaciones a la vez: una a mano (13:00:22) y la automática del vigilante (13:00:47). Nada lo impedía: se reiniciaron el servidor una a la otra, y la segunda guardó como «anterior» el código que la primera ya había cambiado. De paso: `actualizar` sin versión nueva también pisaba la anterior, y volver atrás a mano se deshacía solo a los 10 minutos, porque el vigilante volvía a instalar la publicada | Que la 0.53.0 no leyera el catálogo: quedó instalada y sana, con los 39 vehículos y las 463 fotos | Desde la actualización automática (0.23) | `con_turno`: una a la vez, y un turno que quedó de un apagón no traba; la anterior solo cambia si de verdad cambia la versión; `revertir_a_mano` marca la que se deja para no reinstalarla sola. `pruebas_comando.sh` con dos procesos y git de verdad: 5 comprobaciones; 5 piezas quitadas a propósito, 5 detectadas | 0.53.1 | Dar por buena una actualización porque la versión quedó bien, sin leer su registro |
| RC-44 | Una moto con 17 fotos y la placa perfectamente legible en una, de cerca, no entró al catálogo | `decidir` exigía la misma placa en 2 fotos, siempre. Una moto solo la lleva atrás y se le toma una sola foto de ahí: la lectura era correcta (0,995) y no contaba | Que al lector le faltara entrenamiento para motos (la leyó bien; leer las dos líneas por separado sale peor) y que fuera la conexión (las fotos estaban en el S7) | 0.44 a 0.54.0 | Una sola foto basta si es la de la placa: de cerca (10 ‰), centrada, firme al releerla con otros tres recortes y sin otra que se le acerque (`_de_cerca`). El lector pasa a la versión 2 y lo que esperaba se relee solo al arrancar. Pruebas: `test_una_sola_foto_basta_si_es_la_de_la_placa`, `test_con_una_foto_de_cerca_entra_sola_y_lo_que_esperaba_se_relee` | 0.54.1 / servidor 1.21.1 | Medir una regla solo con carros cuando también llegan motos (de las 3 que quedaban sin decidir, 2 eran motos y estaba escrito) |
| RC-45 | Un arreglo publicado no le llegaba al dueño: la app seguía mostrando el error | El teléfono esperaba hasta 12 h a que nadie tuviera la app abierta, y la tenía abierta justo para ver si ya estaba. Además revisaba cada 10 min | Que GitHub no hubiera publicado (terminó a las 15:43) y que el arreglo no sirviera (en el S7, aparte, ya leía la placa) | 0.29 a 0.54.1 | Revisa cada minuto y solo espera mientras alguien guarda, sube o carga fotos (`sinUso` en `/salud`), como mucho 10 min. Pruebas: comando (RC-45) y `/salud` | 0.54.2 / servidor 1.21.2 | «Conectado» no es «en uso»: esperar por algo que puede no acabar nunca deja el arreglo sin llegar |
| RC-47 | Al subir desde una carpeta enlazada (`git worktree`), el gancho fallaba en 7 comprobaciones del comando y aparecían commits de mentira en las ramas de esta PC | Git le pasa al gancho la ruta del repositorio (`GIT_DIR`), y los `git` de `pruebas_comando.sh` la usaban en vez del repositorio de prueba | Que fallara el comando del teléfono (pasa suelto) y que se hubiera subido algo (GitHub no cambió) | Desde que esa prueba usa repositorios de git | La prueba olvida esas variables al empezar. Comprobado en un clon, con `GIT_DIR` puesto: 0 fallas y las ramas intactas | 0.55.0 | Una prueba que crea commits tiene que aislarse de quien la llama |

### 11.3 Plantilla

Problema · qué se esperaba · primera etapa con salida incorrecta · valor o evidencia que lo prueba · causas descartadas y por qué · versiones · solución mínima ·
pruebas, incluidas las que deben seguir fallando · efectos secundarios · estado · qué no repetir.

## 12. Auditoría integral (2026-12-10)

Pedida por el dueño: estado real, contradicciones entre documentos y código, y plan por prioridad. Se contrastaron los documentos con el código, las
pruebas, la evidencia guardada y producción (**solo lectura**, por la dirección pública). **Alcance:** a fondo, la caché, las tareas de fondo, el flujo de
GitHub y la coherencia de versiones. La app, la sincronización y el PDF se cubrieron con sus pruebas automáticas, no con una revisión nueva del código.

### 12.1 Estado comprobado

| Pieza | Producción (2026-12-10) | Rama `v0.38-validacion` (publicada el 2026-12-11) |
|---|---|---|
| App | 0.37.0 (`6394eab`) | 0.38.0 |
| Servidor | 1.9.0, conectado | 1.10.0 |
| Contrato | 6 | 6, el mismo: en la instalación aparte del S7 se actualizó de 0.37 a 0.38 y se volvió atrás sin perder datos |
| Flujo de GitHub | Válido, pero se salta las pruebas de fotos (RC-09) | No era válido (RC-12); corregido |

### 12.2 Hallazgos

| Hallazgo | Severidad | Estado |
|---|---|---|
| El flujo de GitHub de la 0.38 no era YAML válido (RC-12) | Alta: bloqueaba toda publicación | Corregido, con prueba |
| La caché se borraba ante cualquier error de SQLite (RC-10) | Media: horas de trabajo del S7, ninguna original | Corregido, probado en la PC |
| Fotos de la caché sin control al empezar otra base (RC-11) | Media: espacio del teléfono | Corregido, probado en la PC |
| El paso de Wikipedia fallaba en las 108 ejecuciones sin aviso (§9.6) | Baja | Ahora avisa; falta verlo en GitHub |
| `ServidorMovil` describía la v0.24.1 en su contexto y la v0.33 en su estado | Media: se decidía con datos viejos | Al día, en su repositorio, sin subir |
| El resumen de MEJORAS contaba 182 y el encabezado 196; las filas son 200 | Baja | Corregido |

### 12.3 Plan, por prioridad

| # | Tarea | Depende de | Se acepta cuando |
|---|---|---|---|
| 0 | Medir la carga de fotos corregida (§13) en el celular del dueño | Publicar la 0.38 (6) | Reabrir sin bajar fotos; ninguna rota tras un corte |
| 1 | ~~FOT-31: las 11 fotos que faltaban~~ ✔ corridas. Queda decidir si se integra `silueta3` | Decisión del dueño sobre C20 | Integrada con sus pruebas, o descartada con el motivo |
| 2 | FOT-25: proteger vehículos que vio una sola mirada | 1 | El auto de C11 no desaparece; se sabe cuántos borrados buenos cuesta |
| 3 | FOT-29 y FOT-30: restos, piezas finas y calidad del relleno | 2 | C2, C6, C7, C8 y C13 quedan limpias o conservan la original |
| 4 | Flujo nuevo en una rama aparte de GitHub (PRU-10, RC-12) | Visto bueno para subir la rama | 0 pruebas obligatorias omitidas y nada publicado |
| 5 | 0.38 en la instalación aparte del S7: tandas de 10 vehículos y completa, fallos reales, caché ocupada | Visto bueno para usar el teléfono | Mismas decisiones que la PC; producción sin caídas |
| 6 | ~~Publicación de la 0.38~~ ✔ 2026-12-11 (§14.5). Falta el reinicio real del teléfono | 4, 5 y visto bueno | Los criterios del dueño, todos |
| 7 | Carpeta compartida inteligente, historial visible (UI-15) y lo demás de MEJORAS | 6 | Cada uno, el suyo |

La 0.38 puede publicarse sin 1, 2 y 3: los modelos que borran personas no están instalados en producción y esas fotos quedan en «Revisar».
**Instalar esos modelos sí debe esperar a 1, 2 y 3:** hoy ninguna versión cumple la regla de conservar la original si el borrado no queda limpio (§10.2).

## 13. Carga de las fotos del catálogo (2026-12-10)

El dueño mandó 8 capturas: hojas con fotos a medias, íconos de imagen rota y, al cerrar y reabrir, todo desde cero. Son de la app instalada con la
**v0.37.0**, la publicada: no lo trajo la 0.38, que nunca se publicó.

**Cómo se midió.** Las dos versiones completas, cada una con su servidor y las mismas 317 fotos reales de 26 vehículos (placas inventadas), detrás de una
puerta local con la demora medida en producción (~1 s por foto), las fotos en otro origen y la caché limitada a 20 MB. Chrome de verdad con medidas de
celular. Las descargas se cuentan en el servidor. Programas y resultados, fuera del repositorio: `AutoPublicador-evidencia/banco-fotos`.

**Causas, por orden de daño:** RC-15 (no se guardaban las fotos) y RC-16 (rotas tras un corte; turnos sin mirar la pantalla), en §11.

| Situación | v0.37.0 | Corregida |
|---|---|---|
| Primera apertura: primera foto · mitad · todas | 4,2 · 24,2 · 46,8 s | 2,1 · 22,9 · 45,8 s |
| Primera apertura, bajando a una hoja del final: lo que se ve está listo en | 44,7 s | **5,9 s** |
| Cerrar y reabrir: todas | 22,4 s y 24,4 MB otra vez | **4,1 s y 0 MB** |
| Reabrir y dejar que prepare el PDF (60 s) | 44,6 MB; 44 de 54 hojas | **0 MB; todas** |
| Catálogo con 2 fotos nuevas: se baja | 108 imágenes, 24,7 MB | **5 imágenes, 1,1 MB** |
| Corte del servidor de 100 s mientras cargan | **252 de 300 rotas**, para siempre | **0 rotas**, se piden solas al volver |
| Fotos que no terminan (sin corte) · pedidos repetidos | 0 · 0 | 0 · 0 |
| Ocupación del procesador de la página · memoria de la app | 0,5-1 s · 7-14 MB | 0,5-1 s · 9-14 MB |

**Qué cambio lo introdujo.** Dependencia de la caché de Android: desde que hay fotos en el servidor. Se volvió grave con la **v0.31.0**: el encuadre
pide más resolución para acercar el vehículo; el mismo catálogo pasó de 32,1 a 42,9 MB y al reabrir se bajaba el doble (12,3 → 24,4 MB). El
límite de WebView sale del código de Chromium (`net_helpers.cc`): 10 % de lo que Android reserva a la app, mínimo 20 MB.

**Al revisarlo se encontró y corrigió** (2026-12-10, antes de publicar):

| Situación | Antes | Después |
|---|---|---|
| Reabrir con 600 fotos en 60 vehículos (CPU 4 veces más lenta) | 17,5 s: la primera corrección medía **todos** los recuadros por cada foto que llegaba | 13,6 s (la 0.37, con la caché ilimitada de la PC, 14,2 s). La fila se ordena como mucho 4 veces por segundo |
| Abrir un vehículo tras reabrir la app: fotos mejoradas | 1,8 s; 8 consultas al servidor para oír «no cambió» | 0,14 s; 0. El servidor deja guardar la mejorada **solo** si la versión de la dirección es la vigente |
| Servidor que acepta la conexión y no contesta: se ve la lista | 31,8 s | 5,0 s (RC-18) |

Memoria de la app con todo cargado: 8,3 MB y 30 MB del PDF preparado, igual que la 0.37. Tras 150 aperturas de vehículos y un minuto de reposo vuelve al
valor inicial: no hay fuga. Con la app quieta, 0,3 s de procesador en 30 s y ningún pedido.

**«Quitar» y «Hacer principal» con la foto en plena subida.** Barrido de 420 casos (PC, 11 de diciembre de 2026, de madrugada): cada acción en 14
momentos, 5 veces por momento, mirando en cada caso 5 cosas: que la acción llegue al servidor, el orden, que cada foto siga siendo la misma, que la cola
quede vacía y que todo siga igual al recargar.

| Versión | Quitar | Hacer principal | Qué falla |
|---|---|---|---|
| v0.37.0 (la publicada) | 0 de 70 | 0 de 70 | Quitar: la foto vuelve, en los 14 momentos. Hacer principal: la foto cambia de identificador y, entre 1350 y 1420 ms, en 9 de 10 casos se pierde el cambio |
| Corregida | **70 de 70** | **70 de 70** | — |
| Corregida, con la foto esperando su turno | **70 de 70** | **70 de 70** | — |

`catalogo.cjs`, la que fallaba a veces, 10 de 10 seguidas.

**Reglas que quedan.** La visualización no espera a la IA (pide la foto original reducida). Una foto guardada no puede quedar vieja: su identificador
nunca cambia de contenido. Si se quita del catálogo, su copia se borra. Hasta 1500 copias (~200 MB). Los originales del servidor no se tocan.

**Lo que no se demostró.** (1) El límite exacto en el celular del dueño: no se puede leer desde fuera; el mecanismo se reprodujo en la PC. (2) Qué pasó
a las 14:50: la puerta registró un túnel nuevo a las 14:56, lo que encaja con un corte, pero no se entró al teléfono a ver su registro. (3) La primera
apertura sigue tardando ~46 s con todo: la pone el S7 y su conexión (~0,15 s por foto, en fila), no la app. Guardar copias en la puerta de Cloudflare la
acortaría para cada teléfono nuevo; cambia producción y lo decide el dueño. (4) Todo lo anterior es Chrome en la PC: en la app instalada (WebView) y en el
S7 no se midió, ni consta que el trabajador sin conexión (del que depende guardar las fotos) se haya comprobado dentro de la app instalada. Si ahí no
funcionara, la app seguiría como hoy, sin la mejora al reabrir. Que al actualizar se conserven las fotos está probado en la PC. (5) Las
copias comparten espacio con la cola de cambios: con el catálogo actual son ~50 MB; un teléfono lleno de verdad no se pudo simular.

## 14. Observabilidad y falsos positivos de las pruebas (2026-12-11)

Pedida por el dueño: «Una operación no está demostrada porque la aplicación diga que terminó. Está demostrada cuando podemos reconstruir lo que ocurrió,
contrastar sus efectos y verificar que el resultado realmente existe.»

### 14.1 Por qué las pruebas podían dar un falso «bien»

| Debilidad | Dónde estaba | Corrección |
|---|---|---|
| Salir con 0 aunque no se hubiera comprobado nada, o solo una parte | Las 23 pruebas de punta a punta: cada una tenía su copia del criterio | `pruebas/criterio.cjs`: uno solo, con la cantidad prevista |
| Cualquier valor «verdadero» aprobaba (un texto, una promesa sin esperar) | `exigir` | Solo `true` aprueba. Al aplicarlo salió enseguida un caso en `fotos-guardadas` |
| «Todos cumplen» sobre una lista vacía | `catalogo-casos`, `carpeta`, `fotos-guardadas`, `sincronia`, `migracion` | `todas()`, y cantidades exactas |
| Comprobar que algo **no** está en un texto que no existe | `placas`, `catalogo` | Si el elemento falta, la prueba se detiene |
| Esperar algo, que no llegue, y seguir como si nada | `amt-app`: sin respuesta de la AMT aprobaba «la AMT no pisa el kilometraje»; `placas-historial`, `catalogo-casos`, `catalogo-servidor`, `catalogo-historial` | La espera fallida detiene la prueba |
| Comprobaciones que se saltaban sin decirlo | `placas` (toda la AMT, 14 comprobaciones), `apariencia`, `etiquetas` | Se hacen; si falta el archivo o el dato, quedan omitidas y la prueba, inconclusa |
| Pruebas que nadie corría | `etiquetas`, `etiquetas-fb`, `sugerencias`, `deuda` | Entraron en la batería. `puerta` y `lote` quedan aparte, con su motivo a la vista |
| Medir el contraste sin ningún texto a la vista | `comun.cjs` | Cuenta los textos: sin ninguno, falla |
| La batería solo miraba el código de salida | `verificar.mjs` | Lee cuántas se hicieron, exige cero omisiones sin motivo y que la compilación no cambie a mitad de camino |
| Mirar solo el final | `catalogo-recarga` y las mediciones anteriores | El monitor sigue la pantalla todo el tiempo: así apareció RC-21 |

Las de Python (`pruebas.py`) ya fallaban si se saltaba una obligatoria: no se tocaron.

### 14.2 El monitor

Arquitectura, eventos, etapas, registro y límites: [pruebas/auditoria/LEEME.md](../pruebas/auditoria/LEEME.md). Aprovecha el identificador que cada cambio ya
llevaba de la cola al servidor (`X-Operacion`), así que **no hizo falta cambiar la app ni el servidor** y nada de esto llega a producción.

### 14.3 Resultados

Código definitivo: `repositorio.ts` con RC-20 y RC-21, huella de la compilación `93a1110da9214f15` (en la PC).

| Qué | Resultado |
|---|---|
| Validación del monitor: fallos provocados de verdad y registros manipulados | 32 de 32 reconocidos, cada uno en su etapa |
| Primera pasada de esa validación | 28 de 30: el veredicto comparaba la base con respuestas posteriores a ella. Corregido y repetida entera |
| Efecto del monitor (68 casos con él y 68 sin él, alternados) | Del toque a verlo: 119 y 120 ms al agregar, 22 y 20,5 ms al quitar (medianas). 1,7 % de un núcleo, 57 MB |
| **Agregar** · **quitar**, 17 momentos, toque real, procesador 4 veces más lento | **68 de 68 · 34 de 34**; un recuento aparte, sin usar el veredicto, da lo mismo |
| Dentro del hueco (RC-20) y con la lista vieja (RC-21) | 40 de 40 · 40 de 40 |
| Control, 0.38 sin corregir | 24 de 54 fallan |
| Control, 0.37 (la publicada hasta entonces) | 27 de 54 fallan |
| Batería completa | 29 de 29 pasos (500 pruebas de la app, 191 del servidor, 21 de punta a punta y 12 casos con el monitor). Aparte: `puerta` 18 de 18, `lote` 3 de 3. La primera pasada dio 26 de 29, por tres errores de las propias pruebas recién endurecidas, ninguno de la app; se corrigieron y se repitió entera |

El momento real de cada toque se guarda junto al previsto: fue de −58 a 149 ms respecto a la llegada de la lista (con el procesador frenado, el toque llega
más tarde de lo pedido). Por eso se agregó `aceptado`, que cubre lo de antes sin depender del azar.

### 14.4 Límites y lo que falta

- El monitor cubre agregar y quitar vehículos. Llevarlo a fotos, edición y sincronización entre teléfonos es una mejora aparte (PRU-14).
- Se prueba en Chrome de escritorio con medidas de celular. La app instalada en un teléfono solo la puede confirmar una persona.
- RC-20 y RC-21 existían en la 0.37: un teléfono que aún tenga la app vieja abierta los sigue teniendo hasta recargar.

### 14.5 Publicación (2026-12-11)

Commit `6bd3662`. La compilación de GitHub sin publicar y la de Pages coinciden byte a byte con la aprobada (`cierre\monitor\compilacion-aprobada\sha256.txt`).
En producción, con un vehículo de prueba: agregar, foto, edición entre dos teléfonos, PDF y quitar, todo bien, y los vehículos reales sin cambios.
Detalle y tiempos en la bitácora de `CONTEXTO.md` (§11).

## 16. Auditoría de software seguro (2026-12-16)

Asignatura Desarrollo de Software Seguro (SDCL + DevSecOps). Entorno autorizado: un servidor de prueba en la PC (`127.0.0.1`, datos vacíos); nunca el S7. Evidencia en `AutoPublicador-evidencia/2026-12-16/seguridad`.

| Herramienta | Antes | Después |
|---|---|---|
| Bandit (SAST, servidor) | 0 altas, 5 medias: 1 falso positivo (SQL solo con marcadores `?`), 2 en pruebas (XML propio) y 2 aceptadas (escucha en todas las interfaces, filtrada por `*_SOLO_TAILSCALE`) | 0 altas. Detectó un U+202E literal que la prueba nueva había metido (Trojan Source): corregido |
| pip-audit (dependencias del servidor) | Sin vulnerabilidades conocidas | Igual |
| npm audit (app publicada) | 0 | 0. Las 9 altas son de desarrollo y vienen todas de `puppeteer-core` 23.11.1 (arreglo: 26, cambio mayor): pendiente, con la batería completa antes y después |
| Pentest propio (SQLi, XSS, validación, acceso/CSRF/CORS, rutas, cabeceras, información) | 71 casos: 58 seguros, 13 vulnerables | 71 de 71 seguros (repetido sobre `e6904e2`, 0.39.1) |
| OWASP ZAP 2.17.1 (trabajo `dast`, a pedido) | 17 tipos de alerta, 0 altas | 15, 0 altas. Medido en la 0.39.0; no repetido en la 0.39.1, que no cambia páginas, cabeceras ni rutas |

**Lo que resistió sin cambios:** inyección SQL en ruta, consulta, cuerpo y clave (todo parametrizado); XSS almacenado y reflejado (React escapa, la API responde JSON y las fotos llevan `nosniff` + `sandbox`); subir HTML o SVG como foto; acceso sin clave desde otro sitio (401 en las 7 rutas: la clave va en una cabecera, así que un formulario de otro sitio no puede usarla — CSRF); CORS solo para el origen de la app; clave en la dirección (401); fuerza bruta (429 a los 10 intentos); recorrido de rutas (`../`, `%2e%2e`, `.git`, base de datos).

**Lo corregido (RC-27):** placa guardada ya normalizada; límites en `src/contrato.json` → `limites` (200 caracteres por dato, 4000 en destacados, precio hasta 10 000 000) que el servidor exige y la app aplica en sus campos; estado, deudas y «negociable» solo con sus valores; kilometraje solo números; se quitan los caracteres de control y de dirección del texto (no se rechaza: el dato no se pierde); cabeceras `Content-Security-Policy` (con el sha256 del script del tema, sin `unsafe-inline` en scripts), `X-Frame-Options`, `nosniff`, `Referrer-Policy` y `Server` sin versiones.

**Regresión que atrapó la batería:** la primera CSP tenía `connect-src 'self' https: wss: ws:`; la app lee con `fetch` las fotos que aún esperan en la cola (`blob:`, `pdf.ts` y la prueba `fotos-subiendo`) y puede hablar con un servidor de la red local por `http:` (Ajustes), así que `fotos-subiendo` se detuvo con «Failed to fetch». Se agregaron `http: blob: data:` a `connect-src` (la defensa contra XSS es `script-src` con huellas) y `CspDeLaApp` lo exige.

**Registro y alerta de errores (OWASP A09:2025; ISO/IEC 27001 8.15 y 8.16), OBS-10:** antes, un error que veía el vendedor («Failed to fetch», «jsPDF.scale») solo quedaba en su pantalla; las capturas del dueño eran la única evidencia. Ahora `servicios/uso.ts` anota cada aviso de falla y cada error sin atrapar como evento `error` de la bitácora de uso (lista cerrada en `datos.py`, mensaje de hasta 200 caracteres, `clave=` ocultada en la app y otra vez en el servidor, sin repetirse en 30 s, con la cola sin conexión). El servidor escribe cada uno nuevo en `registro.log`, que el panel muestra en vivo y donde `ocultar_secretos` vuelve a tapar la clave, y la bitácora exportada lleva la columna «Detalle». Pruebas: `uso.test.ts`, `pruebas_datos` y, en Chrome real, `fotos-guardadas` (un «No se guardó» real llega a la bitácora exportada, sin la clave).

**CI/CD:** trabajo `seguridad` en `desplegar.yml` (Bandit con severidad alta, pip-audit, npm audit de producción y búsqueda de claves); si falla no se publica.

**ZAP, alertas medias:** 2 corregidas (sin CSP, sin protección contra marcos), 2 aceptadas que nacen de la CSP nueva (`style-src` en línea; `img-src`/`connect-src` abiertos a https y http) y 1 falso positivo comprobado («Bypassing 403»: con `X-Original-URL` la respuesta es idéntica). **XSS almacenado en Chrome:** la carga con `onerror` y `<script>` se guardó por la API y la ficha la mostró como texto: nada se ejecutó. **Nmap: no ejecutado**; solo se comprobó que los puertos 8790 y 8799 responden 403 por Wi-Fi y 200 por Tailscale.

**Riesgo aceptado, la clave en `localStorage`:** cualquier código que se ejecutara en el origen de la app, o quien use el teléfono desbloqueado, podría leerla; al ser una sola, retirarla obliga a cambiarla a todos. Tratamiento propuesto: una credencial por dispositivo (SEG-10). **Hecho en v0.43:** cada vendedor tiene la suya y se le retira sola, sin cambiar la del administrador.

**Riesgo que queda:** `style-src` permite estilos en línea (los usa la generación del PDF); GitHub Pages no deja poner cabeceras (la CSP solo aplica a la app servida por el S7); la clave del administrador sigue en su teléfono (los vendedores ya tienen la suya desde v0.43, SEG-10); `puppeteer-core` de desarrollo.
