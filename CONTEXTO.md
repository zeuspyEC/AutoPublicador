# AutoPublicador — contexto completo del proyecto

> **Para quien llegue nuevo (persona o IA):** este archivo explica qué es el proyecto, por qué existe, cómo
> funciona de inicio a fin, qué decisiones se tomaron y qué se ha hecho. **Empieza por §0 (dónde estamos)**; la bitácora (§11) tiene lo más
> nuevo arriba. Léelo antes de tocar el código. Se actualiza en cada cambio importante.

- **Sitio publicado:** https://zeuspyec.github.io/AutoPublicador/
- **Repositorio:** https://github.com/zeuspyEC/AutoPublicador
- **Carpeta local:** `Documentos\AutoPublicador` (en el PC de desarrollo)

---

## 0. Dónde estamos (actualizado el 2026-12-06, v0.34.0)

> **Para retomar sin más contexto:** lee esta sección, luego las reglas (§6), la arquitectura (§3) y la bitácora (§11,
> **lo más nuevo arriba**). Cada cambio importante actualiza estas partes en el mismo commit.

**Qué hay y dónde corre**

| Pieza | Dónde | Versión | Cómo se actualiza |
|---|---|---|---|
| AutoPublicador (publicaciones de Marketplace), Consulta de placas y Catálogo para clientes (PDF) | GitHub Pages | app 0.34.0 | `git push` → GitHub corre las pruebas y publica (si fallan, no publica) |
| Servidor del negocio (catálogo compartido, fotos y fotos reducidas, AMT, copias) y su panel | Teléfono Android (Galaxy S7 edge) con Termux | servidor 1.6.0, contrato 5, código 0.34.0 | Solo, a la versión publicada, cuando nadie usa la app (§3, «Teléfono-servidor»); a mano: `ssh autopublicador "autopublicador actualizar"` y comprobar con `autopublicador revisar` |
| Puerta pública del servidor (dirección fija del negocio) | Cloudflare Worker `autopublicador-placas.tuprimercarro.workers.dev` | ver bitácora v0.24.0 | `wrangler deploy` en `servidor/` |

**Cómo se llega al teléfono desde la PC** (todo probado el 2026-12-05): `ssh autopublicador` por Tailscale. Si
Tailscale del teléfono se cayó (pasó del 2026-12-04 al 05), el vigilante lo reconecta solo cada 10 min; si no, desde la
misma Wi-Fi: `ssh autopublicador-casa` (SSH de rescate) y ahí `autopublicador revisar`. El panel nunca sale a internet.
La app y el equipo usan la puerta pública; `curl …/_puerta/estado` dice si el teléfono está conectado.

**Estado al 2026-12-05:** teléfono con la app 0.33.0 (las 302 fotos con el encuadre automático, criterio 3: 219 con vehículo, 83 completas —interiores, motores, detalles—, 0 errores; idéntico a la PC), «Todo en orden», Tailscale conectado, Pillow 13 instalado (fotos
reducidas). Catálogo real: 25 vehículos y 302 fotos. PDF del catálogo completo (52 hojas) medido con la app publicada,
el S7 real y las fotos reales: 52 hojas listas en 18 s, 0 fotos rotas y compartir en 0,47 s en la PC; con CPU 4× lenta
~70 s. **Falta medirlo en el celular del dueño** (PDF-17 en `docs/MEJORAS.md`).

**Lo último que se hizo (v0.26 → v0.30): el PDF del catálogo**, porque el dueño lo usa frente a los clientes: peso a
la mitad, nombre del archivo con el cliente y sin tildes, catálogo general o para un cliente, solo el sector del patio,
WhatsApp con el mensaje ya escrito, hojas que nunca se desbordan, hojas preparadas por adelantado, fotos reducidas,
dibujo rápido que de verdad funciona en producción, y compartir al instante. A las motos ya no se les piden
transmisión ni combustible. **v0.31: encuadre automático del vehículo** en miniaturas, vista previa y PDF (abajo, paso 2b),
con ajuste manual por foto. Lo que se aprendió por el camino está en §6 («Cómo se trabaja») y en la bitácora.

**Cómo funciona el PDF por dentro** (lo más delicado del proyecto ahora):

1. `src/catalogo/Hojas.tsx` arma cada hoja A4 en React (794 × 1123 px). Las hojas se miden en la página real y se
   ajustan para no desbordarse: el título del cliente se achica, la nota de la portada se recorta, los motivos de la
   ficha se reducen.
2. Las fotos las pone `src/catalogo/FotoServidor.tsx`: mide su recuadro y pide al servidor `?lado=` = 2 × su lado
   mayor (los mismos píxeles que se dibujan), de a 8 a la vez en el orden de la página (el túnel rechaza más de ~200
   pedidos a la vez) y con reintentos a los 2, 4 y 8 s. Las miniaturas piden `?lado=360`.
2b. **Encuadre del vehículo** (v0.31; solo automático desde v0.33): el servidor analiza cada foto en segundo plano con YOLOX-tiny (Megvii, Apache-2.0)
   en ONNX Runtime, en el propio S7 (0,55 s por foto; `servidor-local/encuadre.py`), y guarda en `fotos.encuadre` el
   rectángulo del vehículo protagonista con margen. Criterio medido foto por foto con las 302 fotos reales (v0.33,
   `protagonista()`): puntaje ≥ 0,6 (≥ 0,45 si es grande, entero y central) y ≥ 4 % de la foto; **foto de cerca**
   (interior, puerta abierta, tablero, motor, rueda: «un carro» que toca 3-4 bordes y llena ≥ 50 %, desde 0,3) → foto completa;
   **vehículo cortado por el borde y lejos del centro** → es de fondo, no cuenta. Si no hay vehículo claro, la foto se
   muestra completa y centrada: nunca un recorte equivocado. Entra por donde entre (editor, cola sin conexión, migración,
   restaurar un vehículo, devolver de «Quitados», restauración completa) queda «falta analizar» y la tarea de fondo la
   analiza sola, una vez (sube `VERSION_ENCUADRE` → todas se analizan de nuevo, una sola vez). La app (`objetos.ts`: `recorteFoto`) elige para cada recuadro el
   recorte más chico de su proporción que contiene ese rectángulo, centrado en él, sin salirse de la foto, sin acercar
   más de 2,5× ni por debajo del 85 % de los píxeles que se dibujan (pide al servidor la resolución que hace falta).
   La foto original nunca se toca (las reducidas `?lado=` son copias aparte). **No hay ajuste a mano** (decisión del
   dueño, v0.33: subir las fotos debe bastar). Miniaturas, vista previa y PDF usan el mismo encuadre y el mismo
   `recorteFoto`; en el PDF, las fotos con recorte se pintan encima con ese mismo recorte.
3. `src/catalogo/pdf.ts` dibuja cada hoja como un SVG con sus clases y las reglas de estilo de la app **en CDATA** (el
   CSS publicado trae «<»), con las letras y el logo incrustados. Las fotos de los recuadros que solo tienen la foto
   (hoja de fotos) NO van en el SVG: se recortan y reescalan con `createImageBitmap` fuera del hilo principal y se
   pintan encima con las mismas esquinas, ajustadas a píxel. La foto principal de la ficha sí va en el SVG (lleva
   «+12 fotos» o «Reservado» encima). Si el dibujo rápido falla, se usa html-to-image y se avisa en la consola.
4. La hoja se dibuja en un `OffscreenCanvas` al doble de resolución y pasa sin copiarse a `codificar.worker.ts`, que en
   otro núcleo la separa en dos capas: el fondo en JPEG 0,8 (con el hueco de las fotos en blanco) y cada foto a 1,5× y
   0,75. Como mucho 2 hojas esperando compresión (memoria).
5. Cada hoja se guarda con la **huella de su HTML**, en memoria y en IndexedDB (`ap.pdf`, hasta 200 hojas). Si cambia
   el cliente, un precio o el sector, solo las hojas afectadas cambian de huella y se vuelven a dibujar. Las fotos del
   teléfono (`blob:`) entran en la huella por su id (`objetos.ts`).
6. `AvisoPreparado` (en `Catalogo.tsx`) prepara en segundo plano lo que falta y, con todas las hojas listas, arma
   también el PDF completo con jsPDF; «Compartir» lo entrega de una. Si armarlo tarda más de 4 s, Chrome ya no deja
   abrir el menú de compartir, y el botón pasa a «PDF listo: tocar para compartir».

**Pendientes y propuestas que el dueño aún no confirmó**

- **Auditoría completa de inicio a fin** con revisores independientes (pedida por el dueño el 2026-12-05): botones que no
  hacen nada, fallas provocadas a propósito, sincronía y trazabilidad.
- Medir el PDF en el celular del dueño con el catálogo real (PDF-17).
- Fase E: historial de cambios visible en la app. Fase F: copia automática fuera del teléfono (el destino lo decide el
  dueño; propuesta: copia nocturna al PC).
- Túnel con nombre (dominio propio) para quitar el límite de pedidos del túnel gratuito (PDF-18).
- Tapar la clave en `autopublicador estado`, alertas del servidor, una clave por vendedor, versiones publicadas de
  ServidorMovil.
- Regrabar el GIF del catálogo del README (`docs/media/catalogo.gif`) con la pantalla nueva del PDF (perfil de prueba).
- CRM, respuestas rápidas y precio sugerido (§10).

**Cómo se trabaja aquí** (además de §9; lo aprendido a golpes):

- Antes de subir: `npm run verificar` (5 pasos; el gancho pre-push lo corre solo).
- **Lo que tiene que ver con el PDF, el rendimiento, las fotos o el trabajo sin conexión se prueba con la app
  COMPILADA (`vite preview` o la publicada) y con el catálogo REAL del servidor por la puerta pública** (procedimiento
  en `docs/AUDITORIA-Y-PLAN.md` §8). En la v0.28 se midió con datos inventados en `npm run dev` y todo parecía rápido:
  publicado, el dibujo rápido fallaba siempre y, con fotos reales, el túnel rechazaba la mitad.
- **Antes de optimizar, medir dónde se va el tiempo** (traza de rendimiento de Chrome con CPU 4× lenta y, si hace falta,
  las muestras por función). En la v0.30 la traza mostró que lo lento no era lo que se suponía.
- **Calidad del PDF:** se compara contra la foto original (error medio por píxel) y los bordes con zoom; «se ve bien» no
  basta. El dueño revisa cada detalle.
- Nada se da por bueno en Android sin probarlo en el teléfono real. No se simula ni se «mockea» lo que se puede probar
  de verdad.
- La clave del negocio nunca va en un comando, un mensaje ni un archivo del repositorio: para usarla en una prueba se
  copia a un archivo temporal, se carga en el navegador y se borra; al terminar se quita del navegador de pruebas.
- No se dejan servidores corriendo en la PC. En Windows, al detener `npx vite` queda un `node` escuchando en 5173/4173:
  hay que cerrarlo (`netstat -ano | grep 5173` y `taskkill`).

## 1. Qué problema resuelve

Vendedores de autos usados en Quito publican cada vehículo en **Facebook Marketplace**. Redactar un buen título
y una buena descripción para cada carro toma tiempo y las publicaciones que mejor funcionan siguen un patrón
(ver §4). AutoPublicador hace que el vendedor **escriba unos pocos datos del carro** y obtenga al instante
**varias opciones de título y de descripción** listas para copiar y pegar, con datos técnicos **reales**
(investigados y con fuente, nunca inventados) y con su contacto en un formato que Facebook no oculta.

Con el tiempo se sumaron la **Consulta de placas** (datos oficiales del SRI, la ATM y la AMT), el **Catálogo para
clientes** (PDF con fotos, fichas y valores pendientes) y un **servidor propio en un teléfono** que comparte el
catálogo y las fotos con todo el equipo. Fuera de alcance por ahora: respuestas a clientes, CRM y agenda de citas
(ver §10, hoja de ruta).

## 2. Requisitos

### Funcionales
| Id | Requisito | Estado |
|---|---|---|
| RF1 | Al primer uso pedir **nombre** y **celular** del vendedor (y opcionalmente horario); usarlos en las plantillas. Varios vendedores pueden usar la app, cada uno en su dispositivo. | ✅ |
| RF2 | Entrada de **texto libre** con la información básica del vehículo; un botón genera todo. | ✅ |
| RF3 | **Extraer** del texto: marca, modelo, versión, año (también «del 98», «año 92»), motor, transmisión, combustible, kilometraje, precio y precio anterior, matrícula y cero multas, procedencia, puertas, tracción, color, equipamiento, estado, negociable, recibe cambio, a toda prueba. | ✅ |
| RF4 | **Investigar** datos reales del modelo en fuentes públicas y **autocompletar** los campos vacíos cuando el dato es inequívoco; mostrar cada dato con su **fuente** y permitir aplicarlo con un toque. | ✅ Wikipedia · ✅ Google (opcional, con clave) |
| RF5 | Detectar inconsistencias (año fuera del período de producción, motor que no existió para el modelo) y avisar. | ✅ |
| RF6 | Generar **varias variantes de título** y **de descripción** basadas en las publicaciones que funcionaron. | ✅ 8 títulos + 5 condicionales · 12 descripciones |
| RF7 | El **teléfono nunca aparece limpio** (Facebook lo cambia por asteriscos): se separa con guiones, puntos, diagonales, mixto o emojis. | ✅ |
| RF8 | Ubicación general fija: **Sector El Inca (Norte de Quito)**, sin dirección exacta (para que el cliente escriba). Editable en Ajustes. | ✅ |
| RF9 | Todo **editable**: campos del vehículo, textos generados, beneficios ofrecidos. | ✅ |
| RF10 | **Copiar** con un toque (título, descripción, precio). | ✅ |
| RF11 | **Historial** de publicaciones guardadas para reutilizarlas. | ✅ |
| RF12 | **Consulta por placa** (SRI): marca, modelo (con versión, motor, puertas y transmisión del modelo registrado), año, cilindraje, color, país, clase, matrícula y valores pendientes. Sin datos del propietario. Si el navegador no puede consultar el SRI, respaldo: abrir la consulta y **pegar** el resultado (JSON o texto). | ✅ |
| RF13 | **Pegar lo copiado de Google** (sin API): se extraen motor, transmisión, tracción, potencia, torque, consumo, velocidades y pasajeros. | ✅ |
| RF14 | **Corrección de errores de tipeo** del modelo («Alegro» → «Allegro») y nombres comerciales de Ecuador → artículo internacional (Allegro → Mazda 323). | ✅ |
| RF15 | **Diagnóstico de la clave de Google** en Ajustes (modelos permitidos, prueba con y sin búsqueda, motivo exacto de cada error). | ✅ |
| RF17 | **Historial de placas consultadas** (placa, resumen, datos y avisos del SRI) para crear otra publicación sin volver a consultar.  Desde v0.20.3 también las consultadas **solo por consultar** en «Consulta de placas» y en el catálogo (casilla «Guardar también todas las placas que consulto» en Historial y en la consulta, activada por defecto; `servicios/registroPlacas.ts`). | ✅ |
| RF18 | **Motos**: marcas frecuentes, cilindraje en cc, clase «Moto» y redacción adecuada. | ✅ |
| RF19 | **La placa manda**: con placa, los datos de identidad del SRI (marca, modelo, año, motor, color, procedencia, matrícula, clase) reemplazan lo escrito en el texto; se muestran las diferencias y se puede volver al texto. Wikipedia y Google investigan el modelo que registra el SRI. | ✅ |
| RF20 | **Servidor de placas propio** (`servidor/`, Cloudflare Worker) para consulta automática desde cualquier navegador; solo datos del vehículo. | ✅ publicado: https://autopublicador-placas.tuprimercarro.workers.dev (cuenta Cloudflare propia del usuario, proyecto independiente de AutoLab) |
| RF21 | **Etiquetas para Marketplace** (`dominio/marketplace.ts`): hasta 20 etiquetas de búsqueda sacadas de los datos (marca, modelo, año, tipo deducido del modelo, ciudad de la ubicación, transmisión, casillas y etiquetas propias), las 7 primeras recomendadas; se copian una a una tocándolas o todas juntas, siguen cada cambio en vivo y el historial también las copia. Nunca mencionan financiamiento. | ✅ |
| RF22 | **Apariencia** (`servicios/tema.ts`, Ajustes): tema Automático (el del teléfono), Claro u Oscuro y letra Normal o Grande; se aplica al instante, sin destello al abrir (`index.html` lo aplica antes de cargar) y la barra del navegador acompaña. Contraste WCAG AA medido en todas las pantallas y en los dos temas (`pruebas/e2e/apariencia.cjs`). | ✅ |
| RF23 | **Historial de trabajo** (`dominio/historial.ts`): buscar (placa, marca, modelo, año, color), estado de venta Disponible / Reservado / Vendido con filtro y conteo, «guardada hace…» y recordatorio de volver a subir a los 7 días, duplicar, eliminar con «Deshacer». Buscador de placas. | ✅ |
| RF24 | **Mis respuestas rápidas** (Ajustes): el vendedor escribe las suyas con campos `{vehiculo}`, `{precio}`, `{telefono}`, `{nombre}`, `{ubicacion}`, `{horario}` que se llenan con el vehículo en pantalla. | ✅ |
| RF25 | **Copia de seguridad** (`dominio/respaldo.ts`): copiar o descargar todo y restaurarlo en otro teléfono, navegador o en la app instalada (APK); al restaurar se suman las publicaciones y placas que falten, sin borrar nada. La clave de Google no viaja en el respaldo. | ✅ |
| RF27 | **Consulta de placas** (página propia `/placas/`): ficha del SRI, verificación cruzada SRI ↔ ATM Guayaquil (marca, modelo, año), valores pendientes con desglose, historial de pagos y traspasos, impuesto ambiental, revisiones técnicas de ATM desde 2016, accesos a ANT/AMT/CTE (no se dejan leer desde otro sitio), informe para copiar/WhatsApp/imprimir, enlace `?placa=`, recientes y tema. | ✅ |
| RF28 | **Catálogo para clientes** (página propia `/catalogo/`): lista «PLACA -> PRECIO» (también trae del historial las publicaciones con placa y precio) → datos oficiales SRI + ATM → filtros por precio, marca/modelo, año y «sin deudas» → PDF A4 con la marca del negocio (portada con índice, una ficha por vehículo: ficha técnica, valores pendientes del SRI, resumen del precio con «deudas aparte/incluidas», razones solo con hechos, foto opcional guardada en el teléfono, marca de agua) **idéntico a la vista previa**, enlaces tocables a WhatsApp y al SRI, y lista de texto para WhatsApp. El número sale del perfil guardado en el teléfono; el nombre del vendedor nunca aparece. En la app instalada el PDF se comparte con el menú de Android (GeneradorAPK: puente `compartirArchivo`). | ✅ |
| RF29 | **Servidor propio** (`servidor-local/servidor.py`, Python + aiohttp, sin servicios de pago): mismas rutas que Cloudflare (`/consulta`, `/amt`, `/placa`) con SRI directo (respaldo Cloudflare si la red lo filtra), ATM y **AMT Quito** (solo responde desde Ecuador); catálogo y **fotos** en SQLite + carpetas; **tiempo real** por WebSocket; clave de acceso; también sirve la app en la red Wi-Fi. La app lo usa si está configurado (`ap.servidor`); si no, todo sigue en el teléfono (`catalogo/repositorio.ts`: misma interfaz local/servidor). Migrar = cambiar la dirección. Guía: `servidor-local/LEEME.md`. Ideas: `RECOMENDACIONES.md`. | ✅ |
| RF30 | **Títulos por tipo** (`GRUPOS_TITULO` en `plantillas.ts`): Nuevo precio, Vendo, Vendo o cambio, Oportunidad, Remate, Llévate, Buen precio, Se vende ya, De contado, Papeles y confianza, Equipado, Pregunta, Directo y Lo destacado, cada uno con 2–4 redacciones (≈45). **Todos llevan el precio y el número** (el recorte quita lo opcional, nunca vehículo, precio ni teléfono); pestañas por tipo en la app. | ✅ |
| RF32 | **PDF del catálogo impecable y al instante** (v0.26–v0.30): «Catálogo general» o «Para un cliente»; nombre del archivo con el cliente y la fecha, sin tildes; solo el sector del patio; WhatsApp de cada ficha con el vehículo y la placa ya escritos; ninguna hoja se desborda; hojas preparadas por adelantado y guardadas (IndexedDB); compartir en menos de 1 s con todo listo. Detalle técnico en §0. | ✅ |
| RF34 | **Vehículo entero y centrado en cada foto** (v0.31): encuadre automático en el servidor (YOLOX-tiny, local, sin servicios externos) para miniaturas, vista previa y PDF, con ajuste manual por foto que manda sobre el automático. Detalle en §0, paso 2b. | ✅ |
| RF33 | **Fotos al tamaño que se muestran** (v0.29): el servidor entrega `?lado=N` (lado corto en N px) para el PDF y las miniaturas; la original no se toca. | ✅ |
| RF31 | **Un solo dato para todo el ecosistema** (`dominio/sincronia.ts` + `servicios/sincronizar.ts`): misma placa = mismo vehículo en AutoPublicador, su historial y el catálogo (local o servidor propio). Precio, **precio anterior** (rebaja detectada sola al bajar el precio; anunciada en títulos, descripciones, respuestas, PDF y WhatsApp), kilometraje, color, versión, transmisión, combustible, puntos a favor y las **correcciones de la ficha** (marca, modelo, año, cilindraje, carrocería, puertas, tracción, país) viajan al instante en los dos sentidos; solo se aplica lo que cambió y nada si ya es igual (sin bucles). | ✅ |
| RF26 | **Comodidades**: copiar título + descripción, enviar por WhatsApp, contador de caracteres, última pestaña recordada, aviso sin conexión, «Ir arriba», vibración al copiar, «Nuevo vehículo» con «Deshacer». | ✅ |
| RF16 | **Comentarios y respuestas rápidas** para la publicación (disponible, cita, precio, cambio, papeles, horario, subir). | ✅ |

### No funcionales
- Uso principal desde el **celular** (diseño móvil, botones ≥ 44 px, modo oscuro).
- **Sin costos ni servicios de pago:** sitio estático en GitHub Pages; sin servidor del negocio todo queda en el navegador
  (localStorage e IndexedDB); con él, catálogo y fotos viven en un teléfono Android propio (Termux) y se llega por una
  puerta gratuita de Cloudflare. Sin servicios de Google (decisión del dueño).
- **Nada inventado:** las plantillas omiten las líneas sin datos; lo investigado se marca con su fuente.
- Control de versiones con commits por etapas y despliegue automático probado (CI).

## 3. Arquitectura

```mermaid
flowchart LR
  U[Vendedor<br/>celular o PC] -->|texto libre| A[Analizador<br/>dominio/analizador.ts]
  A -->|campos + origen «texto»| F[Formulario editable]
  A --> W[Wikipedia ES/EN<br/>servicios/investigador.ts]
  A -->|si hay clave| G[Google vía Gemini<br/>con búsqueda de Google]
  W -->|hallazgos con fuente| F
  G -->|hallazgos con fuente| F
  F --> P[Plantillas<br/>dominio/plantillas.ts]
  PERFIL[Perfil y ajustes<br/>localStorage] --> P
  P -->|8 títulos · 6 descripciones| R[Resultados<br/>copiar / editar / guardar]
  R --> H[Historial<br/>localStorage]
```

| Capa | Archivos | Responsabilidad |
|---|---|---|
| Dominio (puro, probado) | `src/dominio/tipos.ts`, `catalogo.ts`, `analizador.ts`, `telefono.ts`, `plantillas.ts` | Entender el texto, formatear el teléfono, redactar las variantes |
| Servicios | `src/servicios/wikitexto.ts` (lectura de fichas), `investigador.ts` (Wikipedia + Google), `almacen.ts` (localStorage, copiar) | Datos externos y persistencia |
| Interfaz (React) | `src/App.tsx`, `src/componentes/*.tsx`, `src/index.css` | Flujo en 4 pasos, ajustes, historial |
| Servidor | `servidor/src/index.js`, `servidor/wrangler.toml` | `/placa/X`: SRI para la app · `/consulta/X`: SRI + ATM Guayaquil para la página de placas (CORS solo para zeuspyec.github.io, sin datos personales, caché 6 h, `?nuevo=1` la salta) |
| Consulta de placas | `placas/index.html`, `src/placas/*` | Segunda página del mismo sitio: informe completo de una placa |
| Catálogo y PDF | `catalogo/index.html`, `src/catalogo/*`: `Catalogo.tsx` (pantalla), `Hojas.tsx` (hojas A4), `pdf.ts` (dibujo, huella, caché, armado), `FotoServidor.tsx`, `codificar.worker.ts`, `repositorio.ts` (misma interfaz local o servidor, cola sin conexión), `inventario.ts` (fichas, filtros, cuentas), `marca.ts` (contacto del negocio) | Tercera página: inventario compartido y PDF para clientes |
| Servidor del negocio | `servidor-local/servidor.py` (API, SQLite, fotos, tiempo real), `admin.py` (panel), `respaldos.py` (puntos y copias), `datos.py` (bitácora e indicadores), `encuadre.py` (vehículo de cada foto), `comun.py` | Corre en el teléfono (Termux) o en una PC |
| Teléfono-servidor | `servidor-local/android/autopublicador` (comando: instalar, vigilantes, actualizar, revisar, respaldos, túnel, Tailscale), `arranque.sh`, `instalar.sh` | Encendido 24/7 con arranque automático (guía: `servidor-local/android/LEEME.md`) |
| Puerta pública | `servidor/src/puerta.js` (Worker) | Dirección fija https; reenvía solo las rutas de la app por el túnel del teléfono |
| Trabajo sin conexión | `public/sw.js`, `src/servicios/sinConexion.ts`, `recargarSiFalta.ts`, `archivos-app.json` (generado al compilar) | La app abre sin señal; guarda todos los archivos de cada versión y la anterior |
| Despliegue | `.github/workflows/desplegar.yml`, `vite.config.ts` (`base: /AutoPublicador/`), `version.txt` | Pruebas → build → GitHub Pages; el teléfono sigue `version.txt` |

```text
Teléfonos del equipo ──► app en GitHub Pages ──https──► puerta (Cloudflare Worker) ──túnel de salida──► teléfono-servidor
   (navegador o APK)        (React, sin servidor)         dirección fija del negocio      (cloudflared)       Galaxy S7 + Termux:
   catálogo local,                                        solo rutas de la app                                 servidor.py :8790
   cola sin conexión,                                     (~200 pedidos a la vez)                              SQLite + fotos +
   hojas del PDF (IndexedDB)                                                                                   fotos-reducidas
PC de desarrollo ──── Tailscale (cifrado) ──► SSH :8022 y panel :8799 del teléfono (nunca por internet)
                └──── misma Wi-Fi ──► `ssh autopublicador-casa` (rescate si Tailscale cae)
```

**Tecnologías:** React 19 + TypeScript + Vite 8, Vitest para pruebas, GitHub Actions + GitHub Pages. En el navegador
además: jsPDF (armar el PDF), html-to-image (solo las fuentes y el respaldo del dibujo), lucide-react (íconos). Servidor:
Python 3.14 + aiohttp; Pillow (paquete de Termux) para las fotos reducidas; numpy + ONNX Runtime (paquetes de Termux) y
el modelo YOLOX-tiny (Apache-2.0, `~/autopublicador/modelos/`, SHA-256 comprobada) para el encuadre; SQLite; cloudflared; Tailscale.

## 4. Patrón de las publicaciones que funcionan (base de las plantillas)

Se analizaron 5 publicaciones reales vendidas (capturas en `referencias/capturas/`, **no se suben al
repositorio** porque contienen nombre, teléfono y placa de terceros). Patrón común:

**Título:** gancho en mayúsculas («VENDO//CAMBIO», «VENDO DE OPORTUNIDAD», «🔥») + MARCA MODELO VERSIÓN +
motor («1.6L») + año + papeles («AL DÍA 2025», «PAPELES AL DÍA») + argumento («A TODA PRUEBA», «FULL EQUIPO /
TECHO + PANTALLA») + emojis 🔥💥✅💯🚗.

**Descripción (bloques):**
1. Gancho: «¡Se vende o se cambia!», «¡EL MEJOR PRECIO LO CONSIGUES AQUÍ!», «TODOS LOS PRECIOS CON DESCUENTO».
2. 💎 Detalles con ✅: Marca/Modelo, Año (Procedencia), Matrícula (Cero multas), Equipamiento, Mecánica.
3. 🤝 Beneficios con ✅: negociable en el patio, recibimos trae tu auto o moto (ver pagos), garantía, entrega
   inmediata, trae a tu mecánico, escritura directa en notaría.
   **Pagos (fijo en todas las plantillas):** solo contado (efectivo o tarjeta), auto o moto como parte de pago,
   NO se da financiamiento. **Teléfono:** en todos los títulos y dos veces en cada descripción (inicio y final).
4. Cierre: 📍 ubicación general (Sector El Inca, Norte de Quito), ⏰ horario, 👨‍💼 nombre «Vendedor Autorizado
   💯», 📲 teléfono, «pide tu cita a nombre de…».

**Plantillas implementadas** (`plantillas.ts`): títulos `gancho-cambio`, `full-equipo`, `oportunidad`,
`explosion`, `directo`, `recibo-auto`, `traspaso`, `equipado`; descripciones `completa`, `contacto-primero`,
`descuento`, `corta`, `ficha` (nueva, técnica) y `conversacional` (nueva, cercana).

## 5. Flujo de uso (inicio a fin)

```mermaid
sequenceDiagram
  actor V as Vendedor
  participant App
  participant Wiki as Wikipedia
  participant Ggl as Google (Gemini)
  V->>App: Primer uso: nombre, celular, estilo del número, horario
  V->>App: Texto: «Peugeot 206 XT 1.6 2008 techo pantalla $4990…»
  App->>App: Analiza el texto → campos (origen «texto»)
  par Investigación en paralelo
    App->>Wiki: Ficha del modelo (ES e EN)
    Wiki-->>App: Carrocería, tracción, transmisión, motores, período…
  and
    App->>Ggl: Ficha de esa versión y año (solo si hay clave)
    Ggl-->>App: JSON + páginas consultadas
  end
  App->>App: Autocompleta campos vacíos con dato único; avisa inconsistencias
  App-->>V: 8 títulos + 6 descripciones (teléfono separado)
  V->>App: Corrige campos / aplica datos / edita texto
  V->>App: Copiar título, descripción y precio → pega en Marketplace
  V->>App: Guardar en historial
```

## 6. Reglas importantes

- **Teléfono:** se normaliza (+593 → 09…) y se valida (10 dígitos, empieza con 09). Estilos: `0987--654--321`,
  `0987.654.321`, `09/87/65/43/21`, `09-87.654/321`, emojis. La interfaz avisa si un texto editado a mano deja
  7+ dígitos seguidos. Prueba: «ningún estilo deja el número limpio».
- **Nada inventado:** las plantillas solo escriben líneas con datos presentes. La investigación solo
  autocompleta un campo **vacío** cuando hay **una sola opción** (p. ej., tracción delantera); si hay varias
  (manual/automática), decide el vendedor con un toque. Cada dato lleva su fuente y un enlace.
- **Origen de cada campo** visible: «de tu texto», «Wikipedia», «Google», «editado».
- **Ubicación:** solo la general (Sector El Inca, Norte de Quito).
- **Catálogo:** marcas/modelos frecuentes en Ecuador; si solo se escribe el modelo se deduce la marca más común
  («Vitara» → Chevrolet). Modelos que son palabras comunes («uno», «premio», «río») solo se aceptan con la marca.

**Catálogo y PDF** (reglas del dueño, con su motivo):

- **Lo que recibe el cliente (PDF y lista de WhatsApp):** muestra solo el **sector** del patio (p. ej. «El Inca»),
  nunca la dirección exacta. El campo «Sector (sin la dirección exacta)» avisa si se escribe una dirección
  (`pareceDireccion`). **Por qué:** el cliente tiene que escribirle al vendedor para agendar la visita, y así el
  vendedor sabe que la venta vino por su catálogo. El número de cada ficha abre WhatsApp con el vehículo y la placa
  ya escritos.
- **PDF impecable:** ningún texto se sale ni se parte (el número, el pie, la banda de la portada), sea cual sea el
  cliente, el sector o los precios. El dueño revisa cada detalle y sus clientes también: se comprueba midiendo la
  hoja real.
- **Compartir al instante:** el dueño envía el PDF mientras está con el cliente. No puede depender de esperar a que
  se dibujen las hojas.
- **Nombre del archivo sin tildes ni eñes:** WhatsApp y Android las cambian por «_» («Cat_logo»). Dentro del PDF sí
  van con tilde. Hay dos opciones: «Catálogo general» y «Para un cliente». Escribir «catálogo completo» como nombre
  cuenta como general.
- **Motos:** con placa siempre son a gasolina (las eléctricas no se matriculan) y la caja no se pregunta. Nunca se
  les piden transmisión ni combustible (`vehiculoEsMoto`, `esMoto`). Tampoco tienen puertas ni tracción.
- **Sin financiamiento** en ningún texto.
- **Fotos: todo automático.** El usuario solo sube las fotos; el servidor detecta el vehículo, lo encuadra y prepara las
  versiones reducidas. No se agregan pantallas, botones ni pasos para recortar, mover o confirmar fotos (decisión del
  dueño, v0.33). Si no hay un vehículo claro, la foto va completa: nunca un recorte equivocado. Los criterios del
  detector se cambian solo con evidencia de las fotos reales (todas las detecciones, revisadas foto por foto).

## 7. Investigación de datos reales

| Fuente | Qué aporta | Costo / requisitos |
|---|---|---|
| Wikipedia (es) | Fabricante, período de producción por país, tipo, carrocerías, tracción, transmisiones, peso, largo, resumen | Gratis, sin clave. Cabecera `Api-User-Agent` (Wikipedia responde 429 sin identificación) |
| Wikipedia (en) | Lista de motores (cilindradas) y combustible (gasolina/diésel) | Igual |
| SRI por placa (`BaseVehiculo/obtenerPorNumeroPlacaOPorNumeroCampvOPorNumeroCpn` + `ConsultaRubros/obtenerPorCodigoVehiculo`, los mismos de ECPlacas) | Datos oficiales del vehículo y su matrícula | Gratis. Si el navegador no puede consultarlo (CORS o servicio caído), el vendedor abre el enlace de datos y pega el resultado |
| Google vía Gemini (modelo elegido de la lista real de la clave; herramienta `google_search`) | Datos de la versión y año exactos en Ecuador con las páginas consultadas. Si el plan no permite la búsqueda (error 429, cuota 0 en proyectos gratuitos), usa el modelo **sin búsqueda** y lo marca «verificar» | Clave de Google AI Studio en Ajustes (solo en el navegador). Botón «Probar clave» |
| Texto copiado de Google | Lo que el vendedor copia de la búsqueda (sin API ni clave) | Gratis |

**Fuentes descartadas:** el servicio de la ANT en axiscloud responde «ALLOW_DOMAIN NO AUTORIZADO» a otros sitios; saltarse ese bloqueo sería suplantar a otro sitio, por eso no se usa. Leer los resultados de Google directamente desde la app no es posible (Google y el navegador lo bloquean); la alternativa es «pegar lo copiado». Datos del propietario: nunca se usan.

La lectura de fichas (`wikitexto.ts`) respeta el anidamiento de `{{…}}` y `[[…]]`, resuelve enlaces antes que
plantillas, convierte `{{ubl|…}}`, `{{convert|…}}`/`{{convertir|…}}` y `&nbsp;` (casos reales que fallaban).

## 8. Pruebas

- `npm run verificar` — lo que corre antes de cada subida: tipos, 477 pruebas de la app (+8 omitidas), servidor del
  teléfono, panel, respaldos, comandos del teléfono y restaurar/importar con datos de prueba.
- `npm test` — pruebas unitarias (analizador con los casos de las publicaciones reales, teléfono, plantillas, fichas
  de Wikipedia, catálogo, PDF, pendientes, sincronización…).
- `npm run test:integracion` — 3 pruebas contra Wikipedia real (Peugeot 206, año fuera de producción, Chevrolet
  Vitara → Suzuki Vitara).
- E2E en `pruebas/e2e/*.cjs` (Chrome real a 390 px): `placas`, `apariencia`, `tiempo-real`, `etiquetas`, `etiquetas-fb`, `sugerencias`, `deuda`, `lote`.
  El desbordamiento se mide con `max(scrollWidth, innerWidth) <= 391`: en modo celular Chrome agranda `innerWidth` si algo se sale.
- Prueba de punta a punta en Chrome a 390 px (celular): perfil con validación, generar, autocompletado desde
  Wikipedia, aplicar un dato, cambiar de plantilla, copiar al portapapeles, historial, recarga con persistencia,
  sin desbordamiento horizontal, sin errores de consola.
- CI: cada push ejecuta pruebas y build; si fallan, no se publica.
- **PDF con el catálogo real** (rendimiento, fotos, calidad): no hay prueba automática que lo reemplace; procedimiento
  y cifras de referencia en `docs/AUDITORIA-Y-PLAN.md` §8.

## 9. Cómo trabajar en el proyecto

```bash
npm install
npm run dev            # http://localhost:5173/AutoPublicador/ (desarrollo: el CSS y el código NO son los publicados)
npm run verificar      # antes de subir (lo corre el gancho pre-push): tipos, app, servidor, panel, respaldos, comandos
npm test               # solo pruebas de la app
npm run test:integracion
npm run build && npx vite preview   # la app compilada, igual que la publicada (puerto 4173)
git push               # despliega solo (GitHub Actions → Pages); el teléfono la toma cuando nadie usa la app

ssh autopublicador "autopublicador revisar"   # el teléfono-servidor (Tailscale); rescate en la Wi-Fi: autopublicador-casa
```

**Mapa de la documentación:** `README.md` (uso) · este archivo (todo, empezando por §0) · `docs/AUDITORIA-Y-PLAN.md`
(auditoría, plan, criterios y cómo medir) · `docs/MEJORAS.md` (mejoras con estado) · `docs/DATOS-Y-KPIS.md` (bitácora de
eventos e indicadores) · `docs/AUDITORIA-UX.md` · `docs/REVISION-DUPLICADOS.md` · `servidor-local/LEEME.md` y
`servidor-local/android/LEEME.md` (servidor y teléfono) · `servidor/README.md` (puerta) · `RECOMENDACIONES.md` (histórico).
Fuera del repositorio: `Documentos\ServidorMovil` (contexto del teléfono-servidor y su estado).

Normas del autor: commits por etapas con mensajes en español, sin atribución de IA; no subir capturas con datos
de terceros, `.env` ni claves; mantener este archivo al día (sección 11).

**Presentación:** el `README.md` lleva pasos claros y **GIFs grabados de la app real** (`docs/media/`, Chrome a 390 px,
perfil de prueba con `0987654321`, sin datos personales). Cuando cambie algo visible, se vuelven a grabar. Lo mismo
vale para los demás proyectos (índice general: `Documentos\ProyectoGeneral\PROYECTOS.md`, solo local).

## 10. Hoja de ruta (propuesta)

> Lista completa y priorizada de 100 funcionalidades con el servidor propio: [RECOMENDACIONES.md](RECOMENDACIONES.md).

> **Desde v0.22:** auditoría, diagnóstico, plan por fases, escenarios y 25 criterios de aceptación en
> [docs/AUDITORIA-Y-PLAN.md](docs/AUDITORIA-Y-PLAN.md); 167 mejoras con estado en [docs/MEJORAS.md](docs/MEJORAS.md).
> Sin servicios de Google (decisión del dueño): todo lo compartido vive en el servidor propio.

1. ✔ **Sin conexión (fase B, v0.23):** cola persistente de cambios, sincronización incremental y conflictos visibles (nunca gana el último).
2. ✔ **Fotos por vendedor (fase C, v0.24):** repertorio compartido y selección propia de cada vendedor, con procedencia.
3. **CRM:** clientes interesados por publicación, estados (nuevo, contactado, cita, vendido), **agenda de
   citas** y recordatorios; entrada en texto libre que el sistema organiza solo («mañana 10am viene Juan a ver
   el Vitara» → cita).
4. **Respuestas rápidas** a mensajes de Marketplace con los datos de cada vehículo.
5. **Precio sugerido** comparando publicaciones similares.
6. ✔ **Identidad del PDF en todas las apps (fase D, v0.23):** azul marino y amarillo, con una sola paleta compartida.
7. **Copia de respaldo fuera del teléfono (fase F)**, cifrada. Pendiente: el dueño decide el destino.
8. **Historial de cambios visible en la app (fase E).**

## 11. Bitácora

> Lo más nuevo arriba. Cada fila: fecha, versión, qué cambió y por qué (con lo medido o probado).

| Fecha | Cambio |
|---|---|
| 2026-12-06 | v0.34.0 (servidor 1.6.0, contrato 5) — **Las placas del catálogo se actualizan solas cada día.** Tarea de fondo del servidor (`actualizar_catalogo`): cada hora mira qué vehículos tienen la consulta oficial de hace más de 24 h y los vuelve a consultar (SRI + ATM y AMT), de a uno y con 20 s de pausa para no frenar al servidor; los vendidos no se consultan. Si el SRI no responde completo, no se toca nada y se reintenta la vuelta siguiente (nunca se borra lo que había por una consulta fallida). El vehículo se lee recién al guardar, así no se pisa lo que un teléfono cambió mientras tanto, y el cambio llega a todos por tiempo real. Si la deuda del SRI subió, queda `deudaAnterior` (cuánto era y cuándo se vio) y la ficha avisa al vendedor «La deuda en el SRI subió de $X a $Y» (solo para él; se quita sola cuando la deuda baja o se paga). `consulta`/`amt` se separaron en `consultar_sri_atm`/`consultar_amt` para reutilizarlos. Se apaga con `AP_ACTUALIZAR_DIARIO=0`. Ficha: chasis y motor tal como los muestra la AMT (inicio y final) y el kilometraje de la última RTV como sugerencia en el editor. **Arreglado antes de publicar:** el editor usaba `kmRtv` y `fecha` sin definirlos (la verificación de tipos fallaba). Pruebas: `ActualizacionDiaria` (servidor) y la alerta de deuda + chasis/motor (app; la suma de la deuda es la misma en Python y en TypeScript). |
| 2026-12-05 | v0.33.0 (servidor 1.5.2, contrato 5, criterio de encuadre 3) — **Encuadre SOLO automático y más preciso.** Decisión del dueño: subir las fotos debe bastar; nada de recortar, mover ni confirmar a mano. (1) Se quitó el ajuste manual entero: `AjustarEncuadre.tsx`, el botón de cada foto, la operación `encuadre` de la cola (si quedó una en algún teléfono se descarta sin enviarse), `PUT /fotos/{placa}/{id}/encuadre` y la lógica «manual» del servidor (lo que quedó de un ajuste a mano se vuelve a analizar solo). (2) Detector afinado con evidencia, sin subir el umbral: se guardaron TODAS las detecciones de las 302 fotos reales y se revisaron en hojas de contacto foto por foto. Foto de cerca (interior, puerta abierta, tablero, motor, rueda: «un carro» que toca 3-4 bordes y llena ≥ 50 %) → foto completa, sin buscar otro vehículo dentro; vehículo cortado por el borde y a ≥ 0,3 del centro → de fondo, no cuenta; vehículo grande, entero y central se acepta desde 0,45. Resultado: cambian 32 fotos y las 32 quedan bien (27 de cerca y 4 con un carro de fondo pasan a foto completa; en 1 se elegía el carro de al lado y ahora el principal); las otras 270 quedan igual. 217 con vehículo, 85 completas. Pruebas nuevas con las cajas reales. (3) Todas las entradas de fotos llegan al análisis automático: subida (editor, cola sin conexión, migración, restaurar un vehículo), restauración completa (al arrancar) y ahora también «devolver de Quitados», que esperaba hasta 10 min. Miniaturas, vista previa y PDF usan el mismo encuadre; la original nunca se toca. Al subir el criterio, el teléfono vuelve a analizar las 302 fotos una sola vez. **Comprobado en producción:** con el criterio 2 el teléfono dio una sola foto distinta a la PC (#231, interior: un carro visto por el parabrisas con 0,62 en el teléfono y menos de 0,6 en la PC, por la diferencia numérica entre las dos instalaciones de ONNX Runtime). Se corrigió de raíz (criterio 3): una foto de cerca se reconoce desde puntaje 0,3 (las 29 fotos con una caja así por debajo de 0,6 eran todas interiores o motores; ningún exterior tiene una), así no depende de ese margen. |
| 2026-12-05 | v0.32.0 (servidor 1.5.1, contrato 5) — **Auditoría completa de inicio a fin, con revisores independientes y fallas provocadas.** Se pidió que no la hiciera uno solo: revisaron por separado seguridad, fallas silenciosas, React y código huérfano/conexiones, y luego se probó en vivo con el servidor apagado a propósito. **Servidor:** fotos «bomba» (más de 40 MP) rechazadas antes de decodificarse; el cuerpo JSON roto da 400 y no 500; la reducción de fotos no se repite a la vez (máx. 2) y registra por qué falla; las fotos se entregan por partes (`FileResponse`) sin bloquear; la tarea de encuadre ya no muere en silencio y, si el MODELO falla, no marca las fotos (reintenta con espera); el modelo se verifica por sha256 al cargarlo; el panel guarda referencia de sus tareas en curso (una restauración no queda «en curso» para siempre). **Comando del teléfono:** solo marca «versión fallida» si falló DESPUÉS de aplicarla (un corte de red se reintenta), falla si no quedaron las dependencias de Python, avisa si no pudo bajar la app, comprueba que la versión esté en la rama principal, y los ajustes por defecto `*_SOLO_TAILSCALE` quedan en 1 igual en bash y en el panel (estaban distintos). **App:** las fotos que no llegan se vuelven a pedir (2/4/8 s y al volver la conexión) y un pedido colgado suelta su turno a los 20 s; el PDF espera las fotos en camino en vez de dibujar recuadros grises, cuenta como «no cargó» las que no pudo incrustar, vuelve a dibujar la hoja que cambió mientras se dibujaba y no arma dos veces el mismo PDF; el trabajador de compresión tiene tiempo límite y se recrea; la huella de cada hoja incluye la versión; la vista previa se repinta al cambiar el encuadre; «Reintentar/Descartar», los conflictos y «Compartir» dicen el error en vez de quedar mudos; el diálogo de encuadre sigue abierto si falla, devuelve el foco, no se queda «pegado» y se usa con teclado. **Falla encontrada probando en vivo:** con el servidor caído, guardar un encuadre dejaba el diálogo congelado ~20 s; ahora responde en 0,1 s, queda «Por subir» y al volver el servidor se envió solo en 11 s (verificado en la base). Pruebas: 128 del servidor, 484 de la app, `npm run verificar` completo. Limpieza (verificada con búsqueda antes de quitar): 5 reglas CSS sin uso (restos de Google y de pantallas viejas), `desdeHistorial` (envoltorio; su prueba pasó a `candidatosHistorial`), un `export` sin uso y el texto que aún sugería «la búsqueda en Google». Se dejó a propósito: html-to-image (incrusta las fuentes del PDF, no es solo respaldo), `.origen.google` (publicaciones antiguas), `GET /cambios` (API de auditoría). Pendiente de acción del dueño: firmar commits / 2FA y desplegar la puerta con firma por tiempo (`wrangler deploy`). |
| 2026-12-05 | v0.31.0 (contrato 5) — **Encuadre automático del vehículo en las fotos + ajuste manual.** Pedido del dueño: en muchas fotos (gran angular, deprisa) el vehículo quedaba pequeño, abajo o a un lado y las miniaturas mostraban cielo y piso. Se evaluaron YOLOX nano/tiny/s (Apache-2.0; YOLOv8 de Ultralytics es AGPL) con las 302 fotos reales: tiny elegido (en la PC 87 ms/foto; en el S7 0,55 s/foto, las 302 en 167 s). Hojas de contacto revisadas a ojo: las 25 fotos principales bien; los falsos «carro» (interiores, motor, balde) tienen puntaje 0,35–0,57 → umbral 0,6. Servidor: `encuadre.py`, columna `fotos.encuadre`, tarea de fondo (un hilo, pausa entre fotos, avisa por tiempo real), `PUT /fotos/{placa}/{id}/encuadre` (manual, «ninguno» o «auto»; lo manual nunca se pisa). Teléfono: `autopublicador` instala `python-numpy` y `python-onnxruntime` de Termux y baja el modelo comprobando su SHA-256; si la versión publicada exige un contrato mayor, el teléfono se actualiza enseguida aunque haya alguien conectado (si no, la app nueva esperaría al servidor y el servidor a que nadie use la app). App: `recorteFoto`/`estiloRecorte` (7 pruebas), `FotoServidor` con recorte y resolución según el acercamiento, PDF que pinta el mismo recorte, `AjustarEncuadre.tsx`, operación `encuadre` en la cola sin conexión y en el modo local. Probado en producción: 302 fotos analizadas (248 con vehículo, 0 errores), miniaturas y hojas del PDF reencuadradas, y en una foto real guardar a mano → foto completa → automático, comprobado en el servidor (volvió a los mismos valores). Pruebas del servidor: 53 (+5). |
| 2026-12-05 | (documentación, sin cambio de versión) — **Revisión de TODOS los .md para que cualquiera retome sin más contexto.** CONTEXTO: §0 reescrita (qué corre dónde, cómo llegar al teléfono también si cae Tailscale, estado real medido, cómo funciona el PDF paso a paso, pendientes y «Cómo se trabaja» con lo aprendido: probar el PDF con la app compilada y el catálogo real, medir antes de optimizar, comparar contra la foto original); arquitectura con el ecosistema completo (catálogo, servidor del teléfono, puerta, trabajo sin conexión) y las dependencias reales; RF32–RF33; requisitos no funcionales corregidos («sin servidor propio» ya no era cierto); §9 con `verificar`, `vite preview`, el acceso al teléfono y el mapa de la documentación. README: el PDF nuevo, la tabla de documentos y por qué no basta probar en `npm run dev`. LEEME del servidor y del teléfono: `?lado=`, Pillow, WebSocket sin la clave en la dirección, 7 copias completas (decía 14), carpetas reales, actualización que espera y Tailscale que se reconecta. Puerta: límite de ~200 pedidos del túnel. MEJORAS: sección PDF (18 filas), FOT-07 y FOT-11 hechas, resumen contado de las filas (167; antes decía 140 en el encabezado y 118 en el resumen). AUDITORIA-Y-PLAN: versión, cifras reales del 2026-12-05, dónde se guardan las hojas del PDF y las fotos reducidas, y el procedimiento para medir el PDF con el catálogo real. Notas de vigencia en AUDITORIA-UX, DATOS-Y-KPIS, REVISION-DUPLICADOS (código nuevo y gemelos a propósito) y RECOMENDACIONES (histórico). ServidorMovil/ESTADO.md con lo comprobado hoy en el teléfono físico. |
| 2026-12-05 | v0.30.0 — **Fotos de a pocas y dibujo con el hilo principal libre (medido con traza y con el catálogo real).** (1) **Límite del túnel**: la vista previa pedía ~290 fotos a la vez y el túnel rápido de Cloudflare admite unas 200 en curso; el resto se rechazaba (120 rotas en los primeros 5 s). Ahora `FotoServidor.tsx` pide de a 8, en el orden de la página (las hojas se completan de la portada al final), con el tamaño justo y reintentos; las miniaturas (perezosas) no esperan turno. Resultado: 0 fotos rotas. (2) **Traza de rendimiento con CPU 4×** (como un celular): el hilo principal estaba ocupado 61,7 de 63,8 s. Lo caro: meter las fotos como base64 en el SVG (SVG de 5,4 MB, ~3,3 s por hoja de fotos) y, al probar pintarlas con el lienzo, el reescalado `drawImage` de calidad alta (14,5 s) y volver a decodificar las fotos (10,5 s). Ahora las fotos de los recuadros que solo tienen la foto (hoja de fotos) se recortan y reescalan con `createImageBitmap` (fuera del hilo principal) mientras se decodifica el SVG, y se pintan encima con las mismas esquinas redondeadas, ajustadas a píxel como el navegador. La foto principal de la ficha (lleva «+12 fotos» o «Reservado» encima) sigue dentro del SVG. (3) La compresión JPEG va en otro núcleo (`codificar.worker.ts`, mismo codificador y calidades); la hoja se dibuja en un `OffscreenCanvas` y se entrega sin copiar (`transferToImageBitmap`); como mucho 2 hojas esperando compresión (memoria). (4) **Calidad comprobada**: comparadas con la foto ORIGINAL de 1600 px reescalada con calidad alta, las fotos del PDF se alejan en promedio 13,8 (antes 15,9) en 19 fotos reales: igual o más fiel; con zoom 6× los bordes y esquinas caen en el mismo píxel. Medido con el catálogo real (52 hojas, 287 fotos) y CPU 4×: todo listo en ~70 s (antes de v0.29 más de 190 s y con fotos rotas; v0.29 sin estos cambios ~110 s). |
| 2026-12-05 | v0.29.0 (servidor: fotos reducidas) — **PDF lento con el catálogo REAL: causas medidas y corregidas.** Medido con los datos reales del teléfono (24 vehículos, 302 fotos de ~400 KB = 120 MB) por la puerta pública, con la versión publicada: a los 189 s había 41 de 52 hojas, 85 fotos rotas en las hojas y 23 de 25 miniaturas sin cargar. Causas: (1) **el dibujo rápido de v0.28 fallaba SIEMPRE en producción**: la compilación reescribe el CSS como `@media (width <= 480px)` y ese «<» invalida el SVG; se usaba en silencio html-to-image (lento y además volvía a bajar todas las fotos). En desarrollo el CSS no se reescribe, por eso la prueba local no lo mostró. Ahora el CSS va en CDATA y si algo falla se avisa en la consola. (2) **Todas las fotos a 1600 px por internet**: el teléfono las sube por el internet de la casa (~2 MB/s medido, ~1 s por foto). El servidor ahora entrega `?lado=N` (lado corto en N px, múltiplos de 120; Pillow de Termux, versión guardada en `fotos-reducidas/` fuera de `datos`: no entra en respaldos y se borra con la foto). Cada foto de las hojas mide su recuadro y pide 2× su lado mayor (los mismos píxeles que se dibujan: sin diferencia al hacer zoom); las miniaturas piden 360. Medido en el S7: 552 KB → 261 KB (lado 840) y 47 KB (lado 360). (3) **Fotos que fallaban quedaban rotas**: ahora se reintentan solas (2, 4 y 8 s). Medido: 41 rotas al inicio, 0 a los 20 s. (4) **El teléfono se actualizaba solo en pleno uso** (10:38, reinició el servidor mientras el dueño armaba el PDF): ahora espera a que nadie tenga la app abierta (máximo 12 h; luego de madrugada). (5) **«Failed to fetch dynamically imported module …jspdf»**: la página abierta antes de publicar pedía un archivo borrado. El trabajador sin conexión guarda TODOS los archivos de la versión (`archivos-app.json`) y conserva la versión anterior; si aun así falta uno, la página se recarga sola una vez. (6) Tailscale del teléfono estaba caído desde el 2026-12-04: se entró por el SSH de rescate del Wi-Fi (`ssh autopublicador-casa`) y se reconectó con la orden de automatización de Tailscale (`am broadcast … CONNECT_VPN`); ahora el vigilante lo hace solo cada 10 min y `revisar` también. Resultado con la app nueva y el catálogo real (antes de reducir fotos): 52 hojas listas en 90 s sin fotos rotas; compartir 0,14 s (52 hojas, 19,2 MB). |
| 2026-12-05 | v0.28.0 — **Compartir el PDF al instante (también en el celular) y documentación al día.** (1) Las hojas ya dibujadas se guardan también en el navegador (IndexedDB `ap.pdf`, hasta 200, por la huella de su HTML): al volver a abrir la app el mismo día están listas en 0,5 s. Las fotos del teléfono entran en la huella por su id (`objetos.ts`), no por su dirección temporal `blob:`. (2) Dibujo de cada hoja sin html-to-image: la hoja va a un SVG con sus clases y las reglas de estilo de la app (html-to-image copiaba ~360 estilos calculados por elemento, y leerlos era lo lento); se comparó píxel a píxel: solo cambia el borde de algunas letras porque html-to-image las achicaba 0,1 px. html-to-image queda de respaldo. (3) El aviso «hojas listas» es un componente aparte y la vista previa está memorizada: antes cada cambio del aviso o del botón repintaba las 26 hojas (segundos en el celular). (4) Con todas las hojas listas se arma también el PDF completo; si nada cambió, «Compartir» lo entrega de una. Medido con el procesador 4 veces más lento y 26 hojas: preparar todo 146 s → 21 s; compartir 0,4 s (2,6 s recién cambiado el nombre del cliente). (5) CONTEXTO: nueva §0 «Dónde estamos», reglas del catálogo en §6, fases hechas marcadas en §10 y bitácora ordenada con lo más nuevo arriba. |
| 2026-12-05 | v0.27.0 — **PDF que se comparte al instante, hojas que nunca se desbordan, catálogo general y motos sin datos de carro.** (1) Rapidez: cada hoja se dibuja apenas aparece en la vista previa (en segundo plano, de una en una) y se guarda en la memoria de la pestaña con la huella de su HTML; un cambio (cliente, precio, sector) vuelve a dibujar SOLO las hojas afectadas. Al compartir solo se arma el PDF: medido en PC, 26 hojas en 0,4–1,8 s (antes se dibujaban todas al tocar). Si aun así tarda más de 4 s, Chrome ya no deja abrir el menú de compartir: el botón pasa a «PDF listo: tocar para compartir». (2) Desbordes: la portada mide en la hoja real; el título del cliente se achica (58 → 33 px) y, si la banda de contacto se saliera, se quita primero el párrafo de la nota y luego las ventajas; el precio rebajado va en el mismo renglón (filas de alto fijo); la invitación a agendar va junto al número. En el pie, el número y «Hoja n de N» no se parten y el sector va en su propio renglón. (3) Nombre del archivo sin tildes ni eñes (WhatsApp y Android las cambian por «_»): «Catalogo para Begona Nunez - …» / «Catalogo general - …»; dentro del PDF sí van con tilde. Nuevo «¿Para quién es?»: catálogo general o para un cliente; escribir «catálogo completo» como nombre cuenta como general (`esCatalogoGeneral`). (4) Motos: con placa son a gasolina (las eléctricas no se matriculan) y su caja no se pregunta: no se piden transmisión ni combustible en el catálogo, la campana ni AutoPublicador (`vehiculoEsMoto`), y la ficha dice «Combustible: Gasolina». |
| 2026-12-04 | v0.26.0 — **PDF del catálogo más liviano y pensado para que el cliente escriba.** (1) Peso: cada hoja se dibuja una vez y se guarda en dos capas: fondo (texto, colores, logos) a 2× y calidad 0,8 con el hueco de las fotos en blanco (8 px por dentro, sin halos), y cada foto encima, recortada del mismo dibujo, a 1,5× y calidad 0,75. Medido con el catálogo real (24 carros, 50 hojas): 35 MB → 19 MB, sin diferencia visible (comparado a 400 ppp). Bajar la resolución del texto a 1,5× se descartó: se pixela. (2) Nombre: «Catálogo para Juan Pérez - Tu Primer Carro - 4 dic 2026.pdf» (`nombrePdf`). (3) Solo el SECTOR del patio (p. ej. «El Inca»), nunca la dirección exacta: el cliente debe escribir para agendar la visita y así el vendedor sabe que vino por él. El campo se llama «Sector (sin la dirección exacta)» y avisa si se escribe una dirección (calles, «Av.», numeración: `pareceDireccion`); el pie dice «El Inca · agenda tu visita por WhatsApp». v0.26.1: el sector se había quitado por error y volvió. (4) El WhatsApp de cada ficha y de su hoja de fotos abre un mensaje ya escrito con el número, el vehículo y la placa (`whatsappCon`, `mensajeVehiculo`); el de la portada dice para quién era el catálogo. |
| 2026-12-03 | v0.25.0 (servidor 1.5.0, contrato 4) — **Datos, auditoría e indicadores** (todo en [DATOS-Y-KPIS](docs/DATOS-Y-KPIS.md)). Bitácora permanente `eventos` (no se recorta): una fila por hecho y por campo cambiado (antes → después), hora de Ecuador y UTC, vehículo, teléfono anónimo, app y versión; lo anterior se reconstruyó una vez (marcado «reconstruido»). Consultas a las fuentes oficiales con resultado y tiempo; uso de las apps (aperturas, publicaciones, textos copiados, PDF, lista por WhatsApp) con cola sin conexión e idempotencia (`src/servicios/uso.ts` → `POST /catalogo/uso`). 33 indicadores (`GET /catalogo/datos/indicadores`) y exportación (`GET /catalogo/datos/exportar`): libro de Excel de 10 hojas con tipos reales y diccionario, CSV para Excel en español y JSON; cada exportación queda en la bitácora. Pantalla «Datos y auditoría» en el Catálogo. Con la copia de los datos reales salieron dos problemas de calidad (precio guardado mientras se escribe: 16500 → 1 → 139 → 15900; ingresos contados dos veces) y quedaron corregidos con prueba. 100 ideas, 34 hechas. |
| 2026-12-02 | v0.24.1 — **Revisión de duplicados de todo el código** (registro en [REVISION-DUPLICADOS](docs/REVISION-DUPLICADOS.md)). Inventario de 881 funciones (app, puerta, servidor y panel) con analizador propio (`herramientas/duplicados/`) + búsqueda manual de patrones: cuerpos parecidos 41 → 9 (todos explicados). Una sola casa para formatos (`dominio/formato.ts`), almacenamiento del teléfono (`almacen.ts`), pedidos al servidor con la clave (`servidorPropio.ts`), reglas de placa (`servicios/placa.ts`) y lo común del servidor Python (`servidor-local/comun.py`). Arreglados de paso: una copia de la clave en `placa.ts` que se saltaba la corrección del nombre viejo de la puerta y el servidor de consultas, que se elegía distinto en cada app. Quitado el código de Google/Gemini que ninguna pantalla usaba. Gemelos entre lenguajes con prueba de paridad (`contrato.json` → `paridad`, comprobada en TypeScript y en Python). |
| 2026-12-02 | v0.24.0 — **Puerta más segura, fotos por vendedor, historial de placas del equipo y autocompletado en todas partes.** **Puerta de Cloudflare** (publicada con `wrangler deploy` y comprobada en producción): reenvía con una marca derivada del secreto (HMAC), no con el secreto de registro; «conectada» solo si el servidor responde por el túnel; freno a quien prueba secretos (429); la consulta del SRI en la puerta marca lo incompleto, no lo guarda en caché y un bloqueo ya no se informa como «no existe». El servidor aceptó la marca nueva antes de cambiar la puerta, sin cortar el servicio. **Fotos por vendedor** (criterio 9): el ojo de cada foto la deja fuera o dentro de MI PDF sin quitársela al equipo; quitar para todos pide confirmación. **Historial de placas del equipo** (criterio 17, contrato 3): una fila por placa en el servidor con primera y última fecha, veces y vehículo. **Autocompletado de placas** en AutoPublicador, Consulta de placas y «Agregar vehículos» del catálogo (por línea, conserva el precio), con lo de este teléfono y lo del equipo. **Catálogo: «Elegir del historial»** en vez de traerlas todas: traer una, las elegidas o todas, y borrar del historial lo que ya no sirve (también lo quitado del catálogo). Panel: la fecha de los puntos ya no se parte a la mitad en el celular. Servidor y panel 1.4.0, contrato 3. Pruebas: app 466, servidor 44, puerta 27, panel y respaldos 45, 12 de punta a punta (nueva: catalogo-historial) y 33 reales en el teléfono. |
| 2026-11-30 | v0.23.0 — **Auditoría de punta a punta con herramientas, sin conexión de verdad, todo sincronizado y pruebas reales en el teléfono.** Auditoría con cuatro agentes especializados (flujos, fallas silenciosas, seguridad, persistencia; la de persistencia ejecutó el servidor real): 18 cortes encontrados y corregidos con prueba (detalle en [AUDITORIA-Y-PLAN §0](docs/AUDITORIA-Y-PLAN.md)): la cola descartaba cambios ante 401/429/5xx/503; cambios ignorados en vehículos sin edición; un «quitar» tardío borraba lo ajeno (ahora lleva la versión que la persona veía y va a «Quitados» 30 días); SRI incompleto mostrado como «sin valores pendientes»; 403/429 informado como «no existe»; borrado con «../» (reproducido y cerrado); clave en registros del rol lector y en la copia visible; importar sin comprobar pasos y revirtiendo la clave; copias cortadas que pasaban por buenas; detener que se encendía solo; túnel sin revivir; vehículos fantasma tras restaurar (generación); unir sin subir la edición; el pase resucitaba lo quitado; foto principal en subida; PDF con fotos faltantes sin aviso. **Sin conexión de verdad**: cola persistente e idempotente, copia de lectura, app guardada para abrir sin señal, combinación de tres vías y conflicto campo por campo, «No aceptados» (nada se borra solo). **Todo sincronizado**: contrato único `src/contrato.json` (app, servidor, puerta y pruebas) con prueba que falla si algo se desfasa, `npm run verificar` + gancho de `git push`, GitHub corre también las pruebas del servidor antes de publicar, y el servidor del teléfono se actualiza solo a la versión publicada (comprueba lectura del catálogo y contrato; si falla, revierte). **Pruebas reales en Android**: `prueba_real.sh` (32) y `pruebas_comando.sh` (10) en el teléfono, sin tocar producción. Copia visible en el almacenamiento del teléfono (fotos por vehículo, copias sin secretos, lista). Motos y carros por separado (cc, «Tipo», sin puertas ni tracción; sección y PDF de motos). Títulos en su propia caja con barra y campos que crecen solos sin manija. Pulido unslop en modo marca: un solo juego de íconos de línea (lucide 1.66.0) en vez de emoji, mayúscula inicial en etiquetas. Servidor y panel 1.3.0, contrato 2. Pruebas: app 460, servidor 42, SRI 5, panel 31, respaldos 14, comando 10, 11 de punta a punta y 32 reales en el teléfono. |
| 2026-11-30 | v0.22.0 — **Pasar datos sin perder ni duplicar, revisión del catálogo y puntos de restauración.** Causa raíz de lo visto ese día: el pase anterior guardaba cada vehículo completo (pisaba) y recomprimía las fotos (el servidor no las reconocía); además el servidor descartaba «precio anterior» y las correcciones manuales. Pase nuevo (`src/catalogo/migracion.ts`): nunca borra lo del teléfono, es repetible y reanudable, completa sin pisar (`PUT ?modo=completar`; si un dato difiere se conserva el del servidor y se informa), fotos por contenido (`sha256`, verificado al llegar) y por huella visual (dHash por bloques; medido con 125 fotos reales: misma foto 0–2 bits, distintas ≥13; umbral 4), placas con y sin 0 «para revisar», informe completo. **Revisión del catálogo** (`Revision.tsx`): posibles duplicados con «Se queda…» y unión confirmada con copia previa de la base; fotos casi iguales lado a lado. Servidor 1.2.0: columnas `sha256/huella/origen`, tabla `cambios` (historial por dispositivo, sin claves), `/catalogo/revision`, `/catalogo/unir`, `/cambios`. **Puntos de restauración** (`respaldos.py`): incrementales con deduplicación SHA-256 y manifiesto con suma de control, a las 03, 13 y 20 h (y al volver si el teléfono estaba apagado), retención 7 días + 4 semanas + 6 meses, verificación byte a byte, restauración completa o de un vehículo (por la API, con punto previo para deshacer), panel «Respaldos y recuperación» con métricas y comandos `punto`, `puntos`, `restaurar`. En el teléfono: huellas completadas para las 125 fotos; primer punto 54,8 MB, el segundo 0 B; verificado (129 archivos). Robustez: un vehículo con datos de consulta incompletos ya no deja en blanco el catálogo (se normaliza al leerlo del teléfono, del servidor y del tiempo real). Sin Google en la app. Placas y precios de prueba inventados. GIF nuevos: pasar y revisar, respaldos en el panel. Pruebas: app 440, servidor 29, panel 30, respaldos 7 (con restauración real), Worker 24, E2E `migracion.cjs` (dos «teléfonos») y panel en Chrome a 390 px. Documentos: [auditoría y plan](docs/AUDITORIA-Y-PLAN.md), [118 mejoras](docs/MEJORAS.md). |
| 2026-11-29 | v0.21.0 — **Dirección fija del negocio** (puerta en el Worker de Cloudflare, `servidor/src/puerta.js`): el servidor del teléfono abre un túnel de salida (cloudflared) y se registra con un secreto; la app y el equipo entran siempre por `https://autopublicador-placas.<subdominio>.workers.dev` (https, IP del servidor oculta, sin puertos abiertos). El servidor rechaza el túnel sin la marca de la puerta (verificado en producción: 403 aun con la clave), usa la IP real del cliente para el freno, y marca sus respuestas para distinguir un túnel caído. Migración: `autopublicador exportar` → `importar --con-ajustes` en el nuevo servidor → se registra y todos lo siguen sin cambiar nada. Enlace del equipo en GitHub Pages (`#clave=` → dirección fija). Teléfono: `revisar` (revisa y repara todo; también al final de `iniciar` y en el panel), `puerta`, `clave-nueva` (clave rotada: se había pegado en el chat), ayuda corregida y aviso si se escribe algo que no es comando. Catálogo y Ajustes sin detalles internos (sin carpetas, localhost ni archivos). Pruebas: 7 de la puerta, 8 del servidor nuevas, E2E `puerta.cjs` (18, runtime real de Cloudflare) y prueba en producción desde GitHub Pages. |
| 2026-11-29 | v0.20.4 — **Seguridad del servidor** (revisión con el agente security-reviewer): con `APP_SOLO_TAILSCALE=1` y `ADMIN_SOLO_TAILSCALE=1` la app y el panel solo atienden por Tailscale (cifrado) y el propio teléfono; por el Wi-Fi responden 403 (verificado en el teléfono). Freno de 10 intentos fallidos con la clave cada 10 min (429, por IP real también detrás del túnel), clave solo en la dirección del WebSocket, fuera del registro y con permiso 600; `/salud` por el túnel sin detalles internos; fotos con nosniff y sandbox; parámetro del SRI escapado; `?nuevo=1` limitado a 30/min. Teléfono: `umask 077`, respaldos en carpeta privada (no /sdcard), `importar` sin enlaces simbólicos y con ajustes validados, SSH por nombre MagicDNS. Pruebas: 19 del servidor (7 nuevas) y 28 del panel. |
| 2026-11-29 | v0.20.3 — **Placas consultadas siempre al historial**: la consulta de placas y el catálogo guardan cada placa en «Placas consultadas» con los datos del SRI (y la AMT cuando llega, sin repetirla), para crear o corregir su publicación después; casilla visible en Historial y en la consulta (activada por defecto). **Enlace del equipo** (`…/catalogo/#clave=…`, lo muestra `autopublicador estado`): quien lo abre desde el servidor propio queda conectado al catálogo compartido en tiempo real sin configurar nada; la clave va tras el `#` y se borra de la barra. Abierto desde el servidor sin clave, el catálogo sugiere su dirección. Teléfono: **resucitador** cada 15 min (JobScheduler de Termux:API, sobrevive reinicios y cierres de Termux; respeta `apagar-todo`) y registro de cada arranque de Termux:Boot. README con GIFs de la app real. Pruebas: `registroPlacas.test.ts` (4) y E2E `placas-historial.cjs` (14 comprobaciones, servidor real). |
| 2026-11-29 | v0.20.2 — **Verificado por SSH en el teléfono físico**: SSH con llave, vigilantes (servidor vuelve en ~10 s, panel ~6 s, SSH ~45 s), tiempo encendido, carga, procesos, respaldo diario de las 3:00 y manual, integridad de la base y `actualizar` por SSH. Corregidos con lo visto en el teléfono: la carga salía vacía porque Python 3.13+ en Termux informa `sys.platform == "android"`; el vigilante del panel leía `SSH` solo al arrancar y no volvía a encender SSH activado después (ahora lee `ajustes.conf` en cada vuelta). Falta validar el reinicio real del teléfono. |
| 2026-11-28 | v0.20.1 — **Validado en el teléfono físico** (Galaxy S7 Edge, Android 8, Termux): instalación, panel por Tailscale, batería por Termux:API, actualización desde Termux y desde el panel. Correcciones: `estado` repetía la IP de Tailscale; `actualizar` sobrescribía el script en ejecución (ahora temporal + `mv`); tiempo encendido y carga por `CLOCK_BOOTTIME`/`sysinfo()` (Android 8+ bloquea `/proc/uptime` y `/proc/loadavg`). Nuevo: llaves SSH desde el panel (`/api/ssh-llaves`, listar/autorizar/quitar con auditoría), activar SSH que falla revierte la configuración, origen Tailscale permitido en la app, `servidor-local/conectar-telefono.bat` (PC: busca el teléfono en Tailscale, entra al panel, actualiza si hace falta, crea y autoriza la llave, activa SSH y configura `ssh autopublicador`). Pruebas: 40 de Python, script de PC contra el panel real simulado, sección de llaves en Chrome. |
| 2026-11-28 | v0.20.0 — **Administración remota del teléfono-servidor**: `servidor-local/admin.py` (servicio aparte, puerto 8799) + panel web `admin_web/` (sin dependencias, CSP estricta, celular). Solo red local, Tailscale y el propio teléfono; rechaza proxies/túneles. Usuarios propios con scrypt, roles admin/lector, sesiones HttpOnly+SameSite=Strict+CSRF (12 h / 2 h inactiva), bloqueo tras 5 fallos por IP o 10 por usuario, revocación, auditoría JSONL. Lista cerrada de acciones (una a la vez, con tiempo máximo) sobre el comando `autopublicador`; configuración validada con copia previa, aplicación por componente y reversión automática si la app no vuelve; respaldos (descargar/restaurar), registros en vivo (SSE), procesos y recursos desde /proc. `android/autopublicador`: vigilante propio del panel, `apagar-todo`, actualización con reversión automática (`revertir`), `limpiar`, `verificar`, `dependencias`, `rotar`, SSH solo con llave, `HORA_RESPALDO`, respaldo con ajustes y usuarios, `importar --con-ajustes` con revisión de integridad, aviso al cambiar la red. Pruebas: `pruebas_admin.py` (23) + E2E del script real simulando Termux y del panel en Chrome (celular). Falta validarlo en un Android físico. |
| 2026-11-28 | v0.19.2 — **Servidor en el teléfono** (`servidor-local/android/`): instalación en una línea en Termux (`instalar.sh`) y comando `autopublicador` (iniciar, detener, estado, registro, actualizar, respaldo, importar, publico, escritorio). Corre directo en Termux (Python puro, sin compilar), no dentro de Kali (proot gasta más y Android lo cierra). Arranque al encender con **Termux:Boot** (espera la red), `termux-wake-lock`, vigilante que lo vuelve a encender si se cae (probado: vuelve en ~12 s) o si deja de responder 3 min, respaldo diario en caliente de SQLite a `/sdcard/AutoPublicador/respaldos` (últimos 14), notificación fija con dirección y botones (Termux:API), acceso https opcional con Cloudflare Quick Tunnel. El despliegue publica `app.zip` + `version.txt` para que el teléfono sirva la app en el Wi-Fi. Servidor: `AP_APP` (carpeta de la app), `AP_CONSULTAS_CON_CLAVE=1` (las consultas también piden la clave; la app ya la envía), red 172.16–31 permitida y `/salud` con `red` y `consultasConClave`. |
| 2026-11-28 | v0.19.1 — **Corregido el error real reportado**: las líneas que el vendedor escribe A MANO dentro de una descripción («✅ Llantas nuevas»…) se pegaban a otra línea y se desordenaban al cambiar cualquier dato, porque los retoques se mezclaban palabra por palabra en todo el texto. Ahora `aplicarCambios` (retoques.ts) trabaja **línea por línea**: las líneas propias quedan enteras y en su lugar, las generadas sin tocar toman el dato nuevo y, en una línea generada que se retocó, solo cambia el dato. **Botón «Copiar»** (y etiquetas de Marketplace) sin cambio de forma ni tamaño: relleno verde animado y la leyenda se desliza a «✓ Copiado» en el mismo espacio; «Compartir enlace» de la consulta también confirma. **Avisos** (`dominio/pendientes.ts` + `componentes/Pendientes.tsx`): campana 🔔 en AutoPublicador y aviso en el catálogo con los vehículos a los que les falta algo importante (precio, marca, modelo, año, cilindraje, kilometraje) u otro detalle; cada dato se completa ahí mismo y se sincroniza en todo el sistema; aviso flotante cuando llegan vehículos nuevos con faltantes. En la ficha del catálogo el dato oficial ya se ve dentro del campo y se corrige ahí («↺ oficial» para volver). |
| 2026-11-28 | v0.19.0 — **Corregido el error reportado**: las etiquetas propias (y los datos que la plantilla no traía) se metían pegadas entre el precio y las formas de pago; ahora van en su propio bloque separado por líneas en blanco. Equipamiento y etiquetas escritos con comas quedan cada uno por separado (antes «aros,llantas» era un solo chip). **≈45 títulos en 14 tipos**, todos con precio y número (RF30). **Precio anterior automático** y sincronía total catálogo ↔ AutoPublicador ↔ historial (RF31). **Catálogo**: los 8 datos de la ficha se completan o corrigen a mano (cilindraje en cualquier formato: «1,6», «1600», «150cc»), con «falta/oficial/tuyo», aviso y chip «Faltan N datos»; «Antes $X · Nuevo precio» en el PDF, índice y WhatsApp. 46 mejoras aplicadas, listadas en `RECOMENDACIONES.md` («Aplicadas en v0.19.0»). Pruebas: `sincronia.test.ts` (16) y E2E `sincronia.cjs` (catálogo y app abiertos a la vez). |
| 2026-11-28 | v0.18.2 — **La AMT también en la app principal**: con el servidor propio, al generar con placa (y en «Varias placas») llega la revisión técnica de Quito: el **kilometraje** de la última RTV llena el campo si el texto no lo trae (nunca pisa lo escrito; marcado «revisión técnica (AMT)», nuevo origen `amt`) y no se ofrece si el odómetro bajó; el panel de la placa muestra RTV (estado, fecha y vigencia), uso promedio por año, tipo y cuántas revisiones; avisos de retroceso del odómetro, RTV no presentada o con defectos graves. El modelo del SRI se muestra igual que en la consulta y el catálogo («X-Trail Sense CVT AC 2.5 5P 4X2 TA»). El servidor se deja encendido con `iniciar.bat` (ventana propia). E2E `amt-app.cjs`. |
| 2026-11-28 | v0.18.1 — **Datos de la AMT con buen formato en todo el sistema** (consulta, catálogo, PDF y texto): «LIVIANO · AUTOMOVIL 4 TIEMPOS» → «Automóvil liviano» y motor de 4 tiempos; estados en femenino («Aprobada», «No se presentó»); centros legibles y con tildes («Centro Liv. San Isidro del Inca», «Matriculación»); resumen de la revisión técnica (vigente hasta, pendiente, presentadas y desde cuándo); en la ficha: RTV vigente hasta, uso promedio por año y kilometraje con mes y año de la RTV, limitada a 12 datos para no pasarse de la hoja. La consulta de placas dice si usó el servidor propio (con AMT) o el de la nube. **Con o sin fotos:** probado sin fotos, con 1, 2 y 14 (12 en la hoja de fotos + aviso de las que faltan), con una placa que solo tiene la ATM y otra sin datos en ninguna fuente (mensaje claro, sin casillas vacías), opción sin hoja de fotos y quitar todas las fotos; una foto que no carga ya no rompe el PDF. E2E `catalogo-casos.cjs`. |
| 2026-11-28 | v0.18.0 — **Servidor propio en Python** (`servidor-local/`): consultas reales SRI (directo, con respaldo de Cloudflare), ATM y AMT de Quito (kilometraje y revisión técnica, ahora disponibles porque el servidor está en Ecuador), catálogo y fotos guardados en el servidor y cambios en **tiempo real** por WebSocket entre teléfonos; clave de acceso; 9 pruebas propias. PLACAS_EC revisado: no tiene WebSocket; sus API de propietario no se usan y axiscloud sigue en ALLOW_DOMAIN; ANT consultaweb sigue en 502. **Catálogo:** varias fotos por vehículo (principal + orden), **hoja de fotos** detrás de cada ficha con distribución según la cantidad; kilometraje y RTV de la AMT en la ficha y en «Por qué este precio»; avisos solo para el vendedor (odómetro que bajó, defectos graves, km escrito menor al de la RTV); textos de verificación según las fuentes que respondieron (antes fijo «SRI y ATM»); relación en vivo con AutoPublicador (perfil, ubicación, beneficios, historial y estado de venta en ambos sentidos); pestañas sincronizadas (BroadcastChannel). Página rediseñada para 360–1280 px (sin desbordes). Corregido: fotos del servidor fallaban en el PDF por la caché del navegador (ahora se cargan en modo CORS). E2E `catalogo.cjs` (local, dos pestañas) y `catalogo-servidor.cjs` (dos teléfonos con el servidor real). |
| 2026-11-28 | v0.17.0 — **Catálogo para clientes** (https://zeuspyec.github.io/AutoPublicador/catalogo/) con la identidad de «Tu Primer Carro» (amarillo y azul del logo, logo recortado SIN el número de teléfono como marca y marca de agua; fuentes Barlow incluidas en la app). El PDF se arma dibujando las mismas hojas de la vista previa (`html-to-image` + `jspdf`, carga diferida): lo que se ve es lo que sale. Probado con 9 placas reales y precios del negocio (10 hojas, 4 MB, 11 s). La consulta de placas tiene «Agregar al catálogo» con precio y su informe impreso lleva cabecera y marca de agua del negocio. La app principal enlaza el catálogo y la consulta. GeneradorAPK: la app instalada ya puede compartir archivos que crea la página (proveedor propio `<paquete>.archivos`; hay que instalar el APK nuevo). Corregido: códigos del modelo en mayúsculas («SC1011BG», «5P», «1.4L»). E2E `pruebas/e2e/catalogo.cjs` (PDF real descargado y verificado) y `placas.cjs` ampliada. |
| 2026-11-27 | v0.16.0 — Fuentes revisadas a mano con el navegador (DevTools) y sus servicios internos: **AMT Quito** expone una API pública sin captcha (`apis.amt.gob.ec/.../rtvHistory/vehiculo/getData` con `{dato, tipo:"0"}` y `revision/getCabecera` con `{numVehiculo, codRevision}`): tipo/subtipo, chasis y motor enmascarados, todas las revisiones, **kilometraje** de cada una y cada medición con su gravedad. Nueva ruta `/amt/X` (aparte por el límite de llamadas de Cloudflare). La AMT solo atiende conexiones desde Ecuador: desde Cloudflare no responde (la página lo informa y deja el enlace); probado con `wrangler dev` en el PC (`node pruebas/e2e/placas.cjs --servidor http://127.0.0.1:8787`). CTE/ANT por axiscloud exigen reCAPTCHA Enterprise invisible por consulta (no se automatiza); ANT consultaweb da 502. Página: verificación con 3 fuentes, kilometraje con alerta de retroceso del odómetro, revisiones de Quito con defectos, avisos de RTV no presentada o condicional. Corregido: la respuesta de la AMT se perdía si llegaba antes que la del SRI. |
| 2026-11-27 | v0.15.0 — Página «Consulta de placas» (https://zeuspyec.github.io/AutoPublicador/placas/). Servidor: ruta `/consulta/X` que une SRI y ATM Guayaquil (consultas.atm.gob.ec, pública y sin captcha: marca, modelo, año y revisiones técnicas por año; los reportes no se abren porque traen datos del propietario). Fuentes revisadas y descartadas para lectura automática: ANT consultaweb (502 en noviembre de 2026) y axiscloud (ALLOW_DOMAIN), AMT apis (rechaza otros orígenes): no se falsifica el origen, se enlazan. E2E `pruebas/e2e/placas.cjs` con consultas reales. |
| 2026-11-26 | v0.14.0 — Sin nombres reales en la app ni en las pruebas (ejemplo «Juan Pérez»; el servidor de placas ya no se muestra en Ajustes). Tema Automático/Claro/Oscuro y letra grande, con contraste AA medido en todas las pantallas. Historial con búsqueda, estados de venta, antigüedad, duplicar y «Deshacer»; respuestas propias; copia de seguridad (para pasar los datos del navegador a la app APK); copiar título + descripción, WhatsApp, contador, aviso sin conexión, «Ir arriba». Corregido: los botones del tema ensanchaban Ajustes a 505 px (la prueba de desbordamiento no lo veía en modo celular). E2E `pruebas/e2e/apariencia.cjs`. |
| 2026-11-25 | v0.13.0 — Etiquetas para el campo «Etiquetas» de Marketplace, debajo de la descripción (mismo orden que en Facebook) y en el historial. Corregido el analizador: «automática 15500» ya no se lee como «a 15500» (se perdía la transmisión). E2E `pruebas/e2e/etiquetas-fb.cjs`. |
| 2026-11-25 | v0.12.0 — Todo en tiempo real: cada dato aparece o desaparece en todas las plantillas (las cortas solo suman el precio); texto libre, perfil, ubicación y beneficios se aplican sin guardar; el historial se arma con el vehículo, perfil y ajustes actuales y la publicación guardada se actualiza sola; los retoques a mano sobreviven (`dominio/retoques.ts`); cambiar el modelo renueva la investigación; sincronía entre pestañas. E2E `pruebas/e2e/tiempo-real.cjs`. |
| 2026-11-25 | Etiquetas con una sola fuente (`dominio/etiquetas.ts`): marcar o quitar se refleja al instante en todos los títulos, descripciones y respuestas; sin «Negociable» el precio es fijo; «Negociable» y «Recibe cambio» vienen marcadas; etiquetas propias reutilizables; volver a generar la misma placa conserva lo editado a mano. Respuestas en su propia sección (última pestaña) y Guardar junto a Copiar descripción. Probado en las 192 combinaciones y E2E `pruebas/e2e/etiquetas.cjs`. |
| 2026-11-24 | v0.10.0 — Sugerencias de placa mientras se digita (`dominio/sugerencias.ts`, `CampoPlaca.tsx`), solo con el historial local: coincidencia por inicio, por fragmento y por error de digitación; el vehículo va a la derecha; al elegir se carga lo guardado sin consultar. Las placas sin respuesta se guardan vacías y nunca pisan datos. E2E real `pruebas/e2e/sugerencias.cjs`. |
| 2026-11-24 | v0.9.0 — Pagos fijos en todas las descripciones (solo contado: efectivo o tarjeta; auto o moto como parte de pago; NO financiamiento) y respuesta rápida «¿Dan financiamiento?». Se descartan beneficios o notas que ofrezcan financiamiento o crédito. Teléfono en todos los títulos (recortados a 100 sin perderlo) y dos veces en cada descripción (inicio y final). |
| 2026-11-23 | v0.8.0 — Deuda del SRI a decisión del vendedor: el monto pendiente de matrícula (sin el 1 % de traspaso) llena el campo «Valores pendientes SRI»; una casilla «Mencionar la deuda junto al precio» (desmarcada por defecto) la añade en la línea del precio como motivo de «negociable» («Precio: $9.500 (negociable · valores pendientes de matrícula: $328,18)») y en el comentario sobre el precio; nunca en títulos. Borradores e historial antiguos se completan con los campos nuevos. 110 pruebas + E2E real `pruebas/e2e/deuda.cjs` (MBE4172). |
| 2026-11-23 | v0.7.0 — Motor desde datos oficiales: el servidor trae el detalle de los pagos de matrícula 2012-2020 y de ahí el Impuesto Ambiental a la Contaminación Vehicular (IACV); con su fórmula legal (cc − 1500) × tarifa × (1 + factor de antigüedad) se despeja el cilindraje registrado (Jeep Patriot 2010 → 2400 cc, Vitara 1993 → 1600, X-Trail → 2500, Nissan 1999 → 2000). Hasta 1500 cc no hay impuesto (exento), así que no se inventa. «Varias placas» (Historial) guarda publicaciones por lote y usa Gemini si hay clave. Wikipedia solo artículos de vehículos y carrocería cruzada con las puertas. Textos sin afirmaciones falsas (no «documentación en regla» con matrícula pendiente). Comprobado: el SRI público devuelve vacíos color, cilindraje, clase, cantón y fechas para TODAS las placas (la página oficial los obtiene con reCAPTCHA, que no se evade). Pruebas E2E reales dentro del repo: `npm run test:e2e` (15 placas reales). 105 pruebas + 8 de integración. |
| 2026-11-23 | v0.6.0 — Todo lo aprovechable de PLACAS_EC: además de BaseVehiculo, ConsultaRubros, consultaPagos y plan excepcional, ahora ConsultaComponente (desglose: recargos e intereses por atraso) y obtenerDetallesPago (años de matrícula pagados). Descartado: ANT/axiscloud (responde «ALLOW_DOMAIN NO AUTORIZADO»; no se falsifica el origen) y las API de propietario (datos personales, nunca se usan). Verificado con 11 placas reales (autos, van, motos, placas antiguas, una inexistente). Con datos reales se corrigió: N200 se «corregía» a N300; M/T no se reconocía; marcas no catalogadas perdían el modelo (TK 150-7); rango completo de años adeudados (2017–2026); observación del SRI; transferencia de dominio pendiente con sus años. Coherencia: si la placa es de otro modelo, se quitan del texto versión/motor/puertas/carrocería. Pruebas E2E reales desde KitInformes/temporal (carpeta con excepción del antivirus). 90 pruebas + 6 de integración. |
| 2026-11-23 | v0.5.0 — Servidor de placas publicado en Cloudflare (proyecto propio `autopublicador-placas`, sin facturación) y fijado como predeterminado: consulta automática real desde cualquier navegador. Verificado con datos reales del SRI: YAK0315 (Chevytaxi 2010), MCW0516 (Corsa 2002), PJT512→PJT0512 y PJR418→PJR0418 (Suzuki Forsa 1992/1989, placas antiguas con 0 como en PLACAS_EC), moto JQ051K (Factory Bike F-370 2022). Hallazgos con la respuesta real: el SRI devuelve color, cilindraje y clase en null (no se inventan); el 1 % de transferencia de dominio es costo de traspaso, no deuda; historial de pagos (consultaPagos) → último pago de matrícula; moto por formato de placa; motor desde el modelo registrado («CORSA 5P A/C 1.4L»). Wikipedia: título exacto preferido y descarte de artículos de otra época (Forsa 1989 ≠ Cultus Crescent 1995-2007); Suzuki Forsa → Suzuki Cultus. 82 pruebas + 6 de integración con Wikipedia real. |
| 2026-11-23 | v0.4.0 — Prueba real del usuario (placa YAK0315): el SRI responde al navegador pero bloquea la lectura desde otra página (CORS); la consulta manual funcionó. Se creó el servidor de placas (`servidor/`, probado con el runtime real de Cloudflare en local); la app usa servidor → directo → manual. Se corrigió la incoherencia texto/placa (el texto decía Corsa 2002 y la placa es un Chevytaxi 2010): ahora manda el SRI, con aviso de diferencias. Chevytaxi → Chevrolet Aveo (Wikipedia). Lectura tolerante de campos del SRI; servicio no particular, cantón y revisión. 73 pruebas. |
| 2026-11-23 | v0.3.0 — Historial de placas; «Pegar del portapapeles»; diagnóstico del fallo del SRI (con una petición «no-cors» se distingue política del navegador vs. red); motos. Diagnóstico de red: el SRI está en línea (responde 200 desde Canadá, Alemania e Indonesia) pero filtra redes y regiones: no responde a la red del PC de desarrollo (Telealfacom, Ecuador) ni a GitHub Actions (EE. UU.). La lectura automática desde el navegador solo se puede confirmar en el celular del usuario; la consulta manual funciona siempre. 58 pruebas + 4 de integración; E2E con la placa real MCW0516 (diagnóstico correcto). |
| 2026-11-23 | v0.2.0 — Placa (SRI) con respaldo «pegar»; Google: descubre modelos, explica el 429 real del usuario (cuota agotada con búsqueda) y usa respaldo sin búsqueda marcado; diagnóstico de la clave; Wikipedia con nombres de Ecuador (Allegro → Mazda 323) y corrección de tipeo; abreviaturas TM/TA/AC; 12 descripciones, títulos condicionales y comentarios. 51 pruebas + 4 contra Wikipedia real; prueba E2E con SRI y Gemini simulados en su formato real. El SRI no responde desde la red de desarrollo: probar la consulta automática desde el celular. |
| 2026-11-23 | v0.1.1 — Prueba en el sitio publicado con otro vehículo: precio escrito sin símbolo («… cero multas 4990») no se detectaba; títulos largos quedaban cortados en su cuadro. Ambos corregidos (29 pruebas). |
| 2026-11-23 | Despliegue automático en GitHub Pages con pruebas previas. Verificado en el sitio publicado (Chrome a 390 px). |
| 2026-11-23 | Interfaz móvil en 4 pasos, ajustes (perfil, ubicación, beneficios, clave de Google), historial. Prueba E2E en Chrome. Mejoras de redacción (versión «XT», «pantalla Android», horario, motor sin repetir). |
| 2026-11-23 | Investigación con fuente: Wikipedia ES/EN (lectura robusta de fichas) y Google vía Gemini. Se corrigieron: kilometraje que absorbía el «4» de «4x4», año confundido con el modelo «Peugeot 2008», palabras comunes tomadas como modelos, `&nbsp;` en motores, error 429 de Wikipedia sin `Api-User-Agent`. |
| 2026-11-23 | Núcleo: analizador de texto libre, teléfono a prueba de Facebook, 8 títulos y 6 descripciones (15 pruebas). |
| 2026-11-23 | Inicio del proyecto. Análisis de 5 publicaciones reales y definición de requisitos. |
