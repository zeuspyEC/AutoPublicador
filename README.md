# AutoPublicador

Escribe unos pocos datos de un carro y obtén **títulos y descripciones listos para Facebook Marketplace**, con datos
técnicos reales (con fuente), consulta oficial de la placa y un **catálogo en PDF** para tus clientes.

**Usar ahora:** https://zeuspyec.github.io/AutoPublicador/ (pensada para el celular)

![Versión](https://img.shields.io/badge/app-0.53.1-0b1f5c) ![Servidor del teléfono](https://img.shields.io/badge/servidor-1.20.0-0b1f5c) ![Contrato](https://img.shields.io/badge/contrato-14-0b1f5c) ![Licencia MIT](https://img.shields.io/badge/licencia-MIT-ffd400)

| Publicar en segundos | Consulta de placas | Catálogo: carros y motos | Sin señal, sin perder nada |
|---|---|---|---|
| ![Texto libre a títulos (en su propia caja) y descripciones](docs/media/publicar.gif) | ![Consulta SRI, ATM y AMT](docs/media/placas.gif) | ![Catálogo con carros y motos por separado y PDF](docs/media/catalogo.gif) | ![Sin conexión: el cambio queda por subir y se envía solo al volver](docs/media/sin-conexion.gif) |

## Cómo se usa

**1. Publicar**
1. La primera vez pide tu nombre y tu celular (el número sale con separadores para que Facebook no lo oculte).
2. Escribe el vehículo como hablas: `Toyota Corolla 1.8 2015 automático 98000 km matrícula 2026 $13900 negociable`.
   Con la placa, los datos oficiales del SRI mandan sobre el texto.
3. Toca **Generar publicación**: entre 60 y 75 títulos según los datos, en 21 tipos (todos con precio y número), 12 descripciones, etiquetas
   para Marketplace y respuestas rápidas. Los títulos van en su propia caja (se recorren sin mover la página). Corrige
   lo que quieras: todo se actualiza en vivo. **Copiar** y pegar (con negritas que Facebook conserva, si quieres).
4. **General** (pestaña): una sola publicación con **todos** los disponibles del catálogo, la **feria de carros** (por
   defecto) o la **feria de motos**: títulos de feria, la lista «modelo · motor · año ➜ precio» y la invitación a
   escribirte por el catálogo completo. **Fotos con precio**: la foto principal de cada uno con el marco de Tu Primer
   Carro, el precio y tu número: se preparan solas, quedan guardadas (solo se rehacen las que cambian) y se descargan
   todas en un solo `.zip`.

**2. [Consulta de placas](https://zeuspyec.github.io/AutoPublicador/placas/)**
1. Escribe la placa (`PBA1234`, motos `IA123B`).
2. Recibes la ficha del SRI verificada con la ATM y, con el servidor propio en Ecuador, la revisión técnica y el
   kilometraje de la AMT de Quito. Nunca datos del propietario.
3. Cada placa consultada **queda en el Historial** («Placas consultadas») para crear o corregir su publicación
   después; se puede desactivar con la casilla en Historial o en la misma consulta.

**3. [Catálogo para clientes](https://zeuspyec.github.io/AutoPublicador/catalogo/)**
1. Pega una lista `PLACA -> PRECIO` (una por línea).
2. Se consultan las fuentes oficiales, completas lo que falte y agregas fotos. **Carros y motos por separado**: las
   motos llevan el cilindraje en cc y no piden puertas, tracción, transmisión ni combustible (con placa son a gasolina);
   el PDF de solo motos sale como «Catálogo de motos». **El vehículo se ve entero y centrado** en miniaturas y PDF aunque
   la foto se haya tomado de prisa: lo detecta el servidor solo, sin que hagas nada. En fotos del interior o del motor
   no se recorta (sale la foto completa).
3. Elige **«Catálogo general»** o **«Para un cliente»** (con su nombre) y **comparte el PDF**: se prepara solo mientras
   miras la vista previa, así que al tocar «Compartir» sale al instante. Cada hoja lleva tu número con un mensaje de
   WhatsApp ya escrito (qué vehículo y qué placa) y solo el **sector** del patio, nunca la dirección exacta: el cliente
   te escribe para agendar la visita. También puedes copiar la lista para WhatsApp.

   ![Elegir vehículos, preparar el PDF y ver sus hojas: índice, ficha y fotos](docs/media/catalogo-pdf.gif)

   *Grabado de la app real compilada con un servidor de prueba y datos inventados (placas que no existen, fotos ilustradas).*
4. Con el servidor del negocio, **sin señal se sigue trabajando**: lo cambiado queda «por subir» y se envía solo al volver;
   si otro teléfono cambió lo mismo, eliges dato por dato. Lo quitado del catálogo queda 30 días en «Quitados».
5. Un vehículo **reservado o vendido** deja de ofrecerse en todo (lista, PDF, WhatsApp, sugerencias) y vuelve solo si lo
   pones en «Disponible». Se encuentran con «Mostrar reservados y vendidos».

## Servidor propio (opcional)

Con el servidor de la carpeta [`servidor-local`](servidor-local/) el catálogo y las fotos se comparten **en tiempo
real** entre todos los teléfonos del equipo y las consultas incluyen la AMT de Quito. Puede correr en una PC o en un
**teléfono Android 24/7** (ver [ServidorMovil](https://github.com/zeuspyEC/ServidorMovil)). En el teléfono,
`autopublicador estado` muestra el **enlace del administrador** (el dueño): quien lo abre queda conectado al catálogo
compartido sin configurar nada. Desde v0.43 cada **vendedor** tiene su propio enlace, que el administrador crea y revoca en
el catálogo («Vendedores»): agrega vehículos y fotos, cambia precios y marca reservado o vendido; lo demás (quitar, datos,
cómo ingresó cada vehículo y los pagos a dueños) es solo del administrador.

**Se mantiene solo.** Las fotos que llegan a una carpeta compartida entran al catálogo leyendo la placa, y cuando cambia un
precio, un estado o una foto el propio teléfono rehace el **catálogo en PDF**, las **fichas** y las **fotos con precio**
(unos 30 s por cambio), sin que nadie abra la app. De ahí los toma la app con la que el negocio atiende por WhatsApp.

| Pasar lo de cada teléfono al servidor (sin duplicar) y revisar duplicados | Respaldos y recuperación (panel del servidor) |
|---|---|
| ![Pasar al servidor y revisar el catálogo](docs/media/pasar-y-revisar.gif) | ![Puntos de restauración en el panel](docs/media/respaldos-panel.gif) |

1. En el catálogo, conectado al servidor: **«Pasar de este teléfono al servidor»**. Se puede repetir: nada se duplica,
   nada se borra del teléfono y lo del servidor no se pisa; al final aparece el informe.
2. **«Revisar duplicados y fotos repetidas»**: el mismo vehículo con la placa escrita de dos formas se une solo si lo
   confirmas (antes se guarda una copia); de dos fotos casi iguales quitas la que sobra.
3. El servidor guarda **puntos de restauración** a las 03, 13 y 20 h; desde el panel se vuelve todo o un solo vehículo.

## Arquitectura

```mermaid
flowchart LR
  subgraph Celulares["Celulares del equipo"]
    App["App web (React + TypeScript)<br/>publicar · placas · catálogo · PDF<br/>funciona sin señal"]
  end
  Pages["GitHub Pages<br/>app compilada + version.txt"]
  Puerta["Cloudflare Worker<br/>servidor/ · placas y puerta fija"]
  subgraph S7["Teléfono-servidor 24/7 (Termux)"]
    Srv["servidor-local/servidor.py<br/>catálogo SQLite · fotos · tiempo real"]
    Panel["Panel de administración<br/>solo por Tailscale"]
    Resp["Respaldos y puntos de restauración"]
    Nav["dibujante.py<br/>abre la app sin ventana y rehace<br/>PDF, fichas y fotos con precio"]
  end
  Fuentes["Fuentes oficiales<br/>SRI · ATM · AMT Quito"]
  Pages -->|carga la app| App
  App -->|https| Puerta
  Puerta -->|túnel de salida| Srv
  App -.->|"sin servidor: solo placas"| Puerta
  Srv --> Fuentes
  Puerta --> Fuentes
  Srv --- Resp
  Srv --- Nav
  Panel --- Srv
  Pages -.->|"version.txt: se actualiza solo"| Srv
```

El **contrato** entre la app, el servidor y la puerta vive en un solo archivo, [`src/contrato.json`](src/contrato.json); una
prueba falla si alguna copia se desfasa. Cómo corre el servidor en el teléfono (Termux, Tailscale, arranque, vigilantes) lo
documenta [ServidorMovil](https://github.com/zeuspyEC/ServidorMovil); este repositorio documenta la app, el servidor y sus datos.

## Estado

| Pieza | Versión | Dónde corre |
|---|---|---|
| App | 0.53.1 (`package.json`) | GitHub Pages; `version.txt` dice qué commit está publicado |
| Servidor del negocio | 1.20.0 (`servidor-local/servidor.py`) · contrato 14 | Galaxy S7 (Termux), detrás de la puerta de Cloudflare |
| Puerta y consulta de placas | `servidor/` | Cloudflare Workers |

Qué se comprobó, qué falta y en qué quedó cada trabajo: [`CONTEXTO.md` §0](CONTEXTO.md) y la bitácora (§11).

## Estructura

```text
src/              app (React + TypeScript): publicar, placas/, catalogo/ (catálogo, PDF, sincronización), servicios/
src/contrato.json contrato único app ↔ servidor ↔ puerta
servidor/         Cloudflare Worker: consulta de placas y puerta fija del negocio
servidor-local/   servidor del negocio (Python + SQLite), panel, respaldos, procesado de fotos y comando del teléfono (android/)
pruebas/          batería (verificar.mjs), criterio único, pruebas de punta a punta en Chrome (e2e/) y monitor (auditoria/)
docs/             auditoría y plan, mejoras, datos y KPIs, revisión de duplicados; media/ con los GIF de este README
```

## Documentación

**Empieza por [`CONTEXTO.md`](CONTEXTO.md)**: su sección 0 dice en qué punto está el proyecto, qué corre dónde y qué
sigue; luego requisitos, arquitectura, flujo, reglas del dueño y la bitácora (lo más nuevo arriba).

| Documento | Qué tiene |
|---|---|
| [`docs/AUDITORIA-Y-PLAN.md`](docs/AUDITORIA-Y-PLAN.md) | Auditoría, causas raíz, plan por fases, escenarios y criterios de aceptación |
| [`docs/MEJORAS.md`](docs/MEJORAS.md) | Catálogo de mejoras con su estado |
| [`docs/DATOS-Y-KPIS.md`](docs/DATOS-Y-KPIS.md) | Qué datos se guardan, bitácora de eventos e indicadores |
| [`docs/AUDITORIA-UX.md`](docs/AUDITORIA-UX.md) | Auditoría de uso en el celular |
| [`docs/REVISION-DUPLICADOS.md`](docs/REVISION-DUPLICADOS.md) | Revisión de código duplicado |
| [`servidor-local/LEEME.md`](servidor-local/LEEME.md) · [`servidor-local/android/LEEME.md`](servidor-local/android/LEEME.md) | Servidor del negocio en una PC y en el teléfono Android |
| [`servidor/README.md`](servidor/README.md) | Puerta pública en Cloudflare (dirección fija del negocio) |
| [`RECOMENDACIONES.md`](RECOMENDACIONES.md) | Lista inicial de 100 ideas con el servidor propio (histórica) |

## Desarrollo

Requisitos: Node.js 22 y Chrome (pruebas de punta a punta). Para el servidor del negocio: Python 3.14 con el entorno de
`servidor-local/requisitos.txt` (ver [`servidor-local/LEEME.md`](servidor-local/LEEME.md)).

```bash
npm install
npm run dev                # http://localhost:5173/AutoPublicador/
npm run verificar          # lo que se corre ANTES de subir (el gancho pre-push lo hace solo): criterio de aprobación, tipos, pruebas de la app,
                           # servidor del teléfono, panel, respaldos y comandos del teléfono
npm test                   # solo las pruebas de la app
npm run test:integracion   # pruebas contra Wikipedia real
npm run build && npx vite preview   # la app COMPILADA, igual que la publicada
node pruebas/e2e/placas-historial.cjs   # ejemplo de prueba de punta a punta (Chrome, 390 px)
```

Cada push a `main` ejecuta las pruebas y publica en GitHub Pages (`.github/workflows/desplegar.yml`); el teléfono-servidor
se actualiza solo a esa versión cuando nadie está usando la app.

**Ojo con probar solo en `npm run dev`:** la compilación cambia el CSS y el código. En la v0.28 el PDF rápido funcionaba
en desarrollo y fallaba siempre en la versión publicada. Lo que tiene que ver con el PDF, el rendimiento o el trabajo sin
conexión se prueba con la app compilada (`vite preview`) y con el catálogo real del servidor por la puerta pública.
Los GIF de este README se graban de la app real con Chrome a tamaño celular (perfil de prueba, número `0987654321`).

## Licencia

[MIT](LICENSE) © 2026 zeuspyEC. Se aplica al código y la documentación de este repositorio. Las dependencias conservan sus
licencias (todas permisivas: MIT, ISC, BSD, Apache-2.0, PSF; dompurify MPL-2.0 o Apache-2.0), igual que las fuentes Barlow
(SIL OFL 1.1, incluidas en la app compilada) y el modelo YOLOX-tiny (Apache-2.0, Megvii), que no está en el repositorio: el
teléfono lo descarga y comprueba su SHA-256. **Quedan fuera de la licencia** el logotipo del negocio
(`src/catalogo/marca/logo.png`, que el repositorio no puede acreditar quién diseñó) y el nombre «Tu Primer Carro»: no se
conceden ni como obra ni como marca. Los íconos de la app (`public/`) son dibujos propios del proyecto y sí son MIT.
