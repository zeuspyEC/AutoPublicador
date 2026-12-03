#!/usr/bin/env bash
# PRUEBA REAL EN EL TELÉFONO (Android, Termux): el comando «autopublicador», el servidor, el panel y los respaldos de verdad,
# de punta a punta, en una instalación APARTE (carpeta temporal, puertos 8890/8899, AP_PRUEBA=1). Producción (8790/8799,
# ~/autopublicador) no se toca: se comprueba al principio y al final (sigue respondiendo, mismo proceso, mismo catálogo).
#   bash ~/autopublicador/codigo/servidor-local/prueba_real.sh
# Recorre: encender (servidor + panel + vigilantes) → API (alta, operación repetida, vehículo antiguo sin edición,
# conflicto, foto verificada byte a byte, «../» bloqueado, tiempo real por WebSocket, CORS y versión del contrato) → copia
# completa → punto de restauración → ensayo → copia visible sin secretos → restaurar un punto → importar una copia →
# reiniciar tras matar el servidor (vigilante) → apagar. Al final borra todo lo suyo.
set -u
AQUI="$(cd "$(dirname "$0")" && pwd)"
CMD="$AQUI/android/autopublicador"
REAL="$HOME/autopublicador"
PY="$REAL/.venv/bin/python"
case "${PREFIX:-}" in *com.termux*) ;; *) echo "Esta prueba es para el teléfono (Termux). En la PC: npm run verificar"; exit 2 ;; esac
[ -x "$PY" ] || { echo "Falta $PY: ¿está instalado AutoPublicador en este teléfono?"; exit 2; }
SB="$(mktemp -d "${TMPDIR:-$PREFIX/tmp}/ap-prueba-XXXXXX")"
A="$SB/autopublicador"
fallos=0
exigir() { if eval "$1"; then echo "ok    $2"; else echo "FALLA $2"; fallos=$((fallos + 1)); fi; }
ap() { HOME="$SB" AP_PRUEBA=1 AP_COMANDO="$CMD" NO_COLOR=1 bash "$CMD" "$@"; }
responde() { curl -fsS -m 5 "http://127.0.0.1:$1$2" >/dev/null 2>&1; }
limpiar() {
  ap detener >/dev/null 2>&1; ap admin-detener >/dev/null 2>&1
  for f in "$A"/*.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null; done
  sleep 1; rm -rf "$SB"
}
trap limpiar EXIT

# ── Producción ANTES (no se toca: se compara al final) ──
prod_n() { curl -fsS -m 8 -H "X-Clave: $(cat "$REAL/datos/clave.txt")" http://127.0.0.1:8790/catalogo 2>/dev/null \
  | "$PY" -c 'import json,sys; print(len(json.load(sys.stdin)["unidades"]))' 2>/dev/null; }
PID0="$(cat "$REAL/servidor.pid" 2>/dev/null)"; N0="$(prod_n)"
exigir '[ -n "$N0" ]' "producción responde antes de la prueba ($N0 vehículos)"

# ── Instalación aparte: código, Python y app de verdad (enlaces); datos, ajustes y respaldos propios ──
mkdir -p "$A" "$SB/storage/shared"
ln -s "$REAL/codigo" "$A/codigo"; ln -s "$REAL/.venv" "$A/.venv"; [ -d "$REAL/app" ] && ln -s "$REAL/app" "$A/app"
printf 'PUERTO=8890\nADMIN_PUERTO=8899\nPUBLICO=0\nSSH=0\n' > "$A/ajustes.conf"

# ── Encender ──
salida="$(ap iniciar 2>&1)"
exigir 'responde 8890 /salud' "encender: el servidor de prueba responde (puerto 8890)"
exigir 'responde 8899 /api/ping' "encender: el panel de prueba responde (puerto 8899)"
exigir 'kill -0 "$(cat "$A/vigilante.pid" 2>/dev/null)" 2>/dev/null' "encender: el vigilante de prueba está vivo"
CLAVE="$(cat "$A/datos/clave.txt" 2>/dev/null)"
exigir '[ ${#CLAVE} -ge 16 ] && ! printf "%s" "$salida" | grep -qF "$CLAVE"' "la clave del negocio no sale en la salida de «iniciar» (no es una terminal)"

# ── API de verdad (como los teléfonos del equipo) ──
AP_URL=http://127.0.0.1:8890 AP_CLAVE="$CLAVE" AP_DATOS="$A/datos" AP_CODIGO="$REAL/codigo" "$PY" - <<'PY'
import asyncio, hashlib, json, os, sqlite3, sys
import aiohttp
URL, CLAVE, DATOS = os.environ["AP_URL"], os.environ["AP_CLAVE"], os.environ["AP_DATOS"]
CONTRATO = json.load(open(os.path.join(os.environ["AP_CODIGO"], "src", "contrato.json"), encoding="utf-8"))
JPEG = bytes.fromhex("ffd8ffe000104a46494600010100000100010000ffc0001108000a001403012200021101031101ffd9")  # 20×10
H = {"X-Clave": CLAVE}
fallos = 0
def exigir(c, m):
    global fallos
    print(("ok    " if c else "FALLA ") + m)
    fallos += 0 if c else 1
def unidad(placa, **c):
    return {"placa": placa, "precio": 5000, "agregado": "2026-11-29T00:00:00Z", "version": "", "kilometraje": "", "color": "",
            "transmision": "", "combustible": "", "destacados": "", "deudas": "aparte", "negociable": True, "estado": "disponible", **c}
async def main():
    async with aiohttp.ClientSession() as s:
        ws = await s.ws_connect(f"{URL}/ws")
        await ws.send_json({"tipo": "clave", "clave": CLAVE})  # la clave en el primer mensaje, no en la dirección
        exigir((await ws.receive_json(timeout=10)).get("tipo") == "hola", "tiempo real: otro teléfono conectado por WebSocket")
        cab = {**H, "X-Operacion": "prueba-real-0001", "X-Edicion-Base": "0"}
        r = await s.put(f"{URL}/catalogo/PRB0123", json=unidad("PRB0123"), headers=cab)
        j = await r.json()
        exigir(r.status == 200 and j.get("edicion") == 1, "alta de un vehículo (edición 1)")
        ev = await ws.receive_json(timeout=10)
        exigir(ev.get("tipo") == "unidad" and ev["unidad"]["placa"] == "PRB0123", "tiempo real: el otro teléfono recibe el alta al instante")
        r = await s.put(f"{URL}/catalogo/PRB0123", json=unidad("PRB0123"), headers=cab)
        exigir(r.headers.get("X-Repetida") == "1", "la misma operación repetida (reintento tras un corte) no se aplica dos veces")
        db = sqlite3.connect(os.path.join(DATOS, "autopublicador.db"))
        db.execute("INSERT INTO unidades VALUES (?, ?, ?)", ("TST4567", json.dumps(unidad("TST4567", precio=7000)), "2026-11-20T00:00:00Z"))
        db.commit(); db.close()
        r = await s.put(f"{URL}/catalogo/TST4567", json=unidad("TST4567", precio=6500, estado="vendido"), headers={**H, "X-Edicion-Base": "0"})
        j = await r.json()
        exigir(r.status == 200 and (j.get("precio"), j.get("estado")) == (6500, "vendido"), "vehículo antiguo (sin edición): el cambio de precio y estado SE GUARDA")
        await s.put(f"{URL}/catalogo/PRB0123", json=unidad("PRB0123", precio=4800), headers={**H, "X-Edicion-Base": "1"})
        r = await s.put(f"{URL}/catalogo/PRB0123", json=unidad("PRB0123", color="Rojo"), headers={**H, "X-Edicion-Base": "1"})
        exigir(r.status == 409, "dos teléfonos cambian el mismo vehículo: conflicto para elegir (no gana «el último»)")
        r = await s.post(f"{URL}/fotos/PRB0123", data=JPEG, headers={**H, "Content-Type": "image/jpeg", "X-Sha256": hashlib.sha256(JPEG).hexdigest()})
        foto = await r.json()
        exigir(r.status == 201, "foto subida con su verificación (sha256)")
        r = await s.get(URL + foto.get("url", "/x"))
        exigir(r.status == 200 and await r.read() == JPEG, "la foto se sirve igual byte a byte")
        testigo = os.path.join(DATOS, "fotos", "testigo.jpg")
        open(testigo, "wb").write(b"no borrar")
        r = await s.delete(f"{URL}/fotos/PRB0123/..%2Ftestigo", headers=H)
        exigir(r.status in (400, 404) and os.path.exists(testigo), "un identificador con «../» no borra archivos fuera del vehículo")
        r = await s.options(f"{URL}/catalogo/PRB0123", headers={"Origin": "https://zeuspyec.github.io", "Access-Control-Request-Method": "PUT",
                                                                 "Access-Control-Request-Headers": ",".join(CONTRATO["cabeceras"]["app"])})
        permitidas = {x.strip().lower() for x in r.headers.get("Access-Control-Allow-Headers", "").split(",")}
        exigir(all(h.lower() in permitidas for h in CONTRATO["cabeceras"]["app"]), "CORS: el servidor acepta todas las cabeceras del contrato")
        salud = await (await s.get(f"{URL}/salud")).json()
        exigir(salud.get("contrato") == CONTRATO["version"], f"el servidor tiene la versión de contrato de la app ({CONTRATO['version']})")
        r = await s.get(f"{URL}/catalogo", headers={"X-Clave": "otra"})
        exigir(r.status == 401, "sin la clave correcta no se lee el catálogo")
        # Quitar que llega tarde (otro teléfono cambió después) → no se quita; con lo visto al día → a la papelera → se devuelve
        u = await (await s.get(f"{URL}/catalogo", headers=H)).json()
        prb = next(x for x in u["unidades"] if x["placa"] == "PRB0123")
        r = await s.delete(f"{URL}/catalogo/PRB0123", headers={**H, "X-Edicion-Base": str(prb["edicion"] - 1), "X-Fotos-Base": foto["id"]})
        exigir(r.status == 409, "un «quitar» que llega tarde no se lleva lo que otro teléfono cambió después")
        r = await s.delete(f"{URL}/catalogo/PRB0123", headers={**H, "X-Edicion-Base": str(prb["edicion"]), "X-Fotos-Base": foto["id"]})
        pap = await (await s.get(f"{URL}/catalogo/papelera", headers=H)).json()
        exigir(r.status == 200 and pap and pap[0]["placa"] == "PRB0123" and pap[0]["fotos"] == 1, "quitar lo manda a «Quitados» con su foto")
        r = await s.post(f"{URL}/fotos/PRB0123", data=JPEG, headers={**H, "Content-Type": "image/jpeg"})
        exigir(r.status == 409, "una foto para un vehículo que no está en el catálogo no queda suelta (409)")
        r = await s.post(f"{URL}/catalogo/papelera/PRB0123", json={"quitado": pap[0]["quitado"]}, headers=H)
        r2 = await s.get(URL + foto["url"])
        exigir(r.status == 200 and r2.status == 200 and await r2.read() == JPEG, "«Devolver al catálogo» lo trae con su foto intacta")
        # Historial de placas del equipo: consultar dos veces la misma placa deja una sola fila con 2 veces
        for v in ("Toyota Crown 1985", ""):
            await s.put(f"{URL}/catalogo/placas/PRB0123", json={"vehiculo": v}, headers=H)
        vistas = await (await s.get(f"{URL}/catalogo/placas", headers=H)).json()
        exigir([(x["placa"], x["veces"], x["vehiculo"]) for x in vistas] == [("PRB0123", 2, "Toyota Crown 1985")], "historial de placas del equipo: una fila por placa, suma las veces y no pierde el vehículo")
        # Bitácora de auditoría, indicadores y exportación (datos.py)
        r = await s.post(f"{URL}/catalogo/uso", json={"eventos": [{"id": "prueba-real-0001", "tipo": "pdf-generado", "app": "catalogo", "valor": 2}]}, headers=H)
        k = await (await s.get(f"{URL}/catalogo/datos/indicadores", headers=H)).json()
        exigir(r.status == 200 and k["uso"]["pdf_generado"] == 1 and k["flujo"]["ingresados"] >= 1 and k["consultas"]["total"] == 2,
               "bitácora: el uso de las apps, los ingresos y las consultas llegan a los indicadores")
        r = await s.get(f"{URL}/catalogo/datos/exportar?formato=xlsx", headers=H)
        import io, zipfile
        libro = await r.read()
        with zipfile.ZipFile(io.BytesIO(libro)) as z:
            hojas = [n for n in z.namelist() if n.startswith("xl/worksheets/")]
        exigir(r.status == 200 and len(hojas) == 10,
               f"exportar: libro de Excel con sus 10 hojas ({len(libro) // 1024} KB)")
        await ws.close()
asyncio.run(main())
sys.exit(fallos)
PY
fallos=$((fallos + $?))

# ── Respaldos de verdad ──
ap respaldo >/dev/null 2>&1
TAR="$(ls -1t "$A"/respaldos/autopublicador-*.tar.gz 2>/dev/null | head -1)"
exigir '[ -n "$TAR" ] && tar -tzf "$TAR" | grep -q "autopublicador.db"' "copia completa creada y legible ($(du -h "$TAR" 2>/dev/null | cut -f1))"
ap punto >/dev/null 2>&1
PUNTO="$(ls -1t "$A"/respaldos/incremental/puntos/*.json 2>/dev/null | head -1)"; PUNTO="$(basename "${PUNTO%.json}")"
exigir '[ -n "$PUNTO" ] && ap puntos "$PUNTO" >/dev/null 2>&1' "punto de restauración creado ($PUNTO)"
exigir 'ap ensayo "$PUNTO" 2>&1 | grep -q "✔ Ensayo"' "ensayo: el punto se restaura de verdad en un servidor aparte"
ap copia-visible >/dev/null 2>&1
V="$SB/storage/shared/AutoPublicador"
exigir '[ -f "$V/vehiculos.csv" ] && ls "$V"/fotos/PRB0123*/*.jpg >/dev/null 2>&1' "copia visible: lista y fotos por vehículo"
exigir '! tar -tzf "$(ls "$V"/respaldos/*.tar.gz | head -1)" | grep -qE "(^|/)(clave.txt|usuarios.json)$"' "copia visible: las copias completas no llevan la clave ni las contraseñas"

# ── Restaurar un punto (todo) e importar una copia, con el servidor de prueba encendido ──
"$PY" - "$A/datos/autopublicador.db" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute("DELETE FROM unidades WHERE placa='PRB0123'"); c.commit()
PY
ap restaurar "$PUNTO" >/dev/null 2>&1
exigir 'responde 8890 /salud' "restaurar: el servidor vuelve a encender solo"
exigir 'curl -fsS -m 5 -H "X-Clave: $CLAVE" http://127.0.0.1:8890/catalogo | grep -q PRB0123' "restaurar: vuelve el vehículo del punto y la clave sigue siendo la misma"
ap importar "$TAR" >/dev/null 2>&1
exigir 'curl -fsS -m 5 -H "X-Clave: $CLAVE" http://127.0.0.1:8890/catalogo | grep -q TST4567' "importar una copia completa: datos puestos y servidor encendido"

# ── El vigilante revive el servidor si se cae ──
kill "$(cat "$A/servidor.pid")" 2>/dev/null
for _ in $(seq 1 30); do sleep 1; responde 8890 /salud && break; done
exigir 'responde 8890 /salud' "si el servidor se cae, el vigilante lo vuelve a encender"

# ── Apagar ──
ap detener >/dev/null 2>&1; sleep 2
exigir '! responde 8890 /salud' "apagar: el servidor de prueba se detiene"

# ── Producción DESPUÉS: intacta ──
exigir '[ "$(cat "$REAL/servidor.pid" 2>/dev/null)" = "$PID0" ] && [ "$(prod_n)" = "$N0" ]' "producción intacta: mismo proceso y mismo catálogo ($N0 vehículos)"

echo
if [ "$fallos" -eq 0 ]; then echo "Todo bien: prueba REAL en el teléfono ($(getprop ro.product.model 2>/dev/null || uname -m), Android $(getprop ro.build.version.release 2>/dev/null))"
else echo "$fallos falla(s)"; fi
exit "$fallos"
