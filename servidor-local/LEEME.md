# Servidor propio de AutoPublicador

> **En un teléfono Android (Termux), encendido siempre y con arranque automático:** ver [`android/LEEME.md`](android/LEEME.md)
> (instalación en una línea: `curl -fsSL https://raw.githubusercontent.com/zeuspyEC/AutoPublicador/main/servidor-local/android/instalar.sh | bash`).

El servidor es `servidor.py` (API, SQLite, fotos, tiempo real) con sus módulos: `admin.py` (panel), `respaldos.py` (puntos de
restauración y copias), `datos.py` (bitácora e indicadores), `encuadre.py` (vehículo de cada foto), `dibujante.py` (abre la app sin ventana para que rehaga sola el catálogo en PDF), `procesado.py` (fotos para Marketplace), `entrada.py` (fotos desde una carpeta compartida), `placas_foto.py` (leer la placa en las fotos de una carpeta sin placa en el nombre), `cache_fotos.py` (no repetir lo ya calculado), `tareas.py` (vigila las tareas de fondo) y `comun.py`. La lista
completa y al día de rutas está en `src/contrato.json` (una prueba la compara con el servidor y la puerta). Lo principal:

| Qué | Ruta | Notas |
|---|---|---|
| Consulta oficial (SRI + ATM Guayaquil) | `GET /consulta/ABC1234` | Igual que el servidor de Cloudflare. SRI directo; si la red lo bloquea, usa Cloudflare de respaldo. |
| Revisión técnica AMT Quito | `GET /amt/ABC1234` | Kilometraje y defectos de cada revisión. **Solo responde desde Ecuador.** |
| Solo SRI (app principal) | `GET /placa/ABC1234` | |
| Catálogo de vehículos | `GET /catalogo` · `GET /catalogo/cambios?desde=N` · `PUT/DELETE /catalogo/ABC1234` | Pide la clave. Cada vehículo trae `decirVendido` (`true` o `false`): solo en `true` se les puede decir a los clientes que se vendió; si no está `disponible` y va en `false`, se dice «reservado». Solo puede ser `true` con `estado: "vendido"`; quien guarde sin mandarlo no lo cambia. |
| Vendidos hace poco | `recienVendidos` y `ventanaVendidoHoras` en `/catalogo` y `/catalogo/cambios` | Contrato 15. Lista **completa** de placas en cada respuesta, también cuando no hay cambios: quien la lea la reemplaza entera. Cada vendido trae `vendidoEl` (UTC): lo sella el servidor al pasar a `vendido` y lo quita si vuelve a la venta; lo que mande un cliente se ignora. Si falta, no se sabe cuándo se vendió. Sirve para saber cuándo fue; si se puede **decir** que se vendió lo sigue mandando `decirVendido`. |
| Precio mínimo | `PUT /catalogo/minimos/ABC1234` · `minimos` en `/catalogo` y `/catalogo/cambios` | Contrato 15. **Solo la clave del administrador** (a un vendedor: 403 al guardar, y `minimos` no le llega). `{"precioMinimo": 9000}`, o `null` para quitarlo; no puede pasar del precio. `minimos` trae solo los que sirven: si el precio bajó más que el mínimo, esa placa no viene. Una placa que no está = sin mínimo: no se negocia. Nunca se le dice al cliente. |
| Para contestar a los clientes | `detalles`, `visita`, `pruebaManejo`, `soloContado`, `aire` en cada vehículo | Contrato 15 (`aire`, 16). `detalles`: lista de `{tipo, texto}` (`pintura`, `golpe`, `llantas`, `motor`, `mantenimiento`, `interior`, `otro`) · `visita`: `patio`, `cita` o `no` · `pruebaManejo` y `soloContado`: `si` o `no` · `aire`: `funciona` (a toda prueba), `mantenimiento` (hay que recargarle el gas) o `no`. **Si el dato no viene, no se sabe** (no significa «no»); solo `pruebaManejo` sin anotar vale `si`. Se borra mandándolo vacío; quien guarde sin mandarlo no lo cambia. No salen en el PDF. |
| Historia de un vehículo | `GET /catalogo/datos/historia/ABC1234` | Contrato 15. Solo el administrador: curva de su precio y lo último que le pasó (hasta 200 hechos), también si ya no está en el catálogo. |
| Fotos | `GET/POST /fotos/ABC1234` · `PUT /fotos/ABC1234/orden` · `DELETE /fotos/ABC1234/ID` | Hasta 15 por vehículo, 6 MB cada una. La app las guarda reducidas a 1600 px. |
| Una foto | `GET /fotos/ABC1234/ID.jpg` · `?lado=N` | Pública con su identificador (imposible de adivinar). Con `?lado=N` entrega una versión con el lado corto en N px (múltiplos de 120), para el PDF y las miniaturas: se genera una vez con Pillow y queda en `fotos-reducidas/`, junto a `datos/` (no entra en respaldos; si se borra, se vuelve a generar). Sin Pillow entrega la original. |
| Encuadre | (automático, sin ruta propia) | El listado de fotos trae `encuadre` (rectángulo del vehículo, o null = foto completa) y `ancho`/`alto`. Toda foto que entra queda «falta analizar» y la tarea de fondo la analiza sola. El automático lo calcula `encuadre.py` en segundo plano (YOLOX-tiny en ONNX Runtime; sin numpy, onnxruntime o el modelo en `../modelos/yolox_tiny.onnx`, las fotos van centradas). |
| Fotos para Marketplace | `GET /fotos/ABC1234/marketplace.zip` · `GET /fotos/ABC1234/ID/marketplace.jpg` | Versión de cada foto preparada en segundo plano por `procesado.py` (encuadre 4:3 sin cortar el vehículo, personas fuera o borradas, sin metadatos); la original no se toca. El listado de fotos trae `procesada` (`pendiente` · `lista` · `error`). El ZIP pide la clave y lleva **solo las listas** (`ABC1234-01.jpg`…; `X-Fotos-Pendientes` dice cuántas faltan). |
| PDF para Órbita | `GET /catalogo/pdfs` · `?anterior=1` | Pide la clave. El general y la ficha de cada vehículo que siguen al día (el general vence solo si cambia algo que sale en él: un carro disponible, su precio o uno nuevo). Con `?anterior=1`, si el general venció va el último bueno con `vigente: false` y sus `cambios` (placas); quien lo pida debe mirar ese campo antes de mandarlo. |
| Quién rehace el catálogo | `servidor` en `/catalogo/pdfs`, `/catalogo/tarjetas` y `/catalogo/automatizacion` | `solo: true`: el catálogo, las fichas y las fotos con precio los rehace este servidor (`dibujante.py`) y la app no los toca. Trae `estado`, `texto` (dicho para el dueño) y `hecho` (la última vez). Ausente: no tiene navegador y los arma la app abierta. |
| Automatización | `GET /catalogo/automatizacion` | Pide la clave. Pasos de la cadena (y si les falta un modelo), cuántas fotos están listas y la carpeta compartida: lo recibido y lo que necesita atención, con el motivo. |
| Tiempo real | `WS /ws` (la clave va en el primer mensaje, no en la dirección) | Avisa cada cambio a todos los teléfonos conectados. |
| Estado | `GET /salud` | Versión, contrato, fuentes y conectados (por el túnel, sin detalles internos). |

Nada de datos del propietario: los campos personales se quitan siempre. No se saltan captchas ni se imita el origen de
ningún sitio. Sin servicios de pago: todo queda en `datos/` (una base SQLite y las fotos en carpetas).

## Encenderlo

Doble clic en **`iniciar.bat`**. La primera vez crea su entorno (necesita Python 3.12 o superior). Muestra:

```
En este PC:       http://localhost:8790
En la red Wi-Fi:  http://192.168.x.x:8790/AutoPublicador/
Clave de acceso:  (la de datos/clave.txt)
```

En la app: **Catálogo → «Solo en este teléfono» → «Clave del negocio»** (y en «Otra dirección de servidor», la de arriba) **→ Conectar**. Luego, si ya tenías
vehículos en el teléfono, **«Pasar N de este teléfono al servidor»** (no borra nada del teléfono).

### Desde el teléfono

* **En la misma Wi-Fi:** abre `http://IP-DEL-PC:8790/AutoPublicador/` (el servidor también sirve la app; ejecuta antes
  `npm run build`). Windows puede pedir permiso en el firewall la primera vez: acéptalo para «redes privadas».
* **En este PC desde la página publicada:** Chrome pregunta si `zeuspyec.github.io` puede usar dispositivos de la
  **red local**: toca **Permitir** (o actívalo en el candado junto a la dirección).
* **Desde la página publicada (https) en otro equipo:** el navegador solo deja usar `http://localhost`. Para usar el servidor desde
  cualquier lugar necesita una dirección **https**: es lo que tendrá el servidor contratado (ver «Migrar»).

## Migrar al servidor contratado (en Ecuador)

1. Copia esta carpeta (y, si quieres conservarlos, `datos/`) al servidor.
2. `python3 -m venv .venv && .venv/bin/pip install -r requisitos.txt && .venv/bin/python servidor.py`
   (o como servicio: `systemd`, con `AP_PUERTO`, `AP_DATOS` según convenga).
3. Ponle https (Caddy o nginx con Let's Encrypt, gratis) y un dominio o subdominio.
4. Si la página se sirve desde otro dominio, agrégalo: `AP_ORIGENES=https://mi-dominio.com`.
5. En la app, cambia la **dirección** por la nueva y pega la clave. Nada más cambia: la app funciona igual.

## Variables

| Variable | Por defecto | Para qué |
|---|---|---|
| `AP_PUERTO` | `8790` | Puerto |
| `AP_DATOS` | `./datos` | Base de datos, fotos y clave |
| `AP_RESPALDO_SRI` | servidor de Cloudflare | Respaldo si el SRI no responde desde esta red |
| `AP_ORIGENES` | — | Otros sitios (separados por comas) que pueden usar el servidor |
| `AP_ACTUALIZAR_DIARIO` | `1` | Vuelve a consultar solo (SRI, ATM y AMT) cada vehículo del catálogo cuya consulta tenga más de 24 h; `0` lo apaga |
| `AP_VENTANA_VENDIDO_H` | `48` | Cuántas horas cuenta un vehículo como recién vendido (`recienVendidos`) |
| `AP_ENTRADA` | `datos/../entrada` | Carpeta compartida que se vigila (una carpeta por vehículo, con la placa en el nombre o sin ella); vacía la apaga. Si no existe, no se hace nada |
| `AP_MODELOS_PLACAS` | `datos/../modelos` | Dónde están `placas-yolo-v9-t-384.onnx` y `placas-cct-s-v2.onnx` (lector de placas, v0.44). Sin ellos, las carpetas necesitan la placa en el nombre, como antes |
| `AP_NAVEGADOR` | `datos/../navegador/headless_shell` | Con qué abre la app sin ventana para rehacer solo el catálogo en PDF, las fichas y las fotos con precio (lo prepara `autopublicador dibujante`; en una PC, la ruta de Chrome). Vacía o si no existe: los arma la app abierta. `AP_DIBUJANTE_CALMA_S` (45), `AP_DIBUJANTE_REVISAR_S` (10) y `AP_DIBUJANTE_ESPERAS_S` (60,180,600,1800) son para las pruebas |
| `AP_PROCESAR` | `1` | Prepara las fotos para Marketplace en segundo plano (necesita Pillow y numpy); `0` lo apaga |
| `AP_RELLENO` | `1` | Borrar personas con el modelo LaMa si está en `modelos/lama_fp32.onnx` (o `AP_MODELO_RELLENO`); `0` no lo usa aunque esté |
| `AP_SEGMENTACION` | `1` | Separar píxel a píxel vehículo y personas con SAM 2.1 tiny si está en `modelos/sam2.1-tiny/` (`encoder.onnx` + `decoder.onnx`, o `AP_MODELO_SEGMENTACION`); sin él se borra por cajas y las personas junto al vehículo quedan «Revisar»; `0` no lo usa |
| `AP_DETECTOR_PERSONAS` | `1` | Segundo detector de personas (D-FINE-S) si está en `modelos/dfine_s_coco.onnx` (o `AP_MODELO_PERSONAS`); `0` no lo usa |
| `AP_MODELOS_RESIDENTES` | según memoria | `1` deja los modelos cargados entre fotos (equipos de 6 GB o más); `0` los suelta |
| `AP_HILOS` | 4 en el teléfono, 2 en la PC | Núcleos que usan los modelos |
| `AP_CACHE_MB` | `600` | Tamaño máximo de la caché de fotos (`cache-procesado/`, junto a los datos; si se borra, se vuelve a hacer) |

**Caché de fotos** (`cache_fotos.py`): cada resultado de un modelo se guarda por el contenido exacto de lo que miró, el modelo y
sus ajustes; la foto final, por el contenido de la original y la firma de la cadena. La misma foto en otro vehículo no se vuelve a
procesar, y al cambiar una regla solo se repite lo que depende de ella. Lo caro (máscaras y rellenos) se escribe apenas termina: si
el equipo se apaga, al volver sigue desde ahí. Cada valor lleva su suma: uno dañado se descarta y se calcula de nuevo.
La base solo se empieza otra vez si está dañada. Si está ocupada, sin permiso o sin espacio, no se borra: se trabaja en memoria y se
reintenta cada minuto (el registro dice «Caché de fotos: no se puede usar por ahora»).

**Qué repite cada cambio** (versiones en `procesado.py`): `OPERACIONES` (detección, máscara, relleno) invalida solo los resultados
de ese modelo; `REGLAS` (detección, protección, borrado, validación) rehace las fotos con lo ya calculado, sin volver a correr
modelos (317 fotos en la PC: 120 s en vez de 1389). Después de cada paso se guarda cómo quedó la foto: si cambia un paso posterior,
se sigue desde ahí. Al arrancar se comprueba cada foto final con su suma y se rehace la que falte o esté dañada.

**Modelos:** los tres que borran personas trabajan juntos. Si hay alguno y otro falta o está dañado, esperan solo las fotos que lo
necesitan (la app lo dice) y las demás siguen; nunca se usa un método peor en silencio.

**Cuándo espera solo** (`freno` en `procesado.py`, se mira antes de cada foto): menos de 300 MB de disco, batería a 43 °C (sigue
bajo 40 °C) o poca memoria libre (1 GB con los modelos de borrado, 400 MB sin ellos). La app dice por qué está en pausa.

**Tareas de fondo** (`tareas.py`): fotos, encuadre, placas, carpeta y catálogo corren cada una bajo un vigilante. Si una falla, termina sola o
se queda sin dar señales 15 minutos, se anota la causa (memoria, espacio, modelo, base, bloqueo, corte, inesperado), se avisa a la app y se
vuelve a encender con esperas de 30 s a 10 min; **nunca hay dos a la vez**: si su hilo sigue ocupado no se enciende otra. Si el hilo no se
suelta, el servidor se reinicia solo (y al apagarlo, el proceso se cierra igual a los 45 s) con salida 75, máximo 3 veces en 24 h y solo si lo cuida el vigilante del teléfono. Una falta de memoria, de
espacio o de modelo no gasta intentos de la foto; una foto que bloquea el hilo sí cuenta como fallo de esa foto.

**Estado verdadero** (`/salud` → `procesamiento`, y en vivo por WebSocket). `ok: true` solo dice que el servidor responde; las fotos dicen aparte:
`activo` · `alDia` · `pausado` (calor, memoria, espacio, modelo) · `pendiente` (esperan el próximo intento) · `recuperando` · `fallido` · `apagado`.
Por el túnel público no sale ningún detalle.

**Pasos de la cadena** (`datos/procesado.json`, opcional): `{"pasos": {"personas": false}, "ajustes": {"encuadre": {"proporcion": [1, 1]}, "tamano": {"ladoMaximo": 1600}}}`.
`analisis` y `tamano` no se apagan. Cambiar algo (o instalar un modelo) cambia la firma de la cadena y las fotos se rehacen solas.
Un paso nuevo es una clase con `nombre`, `version` y `aplicar(trabajo, ctx)` agregada a `PASOS` en `procesado.py`.

## Pruebas

```
npm run verificar                                              (desde la raíz: todo, también lo del servidor)
.venv\Scripts\python -m pip install -r requisitos.txt -r requisitos-fotos.txt   (una vez)
.venv\Scripts\python pruebas.py                               (todas; lo mismo que corre GitHub)
node ..\pruebas\e2e\catalogo-servidor.cjs                     (dos teléfonos reales sincronizados, AMT y PDF)
```

`pruebas.py` descubre los `pruebas_*.py` y **falla** si falta una dependencia o no es la versión declarada, si un archivo no aporta
pruebas o si se salta alguna obligatoria (todas las de fotos lo son). Al final dice aprobadas, fallidas y omitidas. Las versiones de
`requisitos-fotos.txt` son las del teléfono, donde vienen de los paquetes de Termux: si allí cambian, se cambian también en ese archivo.
Las pruebas con fotos reales del negocio no van a GitHub (el repositorio es público): se corren en la PC y en el teléfono.

Respaldo: copia la carpeta `datos/` (con el servidor apagado, o usa `sqlite3 datos/autopublicador.db .backup copia.db`).
