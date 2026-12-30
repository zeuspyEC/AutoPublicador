#!/usr/bin/env bash
# Pruebas del comando del teléfono (android/autopublicador) con datos de prueba: ejecuta las funciones reales «restaurar» e
# «importar» del script con datos en una carpeta temporal (servidor.py y respaldos.py de verdad; iniciar, detener y la
# puerta se simulan). Sirve en la PC (Git Bash) y en Linux. No prueba Termux: lo de Android se comprueba en el teléfono.
#   bash servidor-local/pruebas_comando.sh
set -u
# Dentro del gancho pre-push, git pasa la ruta del repositorio (GIT_DIR…) y los commits de mentira de abajo se hacían en el de verdad (RC-47)
unset $(git rev-parse --local-env-vars 2>/dev/null)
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

# Copia completa con OTRA clave (de antes de cambiarla porque se filtró): importar conserva la vigente; --con-clave trae la suya
mkdir -p "$SIM/con-otra" && cp "$DATOS/autopublicador.db" "$SIM/con-otra/" && echo "clave-de-la-copia" > "$SIM/con-otra/clave.txt"
(cd "$SIM/con-otra" && tar -czf "$SIM/copia.tar.gz" .)
echo "clave-vigente" > "$DATOS/clave.txt"
importar "$SIM/copia.tar.gz" >/dev/null 2>&1
exigir '[ "$(cat "$DATOS/clave.txt")" = "clave-vigente" ]' "importar una copia completa conserva la clave vigente (no revierte una clave cambiada)"
importar "$SIM/copia.tar.gz" --con-clave >/dev/null 2>&1
exigir '[ "$(cat "$DATOS/clave.txt")" = "clave-de-la-copia" ]' "con --con-clave vuelve la clave de la copia"
generacion() { "$PY" -c "import sqlite3,sys; print(sqlite3.connect(sys.argv[1]).execute(\"select valor from meta where clave='generacion'\").fetchone()[0])" "$DATOS/autopublicador.db"; }
g1="$(generacion)"; importar "$SIM/copia.tar.gz" >/dev/null 2>&1
exigir '[ -n "$g1" ] && [ "$(generacion)" != "$g1" ]' "cada importación cambia la generación (los teléfonos recargan todo, sin vehículos fantasma)"

# Copia cortada (se cortó la luz al escribirla): no reemplaza nada
head -c 300 "$SIM/copia.tar.gz" > "$SIM/cortada.tar.gz"
huella() { "$PY" -c "import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],'rb').read()).hexdigest())" "$DATOS/autopublicador.db"; }
antes="$(huella)"
importar "$SIM/cortada.tar.gz" >/dev/null 2>&1; r=$?
exigir '[ "$r" -ne 0 ] && [ "$antes" = "$(huella)" ]' "una copia cortada no reemplaza los datos actuales (falla y lo dice)"

# RC-28: un ajuste cambiado en ajustes.conf (p. ej., desde el panel) se aplica en la siguiente vuelta del vigilante, sin
# reiniciarlo. Se ejecutan las funciones reales del comando: tareas_del_minuto, leer_ajustes, respaldo_diario y respaldo
# (copia de verdad de la base creada por servidor.py); solo se sustituyen las tareas que salen a la red o al teléfono.
eval "$(sed -n '/^leer_ajustes() {/,/^}/p' "$SCRIPT")"
eval "$(sed -n '/^respaldo() {/,/^}/p' "$SCRIPT")"
eval "$(sed -n '/^respaldo_diario() {/,/^}/p' "$SCRIPT")"
eval "$(sed -n '/^tareas_del_minuto() {/,/^}/p' "$SCRIPT")"
AJUSTES_CONOCIDOS="$(sed -n 's/^AJUSTES_CONOCIDOS="\(.*\)"$/\1/p' "$SCRIPT")"
punto_si_toca() { :; }; ensayo_si_toca() { :; }; actualizar_si_hay() { :; }; tailscale_si_cae() { :; }; alerta() { :; }
RESPALDOS="$SIM/respaldos-rc28"; mkdir -p "$RESPALDOS"
for i in 1 2 3 4 5 6 7; do touch -d "-$((i + 1)) days" "$RESPALDOS/autopublicador-2026-12-0${i}_030000.tar.gz"; done
GUARDAR_RESPALDOS=7; HORA_RESPALDO=0; rm -f "$BASE/ultimo-respaldo" "$BASE/ultimo-intento-respaldo"
printf 'GUARDAR_RESPALDOS=2\nHORA_RESPALDO=0\n' > "$CONF"   # lo que escribe el panel con el vigilante ya en marcha
tareas_del_minuto >/dev/null 2>&1
exigir '[ "$GUARDAR_RESPALDOS" = 2 ]' "un ajuste cambiado se aplica en la siguiente vuelta del vigilante, sin reiniciarlo (RC-28)"
exigir '[ "$(ls -1 "$RESPALDOS"/autopublicador-*.tar.gz | wc -l)" -eq 2 ] && tar -tzf "$(ls -1t "$RESPALDOS"/autopublicador-*.tar.gz | head -1)" | grep -q autopublicador.db' "el respaldo del día respeta GUARDAR_RESPALDOS=2: queda la copia nueva (con la base) y la más reciente"

# RC-30: Cloudflare borra el túnel tras un corte de red y «cloudflared» sigue vivo reintentando. Se ejecuta la función real
# _tunel con un cloudflared de mentira: el 1.º pierde el túnel; el 2.º tiene 2 rechazos, se reconecta y vuelve a tener 2.
eval "$(sed -n '/^tunel_perdido() {/p' "$SCRIPT")"
eval "$(sed -n '/^_tunel() {/,/^}/p' "$SCRIPT")"
mkdir -p "$SIM/bin"; cat > "$SIM/bin/cloudflared" <<'EOF'
#!/usr/bin/env bash
echo x >> "$AP_BASE/aperturas"; n=$(($(wc -l < "$AP_BASE/aperturas")))
no='ERR Register tunnel error from server side error="Unauthorized: Tunnel not found"'; si='INF Registered tunnel connection connIndex=0'
echo "https://tunel-$n.trycloudflare.com"; echo "$si"
if [ "$n" = 1 ]; then printf '%s\n' "$no" "$no" "$no"; else printf '%s\n' "$no" "$no" "$si" "$no" "$no"; fi
exec sleep 600  # como el de verdad: no termina solo, hay que cerrarlo
EOF
chmod +x "$SIM/bin/cloudflared"
(
  PATH="$SIM/bin:$PATH"; PUERTO=1; TPIDF="$SIM/tunel.pid"; TURL="$SIM/tunel.txt"
  sleep() { command sleep 0.2; }; notificar() { :; }; registrar_puerta() { echo "$1" >> "$SIM/registrados"; }
  _tunel
) & tunel=$!
fin=$((SECONDS + 15)); while [ $SECONDS -lt $fin ] && ! grep -q tunel-2 "$SIM/registrados" 2>/dev/null; do sleep 0.5; done
sleep 3  # varias vueltas más del vigilante: el túnel sano no se debe cerrar
exigir '[ "$(tail -1 "$SIM/registrados" 2>/dev/null)" = "https://tunel-2.trycloudflare.com" ]' "si Cloudflare borra el túnel se abre otro y se registra en la puerta (RC-30)"
exigir '[ "$(wc -l < "$SIM/aperturas")" -eq 2 ] && kill -0 "$tunel"' "un túnel que se reconecta tras rechazos sueltos no se cierra"
kill "$tunel" 2>/dev/null; wait "$tunel" 2>/dev/null

# El historial del repositorio se reescribe (2026-12-24: se quitaron placas reales de versiones viejas). Se ejecuta la función real
# actualizar con repositorios de git de verdad; solo se sustituye lo que sale a la red, instala o reinicia.
eval "$(sed -n '/^actualizar() {/,/^}/p' "$SCRIPT")"
version_publicada() { cat "$SIM/publicada"; }; instalar_python() { :; }; descargar_app() { :; }; copiar_comandos() { :; }; servidor_sano() { return 0; }; revertir() { :; }
APP="$SIM/app"; CODIGO="$SIM/codigo"; ORIGEN="$SIM/origen"; YO="$SIM/reiniciar.sh"; : > "$YO"
git_prueba() { git -C "$ORIGEN" -c user.name=prueba -c user.email=prueba@prueba -c commit.gpgsign=false "$@"; }
mkdir -p "$ORIGEN/servidor-local/android" && cp "$AQUI"/*.py "$ORIGEN/servidor-local/" && cp "$SCRIPT" "$ORIGEN/servidor-local/android/"
git init -q "$ORIGEN" && git_prueba checkout -q -b main 2>/dev/null; echo uno > "$ORIGEN/nota"; git_prueba add -A 2>/dev/null; git_prueba commit -qm uno
git clone -q -b main "$ORIGEN" "$CODIGO" 2>/dev/null
echo dos > "$ORIGEN/nota"; git_prueba commit -qam dos; git_prueba rev-parse HEAD > "$SIM/publicada"
actualizar >/dev/null 2>&1; avance="$?$(cat "$CODIGO/nota")"
git_prueba checkout -q --orphan limpia; echo tres > "$ORIGEN/nota"; git_prueba add -A 2>/dev/null; git_prueba commit -qm limpio; git_prueba branch -qM main
git_prueba rev-parse HEAD > "$SIM/publicada"
actualizar >/dev/null 2>&1; r=$?
exigir '[ "${avance%$(printf "\r")}" = 0dos ] && [ "$r" = 0 ] && [ "$(git -C "$CODIGO" rev-parse HEAD)" = "$(cat "$SIM/publicada")" ] && grep -q tres "$CODIGO/nota"' "actualizar avanza a la versión publicada, también si el historial del repositorio se reescribió"
git_prueba checkout -q -b suelta; echo cuatro > "$ORIGEN/nota"; git_prueba commit -qam suelta; git_prueba rev-parse HEAD > "$SIM/publicada"
actualizar >/dev/null 2>&1; r=$?
exigir '[ "$r" = 2 ] && grep -q tres "$CODIGO/nota"' "una versión que no está en la rama principal se rechaza y no se toca nada"

# RC-43: el 2026-12-24 la actualización automática empezó 25 s después de una a mano; se reiniciaron el servidor una a la otra y «revertir»
# quedó apuntando a la misma versión. Con las funciones reales y dos procesos de verdad a la vez.
eval "$(sed -n '/^actualizando() {/,/^}/p' "$SCRIPT")"
eval "$(sed -n '/^con_turno() {/,/^}/p' "$SCRIPT")"
git_prueba checkout -q main; echo cinco > "$ORIGEN/nota"; git_prueba commit -qam cinco; git_prueba rev-parse HEAD > "$SIM/publicada"
antes="$(git -C "$CODIGO" rev-parse HEAD)"; mkdir -p "$APP"; echo vieja > "$APP/version.txt"; descargar_app() { echo nueva > "$APP/version.txt"; }
echo 'sleep 3' > "$YO"   # reiniciar tarda, como en el teléfono
con_turno actualizar >/dev/null 2>&1 & primera=$!
fin=$((SECONDS + 10)); until [ -s "$BASE/actualizando" ] || [ $SECONDS -ge $fin ]; do sleep 0.1; done
con_turno actualizar > "$SIM/segunda" 2>&1; segunda=$?
wait "$primera"; r=$?
exigir '[ "$segunda" = 3 ] && grep -q "otra actualización en marcha" "$SIM/segunda" && [ "$r" = 0 ] && grep -q cinco "$CODIGO/nota"' "dos actualizaciones a la vez: la segunda no toca nada y la primera termina (RC-43)"
: > "$YO"; con_turno actualizar >/dev/null 2>&1; r=$?
exigir '[ "$r" = 0 ] && [ "$(cat "$BASE/version-anterior")" = "$antes" ] && grep -q vieja "$APP.anterior/version.txt" && grep -q nueva "$APP/version.txt"' "repetir «actualizar» sin versión nueva no cambia a dónde vuelve «revertir» (código y app)"
servidor_sano() { return 1; }; revertir() { echo revertido >> "$SIM/revertidos"; }
con_turno actualizar >/dev/null 2>&1; r=$?; sin_cambio="$r$(cat "$SIM/revertidos" 2>/dev/null)"
echo seis > "$ORIGEN/nota"; git_prueba commit -qam seis; git_prueba rev-parse HEAD > "$SIM/publicada"
con_turno actualizar >/dev/null 2>&1; r=$?
exigir '[ "$sin_cambio" = 1 ] && [ "$r$(cat "$SIM/revertidos")" = 1revertido ]' "si la versión nueva no responde se vuelve a la anterior; si no había versión nueva, no"
eval "$(sed -n '/^revertir() {/,/^}/p' "$SCRIPT")"; eval "$(sed -n '/^revertir_a_mano() {/,/^}/p' "$SCRIPT")"; eval "$(sed -n '/^actualizar_si_hay() {/,/^}/p' "$SCRIPT")"
anotar() { echo "$*" >> "$SIM/anotado"; }; dato() { echo 0; }; rm -f "$BASE/ultima-revision-version" "$SIM/anotado"
con_turno revertir_a_mano >/dev/null 2>&1; r="$?$(cat "$CODIGO/nota")"; actualizar_si_hay; sola="$(grep -c 'se actualiza sola' "$SIM/anotado")"
echo siete > "$ORIGEN/nota"; git_prueba commit -qam siete; git_prueba rev-parse HEAD > "$SIM/publicada"; rm -f "$BASE/ultima-revision-version"; actualizar_si_hay
exigir '[ "${r%$(printf "\r")}" = 0cinco ] && [ "$sola" = 0 ] && [ "$(grep -c "se actualiza sola" "$SIM/anotado")" = 1 ]' "volver atrás a mano se respeta: la misma versión no se reinstala sola, una más nueva sí"
# RC-45: tener la app abierta no detiene la actualización; estar guardando o cargando fotos, sí, y como mucho 10 minutos.
salud() { echo '{}'; }; uso=0; dato() { case "$1" in conectados) echo 2 ;; sinUso) echo "$uso" ;; esac; }
rm -f "$BASE/actualizando" "$BASE/version-en-espera"
intenta() { rm -f "$BASE/ultima-revision-version" "$SIM/anotado"; actualizar_si_hay; grep -c "se actualiza sola" "$SIM/anotado" 2>/dev/null; }
echo ocho > "$ORIGEN/nota"; git_prueba commit -qam ocho; git_prueba rev-parse HEAD > "$SIM/publicada"
ocupada="$(intenta)"; sigue="$(intenta)"; echo "$(cat "$SIM/publicada") $(( $(date +%s) - 601 ))" > "$BASE/version-en-espera"; cansada="$(intenta)"
rm -f "$BASE/actualizando"; uso=45; abierta="$(intenta)"; uso=""; vieja="$(intenta)"
exigir '[ "$ocupada" = 0 ] && [ "${sigue:-0}" = 0 ] && [ "$cansada" = 1 ] && [ "$abierta" = 1 ] && [ "$vieja" = 1 ]' "la app abierta no detiene la actualización; en pleno uso espera, y no más de 10 minutos (RC-45)"
( exit 0 ) & muerto=$!; wait "$muerto"; echo "$muerto" > "$BASE/actualizando"; con_turno true; r=$?
echo $$ > "$BASE/actualizando"; con_turno true; vivo=$?
touch -d '-40 minutes' "$BASE/actualizando"; con_turno true; viejo=$?
exigir '[ "$r$vivo$viejo" = 030 ] && [ ! -e "$BASE/actualizando" ]' "un turno que quedó de un apagón no traba las actualizaciones"

echo
# Lo de verdad aquí: las funciones restaurar/importar del comando, servidor.py y respaldos.py. Encender y apagar el
# servidor se sustituyen (para eso está la prueba real en el teléfono: servidor-local/prueba_real.sh)
[ "$fallos" -eq 0 ] && echo "Todo bien en $DONDE: restaurar, importar y actualizar con datos de prueba (encender y apagar sustituidos)" || echo "$fallos falla(s)"
exit "$fallos"
