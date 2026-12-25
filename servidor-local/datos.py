"""Datos del negocio para auditoría e indicadores (KPI): bitácora permanente, cálculo de indicadores y exportación.

- Bitácora («eventos»): TODO lo que pasa en el catálogo y en las apps, una fila por hecho y por campo cambiado (antes → después),
  con la hora de Ecuador y la UTC, el vehículo, el dispositivo y la app. A diferencia de «cambios» (que sirve para sincronizar
  los teléfonos y guarda los 20 000 últimos), la bitácora NO se recorta: es el registro de auditoría.
- Indicadores: inventario, ingresos y ventas por día, días hasta la venta, rebajas, marcas, actividad, calidad de las fichas,
  consultas y salud de las fuentes oficiales.
- Exportación: libro de Excel (.xlsx, con tipos reales, filtros y diccionario de datos), CSV para Excel en español y JSON.

Solo biblioteca estándar (lo usan el servidor y el panel). Sin datos personales: el dispositivo es un identificador al azar.
Quién lo hizo («usuario»): «Administrador» o el nombre que el administrador le puso al vendedor (v0.43, roles).
"""
from __future__ import annotations

import contextvars
import csv
import io
import json
import re
import sqlite3
import statistics
import zipfile
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable, Iterable
from xml.sax.saxutils import escape

from comun import ahora_iso, resumen_vehiculo

ZONA = timezone(timedelta(hours=-5))  # Ecuador continental: sin horario de verano
DIAS_SEMANA = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")
TIPO_MOTO = re.compile(r"\bmoto|scooter|cuadr[oó]n|tricimoto|enduro|motoneta|chopper|pistera", re.I)  # = TIPO_MOTO de src/dominio/tipos.ts
PLACA_MOTO = re.compile(r"^[A-Z]{2}\d{3}[A-Z]$")  # = PLACA_MOTO de src/dominio/tipos.ts

# Lo que las apps pueden anotar (lista cerrada: nada libre entra a la bitácora)
APPS = ("autopublicador", "placas", "catalogo")
TIPOS_USO = {
    "apertura": "Abrió la app",
    "publicacion-generada": "Generó una publicación",
    "texto-copiado": "Copió el texto de una publicación",
    "pdf-generado": "Generó un PDF del catálogo",
    "lista-compartida": "Compartió la lista por WhatsApp",
    "error": "Error mostrado en la app",
    "ingreso": "Datos de ingreso (privados del administrador)", "vendedor": "Vendedor creado o revocado",  # src/servicios/uso.ts anotarError: también va al registro en vivo del panel
}
MAX_MENSAJE_ERROR = 200  # = MAX_MENSAJE de src/servicios/uso.ts
CLAVE_EN_TEXTO = re.compile(r"(clave=)[^&\s#]+", re.I)
DESCRIPCION = {
    "alta": "Ingresó al catálogo", "precio": "Cambio de precio", "estado": "Cambio de estado", "dato": "Cambio de un dato",
    "baja": "Quitado del catálogo (papelera)", "devuelto": "Devuelto al catálogo", "foto-agregada": "Foto agregada",
    "foto-quitada": "Foto quitada", "fotos-ordenadas": "Fotos reordenadas", "tarjeta": "Foto con precio actualizada", "negocio": "Datos del negocio actualizados", "union": "Dos registros unidos",
    "conflicto": "Conflicto entre teléfonos", "consulta": "Placa consultada por el equipo", "fuente": "Consulta a una fuente oficial",
    "exportacion": "Exportación de datos (auditoría)", "minimo": "Precio mínimo (privado del administrador)", **TIPOS_USO,
}
MAX_TEXTO = 300

ESQUEMA = """
CREATE TABLE IF NOT EXISTS eventos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ident TEXT UNIQUE,                 -- identificador del evento de una app (un reintento no lo duplica)
    momento TEXT NOT NULL,             -- UTC, ISO 8601 con milésimas
    fecha TEXT NOT NULL,               -- día en Ecuador (AAAA-MM-DD)
    hora INTEGER NOT NULL,             -- hora en Ecuador (0–23)
    tipo TEXT NOT NULL,
    placa TEXT, vehiculo TEXT, campo TEXT, antes TEXT, despues TEXT,
    valor REAL,                        -- número del hecho: precio, cantidad, milisegundos…
    dispositivo TEXT, app TEXT, version_app TEXT,
    usuario TEXT,                      -- quién: «Administrador» o el nombre del vendedor (desde los roles, v0.43)
    fuente TEXT NOT NULL DEFAULT 'servidor',   -- servidor · app · reconstruido (de antes de la bitácora)
    detalle TEXT
);
CREATE INDEX IF NOT EXISTS eventos_fecha ON eventos (fecha, tipo);
CREATE INDEX IF NOT EXISTS eventos_placa ON eventos (placa, id);
"""


# ───────────────────────────── Utilidades ─────────────────────────────

def a_local(iso: Any) -> datetime | None:
    """«2026-12-03T16:30:00.000Z» → fecha y hora de Ecuador. None si no es una fecha."""
    if not iso or not isinstance(iso, str):
        return None
    try:
        d = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return None
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone(ZONA)


def fecha_dia(texto_: Any) -> date | None:
    try:
        return date.fromisoformat(str(texto_)[:10]) if texto_ else None
    except ValueError:
        return None


def texto(v: Any) -> str | None:
    """Valor legible para «antes» y «después»: números y textos tal cual, lo demás en JSON. Recortado."""
    if v is None or v == "":
        return None
    if isinstance(v, bool):
        return "sí" if v else "no"
    if isinstance(v, list) and v and all(isinstance(d, dict) and set(d) == {"tipo", "texto"} for d in v):  # detalles del vehículo
        return " · ".join(f"{d['tipo']}: {d['texto']}" for d in v)[:MAX_TEXTO]
    s = v if isinstance(v, str) else json.dumps(v, ensure_ascii=False, sort_keys=True)
    return s[:MAX_TEXTO]


def numero(v: Any) -> float | None:
    """Número de un precio o kilometraje: 9500, «9500», «9.500», «120 000 km» → float. None si no hay número."""
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = re.sub(r"[\s$]|km", "", str(v), flags=re.I)
    if re.fullmatch(r"\d{1,3}(\.\d{3})+", s):  # «9.500» = nueve mil quinientos (punto de miles)
        s = s.replace(".", "")
    s = s.replace(",", ".")
    return float(s) if re.fullmatch(r"\d{1,9}(\.\d+)?", s) else None


def titulo(s: Any) -> str:
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    return s.title() if s.isupper() or s.islower() else s


def es_moto(u: dict) -> bool:
    """= esMoto() de src/catalogo/inventario.ts: manda el tipo que escribió el vendedor; si no hay, la clase del SRI o de la AMT, o la
    placa. Los dos lados se comprueban con los mismos casos (pruebas/casos-general.json)."""
    escrito = str((u.get("manual") or {}).get("carroceria") or "")
    if escrito.strip():
        return bool(TIPO_MOTO.search(escrito))
    sri, amt = (u.get("consulta") or {}).get("sri") or {}, u.get("amt") or {}
    base = (sri.get("base") or {}) if sri.get("encontrada", True) else {}
    veh = (amt.get("vehiculo") or {}) if amt.get("encontrada") else {}
    oficial = base.get("nombreClase") or base.get("descripcionClase") or base.get("clase") or f"{veh.get('subtipo') or ''} {veh.get('tipo') or ''}"
    return bool(TIPO_MOTO.search(str(oficial)) or PLACA_MOTO.match(str(u.get("placa") or "")))


def ficha(u: dict) -> dict:
    """Marca, modelo, año y tipo con la misma prioridad que la app: lo escrito por el vendedor manda, después el SRI y la ATM."""
    m = u.get("manual") or {}
    c = u.get("consulta") or {}
    sri, atm = c.get("sri") or {}, c.get("atm") or {}
    base = (sri.get("base") or {}) if sri.get("encontrada", True) else {}
    atm = atm if atm.get("encontrada", True) else {}
    anio = re.search(r"\d{4}", str(m.get("anio") or base.get("anioAuto") or atm.get("anio") or ""))
    return {"marca": titulo(m.get("marca") or base.get("descripcionMarca") or atm.get("marca")),
            "modelo": titulo(m.get("modelo") or base.get("descripcionModelo") or atm.get("modelo")),
            "anio": int(anio.group(0)) if anio else None, "tipo": "Moto" if es_moto(u) else "Carro"}


# ───────────────────────────── Bitácora ─────────────────────────────

# Quién hace el pedido que se está atendiendo (lo pone servidor.con_clave). Las tareas de fondo no tienen: queda vacío.
USUARIO: contextvars.ContextVar[str | None] = contextvars.ContextVar("usuario", default=None)


def crear(db: sqlite3.Connection) -> None:
    """Crea la bitácora y, la primera vez, la reconstruye con lo que ya había (historial de cambios y fechas de alta)."""
    db.executescript(ESQUEMA)
    if "usuario" not in {c[1] for c in db.execute("PRAGMA table_info(eventos)")}:  # bitácora de antes de los roles
        db.execute("ALTER TABLE eventos ADD COLUMN usuario TEXT")
    if db.execute("SELECT 1 FROM meta WHERE clave='eventos_reconstruidos'").fetchone():
        return
    unidades = {p: json.loads(d) for p, d in db.execute("SELECT placa, datos FROM unidades")}
    con_alta = set()
    for momento, placa, tipo, detalle, origen in db.execute("SELECT momento, placa, tipo, detalle, origen FROM cambios ORDER BY id").fetchall():
        if tipo == "alta":
            con_alta.add(placa)
        desde_cambio(db, placa, tipo, json.loads(detalle) if detalle else None, origen, unidades.get(placa), momento=momento, fuente="reconstruido")
    for placa, u in unidades.items():  # vehículos anteriores al historial: su alta sale de la fecha en que se agregaron
        if placa not in con_alta and a_local(u.get("agregado")):
            desde_cambio(db, placa, "alta", {"precio": u.get("precio")}, None, u, momento=u["agregado"], fuente="reconstruido")
    try:  # consultas del equipo anteriores a la bitácora: una por placa, con las veces que se consultó
        vistas = db.execute("SELECT placa, vehiculo, primera, ultima, veces, origen FROM placas_vistas").fetchall()
    except sqlite3.OperationalError:
        vistas = []
    for placa, vehiculo, primera, ultima, veces, origen in vistas:
        registrar(db, "consulta", placa=placa, vehiculo=vehiculo or None, valor=float(veces or 1), dispositivo=origen, momento=primera,
                  fuente="reconstruido", detalle={"veces": veces, "ultima": ultima})
    db.execute("INSERT OR REPLACE INTO meta VALUES ('eventos_reconstruidos', ?)", (ahora_iso(),))


def registrar(db: sqlite3.Connection, tipo: str, *, placa: str | None = None, unidad: dict | None = None, vehiculo: str | None = None,
              campo: str | None = None, antes: Any = None, despues: Any = None, valor: float | None = None, dispositivo: str | None = None,
              app: str | None = None, version_app: str | None = None, fuente: str = "servidor", detalle: Any = None,
              ident: str | None = None, momento: str | None = None, usuario: str | None = None) -> bool:
    """Anota un hecho. Devuelve False si ese identificador ya estaba (reintento de una app). No hace commit. Sin `usuario`,
    el de quien hizo el pedido (USUARIO)."""
    usuario = usuario if usuario is not None else USUARIO.get()
    momento = momento if a_local(momento) else ahora_iso()
    local = a_local(momento)
    if vehiculo is None and unidad:
        vehiculo = resumen_vehiculo(unidad)
    if vehiculo is None and placa:  # ya no está en el catálogo: el último nombre conocido
        f = db.execute("SELECT vehiculo FROM eventos WHERE placa=? AND vehiculo IS NOT NULL ORDER BY id DESC LIMIT 1", (placa,)).fetchone()
        vehiculo = f[0] if f else None
    cur = db.execute(
        "INSERT OR IGNORE INTO eventos (ident, momento, fecha, hora, tipo, placa, vehiculo, campo, antes, despues, valor, dispositivo, app,"
        " version_app, fuente, detalle, usuario) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (ident, momento, local.date().isoformat(), local.hour, tipo, placa, vehiculo[:120] if vehiculo else None, campo, texto(antes),
         texto(despues), valor, (dispositivo or "")[:64] or None, app, (version_app or "")[:20] or None, fuente,
         json.dumps(detalle, ensure_ascii=False)[:2000] if detalle is not None else None, (usuario or "")[:60] or None))
    return cur.rowcount > 0


def desde_cambio(db: sqlite3.Connection, placa: str | None, tipo: str, detalle: Any, origen: str | None, unidad: dict | None = None,
                 momento: str | None = None, fuente: str = "servidor") -> None:
    """Pasa un cambio del catálogo a la bitácora: un evento por campo (precio y estado con su propio tipo, para medirlos)."""
    comun = {"placa": placa, "unidad": unidad or None, "dispositivo": origen, "momento": momento, "fuente": fuente}
    if tipo == "alta":
        u = unidad or {}
        precio = (detalle or {}).get("precio", u.get("precio")) if isinstance(detalle, dict) else u.get("precio")
        registrar(db, "alta", despues=u.get("estado") or "disponible", valor=numero(precio),
                  detalle={"precio": precio, **(ficha(u) if u else {})}, **comun)
    elif tipo == "cambio" and isinstance(detalle, dict):
        for campo, par in detalle.items():
            if campo == "otros":
                for otro in par or []:
                    registrar(db, "dato", campo=str(otro), **comun)
            elif campo == "consulta":
                registrar(db, "dato", campo="consulta", despues="actualizada", **comun)
            elif isinstance(par, list) and len(par) == 2:
                antes, despues = par
                t = "precio" if campo == "precio" else "estado" if campo == "estado" else "dato"
                registrar(db, t, campo=campo, antes=antes, despues=despues, valor=numero(despues) if t == "precio" else None, **comun)
    elif tipo == "baja":
        u = unidad or {}
        registrar(db, "baja", antes=u.get("estado"), valor=numero(u.get("precio")),
                  detalle={**(detalle or {}), **({"precio": u.get("precio"), "estado": u.get("estado"), **ficha(u)} if u else {})}, **comun)
    else:
        registrar(db, tipo, detalle=detalle, **comun)


def validar_uso(e: Any) -> dict | None:
    """Un evento que manda una app: solo tipos y apps conocidos, campos con forma conocida. None si no sirve."""
    if not isinstance(e, dict) or e.get("tipo") not in TIPOS_USO or e.get("app") not in APPS:
        return None
    ident = str(e.get("id") or "")
    if not re.fullmatch(r"[A-Za-z0-9-]{8,64}", ident):
        return None
    placa = re.sub(r"[^A-Z0-9]", "", str(e.get("placa") or "").upper())[:8] or None
    valor = e.get("valor")
    valor = float(valor) if isinstance(valor, (int, float)) and not isinstance(valor, bool) and 0 <= valor < 1e9 else None
    detalle = e.get("detalle") if isinstance(e.get("detalle"), dict) else None
    if detalle:  # solo números y textos cortos (la app no manda datos personales; aquí además se recortan)
        largo = MAX_MENSAJE_ERROR if e["tipo"] == "error" else 80  # el mensaje de un error es lo que se audita: no se corta a la mitad
        detalle = {str(k)[:30]: (v if isinstance(v, (int, float, bool)) else CLAVE_EN_TEXTO.sub(r"\1••••", str(v))[:largo])
                   for k, v in list(detalle.items())[:10] if isinstance(v, (int, float, bool, str))} or None
    momento = e.get("momento") if a_local(e.get("momento")) else None
    if momento and not (datetime.now(ZONA) - timedelta(days=60) <= a_local(momento) <= datetime.now(ZONA) + timedelta(minutes=10)):
        momento = None  # reloj del teléfono mal puesto: vale la hora en que llegó
    return {"ident": ident, "tipo": e["tipo"], "app": e["app"], "version_app": str(e.get("version") or "")[:20] or None,
            "placa": placa, "valor": valor, "detalle": detalle, "momento": momento}


def registrar_uso(db: sqlite3.Connection, eventos: Iterable[Any], dispositivo: str | None,
                  al_guardar: Callable[[dict], None] | None = None) -> tuple[int, int]:
    """Guarda los eventos de uso de una app (máx. 200 por pedido). Devuelve (nuevos, descartados); los repetidos no son ninguno.
    al_guardar recibe cada evento nuevo (no los reintentos): el servidor escribe los errores en su registro en vivo."""
    nuevos = descartados = 0
    for e in list(eventos)[:200]:
        v = validar_uso(e)
        if not v:
            descartados += 1
            continue
        tipo = v.pop("tipo")
        nuevo = registrar(db, tipo, dispositivo=dispositivo, fuente="app", **v)
        nuevos += nuevo
        if nuevo and al_guardar:
            al_guardar({"tipo": tipo, "dispositivo": dispositivo, **v})
    db.commit()
    return nuevos, descartados


# ───────────────────────────── Cálculos ─────────────────────────────

def _eventos(db: sqlite3.Connection, desde: str | None = None, hasta: str | None = None, tipos: tuple[str, ...] = (),
             placa: str | None = None) -> list[dict]:
    sql, args = "SELECT * FROM eventos WHERE 1=1", []
    if desde:
        sql, args = sql + " AND fecha >= ?", [*args, desde]
    if hasta:
        sql, args = sql + " AND fecha <= ?", [*args, hasta]
    if tipos:
        sql, args = sql + f" AND tipo IN ({','.join('?' * len(tipos))})", [*args, *tipos]
    if placa:
        sql, args = sql + " AND placa = ?", [*args, placa]
    cur = db.execute(sql + " ORDER BY id", args)
    nombres = [c[0] for c in cur.description]
    return [dict(zip(nombres, f)) for f in cur.fetchall()]


VENTANA_PRECIO = 300  # segundos


def precios_netos(eventos: list[dict]) -> list[dict]:
    """Cambios de precio consolidados. Quien corrige 16 500 por 15 900 puede dejar 16500 → 1 → 139 → 15900 en segundos (se guarda
    mientras escribe): eso es UN cambio, 16500 → 15900. Se juntan los cambios seguidos de la misma placa con menos de 5 minutos
    entre uno y otro, y se descarta el que termina donde empezó. La bitácora guarda todo tal cual; esto es para los indicadores."""
    salida: list[dict] = []
    abierto: dict[str, dict] = {}
    for e in sorted((e for e in eventos if e["tipo"] == "precio"), key=lambda x: x["id"]):
        t = a_local(e["momento"])
        prev = abierto.get(e["placa"])
        if prev and t and (t - prev["_hasta"]).total_seconds() <= VENTANA_PRECIO:
            prev.update(despues=e["despues"], valor=e["valor"], _hasta=t, pasos=prev["pasos"] + 1)
            continue
        nuevo = {**e, "_hasta": t, "pasos": 1}
        salida.append(nuevo)
        abierto[e["placa"]] = nuevo
    return [e for e in salida if numero(e["antes"]) != numero(e["despues"])]


def es_rebaja(e: dict) -> bool:
    a, b = numero(e["antes"]), numero(e["despues"])
    return a is not None and b is not None and 0 < b < a


def completitud(u: dict, fotos: int) -> float:
    """Qué tan completa está la ficha (0 a 1): consulta oficial, fotos (5 o más), kilometraje, color, combustible, transmisión, versión."""
    puntos = [bool(u.get("consulta")), min(fotos, 5) / 5, numero(u.get("kilometraje")) is not None, bool(u.get("color")),
              bool(u.get("combustible")), bool(u.get("transmision")), bool(u.get("version"))]
    return round(sum(float(p) for p in puntos) / len(puntos), 3)


def vehiculos(db: sqlite3.Connection) -> list[dict]:
    """Una fila por vehículo que pasó por el catálogo (los que están y los quitados), con su historia resumida."""
    unidades = {p: json.loads(d) for p, d in db.execute("SELECT placa, datos FROM unidades")}
    fotos = dict(db.execute("SELECT placa, COUNT(*) FROM fotos GROUP BY placa").fetchall())
    historia: dict[str, list[dict]] = {}
    for e in _eventos(db, tipos=("alta", "precio", "estado", "dato", "baja", "devuelto", "foto-agregada", "foto-quitada", "union")):
        if e["placa"]:
            historia.setdefault(e["placa"], []).append(e)
    # Cuándo se preparó por última vez el texto de su anuncio (generarlo o copiarlo): lo más cerca que hay de «cuándo se publicó»
    textos = dict(db.execute("SELECT placa, MAX(momento) FROM eventos WHERE tipo IN ('publicacion-generada', 'texto-copiado') AND placa IS NOT NULL GROUP BY placa"))
    ahora = datetime.now(ZONA)
    filas = []
    for placa in sorted(set(unidades) | set(historia)):
        u, ev = unidades.get(placa), historia.get(placa, [])
        ultima_baja = next((e for e in reversed(ev) if e["tipo"] == "baja"), None)
        datos_baja = json.loads(ultima_baja["detalle"]) if ultima_baja and ultima_baja["detalle"] else {}
        fi = ficha(u) if u else {k: datos_baja.get(k) for k in ("marca", "modelo", "anio", "tipo")}
        alta = next((e for e in ev if e["tipo"] == "alta"), None)
        # Ingreso = la primera vez que entró al catálogo según la bitácora; sin ella (datos muy viejos), la fecha «agregado»
        ingreso = (a_local(alta["momento"]) if alta else None) or a_local((u or {}).get("agregado"))
        precios = precios_netos(ev)
        p_inicial = numero(json.loads(alta["detalle"]).get("precio")) if alta and alta["detalle"] else None
        if p_inicial is None and precios:
            p_inicial = numero(precios[0]["antes"])
        p_actual = numero(u.get("precio")) if u else numero(datos_baja.get("precio"))
        if p_inicial is None:
            p_inicial = p_actual
        rebajas = [e for e in precios if es_rebaja(e)]
        estado = (u or {}).get("estado") or datos_baja.get("estado") or "disponible"
        venta = next((e for e in reversed(ev) if e["tipo"] == "estado" and e["despues"] == "vendido"), None)
        reserva = next((e for e in reversed(ev) if e["tipo"] == "estado" and e["despues"] == "reservado"), None)
        vendido = a_local(venta["momento"]) if venta and estado == "vendido" else None
        quitado = a_local(ultima_baja["momento"]) if ultima_baja and not u else None
        fin = vendido or quitado or ahora
        dias = max((fin.date() - ingreso.date()).days, 0) if ingreso else None
        n_fotos = int(fotos.get(placa, 0))
        # Desde cuándo tiene el precio que tiene: su último cambio real (o el ingreso). Con el precio pendiente no hay nada que contar
        con_precio = precios[-1]["_hasta"] if precios else ingreso
        en_venta = u is not None and estado == "disponible"
        bajo = p_inicial is not None and p_actual is not None and p_actual < p_inicial
        filas.append({
            "placa": placa, "vehiculo": resumen_vehiculo(u) if u else next((e["vehiculo"] for e in reversed(ev) if e["vehiculo"]), "sin datos oficiales"),
            "marca": fi.get("marca") or None, "modelo": fi.get("modelo") or None, "anio": fi.get("anio"), "tipo": fi.get("tipo") or None,
            "estado": estado, "en_catalogo": u is not None,
            "ingreso": ingreso, "reservado": a_local(reserva["momento"]) if reserva else None, "vendido": vendido,
            "quitado": quitado, "dias_en_catalogo": dias, "dias_hasta_venta": dias if vendido else None,
            "precio_inicial": p_inicial, "precio_actual": p_actual,
            "rebajas": len(rebajas), "rebaja_total": (p_inicial - p_actual) if bajo else 0.0,
            "rebaja_pct": round((p_inicial - p_actual) / p_inicial, 4) if bajo and p_inicial else 0.0,
            "dias_mismo_precio": max((ahora.date() - con_precio.date()).days, 0) if en_venta and p_actual and con_precio else None,
            "ultimo_texto": a_local(textos.get(placa)), "cargado_por": alta["usuario"] if alta else None,
            "fotos": n_fotos if u else None, "kilometraje": numero((u or {}).get("kilometraje")),
            "color": (u or {}).get("color") or None, "combustible": (u or {}).get("combustible") or None,
            "transmision": (u or {}).get("transmision") or None, "deudas": (u or {}).get("deudas") or None,
            "negociable": u.get("negociable") if u else None, "consulta_oficial": bool(u.get("consulta")) if u else None,
            "completitud": completitud(u, n_fotos) if u else None,
            "cambios": sum(1 for e in ev if e["tipo"] in ("precio", "estado", "dato")),
            "ultimo_cambio": a_local(ev[-1]["momento"]) if ev else None,
            "vendido_sin_fecha": estado == "vendido" and vendido is None,
        })
    return filas


def historia(db: sqlite3.Connection, placa: str) -> dict | None:
    """La línea de tiempo de un vehículo (lo más nuevo primero) y la curva de su precio, con las ediciones seguidas juntadas."""
    ev = [e for e in _eventos(db, placa=placa) if e["tipo"] != "fuente"]
    fila = next((a for a in vehiculos(db) if a["placa"] == placa), None) if ev else None
    if not fila:
        return None
    iso = lambda t: t.isoformat(timespec="seconds") if t else None  # noqa: E731
    curva = [{"momento": iso(fila["ingreso"]), "precio": fila["precio_inicial"]}] if fila["precio_inicial"] else []
    curva += [{"momento": iso(e["_hasta"]), "precio": numero(e["despues"])} for e in precios_netos(ev)]
    return {"placa": placa, "vehiculo": fila["vehiculo"], "estado": fila["estado"], "en_catalogo": fila["en_catalogo"], "ingreso": iso(fila["ingreso"]),
            "vendido": iso(fila["vendido"]), "dias_en_catalogo": fila["dias_en_catalogo"], "dias_mismo_precio": fila["dias_mismo_precio"], "precios": curva,
            "total": len(ev), "hechos": [{"momento": iso(a_local(e["momento"])), "tipo": e["tipo"], "que": DESCRIPCION.get(e["tipo"], e["tipo"]), "campo": e["campo"],
                                          "antes": e["antes"], "despues": e["despues"], "quien": e["usuario"], "reconstruido": e["fuente"] == "reconstruido"}
                                         for e in reversed(ev[-MAX_HECHOS:])]}


# ───────────────────────────── Qué atender y tablero ─────────────────────────────

MAX_HECHOS = 200
ETAPAS_ESTANCADO = (90, 60, 30)
DIAS_REPUBLICAR = 15      # desde que se preparó el último texto de su anuncio
MIN_REBAJAS = 5           # con menos rebajas en la historia no se sugiere ningún precio


def minimos_de(db: sqlite3.Connection) -> dict[str, float]:
    try:
        return dict(db.execute("SELECT placa, precio FROM minimos"))
    except sqlite3.OperationalError:  # base anterior al contrato 15
        return {}


def rebaja_habitual(db: sqlite3.Connection) -> float | None:
    """Cuánto suele bajar el negocio en cada rebaja (mediana de su propia historia, como fracción)."""
    pcts = [1 - numero(e["despues"]) / numero(e["antes"]) for e in precios_netos(_eventos(db, tipos=("precio",))) if es_rebaja(e)]
    return round(statistics.median(pcts), 4) if len(pcts) >= MIN_REBAJAS else None


def por_atender(db: sqlite3.Connection, disp: list[dict]) -> list[dict]:
    """Los disponibles que piden una decisión: estancados con el mismo precio y anuncios viejos. Lo más antiguo primero."""
    hoy, habitual, minimos, filas = datetime.now(ZONA).date(), rebaja_habitual(db), minimos_de(db), []
    for a in disp:
        dias, quieto, precio = a["dias_en_catalogo"], a["dias_mismo_precio"], a["precio_actual"]
        etapa = next((e for e in ETAPAS_ESTANCADO if min(dias or 0, quieto or 0) >= e), None)
        texto_hace = (hoy - a["ultimo_texto"].date()).days if a["ultimo_texto"] else None
        republicar = texto_hace is not None and texto_hace >= DIAS_REPUBLICAR
        if not etapa and not republicar:
            continue
        sugerido = None
        if etapa and habitual and precio:
            piso = minimos.get(a["placa"]) or 0
            sugerido = max(int(precio * (1 - habitual) // 10 * 10), piso)
            sugerido = sugerido if sugerido < precio else None
        filas.append({"placa": a["placa"], "vehiculo": a["vehiculo"], "precio": precio, "dias": dias, "dias_mismo_precio": quieto, "etapa": etapa,
                      "sugerido": sugerido, "texto_hace": texto_hace if republicar else None})
    return sorted(filas, key=lambda f: (-(f["etapa"] or 0), -(f["dias"] or 0), f["placa"]))


# (clave, nombre, unidad, sube_es_malo, límite verde→amarillo, límite amarillo→rojo, qué hacer en rojo). Propuestos por el dueño (2026-12-25)
REGLAS = (
    ("antiguedad", "Días en venta (mediana de los disponibles)", "días", 30, 45, "Revisa los precios de «Por atender»: el patio está rotando lento."),
    ("estancados_60", "Disponibles con más de 60 días", "vehículos", 2, 5, "Revisa el precio y las fotos de esas placas."),
    ("consultas", "Placas consultadas a mano (últimos 30 días)", "consultas", 5, 15, "Se consulta mucho a mano: conviene mejorar esa parte."),
    ("fotos", "Fotos por vehículo disponible", "fotos", 10, 8, "Toma más fotos de los que tienen pocas."),
    ("revisar", "Fotos marcadas «Revisar»", "%", 5, 15, "Míralas en su ficha: puede haber personas o recortes por arreglar."),
    ("sin_minimo", "Disponibles sin precio mínimo", "vehículos", 0, 5, "Ponles el mínimo en su ficha: sin él, Órbita no sabe hasta dónde bajar."),
)


def nivel(clave: str, v: float | None) -> str | None:
    """verde, amarillo o rojo. En «consultas» y «revisar» el límite verde ya es amarillo (menos de 5 es verde); en «antigüedad», igual."""
    if v is None:
        return None
    _, _, _, a, b, _ = next(r for r in REGLAS if r[0] == clave)
    if clave == "fotos":  # aquí lo malo es que baje
        return "verde" if v > a else "amarillo" if v >= b else "rojo"
    verde = v < a if clave in ("antiguedad", "consultas", "revisar") else v <= a
    return "verde" if verde else "amarillo" if v <= b else "rojo"


def tablero(db: sqlite3.Connection, disp: list[dict], por_revisar: tuple[int, int] | None = None) -> list[dict]:
    """Los seis semáforos del dueño, siempre con los datos de hoy. «antes»: la última lectura de una semana anterior."""
    hoy = datetime.now(ZONA).date()
    dias = [a["dias_en_catalogo"] for a in disp if a["dias_en_catalogo"] is not None]
    minimos = minimos_de(db)
    sin_minimo = [a["placa"] for a in disp if not 0 < minimos.get(a["placa"], 0) <= (a["precio_actual"] or 0)]
    viejos = [a["placa"] for a in disp if (a["dias_en_catalogo"] or 0) > 60]
    consultas = db.execute("SELECT COALESCE(SUM(COALESCE(valor, 1)), 0) FROM eventos WHERE tipo='consulta' AND fuente<>'reconstruido' AND fecha > ?",
                           ((hoy - timedelta(days=30)).isoformat(),)).fetchone()[0]
    valores = {"antiguedad": _mediana(dias), "estancados_60": len(viejos), "consultas": int(consultas),
               "fotos": round(sum(a["fotos"] or 0 for a in disp) / len(disp), 1) if disp else None,
               "revisar": round(100 * por_revisar[0] / por_revisar[1], 1) if por_revisar else None, "sin_minimo": len(sin_minimo)}
    placas = {"estancados_60": viejos, "sin_minimo": sin_minimo, "fotos": [a["placa"] for a in disp if (a["fotos"] or 0) < 8]}
    semana, lecturas = _lunes(hoy), _lecturas(db)
    previa = next((s for s in sorted(lecturas, reverse=True) if s < semana), None)
    filas = []
    for clave, nombre, unidad, _, _, accion in REGLAS:
        n = nivel(clave, valores[clave])
        filas.append({"regla": clave, "nombre": nombre, "unidad": unidad, "valor": valores[clave], "nivel": n, "accion": accion if n == "rojo" else None,
                      "placas": sorted(placas.get(clave, []))[:50] if n in ("amarillo", "rojo") else [],
                      "antes": {"semana": previa, "valor": lecturas[previa].get(clave)} if previa else None})
    return filas


def _lunes(d: date) -> str:
    return (d - timedelta(days=d.weekday())).isoformat()


def _lecturas(db: sqlite3.Connection) -> dict[str, dict]:
    f = db.execute("SELECT valor FROM meta WHERE clave='tablero'").fetchone()
    return json.loads(f[0]) if f else {}


def anotar_tablero(db: sqlite3.Connection, filas: list[dict]) -> None:
    """Guarda la lectura de esta semana (se identifica por su lunes; la última vista manda). Quedan las 26 más nuevas."""
    lecturas = {**_lecturas(db), _lunes(datetime.now(ZONA).date()): {f["regla"]: f["valor"] for f in filas}}
    lecturas = {s: lecturas[s] for s in sorted(lecturas)[-26:]}
    db.execute("INSERT OR REPLACE INTO meta VALUES ('tablero', ?)", (json.dumps(lecturas),))
    db.commit()


def periodo(desde: str | None, hasta: str | None, db: sqlite3.Connection) -> tuple[date, date]:
    """Rango pedido (fechas de Ecuador). Sin «desde»: desde el primer evento. Sin «hasta»: hoy. Como mucho 5 años."""
    hoy = datetime.now(ZONA).date()
    h = min(fecha_dia(hasta) or hoy, hoy)
    d = fecha_dia(desde) or fecha_dia(db.execute("SELECT MIN(fecha) FROM eventos").fetchone()[0]) or h
    d = max(min(d, h), h - timedelta(days=5 * 366))
    return d, h


def diario(db: sqlite3.Connection, desde: date, hasta: date, autos: list[dict] | None = None) -> list[dict]:
    """Un renglón por día: lo que entró, se vendió, se rebajó… y cuántos había en el catálogo al cerrar el día."""
    autos = autos if autos is not None else vehiculos(db)
    filas = {}
    for i in range((hasta - desde).days + 1):
        d = desde + timedelta(days=i)
        filas[d.isoformat()] = {"fecha": d, "dia_semana": DIAS_SEMANA[d.weekday()], "ingresados": 0, "vendidos": 0, "reservados": 0,
                                "quitados": 0, "devueltos": 0, "cambios_precio": 0, "rebajas": 0, "fotos": 0, "consultas": 0, "pdfs": 0,
                                "publicaciones": 0, "acciones": 0, "dispositivos": set()}
    eventos = _eventos(db, desde.isoformat(), hasta.isoformat())
    for e in precios_netos(eventos):
        if f := filas.get(e["fecha"]):
            f["cambios_precio"] += 1
            f["rebajas"] += es_rebaja(e)
    for e in eventos:
        f, t = filas.get(e["fecha"]), e["tipo"]
        if not f:
            continue
        f["reservados"] += t == "estado" and e["despues"] == "reservado"
        f["quitados"] += t == "baja"
        f["devueltos"] += t == "devuelto"
        f["fotos"] += t == "foto-agregada"
        f["consultas"] += int(e["valor"] or 1) if t == "consulta" else 0
        f["pdfs"] += t == "pdf-generado"
        f["publicaciones"] += t == "publicacion-generada"
        if t not in ("fuente", "exportacion") and e["fuente"] != "reconstruido":
            f["acciones"] += 1
            if e["dispositivo"]:
                f["dispositivos"].add(e["dispositivo"])
    # Ingresos y ventas por vehículo (igual que en los indicadores): un vehículo quitado y vuelto a agregar entra una sola vez
    for a in autos:
        for campo, momento in (("ingresados", a["ingreso"]), ("vendidos", a["vendido"])):
            if momento and (f := filas.get(momento.date().isoformat())):
                f[campo] += 1
    for f in filas.values():
        f["dispositivos"] = len(f["dispositivos"])
        fin = f["fecha"]
        en = [a for a in autos if a["ingreso"] and a["ingreso"].date() <= fin and not (a["quitado"] and a["quitado"].date() <= fin)]
        f["en_catalogo"] = len(en)
        f["disponibles"] = sum(1 for a in en if not (a["vendido"] and a["vendido"].date() <= fin) and not a["vendido_sin_fecha"])
    return list(filas.values())


def _prom(xs: list) -> float | None:
    return round(statistics.fmean(xs), 1) if xs else None


def _mediana(xs: list) -> float | None:
    return round(statistics.median(xs), 1) if xs else None


def kpis(db: sqlite3.Connection, desde: str | None = None, hasta: str | None = None, por_revisar: tuple[int, int] | None = None) -> dict:
    """Todos los indicadores del período (fechas de Ecuador). Los de inventario, el tablero y lo por atender son de hoy.
    por_revisar: fotos marcadas y terminadas de los disponibles (las cuenta el servidor, que sabe leer su preparación)."""
    d, h = periodo(desde, hasta, db)
    autos = vehiculos(db)
    en_cat = [a for a in autos if a["en_catalogo"]]
    disp = [a for a in en_cat if a["estado"] == "disponible"]
    hoy = datetime.now(ZONA).date()
    antig = [(hoy - a["ingreso"].date()).days for a in disp if a["ingreso"]]
    en_periodo = lambda x: x is not None and d <= x.date() <= h  # noqa: E731
    ingresados = [a for a in autos if en_periodo(a["ingreso"])]
    vendidos = [a for a in autos if en_periodo(a["vendido"])]
    dias_venta = [a["dias_hasta_venta"] for a in vendidos if a["dias_hasta_venta"] is not None]
    ev = _eventos(db, d.isoformat(), h.isoformat())
    precios = precios_netos(ev)
    rebajas = [e for e in precios if es_rebaja(e)]
    n_dias = (h - d).days + 1

    marcas: dict[str, dict] = {}
    for a in autos:
        nombre = a["marca"] or "Sin marca"
        m = marcas.setdefault(nombre, {"marca": nombre, "ingresados": 0, "vendidos": 0, "en_catalogo": 0, "_precios": [], "_dias": []})
        m["ingresados"] += en_periodo(a["ingreso"])
        m["vendidos"] += en_periodo(a["vendido"])
        m["en_catalogo"] += a["en_catalogo"] and a["estado"] != "vendido"
        if a["en_catalogo"] and a["estado"] != "vendido" and a["precio_actual"]:
            m["_precios"].append(a["precio_actual"])
        if en_periodo(a["vendido"]) and a["dias_hasta_venta"] is not None:
            m["_dias"].append(a["dias_hasta_venta"])
    tabla_marcas = [{"marca": m["marca"], "ingresados": m["ingresados"], "vendidos": m["vendidos"], "en_catalogo": m["en_catalogo"],
                     "precio_promedio": _prom(m["_precios"]), "dias_venta_promedio": _prom(m["_dias"]),
                     "conversion": round(m["vendidos"] / m["ingresados"], 4) if m["ingresados"] else None}
                    for m in marcas.values() if m["ingresados"] or m["vendidos"] or m["en_catalogo"]]
    tabla_marcas.sort(key=lambda m: (-m["vendidos"], -m["en_catalogo"], -m["ingresados"], m["marca"]))

    acciones = [e for e in ev if e["tipo"] not in ("fuente", "exportacion") and e["fuente"] != "reconstruido"]
    por_hora, por_semana, dispositivos = [0] * 24, [0] * 7, {}
    for e in acciones:
        por_hora[e["hora"]] += 1
        por_semana[date.fromisoformat(e["fecha"]).weekday()] += 1
        if e["dispositivo"]:
            dispositivos[e["dispositivo"]] = dispositivos.get(e["dispositivo"], 0) + 1

    consultas = [e for e in ev if e["tipo"] == "consulta"]
    placas_consultadas = {e["placa"] for e in consultas if e["placa"]}
    altas = {a["placa"] for a in autos if a["ingreso"]}
    fuentes: dict[str, dict] = {}
    for e in ev:
        if e["tipo"] == "fuente":
            f = fuentes.setdefault(e["campo"] or "?", {"fuente": e["campo"] or "?", "consultas": 0, "ok": 0, "ms": []})
            f["consultas"] += 1
            f["ok"] += e["despues"] in ("encontrada", "no registrada")
            if e["valor"] is not None:
                f["ms"].append(e["valor"])
    sin_fotos = [a for a in en_cat if a["estado"] != "vendido" and not a["fotos"]]
    cargas: dict[str, list[dict]] = {}
    for a in en_cat:
        if a["cargado_por"] and a["estado"] != "vendido":
            cargas.setdefault(a["cargado_por"], []).append(a)
    total_ev, reconstruidos, primero = db.execute("SELECT COUNT(*), SUM(fuente='reconstruido'), MIN(momento) FROM eventos").fetchone()
    return {
        "periodo": {"desde": d.isoformat(), "hasta": h.isoformat(), "dias": n_dias},
        "generado": ahora_iso(),
        "inventario": {
            "en_catalogo": len(en_cat), "disponibles": len(disp), "reservados": sum(1 for a in en_cat if a["estado"] == "reservado"),
            "vendidos_en_catalogo": sum(1 for a in en_cat if a["estado"] == "vendido"),
            "valor_disponible": sum(a["precio_actual"] or 0 for a in disp),
            "precio_promedio": _prom([a["precio_actual"] for a in disp if a["precio_actual"]]),
            "precio_mediano": _mediana([a["precio_actual"] for a in disp if a["precio_actual"]]),
            "antiguedad_promedio": _prom(antig), "antiguedad_mediana": _mediana(antig),
            "estancados_30": sum(1 for x in antig if x > 30), "estancados_60": sum(1 for x in antig if x > 60),
            "estancados_90": sum(1 for x in antig if x > 90),
            "carros": sum(1 for a in disp if a["tipo"] == "Carro"), "motos": sum(1 for a in disp if a["tipo"] == "Moto"),
        },
        "flujo": {
            "ingresados": len(ingresados), "vendidos": len(vendidos),
            "reservados": sum(1 for e in ev if e["tipo"] == "estado" and e["despues"] == "reservado"),
            "reservas_caidas": sum(1 for e in ev if e["tipo"] == "estado" and e["antes"] == "reservado" and e["despues"] == "disponible"),
            "quitados": sum(1 for e in ev if e["tipo"] == "baja"), "devueltos": sum(1 for e in ev if e["tipo"] == "devuelto"),
            "conversion": round(len(vendidos) / len(ingresados), 4) if ingresados else None,
            "ingresos_por_dia": round(len(ingresados) / n_dias, 2), "ventas_por_semana": round(len(vendidos) / n_dias * 7, 2),
            "dias_venta_promedio": _prom(dias_venta), "dias_venta_mediana": _mediana(dias_venta),
            "monto_vendido": sum(a["precio_actual"] or 0 for a in vendidos),
            "vendidos_sin_fecha": sum(1 for a in autos if a["vendido_sin_fecha"]),
            "cambios_precio": len(precios), "rebajas": len(rebajas),
            "rebaja_promedio_pct": _prom([(numero(e["antes"]) - numero(e["despues"])) / numero(e["antes"]) * 100 for e in rebajas]),
            "rebaja_monto": sum(numero(e["antes"]) - numero(e["despues"]) for e in rebajas),
            "vendidos_con_rebaja": sum(1 for a in vendidos if a["rebajas"]),
        },
        "diario": [{**f, "fecha": f["fecha"].isoformat()} for f in diario(db, d, h, autos)],
        "marcas": tabla_marcas[:30],
        "actividad": {"acciones": len(acciones), "por_hora": por_hora, "por_dia_semana": dict(zip(DIAS_SEMANA, por_semana)),
                      "dispositivos": [{"dispositivo": k[:8], "acciones": v} for k, v in sorted(dispositivos.items(), key=lambda x: -x[1])]},
        "calidad": {"sin_fotos": len(sin_fotos), "sin_fotos_placas": [a["placa"] for a in sin_fotos][:50],
                    "pocas_fotos": sum(1 for a in en_cat if a["estado"] != "vendido" and 0 < (a["fotos"] or 0) < 5),
                    "sin_consulta_oficial": sum(1 for a in en_cat if not a["consulta_oficial"]),
                    "sin_kilometraje": sum(1 for a in en_cat if a["kilometraje"] is None),
                    "completitud_promedio": _prom([a["completitud"] * 100 for a in en_cat if a["completitud"] is not None])},
        "tablero": tablero(db, disp, por_revisar),
        "por_atender": por_atender(db, disp),
        "rebaja_habitual_pct": (h_ * 100 if (h_ := rebaja_habitual(db)) is not None else None),
        "cargas": sorted(({"quien": q, "vehiculos": len(l), "completitud": _prom([a["completitud"] * 100 for a in l if a["completitud"] is not None]),
                           "incompletos": sorted(a["placa"] for a in l if (a["completitud"] or 0) < 0.7)} for q, l in cargas.items()), key=lambda c: -c["vehiculos"]),
        "consultas": {"total": int(sum(e["valor"] or 1 for e in consultas)), "placas": len(placas_consultadas), "al_catalogo": len(placas_consultadas & altas),
                      "conversion": round(len(placas_consultadas & altas) / len(placas_consultadas), 4) if placas_consultadas else None},
        "fuentes": [{"fuente": f["fuente"], "consultas": f["consultas"], "exito": round(f["ok"] / f["consultas"], 4), "ms_promedio": _prom(f["ms"])}
                    for f in fuentes.values()],
        "uso": {**{k.replace("-", "_"): sum(1 for e in ev if e["tipo"] == k) for k in TIPOS_USO},
                "aperturas_por_app": {a: sum(1 for e in ev if e["tipo"] == "apertura" and e["app"] == a) for a in APPS},
                "exportaciones": sum(1 for e in ev if e["tipo"] == "exportacion")},
        "bitacora": {"eventos": total_ev, "reconstruidos": int(reconstruidos or 0), "desde": primero},
    }


# ───────────────────────────── Conjuntos para exportar ─────────────────────────────
# Una sola definición por columna (clave, título, tipo, descripción): de aquí salen el Excel, el CSV, el JSON y el diccionario.
# Tipos: texto · entero · numero · dinero · porcentaje · fecha · fecha_hora · si_no

Columna = tuple[str, str, str, str]

COL_VEHICULOS: list[Columna] = [
    ("placa", "Placa", "texto", "Placa del vehículo (sin guion)."),
    ("vehiculo", "Vehículo", "texto", "Marca, modelo y año según el SRI o la ATM."),
    ("marca", "Marca", "texto", "Marca (lo escrito por el vendedor manda sobre el SRI)."),
    ("modelo", "Modelo", "texto", "Modelo."),
    ("anio", "Año", "entero", "Año del modelo."),
    ("tipo", "Tipo", "texto", "Carro o Moto."),
    ("estado", "Estado", "texto", "disponible, reservado o vendido (el último conocido)."),
    ("en_catalogo", "En el catálogo", "si_no", "Sí si sigue en el catálogo; No si se quitó."),
    ("ingreso", "Fecha de ingreso", "fecha_hora", "Cuándo se agregó al catálogo (hora de Ecuador)."),
    ("reservado", "Fecha de reserva", "fecha_hora", "Última vez que pasó a reservado."),
    ("vendido", "Fecha de venta", "fecha_hora", "Cuándo se marcó como vendido."),
    ("quitado", "Fecha en que se quitó", "fecha_hora", "Cuándo se quitó del catálogo (si ya no está)."),
    ("dias_en_catalogo", "Días en el catálogo", "entero", "Desde el ingreso hasta la venta, hasta que se quitó o hasta hoy."),
    ("dias_hasta_venta", "Días hasta la venta", "entero", "Desde el ingreso hasta la venta (solo vendidos)."),
    ("precio_inicial", "Precio inicial", "dinero", "Precio con el que ingresó."),
    ("precio_actual", "Precio actual o de venta", "dinero", "Precio de hoy, o el de venta si se vendió."),
    ("rebajas", "Rebajas", "entero", "Cuántas veces bajó el precio."),
    ("rebaja_total", "Rebaja total", "dinero", "Precio inicial menos precio actual (si bajó)."),
    ("rebaja_pct", "Rebaja total %", "porcentaje", "Rebaja total sobre el precio inicial."),
    ("dias_mismo_precio", "Días con el mismo precio", "entero", "Desde su último cambio de precio, o desde el ingreso si nunca cambió (solo disponibles con precio)."),
    ("ultimo_texto", "Último texto de anuncio", "fecha_hora", "La última vez que se generó o copió el texto de su publicación (la app no sabe si se llegó a publicar)."),
    ("cargado_por", "Quién lo cargó", "texto", "«Administrador» o el nombre del vendedor (vacío: de antes de los roles o entró solo por la carpeta)."),
    ("fotos", "Fotos", "entero", "Fotos en el catálogo."),
    ("kilometraje", "Kilometraje", "entero", "Kilometraje escrito por el vendedor."),
    ("color", "Color", "texto", ""), ("combustible", "Combustible", "texto", ""), ("transmision", "Transmisión", "texto", ""),
    ("deudas", "Deudas", "texto", "aparte o incluidas en el precio."),
    ("negociable", "Negociable", "si_no", ""),
    ("consulta_oficial", "Con consulta oficial", "si_no", "Tiene datos del SRI o la ATM."),
    ("completitud", "Ficha completa %", "porcentaje", "Consulta oficial, 5 fotos o más, kilometraje, color, combustible, transmisión y versión."),
    ("cambios", "Cambios", "entero", "Cambios de datos, precio o estado registrados."),
    ("ultimo_cambio", "Último movimiento", "fecha_hora", "Último hecho registrado de este vehículo."),
    ("vendido_sin_fecha", "Vendido sin fecha", "si_no", "Está vendido pero se marcó antes de la bitácora (no se sabe el día)."),
]
COL_VENTAS: list[Columna] = [c for c in COL_VEHICULOS if c[0] in (
    "placa", "vehiculo", "marca", "modelo", "anio", "tipo", "ingreso", "vendido", "dias_hasta_venta", "precio_inicial", "precio_actual",
    "rebajas", "rebaja_total", "rebaja_pct", "fotos", "kilometraje", "completitud")]
COL_PRECIOS: list[Columna] = [
    ("fecha_hora", "Fecha y hora", "fecha_hora", "Hora de Ecuador."), ("placa", "Placa", "texto", ""), ("vehiculo", "Vehículo", "texto", ""),
    ("antes", "Precio anterior", "dinero", ""), ("despues", "Precio nuevo", "dinero", ""),
    ("diferencia", "Diferencia", "dinero", "Nuevo menos anterior (negativo = rebaja)."), ("variacion", "Variación %", "porcentaje", ""),
    ("pasos", "Ediciones juntadas", "entero", "Cambios seguidos (menos de 5 minutos entre sí) que se juntaron en este; la bitácora los tiene uno por uno."),
    ("dispositivo", "Dispositivo", "texto", "Teléfono que hizo el cambio (identificador anónimo, 8 caracteres)."),
    ("usuario", "Quién", "texto", "«Administrador» o el nombre del vendedor (vacío: de antes de los roles)."),
]
COL_EVENTOS: list[Columna] = [
    ("id", "N.º", "entero", "Número correlativo; nunca se reutiliza."),
    ("fecha_hora", "Fecha y hora", "fecha_hora", "Hora de Ecuador."), ("fecha", "Día", "fecha", ""),
    ("hora", "Hora", "entero", "0 a 23, hora de Ecuador."), ("dia_semana", "Día de la semana", "texto", ""),
    ("tipo", "Tipo", "texto", "Código del hecho (ver la hoja Tipos)."), ("descripcion", "Qué pasó", "texto", ""),
    ("placa", "Placa", "texto", ""), ("vehiculo", "Vehículo", "texto", ""), ("campo", "Campo", "texto", "Dato que cambió."),
    ("antes", "Antes", "texto", ""), ("despues", "Después", "texto", ""),
    ("valor", "Valor", "numero", "Precio, cantidad o milisegundos según el tipo."),
    ("detalle", "Detalle", "texto", "Datos del hecho: p. ej., el mensaje y el origen de un error que vio el usuario, o las hojas de un PDF."),
    ("dispositivo", "Dispositivo", "texto", "Identificador anónimo del teléfono (8 caracteres)."),
    ("usuario", "Quién", "texto", "«Administrador» o el nombre del vendedor (vacío: de antes de los roles o lo hizo el servidor solo)."), ("app", "App", "texto", ""),
    ("version_app", "Versión de la app", "texto", ""),
    ("fuente", "Origen del registro", "texto", "servidor, app o reconstruido (de antes de la bitácora, a partir del historial)."),
    ("momento", "Momento UTC", "texto", "Marca de tiempo exacta, ISO 8601 en UTC."),
]
COL_DIARIO: list[Columna] = [
    ("fecha", "Día", "fecha", ""), ("dia_semana", "Día de la semana", "texto", ""),
    ("ingresados", "Ingresados", "entero", "Vehículos que entraron al catálogo."), ("vendidos", "Vendidos", "entero", ""),
    ("reservados", "Reservados", "entero", ""), ("quitados", "Quitados", "entero", ""), ("devueltos", "Devueltos", "entero", ""),
    ("cambios_precio", "Cambios de precio", "entero", ""), ("rebajas", "Rebajas", "entero", ""), ("fotos", "Fotos subidas", "entero", ""),
    ("consultas", "Consultas de placa", "entero", ""), ("pdfs", "PDF generados", "entero", ""), ("publicaciones", "Publicaciones", "entero", ""),
    ("acciones", "Acciones", "entero", "Todo lo hecho por el equipo ese día."), ("dispositivos", "Teléfonos activos", "entero", ""),
    ("en_catalogo", "En el catálogo al cierre", "entero", ""), ("disponibles", "Sin vender al cierre", "entero", "En el catálogo y sin vender."),
]
COL_MARCAS: list[Columna] = [
    ("marca", "Marca", "texto", ""), ("ingresados", "Ingresados", "entero", "En el período."), ("vendidos", "Vendidos", "entero", "En el período."),
    ("en_catalogo", "En el catálogo", "entero", "Hoy, sin vender."), ("precio_promedio", "Precio promedio", "dinero", "De los que están hoy sin vender."),
    ("dias_venta_promedio", "Días hasta la venta", "numero", "Promedio de los vendidos en el período."),
    ("conversion", "Vendidos / ingresados", "porcentaje", ""),
]
COL_CONSULTAS: list[Columna] = [
    ("placa", "Placa", "texto", ""), ("vehiculo", "Vehículo", "texto", ""), ("primera", "Primera consulta", "fecha_hora", ""),
    ("ultima", "Última consulta", "fecha_hora", ""), ("veces", "Veces", "entero", ""),
    ("al_catalogo", "Entró al catálogo", "si_no", "La placa consultada llegó a estar en el catálogo."),
]
COL_RESUMEN: list[Columna] = [("grupo", "Grupo", "texto", ""), ("indicador", "Indicador", "texto", ""), ("valor", "Valor", "numero", ""),
                              ("unidad", "Unidad", "texto", ""), ("explicacion", "Cómo se calcula", "texto", "")]

CONJUNTOS: dict[str, tuple[str, list[Columna]]] = {
    "resumen": ("Resumen", COL_RESUMEN), "diario": ("Diario", COL_DIARIO), "vehiculos": ("Vehículos", COL_VEHICULOS),
    "ventas": ("Ventas", COL_VENTAS), "precios": ("Precios", COL_PRECIOS), "marcas": ("Marcas", COL_MARCAS),
    "consultas": ("Consultas", COL_CONSULTAS), "eventos": ("Bitácora", COL_EVENTOS),
}

INDICADORES = [  # (grupo, ruta en kpis(), nombre, unidad, explicación). Los «%» vienen como fracción salvo los marcados con «pct»
    ("Inventario hoy", "inventario.disponibles", "Disponibles", "vehículos", "En el catálogo con estado disponible."),
    ("Inventario hoy", "inventario.reservados", "Reservados", "vehículos", ""),
    ("Inventario hoy", "inventario.valor_disponible", "Valor del inventario disponible", "USD", "Suma de precios de los disponibles."),
    ("Inventario hoy", "inventario.precio_promedio", "Precio promedio", "USD", "De los disponibles."),
    ("Inventario hoy", "inventario.precio_mediano", "Precio mediano", "USD", "La mitad cuesta menos que esto."),
    ("Inventario hoy", "inventario.antiguedad_promedio", "Antigüedad promedio", "días", "Días desde que ingresaron los disponibles."),
    ("Inventario hoy", "inventario.estancados_30", "Más de 30 días sin venderse", "vehículos", ""),
    ("Inventario hoy", "inventario.estancados_60", "Más de 60 días sin venderse", "vehículos", ""),
    ("Inventario hoy", "inventario.estancados_90", "Más de 90 días sin venderse", "vehículos", ""),
    ("Período", "flujo.ingresados", "Ingresados", "vehículos", "Agregados al catálogo en el período."),
    ("Período", "flujo.ingresos_por_dia", "Ingresos por día", "vehículos/día", ""),
    ("Período", "flujo.vendidos", "Vendidos", "vehículos", "Marcados como vendidos en el período."),
    ("Período", "flujo.ventas_por_semana", "Ventas por semana", "vehículos/semana", ""),
    ("Período", "flujo.conversion", "Vendidos / ingresados", "%", ""),
    ("Período", "flujo.dias_venta_promedio", "Días hasta la venta (promedio)", "días", "Del ingreso a la venta, de los vendidos en el período."),
    ("Período", "flujo.dias_venta_mediana", "Días hasta la venta (mediana)", "días", "Menos sensible a casos raros que el promedio."),
    ("Período", "flujo.monto_vendido", "Monto vendido", "USD", "Suma de los precios de venta."),
    ("Período", "flujo.rebajas", "Rebajas de precio", "veces", "Cambios seguidos de un mismo vehículo (menos de 5 minutos) cuentan como uno."),
    ("Período", "flujo.rebaja_promedio_pct", "Rebaja promedio", "% pct", "Cuánto bajó cada rebaja sobre el precio anterior."),
    ("Período", "flujo.vendidos_con_rebaja", "Vendidos que tuvieron rebaja", "vehículos", ""),
    ("Período", "flujo.reservas_caidas", "Reservas que volvieron a disponible", "veces", ""),
    ("Período", "flujo.quitados", "Quitados del catálogo", "vehículos", ""),
    ("Calidad de las fichas", "calidad.completitud_promedio", "Fichas completas (promedio)", "% pct", "Ver «Ficha completa %» en Vehículos."),
    ("Calidad de las fichas", "calidad.sin_fotos", "Sin fotos", "vehículos", "Sin vender y sin ninguna foto."),
    ("Calidad de las fichas", "calidad.pocas_fotos", "Con menos de 5 fotos", "vehículos", ""),
    ("Calidad de las fichas", "calidad.sin_consulta_oficial", "Sin consulta oficial", "vehículos", ""),
    ("Equipo", "consultas.total", "Consultas de placas", "consultas", ""),
    ("Equipo", "consultas.conversion", "Placas consultadas que entraron al catálogo", "%", ""),
    ("Equipo", "uso.pdf_generado", "PDF del catálogo generados", "PDF", ""),
    ("Equipo", "uso.publicacion_generada", "Publicaciones generadas", "publicaciones", ""),
    ("Equipo", "actividad.acciones", "Acciones registradas", "acciones", ""),
    ("Bitácora", "bitacora.eventos", "Hechos en la bitácora", "hechos", "Total, desde el inicio."),
    ("Bitácora", "bitacora.reconstruidos", "Reconstruidos de antes de la bitácora", "hechos", "Salen del historial de cambios y de las fechas de alta."),
]


def _ruta(k: Any, ruta: str) -> Any:
    for p in ruta.split("."):
        k = k.get(p) if isinstance(k, dict) else None
    return k


def resumen(k: dict) -> list[dict]:
    p = k["periodo"]
    filas = [{"grupo": "Período", "indicador": "Días del período", "valor": p["dias"], "unidad": "días",
              "explicacion": f"Del {p['desde']} al {p['hasta']} (fechas de Ecuador). Los de «Inventario hoy» son del momento de la descarga."}]
    for grupo, ruta, nombre, unidad, expl in INDICADORES:
        v = _ruta(k, ruta)
        if unidad == "%" and v is not None:
            v = round(v * 100, 1)
        filas.append({"grupo": grupo, "indicador": nombre, "valor": v, "unidad": unidad.replace(" pct", ""), "explicacion": expl})
    return filas


def conjunto(db: sqlite3.Connection, nombre: str, desde: str | None = None, hasta: str | None = None) -> tuple[str, list[Columna], list[dict]]:
    """(título, columnas, filas) de un conjunto exportable, ya filtrado por el período."""
    titulo_, cols = CONJUNTOS[nombre]  # KeyError si no existe
    d, h = periodo(desde, hasta, db)
    dentro = lambda x: x is not None and d <= x.date() <= h  # noqa: E731
    if nombre == "vehiculos":
        filas = vehiculos(db)
    elif nombre == "ventas":
        filas = [a for a in vehiculos(db) if dentro(a["vendido"])]
    elif nombre == "diario":
        filas = diario(db, d, h)
    elif nombre == "precios":
        filas = []
        for e in precios_netos(_eventos(db, d.isoformat(), h.isoformat(), ("precio",))):
            a, b = numero(e["antes"]), numero(e["despues"])
            filas.append({"fecha_hora": a_local(e["momento"]), "placa": e["placa"], "vehiculo": e["vehiculo"], "antes": a, "despues": b,
                          "diferencia": (b - a) if a is not None and b is not None else None,
                          "variacion": round((b - a) / a, 4) if a and b is not None else None, "pasos": e["pasos"],
                          "dispositivo": (e["dispositivo"] or "")[:8] or None, "usuario": e.get("usuario")})
    elif nombre == "eventos":
        filas = [{**e, "fecha_hora": a_local(e["momento"]), "fecha": fecha_dia(e["fecha"]), "dia_semana": DIAS_SEMANA[fecha_dia(e["fecha"]).weekday()],
                  "descripcion": DESCRIPCION.get(e["tipo"], e["tipo"]), "detalle": detalle_legible(e["detalle"]),
                  "dispositivo": (e["dispositivo"] or "")[:8] or None}
                 for e in _eventos(db, d.isoformat(), h.isoformat())]
    elif nombre == "marcas":
        filas = kpis(db, d.isoformat(), h.isoformat())["marcas"]
    elif nombre == "consultas":
        altas = {a["placa"] for a in vehiculos(db) if a["ingreso"]}
        filas = [{"placa": p, "vehiculo": v, "primera": a_local(pr), "ultima": a_local(ul), "veces": n, "al_catalogo": p in altas}
                 for p, v, pr, ul, n in db.execute("SELECT placa, vehiculo, primera, ultima, veces FROM placas_vistas ORDER BY ultima DESC")
                 if dentro(a_local(ul))]
    else:  # resumen
        filas = resumen(kpis(db, d.isoformat(), h.isoformat()))
    return titulo_, cols, filas


# ───────────────────────────── Formatos de salida ─────────────────────────────

def _celda_texto(c: Columna, v: Any) -> str:
    """Valor para CSV (Excel en español: coma decimal, fechas AAAA-MM-DD)."""
    tipo = c[2]
    if v is None or v == "":
        return ""
    if tipo == "si_no":
        return "Sí" if v else "No"
    if tipo == "fecha_hora" and isinstance(v, datetime):
        return v.strftime("%Y-%m-%d %H:%M")
    if tipo == "fecha" and isinstance(v, (date, datetime)):
        return v.strftime("%Y-%m-%d")
    if tipo == "entero" and isinstance(v, (int, float)) and not isinstance(v, bool):
        return str(round(v))
    if tipo in ("numero", "dinero", "porcentaje") and isinstance(v, (int, float)) and not isinstance(v, bool):
        n = round(v * 100 if tipo == "porcentaje" else v, 2)
        return (str(int(n)) if n == int(n) else f"{n:.2f}".rstrip("0")).replace(".", ",")
    s = str(v)
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s  # sin fórmulas escondidas al abrir en Excel


def detalle_legible(v: str | None) -> str | None:
    """El detalle guardado (JSON) como texto para leerlo en Excel: «origen: aviso · mensaje: No se guardó…»."""
    if not v:
        return None
    try:
        d = json.loads(v)
    except ValueError:
        return str(v)
    if isinstance(d, dict):
        return " · ".join(f"{k}: {x}" for k, x in d.items())
    return str(d)


def a_csv(cols: list[Columna], filas: list[dict]) -> bytes:
    """CSV para Excel en español: UTF-8 con BOM (tildes bien), separador «;» y coma decimal."""
    salida = io.StringIO()
    w = csv.writer(salida, delimiter=";", lineterminator="\r\n")
    w.writerow([c[1] for c in cols])
    for f in filas:
        w.writerow([_celda_texto(c, f.get(c[0])) for c in cols])
    return ("﻿" + salida.getvalue()).encode("utf-8")


def a_json(cols: list[Columna], filas: list[dict]) -> list[dict]:
    """Filas con las claves del diccionario; fechas en ISO 8601 con la zona de Ecuador."""
    conv = lambda v: v.isoformat(timespec="seconds") if isinstance(v, datetime) else v.isoformat() if isinstance(v, date) else v  # noqa: E731
    return [{c[0]: conv(f.get(c[0])) for c in cols} for f in filas]


# XLSX mínimo (Office Open XML) con biblioteca estándar: tipos reales, encabezado fijo, filtros y anchos.
_EPOCA = datetime(1899, 12, 30)
_ESTILO = {"texto": 0, "entero": 1, "numero": 2, "dinero": 3, "porcentaje": 4, "fecha": 5, "fecha_hora": 6, "si_no": 0}
_ESTILOS_XML = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    '<numFmts count="4"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/>'
    '<numFmt numFmtId="166" formatCode="yyyy-mm-dd hh:mm"/><numFmt numFmtId="167" formatCode="0.0%"/></numFmts>'
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>'
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
    '<fill><patternFill patternType="solid"><fgColor rgb="FF0C1A57"/><bgColor indexed="64"/></patternFill></fill></fills>'
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    '<cellXfs count="8">'
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    '<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    '<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')
_PROHIBIDOS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _col(i: int) -> str:
    s, i = "", i + 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def _xml_celda(ref: str, c: Columna, v: Any) -> str:
    tipo = c[2]
    if v is None or v == "":
        return ""
    if tipo in ("fecha", "fecha_hora") and isinstance(v, (date, datetime)):
        d = v.replace(tzinfo=None) if isinstance(v, datetime) else datetime(v.year, v.month, v.day)
        return f'<c r="{ref}" s="{_ESTILO[tipo]}"><v>{(d - _EPOCA).total_seconds() / 86400:.6f}</v></c>'
    if tipo in ("entero", "numero", "dinero", "porcentaje") and isinstance(v, (int, float)) and not isinstance(v, bool):
        return f'<c r="{ref}" s="{_ESTILO[tipo]}"><v>{v}</v></c>'
    s = ("Sí" if v else "No") if tipo == "si_no" else str(v)
    return f'<c r="{ref}" t="inlineStr"><is><t xml:space="preserve">{escape(_PROHIBIDOS.sub("", s))}</t></is></c>'


def _hoja(cols: list[Columna], filas: list[dict]) -> str:
    extra = {"numero": 6, "dinero": 5, "fecha_hora": 2, "porcentaje": 2}  # separadores de miles, «$», «%» que Excel agrega al mostrar
    anchos = [min(max(max([len(c[1])] + [len(_celda_texto(c, f.get(c[0]))) for f in filas[:300]]) + 2 + extra.get(c[2], 0), 9), 60) for c in cols]
    partes = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
              '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
              '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>',
              '<cols>' + "".join(f'<col min="{i + 1}" max="{i + 1}" width="{w}" customWidth="1"/>' for i, w in enumerate(anchos)) + '</cols>',
              '<sheetData><row r="1">' + "".join(f'<c r="{_col(i)}1" s="7" t="inlineStr"><is><t>{escape(c[1])}</t></is></c>'
                                                for i, c in enumerate(cols)) + "</row>"]
    for n, f in enumerate(filas, start=2):
        partes.append(f'<row r="{n}">' + "".join(_xml_celda(f"{_col(i)}{n}", c, f.get(c[0])) for i, c in enumerate(cols)) + "</row>")
    partes.append("</sheetData>")
    if filas:
        partes.append(f'<autoFilter ref="A1:{_col(len(cols) - 1)}{len(filas) + 1}"/>')
    partes.append("</worksheet>")
    return "".join(partes)


def a_xlsx(hojas: list[tuple[str, list[Columna], list[dict]]]) -> bytes:
    """Libro de Excel con una hoja por conjunto."""
    ns_rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   '<Default Extension="xml" ContentType="application/xml"/>'
                   '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                   '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
                   + "".join(f'<Override PartName="/xl/worksheets/sheet{i + 1}.xml" '
                             'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' for i in range(len(hojas)))
                   + "</Types>")
        z.writestr("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   f'<Relationship Id="rId1" Type="{ns_rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr("xl/workbook.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   f'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{ns_rel}"><sheets>'
                   + "".join(f'<sheet name="{escape(t[:31])}" sheetId="{i + 1}" r:id="rId{i + 1}"/>' for i, (t, _, _) in enumerate(hojas))
                   + "</sheets></workbook>")
        z.writestr("xl/_rels/workbook.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   + "".join(f'<Relationship Id="rId{i + 1}" Type="{ns_rel}/worksheet" Target="worksheets/sheet{i + 1}.xml"/>' for i in range(len(hojas)))
                   + f'<Relationship Id="rId{len(hojas) + 1}" Type="{ns_rel}/styles" Target="styles.xml"/></Relationships>')
        z.writestr("xl/styles.xml", _ESTILOS_XML)
        for i, (_, cols, filas) in enumerate(hojas):
            z.writestr(f"xl/worksheets/sheet{i + 1}.xml", _hoja(cols, filas))
    return b.getvalue()


COL_DICCIONARIO: list[Columna] = [("hoja", "Hoja", "texto", ""), ("columna", "Columna", "texto", ""), ("clave", "Clave (CSV y JSON)", "texto", ""),
                                  ("tipo", "Tipo", "texto", ""), ("descripcion", "Descripción", "texto", "")]
COL_TIPOS: list[Columna] = [("tipo", "Tipo", "texto", ""), ("descripcion", "Qué significa", "texto", "")]
NOMBRE_TIPO = {"texto": "Texto", "entero": "Número entero", "numero": "Número", "dinero": "Dólares", "porcentaje": "Porcentaje",
               "fecha": "Fecha", "fecha_hora": "Fecha y hora (Ecuador)", "si_no": "Sí / No"}


def libro(db: sqlite3.Connection, desde: str | None = None, hasta: str | None = None) -> bytes:
    """El libro completo para auditoría: resumen, diario, vehículos, ventas, precios, marcas, consultas, bitácora y diccionario."""
    hojas = [conjunto(db, n, desde, hasta) for n in CONJUNTOS]
    dicc = [{"hoja": t, "columna": c[1], "clave": c[0], "tipo": NOMBRE_TIPO[c[2]], "descripcion": c[3]} for t, cols, _ in hojas for c in cols]
    tipos = [{"tipo": k, "descripcion": v} for k, v in DESCRIPCION.items()]
    return a_xlsx([*hojas, ("Diccionario", COL_DICCIONARIO, dicc), ("Tipos", COL_TIPOS, tipos)])


def exportar(db: sqlite3.Connection, formato: str, nombre: str = "vehiculos", desde: str | None = None,
             hasta: str | None = None) -> tuple[bytes, str, str]:
    """(contenido, tipo MIME, nombre de archivo). xlsx = libro completo; csv y json = un conjunto. KeyError si no existe."""
    d, h = periodo(desde, hasta, db)
    sufijo = f"{d.isoformat()}_a_{h.isoformat()}"
    if formato == "xlsx":
        return (libro(db, d.isoformat(), h.isoformat()), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                f"autopublicador-datos_{sufijo}.xlsx")
    if formato not in ("csv", "json"):
        raise KeyError(formato)
    _, cols, filas = conjunto(db, nombre, d.isoformat(), h.isoformat())
    if formato == "csv":
        return a_csv(cols, filas), "text/csv; charset=utf-8", f"autopublicador-{nombre}_{sufijo}.csv"
    cuerpo = {"conjunto": nombre, "desde": d.isoformat(), "hasta": h.isoformat(), "generado": ahora_iso(), "zona": "America/Guayaquil (UTC-5)",
              "columnas": [{"clave": c[0], "titulo": c[1], "tipo": c[2], "descripcion": c[3]} for c in cols], "filas": a_json(cols, filas)}
    return json.dumps(cuerpo, ensure_ascii=False, indent=1).encode("utf-8"), "application/json; charset=utf-8", f"autopublicador-{nombre}_{sufijo}.json"
