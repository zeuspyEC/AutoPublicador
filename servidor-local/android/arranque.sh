#!/data/data/com.termux/files/usr/bin/sh
# Termux:Boot ejecuta este archivo (~/.termux/boot/autopublicador) cada vez que se enciende el teléfono.
# Mantiene la CPU despierta, espera a que haya red y enciende el servidor de AutoPublicador.
echo "[$(date '+%Y-%m-%d %H:%M:%S')] Termux:Boot: el teléfono se encendió, arrancando…" >> "$HOME/autopublicador/arranque.log"
termux-wake-lock
for i in $(seq 1 60); do
  ping -c 1 -W 2 8.8.8.8 >/dev/null 2>&1 && break
  sleep 2
done
exec "$PREFIX/bin/autopublicador" iniciar >> "$HOME/autopublicador/arranque.log" 2>&1
