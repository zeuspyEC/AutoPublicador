# Catálogo de mejoras — AutoPublicador / Tu Primer Carro

118 mejoras con su problema, beneficio, componentes, dependencias, riesgo, prueba y estado. Contexto y fases en
[AUDITORIA-Y-PLAN.md](AUDITORIA-Y-PLAN.md). Actualizado: 2026-11-30 (v0.22.0).

**Estados:** ✔ hecho (versión) · ◐ parcial · ○ pendiente (falta una acción concreta) · ◇ plan (fase futura).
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
| FOT-07 | Todos ven y usan las mismas fotos | Repertorio compartido + selección propia de cada vendedor | Srv, App, Cat | SEG-10 | A | Srv + E2E nuevos | ◇ C |
| FOT-08 | No se ve de dónde vino cada foto | Procedencia visible (dispositivo, fecha) | App | FOT-07 | B | E2E | ◐ (se guarda; falta mostrarla) |
| FOT-09 | El límite de 15 fotos se descubre al fallar | Aviso antes de subir | App | — | B | Unitaria | ○ |
| FOT-10 | Orden de fotos distinto entre teléfonos | Orden guardado en el servidor | Srv, App | — | B | Srv | ✔ (anterior) |
| FOT-11 | Fotos pesadas en datos móviles | Miniaturas para la lista | Srv, App | — | M | Srv + E2E | ◇ D |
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
| RES-11 | Todo vive en un solo teléfono | Copia independiente fuera del teléfono (tarjeta SD o segundo equipo por Tailscale) | Cmd, Res | RES-01 | M | Restauración desde la copia | ◇ F |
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
| SEG-10 | Una sola clave para todo el equipo | Clave por vendedor con revocación individual | Srv, App | — | A | Srv + E2E | ◇ C |
| SEG-11 | La dirección de servicio muestra un nombre personal | Subdominio neutro del negocio | Wkr | Acción del dueño en Cloudflare | B | Producción | ○ |
| SEG-12 | La clave del negocio no caduca | Rotación programada con aviso | Cmd | SEG-10 | M | Manual | ◇ C |
| SEG-13 | Intentos fallidos poco visibles | Resumen en el panel | Pan | — | B | pruebas_admin | ◐ (auditoría del panel) |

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
| SRV-10 | El arranque automático no se activó en el último encendido | Termux:Boot abierto una vez y sin restricción de batería | Teléfono | Acción del dueño | B | `revisar` | ○ |
| SRV-11 | Nadie se entera si la dirección fija cae | Aviso externo | Wkr | — | B | Manual | ◇ F |
| SRV-12 | El espacio se acaba sin aviso | Aviso con menos de 10 % libre | Pan | — | B | pruebas_admin | ◐ (falta proyección) |

## SYN · Sin conexión y sincronización

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| SYN-01 | Sin señal no se puede trabajar en lo compartido | Cola persistente de cambios (IndexedDB) | App | — | A | E2E nuevo | ◇ B |
| SYN-02 | Se descarga todo cada vez | Sincronización incremental desde una versión | Srv, App | SYN-03 | M | Srv + E2E | ◇ B |
| SYN-03 | En ediciones simultáneas gana el último | Versión por vehículo y detección de conflicto | Srv | — | M | Srv | ◇ B |
| SYN-04 | Los conflictos no se ven | Pantalla para elegir campo por campo | App | SYN-03 | M | E2E | ◇ B |
| SYN-05 | Fotos perdidas si se corta la subida | Fotos en cola con reintento | App | SYN-01 | M | E2E | ◇ B |
| SYN-06 | No se sabe qué falta por subir | Indicador «N cambios pendientes» | App | SYN-01 | B | E2E | ◇ B |
| SYN-07 | Sin señal no se ve el catálogo compartido | Copia de lectura en el teléfono | App | — | M | E2E | ◇ B |
| SYN-08 | La conexión en tiempo real se cortaba | Reconexión automática | App | — | B | E2E tiempo-real | ✔ (anterior) |
| SYN-09 | Una clave cambiada parecía «sin conexión» | Estado «clave del negocio no es correcta» | App | — | B | E2E | ✔ 0.21 |
| SYN-10 | «Gana el último» en general | Nunca gana el último: conservar e informar | Srv, App | SYN-03/04 | M | E2E | ◐ (en el pase sí) |

## UI · Diseño y uso

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| UI-01 | AutoPublicador no se parece al PDF | Identidad del PDF (azul marino y amarillo) | App | UI-05 | M | apariencia + capturas | ◇ D |
| UI-02 | El catálogo no se parece al PDF | Misma identidad | Cat | UI-05 | M | apariencia | ◇ D |
| UI-03 | Consulta de placas con otro estilo | Misma identidad | App | UI-05 | M | apariencia | ◇ D |
| UI-04 | El panel tiene otro estilo | Misma identidad | Pan | UI-05 | B | Chrome 390 px | ◇ D |
| UI-05 | Colores repetidos en cada archivo | Paleta única compartida (tokens) | App, Cat, Pan | — | M | apariencia (contraste) | ◇ D |
| UI-06 | Contraste no verificado | Contraste medido en pruebas | App | — | B | apariencia.cjs | ✔ (anterior; repetir tras D) |
| UI-07 | Informe técnico difícil de leer | Informe del pase en lenguaje claro, en celular | App | MIG-04 | B | E2E 390 px | ✔ 0.22 |
| UI-08 | Duplicados difíciles de comparar | Fotos lado a lado con «Quitar esta» | App | FOT-05 | B | E2E | ✔ 0.22 |
| UI-09 | La interfaz mostraba detalles internos | Sin carpetas, puertos ni IP | App | — | B | Revisión de textos | ✔ 0.21 |
| UI-10 | Opciones de Google confusas | Quitadas | App | — | B | vitest | ✔ 0.22 |
| UI-11 | Errores crípticos (401, 429, 503) | Mensajes claros en español | App | — | B | Unitaria | ✔ 0.21 |
| UI-12 | Modo oscuro sin revisar en las vistas nuevas | Revisión y ajustes | App | UI-05 | B | Capturas | ◇ D |
| UI-13 | Revisión del catálogo con teclado | Foco y orden de tabulación | App | — | B | E2E | ◇ D |
| UI-14 | Las cifras del informe necesitan explicación | Ayuda breve junto a cada cifra | App | MIG-04 | B | Manual | ◇ E |
| UI-15 | El historial de cambios solo se ve por la API | Historial por vehículo en la app | App | OBS-01 | B | E2E | ◇ E |

## CAT · Catálogo y PDF

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| CAT-01 | El mismo vehículo dos veces en el PDF | Revisión y unión antes de exportar | Cat | MIG-07 | B | E2E | ✔ 0.22 (falta la unión por el dueño) |
| CAT-02 | Vehículos sin fotos en el PDF | Aviso antes de exportar | Cat | — | B | E2E | ◇ D |
| CAT-03 | La portada es siempre la primera foto | Portada elegida por cada vendedor | Cat | FOT-07 | M | E2E | ◇ C |
| CAT-04 | El PDF lleva siempre el mismo contacto | Contacto del vendedor desde su perfil local | Cat | — | B | E2E | ◐ (perfil local; falta por vendedor en el compartido) |
| CAT-05 | Elegir qué va al PDF es lento | Filtros rápidos (disponibles, con fotos) | Cat | — | B | E2E | ◇ D |
| CAT-06 | El PDF no muestra la rebaja | Precio anterior tachado (ahora que el servidor lo guarda) | Cat | MIG-08 | B | E2E | ◇ D |
| CAT-07 | Un vehículo con datos de consulta incompletos (p. ej., guardado por una versión anterior) dejaba en blanco todo el catálogo | Se normaliza al leerlo del teléfono, del servidor y del tiempo real: la fuente que falte cuenta como «no encontrada» | App (inventario.ts, repositorio.ts) | — | B | inventario.test + captura real | ✔ 0.22 |

## OBS · Registros y auditoría

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| OBS-01 | No se sabía quién cambió qué | Historial con dispositivo (`/cambios`) | Srv | — | B | Srv + E2E | ✔ 0.22 |
| OBS-02 | Acciones del panel sin rastro | Auditoría del panel | Pan | — | B | pruebas_admin | ✔ 0.20 |
| OBS-03 | No se sabía desde qué teléfono se pasaron datos | Origen anotado en cada foto y cambio | Srv, App | — | B | Srv | ✔ 0.22 |
| OBS-04 | El historial no se ve en la app | Vista de historial | App | OBS-01 | B | E2E | ◇ E |
| OBS-05 | Los registros no se pueden llevar | Exportar registros desde el panel | Pan | — | B | pruebas_admin | ◇ E |
| OBS-06 | Fallas sin aviso | Notificaciones en el teléfono-servidor | Cmd | — | B | Teléfono | ✔ 0.20 |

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

## DOC · Documentación

| ID | Problema | Beneficio | Componentes | Depende de | Riesgo | Prueba | Estado |
|---|---|---|---|---|---|---|---|
| DOC-01 | Sin auditoría escrita | Auditoría, diagnóstico, plan, escenarios y criterios | Doc | — | B | Revisión | ✔ 0.22 |
| DOC-02 | Mejoras dispersas | Este catálogo | Doc | — | B | Revisión | ✔ 0.22 |
| DOC-03 | Respaldos sin guía | «Respaldos y recuperación» en la guía del teléfono | Doc | RES-* | B | Revisión | ✔ 0.22 |
| DOC-04 | Flujos nuevos sin GIF | GIF del pase, la revisión y el panel (capturas reales con datos inventados) | Doc | — | B | Revisión | ✔ 0.22 |
| DOC-05 | Bitácora sin la v0.22 | Entrada v0.22.0 en CONTEXTO | Doc | — | B | Revisión | ✔ 0.22 |

---

**Resumen:** 118 mejoras · 70 hechas · 6 parciales · 4 pendientes de una acción concreta · 38 en plan (fases B a F).
