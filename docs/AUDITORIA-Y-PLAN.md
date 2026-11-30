# Auditoría, diagnóstico y plan — AutoPublicador / Tu Primer Carro

Versión 0.22.0 (app) · servidor y panel 1.2.0 · fecha: 2026-11-30.
Fases: **Auditoría → Diagnóstico → Plan → Respaldo y reversión → Implementación progresiva → Pruebas → Integración → Documentación**.
El catálogo de mejoras (más de 100, con estado) está en [MEJORAS.md](MEJORAS.md). Este repositorio es público: aquí solo
hay cifras, nunca placas, precios, claves ni direcciones del inventario real.

---

## 1. Auditoría: dónde vive cada dato

| Entorno | Qué guarda | Dónde | Se pierde si… |
|---|---|---|---|
| **Navegador del teléfono** (la página publicada) | Vehículos sin conectar (`ap.catalogo`), perfil del vendedor (`ap.perfil`), datos del negocio y plantillas (`ap.ajustes`), publicaciones generadas (`ap.historial`, `ap.borrador`), consultas de placas (`ap.placas`, `ap.placas.recientes`), conexión con el servidor (`ap.servidor`: dirección y clave del negocio), identificador del dispositivo (`ap.dispositivo`), último informe del pase (`ap.migracion.ultima`), preferencias (`ap.vista`, `ap.catalogo.marca`, `ap.catalogo.seleccion`, `ap.grupoTitulo`, `ap.placas.tema`, `ap.placas.guardarConsultas`) | `localStorage` + IndexedDB `ap-catalogo` (almacén `imagenes`: las fotos sin conectar) | Se borran los datos del sitio o del navegador |
| **App instalada (APK)** | Lo mismo que el navegador: es la misma app (se actualiza sola desde la página publicada) | Almacenamiento **propio** del WebView, separado del navegador: lo guardado en uno no aparece en el otro | Se desinstala la app o se borran sus datos |
| **Servidor del negocio** (teléfono-servidor) | Vehículos (`unidades`), fotos (`fotos`, con `sha256`, `huella` y `origen`), historial de cambios (`cambios`), caché de consultas; archivos de fotos; clave de la app; ajustes; usuarios del panel (hash scrypt); secreto de la puerta; respaldos | SQLite `autopublicador.db` + `datos/fotos/<placa>/<id>.jpg` + `clave.txt` (600) + `ajustes.conf` + `admin/usuarios.json` + `puerta.conf` (600) + `respaldos/` | Solo con los respaldos (ver §5) |
| **Puerta** (Worker de Cloudflare) | La dirección del túnel vigente y el secreto de registro. **No** guarda vehículos, fotos ni la clave de la app | KV + secreto del Worker | Nada del negocio vive ahí |

**Consecuencia clave:** el navegador y la app instalada son **dos copias locales distintas**. Lo que se agrega sin
conexión en cada uno hay que pasarlo al servidor desde ese mismo lugar («Pasar de este teléfono al servidor»).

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
| Clave del negocio | Secreto compartido del equipo para el catálogo (cabecera `X-Clave`) | `clave.txt` del servidor (600) y `ap.servidor` de cada teléfono conectado | Hasta que se rota | `autopublicador clave-nueva`; freno: 10 claves **distintas** erradas en 10 min → espera (429); nunca va a registros ni al historial (probado) |
| Enlace del equipo (`#clave=…`) | Forma de entregar la clave | Fragmento de la dirección: el navegador no lo envía al servidor | Se guarda al abrirlo y se quita de la barra | Rotar la clave invalida los enlaces viejos |
| Secreto de la puerta | Registra el túnel del servidor en la dirección fija | `puerta.conf` (600) y secreto del Worker | Hasta que se cambia | Comparación en tiempo constante; sin él nadie puede apuntar la dirección a otro lado |
| Sesión del panel | Usuario y contraseña propios (scrypt) | Cookie HttpOnly + SameSite=Strict + CSRF | 12 h (2 h sin uso) | Solo por Tailscale o red local; bloqueo tras 5 fallos por IP o 10 por usuario; auditoría |
| SSH | Consola del servidor | Solo llaves públicas autorizadas | Hasta que se quita la llave | Puerto 8022 solo por Tailscale |
| Identificador del dispositivo | Número al azar (`ap.dispositivo`) | Cada teléfono | Permanente | **No es credencial**: solo anota de dónde vino cada cambio o foto |
| Perfil del vendedor | Nombre y contacto de quien vende | `ap.perfil`, solo en su teléfono | Permanente | **Nunca se sube al servidor**; no se toca al conectar, desconectar ni pasar datos |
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
| D8 | Dos verdades locales | Navegador y app instalada no comparten almacenamiento | Pase desde cada uno, idempotente; plan: cola sin conexión (MEJORAS SYN) |
| D9 | En ediciones simultáneas gana el último guardado | No hay versión por vehículo | Plan: versión + conflicto visible (MEJORAS SYN-03/04) |

## 3. Plan y estado por fases

| Fase | Estado | Qué se hizo |
|---|---|---|
| 1. Auditoría | ✔ | §1: datos por entorno, cifras reales, credenciales |
| 2. Diagnóstico | ✔ | §2: causas raíz verificadas con los datos del servidor |
| 3. Plan | ✔ | Este documento + [MEJORAS.md](MEJORAS.md) |
| 4. Respaldo y reversión | ✔ | Copia completa previa (54,7 MB) guardada en el teléfono y fuera de él; copia de la base antes de cada unión; puntos de restauración antes de restaurar; `autopublicador revertir` para el código |
| 5. Implementación progresiva | ✔ v0.22 · siguen fases B–G | Pase seguro, revisión de duplicados, historial, puntos de restauración y panel. Pendiente: sin conexión, fotos por vendedor, rediseño |
| 6. Pruebas | ✔ | App 440 (+8 omitidas), servidor 29, panel 30, respaldos 7, Worker 24, E2E del pase con dos «teléfonos» y del panel en Chrome a 390 px |
| 7. Integración | ✔ | Teléfono-servidor actualizado (huellas completadas para las 125 fotos; primer punto verificado: 129 archivos), Worker desplegado, página publicada |
| 8. Documentación | ✔ | Este documento, MEJORAS.md, LEEME del teléfono, CONTEXTO (bitácora v0.22.0) |

**Siguientes fases** (detalle en MEJORAS.md): **B** sin conexión con cola persistente y conflictos visibles · **C**
repertorio compartido de fotos y selección por vendedor con procedencia · **D** rediseño con la identidad del PDF
(azul marino y amarillo) · **E** historial de cambios visible en la app · **F** copia independiente fuera del teléfono ·
**G** pase guiado navegador/app instalada.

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
- **Pendiente**: una copia independiente **fuera** del teléfono (MEJORAS RES-11).

## 6. Escenarios

| # | Escenario | Qué pasa | Qué hacer |
|---|---|---|---|
| 1 | Se apaga o reinicia el teléfono-servidor | Arranca solo; el resucitador revisa cada 15 min; el punto programado que faltó se hace al volver | Nada (dejarlo cargando) |
| 2 | Se cae el internet de la casa | La app muestra «Sin conexión… reintentando»; la dirección fija responde un aviso claro; el túnel se vuelve a registrar solo | Esperar; el equipo puede seguir en modo local |
| 3 | Un vendedor sin señal | Trabaja en su teléfono (modo local) | Al volver la señal: «Pasar de este teléfono al servidor» (no duplica) |
| 4 | Dos vendedores editan el mismo vehículo a la vez | Hoy gana el último guardado, pero queda en el historial con el dispositivo | Plan SYN-03/04: versión y conflicto visible |
| 5 | Se pasa lo mismo dos veces, o desde el navegador y desde la app | Nada se duplica; las diferencias van al informe | Revisar el informe |
| 6 | La misma placa escrita de dos formas | Aparece en «Revisión del catálogo» | Elegir cuál se queda y «Unir» (con copia previa) |
| 7 | La misma foto en otro tamaño | No se sube; si ya estaba, aparece en la revisión | «Quitar esta» en la que sobra |
| 8 | Se borra un vehículo por error | — | Panel → Respaldos y recuperación → «Un vehículo…» (o `autopublicador restaurar ID --placa …`) |
| 9 | La base se daña | No se crean puntos con una base dañada | Restaurar todo desde el último punto verificado |
| 10 | Se pierde o se daña el teléfono-servidor | Los datos están en sus respaldos | Hoy: migración desde una copia exportada; plan RES-11: copia fuera del teléfono |
| 11 | Se filtra la clave del negocio | — | `autopublicador clave-nueva` y compartir el enlace nuevo |
| 12 | Pasar a un servidor más grande | La dirección fija sigue igual | `exportar` → `importar --con-ajustes` en el nuevo; nadie cambia nada en su teléfono |
| 13 | Se llena el almacenamiento | Aviso en el panel (<10 % libre); la retención ralea puntos | Revisar las métricas del panel |
| 14 | Una actualización falla | Vuelve sola a la versión anterior | `autopublicador revertir` si hiciera falta |
| 15 | La app instalada quedó abierta con la versión anterior | Muestra el botón viejo «Pasar N de este teléfono…» | Cerrarla y abrirla: el botón nuevo dice «Pasar de este teléfono al servidor (N)» |
| 16 | Cloudflare no responde | La dirección fija no funciona | El equipo con Tailscale sigue entrando; los demás, modo local y pasar después |
| 17 | Se desinstala la app instalada | Su copia local se pierde | Pasar antes al servidor |

## 7. Criterios de aceptación

| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Pasar datos nunca borra nada del teléfono | ✔ | `migracion.ts`; E2E `migracion.cjs` |
| CA-02 | Repetir el pase no duplica vehículos ni fotos | ✔ | E2E: segundo pase sin nada nuevo |
| CA-03 | El pase se puede retomar si se corta | ✔ | Informe guardado por vehículo; repetible |
| CA-04 | Informe con vehículos (detectados, nuevos, ya estaban, completados, para revisar), fotos (detectadas, subidas, verificadas, ya estaban, casi iguales, fallidas) y errores | ✔ | `InformeMigracionVista` |
| CA-05 | Cada foto subida se verifica por su contenido | ✔ | `X-Sha256`; prueba de foto incompleta |
| CA-06 | La misma foto en otro tamaño no se duplica | ✔ | E2E + medición con 125 fotos reales |
| CA-07 | Placas equivalentes se marcan y nunca se unen solas | ✔ | Prueba del servidor y E2E |
| CA-08 | Unir duplicados exige confirmación y guarda antes una copia | ✔ | `/catalogo/unir`; E2E |
| CA-09 | El servidor conserva precio anterior y correcciones manuales | ✔ | Prueba del servidor y E2E |
| CA-10 | Ante datos distintos no gana el último: se conserva y se informa | ✔ pase · ◐ edición simultánea | Informe de conflictos; plan SYN-03/04 |
| CA-11 | Historial de cambios con origen y sin claves | ✔ | `/cambios`; E2E comprueba que no aparece la clave |
| CA-12 | El perfil del vendedor es local, aparte y se conserva | ✔ | `ap.perfil` no se envía; el pase no lo toca |
| CA-13 | Se mantiene «Clave del negocio» + «Guardar y reconectar» | ✔ | `Catalogo.tsx`; E2E `catalogo-servidor.cjs` |
| CA-14 | Ninguna función de Google en la app | ✔ | Código y pruebas |
| CA-15 | La interfaz no muestra detalles internos (carpetas, puertos, IP) | ✔ | Textos revisados |
| CA-16 | Puntos de restauración 3 veces al día con deduplicación | ✔ | Teléfono: segundo punto 0 B |
| CA-17 | Retención 7 días / 4 semanas / 6 meses | ✔ | `Retencion` en `pruebas_respaldos.py` |
| CA-18 | Restauración completa y por vehículo, con punto previo para deshacer | ✔ | Pruebas de respaldos y del panel |
| CA-19 | Prueba real de restauración | ✔ | Vehículo borrado vuelve idéntico byte a byte |
| CA-20 | Métricas de tamaño de los respaldos | ✔ | Panel y `autopublicador puntos` |
| CA-21 | Las pruebas existentes se conservan y aumentan | ✔ | App 440, servidor 29, panel 30, respaldos 7, Worker 24, E2E |
| CA-22 | Dirección fija https que oculta la IP y permite migrar sin tocar los teléfonos | ✔ | v0.21; prueba en producción |
| CA-23 | Todo funciona con la PC apagada | ✔ | Servidor, puerta y página no dependen de la PC |
| CA-24 | Modo sin conexión con cola persistente y reglas de conflicto | ✘ pendiente | Fase B (MEJORAS SYN) |
| CA-25 | Identidad visual del PDF (azul marino y amarillo) en todas las apps | ✘ pendiente | Fase D (MEJORAS UI) |

## 8. Cómo comprobarlo

```bash
npx vitest run                                   # app (440)
npm run build && node pruebas/e2e/migracion.cjs  # pase con dos «teléfonos», revisión y unión
cd servidor-local
.venv/Scripts/python pruebas_servidor.py         # servidor (29)
.venv/Scripts/python pruebas_admin.py            # panel (30)
.venv/Scripts/python pruebas_respaldos.py        # puntos de restauración (7, con restauración real)
```

En el teléfono-servidor: `autopublicador revisar` · `autopublicador puntos` · `autopublicador restaurar` (sin
argumentos muestra los puntos y cómo usarlo).
