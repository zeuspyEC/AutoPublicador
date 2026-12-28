# Servidor de AutoPublicador en el teléfono (Android + Termux) con administración remota

El teléfono queda como un pequeño servidor permanente en Ecuador:

* **AutoPublicador** (puerto 8790): consultas SRI, ATM y AMT de Quito, catálogo, fotos y tiempo real.
* **Panel de administración** (puerto 8799): estado del teléfono y del servidor, registros en vivo, acciones,
  configuración con historial y reversión, respaldos, sesiones y auditoría. Se usa desde otro equipo por la red de
  casa o, desde fuera, por **Tailscale** (VPN cifrada). Nunca se publica en internet.

Todo corre directo en Termux (Python), no dentro de Kali: Kali en `proot` gasta más y Android lo cierra más fácil.
Kali y su escritorio VNC siguen igual (`ESCRITORIO=1` los enciende junto con el servidor).

## Cómo funciona

```text
Termux:Boot (al encender) → ~/.termux/boot/autopublicador → autopublicador iniciar
   ├─ termux-wake-lock (Android no duerme la CPU)
   ├─ vigilante de AutoPublicador → servidor.py :8790   (reinicia si cae o si no responde 3 min; avisa si las
   │                                                     fotos dejan de avanzar aunque responda; respaldo diario y
   │                                                     puntos de restauración; avisa si cambia la red; cada 10 min:
   │                                                     se actualiza solo a la versión publicada si nadie usa la app,
   │                                                     y reconecta Tailscale si se cayó)
   ├─ vigilante del panel        → admin.py   :8799     (reinicia si cae o no responde; vuelve a encender SSH si está activado)
   ├─ túnel https de la APP (opcional, Cloudflare)       (nunca del panel)
   └─ SSH :8022 solo con llave (opcional)
```

## 1. Instalar o actualizar (en Termux)

```bash
curl -fsSL https://raw.githubusercontent.com/zeuspyEC/AutoPublicador/main/servidor-local/android/instalar.sh | bash
```

Instala paquetes, código, Python, la app compilada, el panel y el arranque automático, y lo enciende. **Muestra una
sola vez la contraseña del usuario `admin` del panel: anótala** (se cambia con `autopublicador admin-clave`).
Si ya estaba instalado, después basta con `autopublicador actualizar` (o el botón «Actualizar» del panel).

## 2. Permisos y ajustes de Android (una sola vez)

| Qué | Para qué | Dónde |
|---|---|---|
| **Termux:Boot** (F-Droid) y abrirla una vez | Arrancar todo al encender el teléfono | F-Droid (no Play Store: no son compatibles) |
| **Termux:API** (F-Droid) + `pkg install termux-api` (ya lo hace el instalador) | Notificación fija, avisos de fallos, batería en el panel, wake-lock | F-Droid |
| Batería **«Sin restricciones»** para Termux y Termux:Boot | Que Android no lo cierre con la pantalla apagada | Ajustes → Aplicaciones → Termux → Batería |
| **Desactivar restricciones de procesos secundarios** (Android 12+) | Android 12+ cierra procesos «hijos» (los vigilantes) | Opciones de desarrollador; si no aparece: `adb shell settings put global settings_enable_monitor_phantom_procs false` |
| Almacenamiento (`termux-setup-storage`, lo pide el instalador) | La **copia visible** (Almacenamiento interno → `AutoPublicador`: fotos por vehículo, copias completas y lista). Los respaldos automáticos van a la carpeta privada `~/autopublicador/respaldos` | Diálogo de Android |
| **Tailscale** (Play Store o F-Droid), sesión iniciada, «Siempre activa» | Administrar desde fuera de casa por VPN cifrada. Si se desconecta, el vigilante la vuelve a conectar solo (orden de automatización de la app: `am broadcast -a com.tailscale.ipn.CONNECT_VPN -n com.tailscale.ipn/.IPNReceiver`) | App Tailscale → y en Ajustes → Red → VPN → Tailscale → «VPN siempre activa» |

Qué **no** se puede sin root (y por eso no se intenta): reiniciar o apagar el teléfono, cambiar ajustes del sistema,
instalar apps o leer datos de otras apps. El panel administra lo que vive en Termux.

## 3. Entrar al panel

| Desde | Dirección |
|---|---|
| El mismo teléfono | `http://127.0.0.1:8799` |
| Otro equipo en el mismo Wi-Fi | `http://IP-DEL-TELÉFONO:8799` (desactívalo con `ADMIN_SOLO_TAILSCALE=1`) |
| Fuera de casa | Instala Tailscale también en ese equipo (misma cuenta) → `http://IP-TAILSCALE-DEL-TELÉFONO:8799` |

`autopublicador estado` (y la notificación) muestran las dos direcciones. La conexión por Tailscale va cifrada de punta
a punta (WireGuard); en la red de casa el panel va sin cifrar, por eso puede limitarse a Tailscale.

Qué se puede hacer desde el panel: estado del teléfono (batería, memoria, almacenamiento, carga, tiempo encendido),
de AutoPublicador y de cada proceso; encender, apagar y reiniciar; registros en vivo; respaldo, verificar la base,
actualizar (con reversión automática si falla), volver a la versión anterior, reinstalar dependencias, cerrar procesos
duplicados, archivar registros, abrir o cerrar el acceso https de la app, SSH, escritorio de Kali; configuración
(puerto, hora del respaldo, cuántos se guardan, accesos) con copia previa, aplicación por componente y reversión
automática si el servidor no vuelve; restaurar o descargar respaldos; sesiones abiertas; historial de operaciones.

## 3b. Conectar tu PC de una vez (SSH con llave + panel)

En la PC (Windows, con Tailscale conectado en la misma cuenta), doble clic en `servidor-local\conectar-telefono.bat`.
Pide solo la contraseña del usuario `admin` del panel y hace el resto: encuentra el teléfono en Tailscale, lo actualiza si
su panel es antiguo, crea una llave SSH propia de esa PC (`~/.ssh/autopublicador_ed25519`), la autoriza en el teléfono,
activa SSH (queda activado tras reiniciar el teléfono), configura `ssh autopublicador` y lo prueba. Después:

```text
ssh autopublicador                          consola de Termux (editar con nano, ver procesos, sqlite3, etc.)
ssh autopublicador "autopublicador estado"  un comando suelto
scp archivo autopublicador:~/               copiar archivos (y al revés)
ssh autopublicador-escritorio               túnel al escritorio de Kali → visor VNC en localhost:5901
```

Otra PC u otro equipo: ejecuta el mismo script allí, o pega su llave pública en el panel → «Llaves SSH». Para quitarle
el acceso: panel → «Llaves SSH» → «Quitar» (queda en el historial de operaciones).

## 4. Seguridad

* **Usuarios propios del panel** (distintos de la clave de la app), con rol `admin` o `lector` (solo mira).
  Contraseñas guardadas solo con scrypt. Mínimo 10 caracteres.
* **Sesiones** con cookie `HttpOnly` + `SameSite=Strict` y código CSRF en cada cambio; duran 12 h (2 h sin uso).
  Cambiar la contraseña, revocar o borrar el usuario las cierra al instante. Reiniciar el panel también.
* **5 intentos fallidos por IP** (o 10 por usuario) bloquean 15 minutos.
* **Solo red local y Tailscale**; todo lo que llega con cabeceras de proxy o túnel se rechaza. El túnel de Cloudflare
  apunta solo al puerto de la app.
* **Sin comandos libres**: el panel solo ejecuta una lista cerrada de acciones del comando `autopublicador`, una a la
  vez y con tiempo máximo. Para una consola completa: SSH con llave por Tailscale.
* **Auditoría**: cada entrada, acción, cambio de configuración, restauración y descarga queda en
  `~/autopublicador/admin/auditoria.jsonl` (también en el panel).
* **Revocar accesos**: `autopublicador admin-usuario revocar NOMBRE` (cierra sus sesiones), `admin-usuario borrar NOMBRE`,
  botón «Revocar» en el panel, quitar el equipo en la consola de Tailscale y borrar su línea de `~/.ssh/authorized_keys`.

## 5. Comandos en Termux

```text
autopublicador estado            direcciones de la app y del panel, clave de la app, conexiones
autopublicador iniciar           enciende todo · detener (solo la app) · reiniciar · apagar-todo
autopublicador registro -f       registro de la app en vivo · admin-registro -f: el del panel
autopublicador actualizar        nueva versión con respaldo previo y reversión automática (nunca dos a la vez) · revertir (vuelve a la anterior y no reinstala sola la que dejas)
autopublicador respaldo          copia completa ahora · importar RESPALDO.tar.gz [--con-ajustes] para restaurarla
autopublicador punto             punto de restauración ahora · puntos (lista y espacio) · puntos ID (sus vehículos)
autopublicador restaurar ID      vuelve TODO a ese punto · restaurar ID --placa ABC0123: solo ese vehículo
autopublicador admin-clave [U]   crea o cambia la contraseña de un usuario del panel (admin por defecto)
autopublicador admin-usuario     crear NOMBRE --rol lector | revocar NOMBRE | borrar NOMBRE | lista
autopublicador ssh-llave "ssh-ed25519 AAAA… mi-pc"   luego: ssh-iniciar (o SSH=1 en la configuración)
autopublicador entrada           carpeta compartida de fotos (~/autopublicador/entrada) + Syncthing; ver «Fotos automáticas» abajo
autopublicador relleno           modelos que borran personas de las fotos para Marketplace (SAM 2.1 + LaMa + D-FINE, ~800 MB con sus copias optimizadas, opcional; pide 1,8 GB libres) · relleno-quitar
autopublicador dibujante         el servidor rehace SOLO el catálogo en PDF, las fichas y las fotos con precio (navegador sin ventana en su carpeta, ~205 MB; pide 2 GB libres mientras se prepara) · dibujante-quitar
autopublicador limpiar | verificar | dependencias | rotar | publico | publico-cerrar | escritorio
```

### Fotos automáticas (v0.35): de la cámara al catálogo sin tocar nada

1. En el teléfono-servidor: `autopublicador entrada`. Crea `~/autopublicador/entrada`, instala Syncthing (paquete de
   Termux: la app de Android no puede escribir en la carpeta de Termux) y lo deja encendido con AutoPublicador. Su panel
   escucha **solo dentro del teléfono** (`127.0.0.1:8384`); desde la PC: `ssh -L 8384:127.0.0.1:8384 autopublicador` y
   abrir `http://127.0.0.1:8384`. Ponle contraseña al panel la primera vez.
2. En el equipo que toma las fotos (otro teléfono con Syncthing-Fork, o la PC): enlaza los dos equipos con el código del
   dispositivo y comparte una carpeta. En el teléfono-servidor guárdala en `~/autopublicador/entrada` como **«Solo
   recibir»** (Receive Only), **con el mismo ID de carpeta** que tiene en el otro equipo (no la etiqueta: Syncthing-Fork
   inventa un ID como `abcd1-efgh2` al crearla). Desde la PC: `syncthing cli config folders add --id ID --path ~/autopublicador/entrada`,
   `… folders ID type set receiveonly` y `… folders ID devices add --device-id CODIGO_DEL_OTRO`. Syncthing cifra de punta a punta y funciona desde cualquier lugar (por Tailscale o sus
   relevos): no se abre ningún puerto ni acceso nuevo.
3. Una carpeta por vehículo. **La placa en el nombre es opcional** (v0.44): `PBA1234`, `PBA-1234 Corolla rojo` o solo
   `Toyota Corolla 8500`. Sin placa, el servidor la **lee en las fotos** (`placas_foto.py`, 13 MB de modelos que instala
   `autopublicador actualizar`) y la da por buena cuando la misma placa sale en **2 fotos o más** de la carpeta, o en
   **una sola tomada de cerca** con la placa clara y centrada (lo normal en una moto), con todas sus fotos ya leídas; si no, la carpeta queda «Buscando la placa» con el motivo y la pista (escribirla junta en
   el nombre). El **precio también puede ir en el nombre** («8500», «$8.500», «8500 usd»; el año no se confunde); si no
   va, el vehículo entra igual con **«Precio pendiente»** y el catálogo lo avisa al abrirlo. En la cámara del iPhone,
   formato «Más compatible» (JPEG): HEIC no se puede leer y queda anotado.
4. En unos segundos aparecen en el catálogo, se consultan sus datos oficiales y poco después cada foto tiene su versión
   para Marketplace. En la app: Catálogo → «Fotos automáticas» (qué llegó y qué necesita atención) y en cada
   vehículo «Descargar para Marketplace».

Borrar personas que el encuadre no deja fuera necesita `autopublicador relleno` (SAM 2.1 + LaMa + D-FINE, 380 MB y otro tanto de copias optimizadas que cargan 5 veces más rápido; medido en el S7: pico 1,1-1,3 GB, 86 s de mediana por foto con personas borradas, 9-12 s las demás; se cargan de a uno y se sueltan).
**Pruébalo primero** y mira `autopublicador estado`; si el teléfono se queda sin memoria, `autopublicador relleno-quitar`.
Sin él, esas fotos se marcan «Revisar».

### El catálogo en PDF se rehace solo (v0.53)

`autopublicador dibujante` baja el `headless_shell` de Chromium del repositorio de Termux (apt comprueba su firma), lo deja en `~/autopublicador/navegador`
**sin instalar ni cambiar ningún paquete de Termux**, comprueba que abra páginas y reinicia el servidor. Desde ahí, cuando cambia algo que se ve
(precio, estado, foto principal, color…), el servidor abre su propia página sin ventana, rehace solo lo que cambió y la cierra. Medido en el S7: un cambio,
unos 30 s de trabajo; todo (58 piezas), 111 s; la memoria disponible baja unos 660 MB, así que pide 1 GB libre y se corta por debajo de 250 MB.

* **Cómo va:** `autopublicador estado` o el catálogo → «Fotos automáticas». Lo que pasa queda en `registro.log` («Catálogo: rehecho solo en 28 s…»).
* **Apagarlo:** quítale el acceso a «PC catálogo» en el catálogo → «Vendedores» (es su clave; nunca usa la del administrador), o `autopublicador dibujante-quitar`.
* **La primera vez** necesita tu horario y tus ventajas: los manda la app al abrirla en tu teléfono (0.53 o posterior).
* Si falla, queda lo anterior, lo dice con el motivo y lo arma la app abierta. Lo último que dijo el navegador: `navegador.log`.

## 6. Respaldos y recuperación

![Puntos de restauración en el panel: métricas, crear punto y restaurar un vehículo](../../docs/media/respaldos-panel.gif)

Hay dos tipos, y los dos se hacen solos:

| Tipo | Cuándo | Para qué |
|---|---|---|
| **Punto de restauración** | 03:00, 13:00 y 20:00 (`HORAS_RESPALDO=3-13-20`); si el teléfono estaba apagado, en cuanto vuelve | Volver **todo** o **un solo vehículo** a un momento exacto |
| **Copia completa** (`.tar.gz`) | Diaria a la hora `HORA_RESPALDO` (3:00), y antes de actualizar o restaurar | Descargarla desde el panel o migrar a otro servidor |

**Puntos de restauración** (en `respaldos/incremental/`): cada archivo se guarda **una sola vez** por su contenido
(SHA-256), así que un punto nuevo ocupa solo lo que cambió (normalmente unos KB). Cada punto tiene un manifiesto con
suma de control y se puede **verificar** byte a byte. Se conservan los de los últimos 7 días, el último de cada una de
las 4 semanas más recientes y el último de cada uno de los 6 meses más recientes; lo que ya no usa ningún punto se libera solo.

Restaurar, desde el panel (**Respaldos y recuperación**) o en Termux:

1. `autopublicador puntos` → lista de puntos, cuánto ocupan y el espacio libre.
2. **Un vehículo** (sin apagar nada): `autopublicador restaurar ID --placa ABC0123` (o «Un vehículo…» en el panel). Vuelven
   sus datos y las fotos que falten; las que ya están no se duplican y las agregadas después se conservan. Antes se guarda
   un punto de lo actual: el mensaje dice cómo deshacerlo.
3. **Todo**: `autopublicador restaurar ID` (o «Restaurar todo»). Verifica el punto, guarda lo actual (punto y copia
   completa), apaga, deja los datos de ahora en `datos.anterior` y enciende con los del punto. Con `--con-ajustes` también
   vuelven los ajustes y los usuarios del panel de ese momento.

Las copias completas se restauran con `importar` (o «Restaurar» en el panel), que revisa la integridad, respalda antes
lo actual y deja los datos anteriores en `datos.anterior`. Se guardan las últimas `GUARDAR_RESPALDOS` (7; los puntos de
restauración cubren los 6 meses sin repetir fotos).

## 7. Pasar los datos de la PC al teléfono

Comprime `servidor-local\datos` de la PC, cópialo al teléfono y: `autopublicador importar /sdcard/Download/datos.zip`.

## Dónde queda todo

```text
~/autopublicador/codigo         código (git)               ~/autopublicador/app          app compilada
~/autopublicador/datos          catálogo, fotos, clave     ~/autopublicador/ajustes.conf configuración
~/autopublicador/modelos        modelo del encuadre (YOLOX-tiny, Apache-2.0; se baja una vez y se comprueba su SHA-256)
~/autopublicador/navegador      Chromium sin ventana (rehace el catálogo en PDF) · navegador-perfil: lo ya dibujado · navegador-clave.json: su clave de vendedor (600)
~/autopublicador/fotos-reducidas  versiones reducidas de las fotos (PDF y miniaturas; se regeneran solas, sin respaldo)
~/autopublicador/respaldos      copias completas y puntos de restauración (privada de Termux)
~/autopublicador/admin          usuarios, auditoría, tareas, historial de configuración
~/autopublicador/*.log          registros: registro.log (app y vigilante), tunel.log, admin.log, arranque.log, resucitador.log
~/.termux/boot/autopublicador   arranque al encender       Almacenamiento interno/AutoPublicador  copia visible
```

## 8. Seguridad de la conexión (desde v0.20.4)

* **App y panel solo por Tailscale** (`APP_SOLO_TAILSCALE=1`, `ADMIN_SOLO_TAILSCALE=1`, por defecto en instalaciones
  nuevas): Tailscale cifra todo de punta a punta (WireGuard), aunque la dirección diga `http://`. Por el Wi-Fi de casa
  —sin cifrar— la app y el panel responden 403. SSH sigue también en el Wi-Fi porque va cifrado y solo con llave: es la
  puerta de rescate si Tailscale del teléfono se cae (`ssh autopublicador-casa` abre también el panel en `localhost:8799`).
* La dirección `100.x.y.z` de Tailscale es **privada**: no existe en internet y solo la alcanzan tus equipos. En vez de
  la IP se puede usar el nombre `galaxy-s7-edge.<tailnet>.ts.net` (MagicDNS).
* Clave del administrador: archivo con permiso 600, fuera de los registros y nunca en una dirección (el tiempo real la recibe en su
  primer mensaje). De cada vendedor el servidor guarda solo la huella de su clave. Freno de 10 claves distintas erradas cada 10 minutos por cliente (429). `/salud` por el túnel no cuenta detalles internos.
* Respaldos en la carpeta privada de Termux (otras apps no los leen ni pueden dejar uno preparado); `importar` borra
  enlaces simbólicos y rechaza ajustes con líneas que no sean `NOMBRE=valor`.
* Acceso desde internet sin Tailscale: solo la APP por `autopublicador publico` (https de Cloudflare; tu IP queda oculta).
  El panel nunca.

## 9. Dirección del negocio (fija, https, IP oculta) y migración

```text
App (GitHub Pages) y equipo ──https──► dirección del negocio (Cloudflare: autopublicador-placas.<subdominio>.workers.dev)
                                              │  reenvía solo las rutas de la app (nunca el panel), con la IP real del
                                              │  cliente y una marca secreta
teléfono-servidor ──túnel de SALIDA (cloudflared)──┘  se registra con un secreto; no abre puertos; su IP no se ve
```

* **Tu enlace (administrador):** `autopublicador estado` → «Desde cualquier lugar: https://zeuspyec.github.io/…/catalogo/#clave=…». Es solo tuyo: puede todo.
  A cada vendedor le creas el suyo en el catálogo → «Vendedores», y se lo quitas ahí mismo cuando quieras (v0.43).
* Por el túnel solo se entra a través de la puerta: quien descubra la dirección del túnel recibe 403.
* `autopublicador puerta` (estado) · `puerta configurar https://…` (pide el secreto) · `puerta quitar`.
* `autopublicador clave-nueva`: cambia la clave del administrador (tu enlace viejo deja de entrar; los vendedores siguen con los suyos).
* **Migrar a otro servidor (más grande, otro lugar):** 1) aquí `autopublicador exportar` (paquete con datos, clave,
  ajustes, usuarios y la dirección del negocio; tiene secretos: cópialo por scp); 2) en el nuevo, instalar y
  `autopublicador importar PAQUETE --con-ajustes`; al encender se registra en la puerta y **todos lo siguen solos**;
  3) aquí `autopublicador apagar-todo` (se da de baja). Ningún teléfono ni la app cambian nada.
* Límite honesto: el túnel es el modo gratuito de Cloudflare (sin garantía de servicio). Con un dominio propio se pasa a
  un túnel con nombre cambiando solo `ORIGENES_PUERTA` en la puerta; la app y el equipo no notan nada.

## 10. Uso diario: ¿qué hay que hacer?

* **Nada.** Todo arranca solo al encender (Termux:Boot), los vigilantes lo levantan si se cae y el resucitador lo revisa
  cada 15 minutos. El PC puede estar apagado.
* **Actualizaciones:** cuando se publica una versión nueva de la app (GitHub Pages, `version.txt`), el teléfono la toma
  solo en unos 10 minutos, **pero espera a que nadie tenga la app abierta**: actualizar reinicia el servidor (~30 s sin
  fotos ni catálogo). Si la espera pasa de 12 h, se actualiza de madrugada (1 a 5 h). Si la versión nueva falla, vuelve
  sola a la anterior. Si la versión nueva de la app necesita algo nuevo del servidor (contrato mayor), no espera. A mano: `autopublicador actualizar`.
* **Encuadre de las fotos:** cada foto nueva se analiza sola en segundo plano (~0,5 s) para que el vehículo se vea centrado
  en el catálogo y el PDF; usa `python-numpy` y `python-onnxruntime` de Termux (los instala `autopublicador actualizar` o
  `autopublicador dependencias`). Es solo automático: no hay que tocar nada en la app.
* **Si Tailscale del teléfono se cae** (pasó el 2026-12-04: un día sin SSH por Tailscale): el vigilante intenta
  reconectarlo cada 10 minutos y `revisar` también. Si aun así no vuelve y estás en la misma Wi-Fi: `ssh autopublicador-casa`
  (SSH de rescate por la red de casa) y ahí `autopublicador revisar`. Si no estás en casa: abrir Tailscale en el teléfono.
* Para ver cómo está: `autopublicador estado`. Para revisar TODO y reparar lo que falte: `autopublicador revisar`
  (también lo hace `autopublicador iniciar` al terminar, y el panel tiene «Revisar todo»).
* El panel (`http://<ip-tailscale>:8799`) es para mirar y administrar; no hace falta abrirlo para que funcione.
* `autopublicador <clave>` no es un comando: la clave la usa el servidor solo.
* **Tailscale** no es temporal: es la red privada y cifrada entre tus equipos para ADMINISTRAR (panel y SSH), que nunca
  se publican en internet. La app y el catálogo van por la dirección del negocio.
