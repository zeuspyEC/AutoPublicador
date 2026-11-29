#!/data/data/com.termux/files/usr/bin/bash
# Instalación en una línea (pegar en Termux):
#   curl -fsSL https://raw.githubusercontent.com/zeuspyEC/AutoPublicador/main/servidor-local/android/instalar.sh | bash
set -e
pkg install -y curl >/dev/null 2>&1 || true
curl -fsSL https://raw.githubusercontent.com/zeuspyEC/AutoPublicador/main/servidor-local/android/autopublicador -o "$PREFIX/bin/autopublicador.nuevo"
chmod +x "$PREFIX/bin/autopublicador.nuevo" && mv -f "$PREFIX/bin/autopublicador.nuevo" "$PREFIX/bin/autopublicador"
exec "$PREFIX/bin/autopublicador" instalar
