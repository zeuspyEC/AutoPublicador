# Servidor de placas (Cloudflare Worker)

El SRI responde a los navegadores, pero **no permite que otras páginas lean sus datos** (política CORS del
navegador). Este pequeño servidor consulta el SRI y entrega a AutoPublicador **solo datos del vehículo**
(nunca datos del propietario), con permiso únicamente para `https://zeuspyec.github.io` y `localhost`.

```
GET /placa/PBA1234  →  { placa, base: {...}, rubros: [...], consultado }
GET /salud          →  { ok: true }
```

- Valida la placa (autos `ABC1234`/`ABC123`, motos `AB123C`).
- Guarda cada consulta 6 horas para no repetirla.
- Elimina recursivamente cualquier campo con datos personales (propietario, cédula, dirección, teléfono…).
- Errores claros: 400 placa no válida, 404 no registrada, 502 SRI sin respuesta.

## Publicado

`https://autopublicador-placas.tuprimercarro.workers.dev` (fijado en `src/servicios/servidorPropio.ts` → `SERVIDOR_PLACAS`).

Además de base y rubros consulta el historial de pagos (`consultaPagos/obtenerPorPlacaCampvCpn`, solo fecha/tipo/monto) y el plan
excepcional, y prueba las placas antiguas con 0 (`PJT512` → `PJT0512`).

## Publicarlo de nuevo (gratis)

Requiere una cuenta de Cloudflare (gratuita).

```bash
cd servidor
npx wrangler login      # abre el navegador para autorizar con tu cuenta de Cloudflare
npx wrangler deploy     # publica y muestra la dirección: https://autopublicador-placas.TU-CUENTA.workers.dev
```

Luego, en la app: **Ajustes → Servidor de placas**, pega la dirección, **Guardar** y **Probar servidor**.
(O se fija como predeterminada en `src/servicios/servidorPropio.ts` → `SERVIDOR_PLACAS` para todos los usuarios.)

## Probar en local

```bash
npx wrangler dev --port 8787
curl http://localhost:8787/salud
```

Las pruebas automáticas (`npm test` en la raíz) cubren CORS, eliminación de datos personales, validación y errores.

## Puerta fija del negocio (`src/puerta.js`)

Además de consultar placas, este Worker es la **dirección fija** del servidor del negocio. El servidor (hoy el
teléfono) abre un túnel de salida a Cloudflare y se registra con un secreto; la app entra siempre por aquí.

```
POST   /_puerta/registro   Authorization: Bearer <PUERTA_SECRETO>  {"url":"https://xxxx.trycloudflare.com"}
DELETE /_puerta/registro   (baja)          GET /_puerta/estado → { conectado, desde }  (sin revelar la dirección)
```

- Reenvía solo rutas de la app (`/salud`, `/catalogo`, `/fotos`, `/ws`, `/consulta`, `/amt`, `/placa`, `/AutoPublicador`),
  con la IP real del cliente (`X-AP-Cliente`) y la marca secreta (`X-AP-Puerta`); el servidor rechaza el túnel sin ella.
- Pasa la consulta tal cual (`?lado=N` de las fotos reducidas llega al servidor).
- Sin servidor: las consultas de placas las responde este Worker (sin AMT) y el catálogo dice «no disponible» (503).
- **Límite medido (2026-12-05):** el túnel rápido gratuito de Cloudflare (`trycloudflare.com`) admite unos 200 pedidos en
  curso; por encima los rechaza. Por eso la app pide las fotos de a 8 (`src/catalogo/FotoServidor.tsx`). Con un túnel con
  nombre (dominio propio) ese límite no aplica; solo cambia `ORIGENES_PUERTA`.
- Configurar: `npx wrangler kv namespace create PUERTA` (id en `wrangler.toml`) y `npx wrangler secret put PUERTA_SECRETO`.
- Pruebas: `src/puerta.test.js` y `node pruebas/e2e/puerta.cjs` (runtime real con `wrangler dev`).
