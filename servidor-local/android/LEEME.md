# Servidor de AutoPublicador en el teléfono (Android + Termux)

El teléfono queda como servidor permanente en Ecuador: consultas SRI, ATM y **AMT de Quito**, catálogo, fotos y
tiempo real. Se enciende solo al prender el teléfono, se vuelve a encender si se cae, hace un respaldo diario y muestra
una notificación con su dirección.

**Dónde corre:** directo en Termux (Python), **no dentro de Kali**. Kali en `proot` agrega una capa que gasta más
batería y memoria y Android la cierra más fácil; el servidor no necesita nada de Kali. Kali y su escritorio VNC siguen
igual y se pueden encender junto con el servidor (`ESCRITORIO=1`).

## 1. Instalar (una sola vez)

En Termux:

```bash
curl -fsSL https://raw.githubusercontent.com/zeuspyEC/AutoPublicador/main/servidor-local/android/instalar.sh | bash
```

Hace todo: paquetes, código, Python del servidor, la app compilada, el arranque automático y lo enciende. Al terminar
muestra la **dirección** y la **clave**.

## 2. Que arranque solo y no se duerma (una sola vez)

1. Instala **Termux:Boot** y **Termux:API** desde **F-Droid** (la misma tienda de Termux; las de Play Store no son
   compatibles) y ábrelas una vez.
2. Ajustes de Android → Aplicaciones → **Termux** (y Termux:Boot) → Batería → **Sin restricciones**.
3. Android 12 o superior: Opciones de desarrollador → **Desactivar restricciones de procesos secundarios**. Si no
   aparece, desde una PC con ADB: `adb shell settings put global settings_enable_monitor_phantom_procs false`.
4. Reinicia el teléfono y comprueba: aparece la notificación «AutoPublicador · servidor encendido».

## 3. Conectar la app

| Desde | Abre | En Catálogo → «Servidor propio» |
|---|---|---|
| El mismo teléfono | https://zeuspyec.github.io/AutoPublicador/ | `http://127.0.0.1:8790` + clave (Chrome pide «acceso a la red local» → Permitir) |
| Otro equipo en el mismo Wi-Fi | `http://IP-DEL-TELÉFONO:8790/AutoPublicador/` (la app la sirve el teléfono) | `http://IP-DEL-TELÉFONO:8790` + clave |
| Fuera de casa | `autopublicador publico` → `https://….trycloudflare.com/AutoPublicador/` | esa dirección https + clave |

* La IP del teléfono la muestra `autopublicador estado` (y la notificación). Fíjala en el router (reserva DHCP) para que no cambie.
* Cada dirección guarda su propio historial en el navegador: para pasar tus publicaciones a otra, usa Ajustes → Respaldo.
* Con el servidor del teléfono, **las consultas también piden la clave**: nadie más puede usarlo para consultar placas.
* El acceso de fuera (`publico`) es gratis y sin cuenta, pero su dirección cambia cada vez que se reinicia.

## 4. Comandos

```text
autopublicador estado       dirección, clave, fuentes y conexiones
autopublicador iniciar      enciende       ·  detener / reiniciar
autopublicador registro -f  ver el registro en vivo
autopublicador actualizar   última versión del servidor y de la app (con respaldo previo)
autopublicador respaldo     respaldo ahora → /sdcard/AutoPublicador/respaldos (se guardan los últimos 14)
autopublicador importar X   traer el catálogo y las fotos del servidor de la PC (su carpeta «datos» o un .zip / .tar.gz)
autopublicador publico      acceso https desde internet
autopublicador escritorio   enciende también el escritorio de Kali (VNC :1) con tu comando «nh»
```

Ajustes en `~/autopublicador/ajustes.conf` (`PUERTO`, `PUBLICO=1` para abrir internet al encender, `ESCRITORIO=1`).

## 5. Pasar los datos de la PC al teléfono

En la PC, comprime la carpeta `servidor-local\datos` (catálogo, fotos y clave) y cópiala al teléfono (por ejemplo a
Descargas). En Termux: `autopublicador importar /sdcard/Download/datos.zip`. La clave queda la misma, así que la app no
necesita cambios salvo la dirección.

## Dónde queda todo

```text
~/autopublicador/codigo      código (git)              ~/autopublicador/app        app compilada
~/autopublicador/datos       catálogo, fotos y clave   ~/autopublicador/registro.log
~/.termux/boot/autopublicador  arranque al encender    /sdcard/AutoPublicador/respaldos
```
