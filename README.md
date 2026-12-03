# AutoPublicador

Escribe unos pocos datos de un carro y obtén **títulos y descripciones listos para Facebook Marketplace**, con datos
técnicos reales (con fuente), consulta oficial de la placa y un **catálogo en PDF** para tus clientes.

**Usar ahora:** https://zeuspyec.github.io/AutoPublicador/ (pensada para el celular)

| Publicar en segundos | Consulta de placas | Catálogo: carros y motos | Sin señal, sin perder nada |
|---|---|---|---|
| ![Texto libre a títulos (en su propia caja) y descripciones](docs/media/publicar.gif) | ![Consulta SRI, ATM y AMT](docs/media/placas.gif) | ![Catálogo con carros y motos por separado y PDF](docs/media/catalogo.gif) | ![Sin conexión: el cambio queda por subir y se envía solo al volver](docs/media/sin-conexion.gif) |

## Cómo se usa

**1. Publicar**
1. La primera vez pide tu nombre y tu celular (el número sale con separadores para que Facebook no lo oculte).
2. Escribe el vehículo como hablas: `Toyota Corolla 1.8 2015 automático 98000 km matrícula 2026 $13900 negociable`.
   Con la placa, los datos oficiales del SRI mandan sobre el texto.
3. Toca **Generar publicación**: ≈45 títulos en 14 tipos (todos con precio y número), 12 descripciones, etiquetas
   para Marketplace y respuestas rápidas. Los títulos van en su propia caja (se recorren sin mover la página). Corrige
   lo que quieras: todo se actualiza en vivo. **Copiar** y pegar.

**2. [Consulta de placas](https://zeuspyec.github.io/AutoPublicador/placas/)**
1. Escribe la placa (`PBA1234`, motos `IA123B`).
2. Recibes la ficha del SRI verificada con la ATM y, con el servidor propio en Ecuador, la revisión técnica y el
   kilometraje de la AMT de Quito. Nunca datos del propietario.
3. Cada placa consultada **queda en el Historial** («Placas consultadas») para crear o corregir su publicación
   después; se puede desactivar con la casilla en Historial o en la misma consulta.

**3. [Catálogo para clientes](https://zeuspyec.github.io/AutoPublicador/catalogo/)**
1. Pega una lista `PLACA -> PRECIO` (una por línea).
2. Se consultan las fuentes oficiales, completas lo que falte y agregas fotos. **Carros y motos por separado**: las
   motos llevan el cilindraje en cc y no piden puertas ni tracción; el PDF de solo motos sale como «Catálogo de motos».
3. Descarga o comparte el PDF con la marca de tu negocio, o la lista por WhatsApp.
4. Con el servidor del negocio, **sin señal se sigue trabajando**: lo cambiado queda «por subir» y se envía solo al volver;
   si otro teléfono cambió lo mismo, eliges dato por dato. Lo quitado del catálogo queda 30 días en «Quitados».

## Servidor propio (opcional)

Con el servidor de la carpeta [`servidor-local`](servidor-local/) el catálogo y las fotos se comparten **en tiempo
real** entre todos los teléfonos del equipo y las consultas incluyen la AMT de Quito. Puede correr en una PC o en un
**teléfono Android 24/7** (ver [ServidorMovil](https://github.com/zeuspyEC/ServidorMovil)). En el teléfono,
`autopublicador estado` muestra el **enlace del equipo**: quien lo abre queda conectado al catálogo compartido sin
configurar nada.

| Pasar lo de cada teléfono al servidor (sin duplicar) y revisar duplicados | Respaldos y recuperación (panel del servidor) |
|---|---|
| ![Pasar al servidor y revisar el catálogo](docs/media/pasar-y-revisar.gif) | ![Puntos de restauración en el panel](docs/media/respaldos-panel.gif) |

1. En el catálogo, conectado al servidor: **«Pasar de este teléfono al servidor»**. Se puede repetir: nada se duplica,
   nada se borra del teléfono y lo del servidor no se pisa; al final aparece el informe.
2. **«Revisar duplicados y fotos repetidas»**: el mismo vehículo con la placa escrita de dos formas se une solo si lo
   confirmas (antes se guarda una copia); de dos fotos casi iguales quitas la que sobra.
3. El servidor guarda **puntos de restauración** a las 03, 13 y 20 h; desde el panel se vuelve todo o un solo vehículo.

## Documentación

Todo el proyecto (requisitos, arquitectura, flujo, decisiones y bitácora) está en [`CONTEXTO.md`](CONTEXTO.md).
Auditoría, plan, escenarios y criterios de aceptación: [`docs/AUDITORIA-Y-PLAN.md`](docs/AUDITORIA-Y-PLAN.md) · auditoría de uso: [`docs/AUDITORIA-UX.md`](docs/AUDITORIA-UX.md) · revisión de duplicados: [`docs/REVISION-DUPLICADOS.md`](docs/REVISION-DUPLICADOS.md) ·
catálogo de 118 mejoras con estado: [`docs/MEJORAS.md`](docs/MEJORAS.md).

## Desarrollo

```bash
npm install
npm run dev                # http://localhost:5173/AutoPublicador/
npm test                   # pruebas unitarias
npm run test:integracion   # pruebas contra Wikipedia real
npm run build
node pruebas/e2e/placas-historial.cjs   # ejemplo de prueba de punta a punta (Chrome, 390 px)
```

Cada push a `main` ejecuta las pruebas y publica en GitHub Pages (`.github/workflows/desplegar.yml`).
Los GIF de este README se graban de la app real con Chrome a tamaño celular (perfil de prueba, número `0987654321`).
