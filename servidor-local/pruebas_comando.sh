#!/usr/bin/env bash
# Pruebas del comando del teléfono (android/autopublicador) con datos de prueba: ejecuta las funciones reales «restaurar» e
# «importar» del script con datos en una carpeta temporal (servidor.py y respaldos.py de verdad; iniciar, detener y la
# puerta se simulan). Sirve en la PC (Git Bash) y en Linux. No prueba Termux: lo de Android se comprueba en el teléfono.
#   bash servidor-local/pruebas_comando.sh
set -u
AQUI="$(cd "$(dirname "$0")" && pwd)"
cd "$AQUI" || exit 1  # el Python de abajo importa servidor.py de esta carpeta (funciona desde cualquier lugar)
SCRIPT="$AQUI/android/autopublicador"
# Python con aiohttp: el de la PC (.venv del repo), el del teléfono (~/autopublicador/.venv) o el del sistema (GitHub)
for PY in "${PY:-}" "$AQUI/.venv/Scripts/python.exe" "$AQUI/.venv/bin/python" "$HOME/autopublicador/.venv/bin/python" "$(command -v python3)"; do
  [ -n "$PY" ] && [ -x "$PY" ] && break
done
case "${PREFIX:-}" in *com.termux*) DONDE="el teléfono (Android, Termux)" ;; *) DONDE="$(uname -s) (no es el teléfono)" ;; esac
SIM="$(mktemp -d)"; trap 'rm -rf "$SIM"' EXIT
fallos=0
exigir() { if eval "$1"; then echo "ok    $2"; else echo "FALLA $2"; fallos=$((fallos + 1)); fi; }

# Entorno del comando, en la carpeta temporal
BASE="$SIM"; DATOS="$SIM/datos"; VENV="$SIM/venv"; CONF="$SIM/ajustes.conf"; PUERTA_CONF="$SIM/puerta.conf"; REG="$SIM/registro.log"
export AP_DATOS="$DATOS" AP_BASE="$SIM" AP_RESPALDOS="$SIM/respaldos" PYTHONIOENCODING=utf-8
mkdir -p "$VENV/bin" && printf '#!/usr/bin/env bash\nexec "%s" "$@"\n' "$PY" > "$VENV/bin/python" && chmod +x "$VENV/bin/python"
ok() { echo "      · $*"; }; falla() { echo "      ✖ $*"; }; aviso() { echo "      ! $*"; }; info() { :; }; anotar() { :; }
vivo() { return 1; }; respaldo() { :; }; detener() { :; }; iniciar() { :; }; puntos() { :; }; salud() { return 1; }
respaldos_py() { "$PY" "$AQUI/respaldos.py" "$@"; }
eval "$(sed -n '/^importar() {/,/^}/p' "$SCRIPT")"
eval "$(sed -n '/^restaurar() {/,/^}/p' "$SCRIPT")"

# Datos: la base la crea el servidor de verdad; un vehículo y la clave «vieja»
"$PY" - "$DATOS" <<'EOF'
import json, sqlite3, sys
from pathlib import Path
sys.path.insert(0, ".")
import servidor as s
datos = Path(sys.argv[1])
s.crear_app(datos)
c = sqlite3.connect(datos / "autopublicador.db")
c.execute("INSERT INTO unidades VALUES ('PRB0123', ?, '2026-11-30T00:00:00Z')", (json.dumps({"placa": "PRB0123", "precio": 5000}),))
c.commit(); c.close()
(datos / "clave.txt").write_text("clave-vieja-del-punto")
EOF
punto="$(respaldos_py crear --json | "$PY" -c 'import json,sys; print(json.load(sys.stdin)["id"])')"
exigir '[ -n "$punto" ]' "punto de restauración creado ($punto)"

# Después del punto, la clave del negocio se cambió (p. ej., «clave-nueva» porque se filtró)
echo "clave-nueva-vigente" > "$DATOS/clave.txt"
restaurar "$punto" >/dev/null 2>&1
exigir '[ "$(cat "$DATOS/clave.txt")" = "clave-nueva-vigente" ]' "restaurar conserva la clave del negocio vigente (los teléfonos siguen conectados)"
exigir '[ -f "$DATOS/autopublicador.db" ] && [ -d "$DATOS.anterior" ]' "los datos del punto quedan puestos y los anteriores apartados"
exigir '"$PY" -c "import sqlite3,sys; sys.exit(0 if sqlite3.connect(sys.argv[1]).execute(\"select count(*) from unidades\").fetchone()[0]==1 else 1)" "$DATOS/autopublicador.db"' "la base restaurada tiene el vehículo del punto"

restaurar "$punto" --con-clave >/dev/null 2>&1
exigir '[ "$(cat "$DATOS/clave.txt")" = "clave-vieja-del-punto" ]' "con --con-clave vuelve también la clave de ese punto"

# importar un respaldo sin clave (p. ej., hecho a mano): nunca deja el servidor sin clave
mkdir -p "$SIM/sin-clave" && cp "$DATOS/autopublicador.db" "$SIM/sin-clave/"
echo "clave-actual" > "$DATOS/clave.txt"
importar "$SIM/sin-clave" "" >/dev/null 2>&1
exigir '[ "$(cat "$DATOS/clave.txt")" = "clave-actual" ]' "importar sin clave conserva la clave actual"

echo
# Lo de verdad aquí: las funciones restaurar/importar del comando, servidor.py y respaldos.py. Encender y apagar el
# servidor se sustituyen (para eso está la prueba real en el teléfono: servidor-local/prueba_real.sh)
[ "$fallos" -eq 0 ] && echo "Todo bien en $DONDE: restaurar e importar con datos de prueba (encender y apagar sustituidos)" || echo "$fallos falla(s)"
exit "$fallos"
