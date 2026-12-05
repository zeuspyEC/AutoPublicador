# 100 funcionalidades recomendadas con el servidor propio

> **Histórico** (lista inicial de la v0.18, 2026-11-28). El estado vigente de lo hecho y lo pendiente está en
> [`docs/MEJORAS.md`](docs/MEJORAS.md) y en la sección 0 de [`CONTEXTO.md`](CONTEXTO.md).

El servidor propio (carpeta `servidor-local`) cambia lo que se puede hacer: datos que antes solo vivían en un teléfono
ahora se comparten, se guardan y se pueden procesar. ✅ = ya hecho en v0.18.0. Prioridad: **A** (mayor impacto en ventas,
poco trabajo), **B** (útil), **C** (cuando el negocio crezca). Ninguna pide servicios de pago.

## Inventario y catálogo

1. ✅ Catálogo y fotos guardados en el servidor, iguales en todos los teléfonos al instante (WebSocket). **A**
2. ✅ Varias fotos por vehículo, foto principal y orden; hoja de fotos en el PDF. **A**
3. ✅ Kilometraje y revisión técnica de la AMT en la ficha; aviso privado si el odómetro bajó. **A**
4. ✅ Estado disponible / reservado / vendido compartido con el historial de AutoPublicador. **A**
5. ✅ Pasar todo lo del teléfono al servidor con un botón. **A**
6. Arrastrar y soltar para ordenar fotos (además de las flechas). **B**
7. Recortar y girar la foto antes de subirla (encuadre 4:3 para la ficha). **B**
8. Marca de agua del negocio en cada foto descargada. **B**
9. Difuminar la placa en las fotos cuando el vendedor lo pida. **C**
10. Video corto por vehículo (enlace o archivo) con miniatura en la ficha. **B**
11. Ficha con código QR que abre la página del vehículo con todas sus fotos. **A**
12. Página pública por vehículo (sin datos internos) para compartir el enlace. **A**
13. Catálogo público siempre al día (vitrina web) con filtro de precio y marca. **A**
14. Etiquetas internas por vehículo (urgente, consignación, recién llegado). **B**
15. Fecha de ingreso al patio y días en venta, con alerta a los 30/60/90 días. **A**
16. Precio de compra y gastos (privados) para ver la ganancia esperada. **A**
17. Historial de cambios de precio por vehículo. **B**
18. Duplicar un vehículo como plantilla para otro igual. **C**
19. Importar placas y precios desde una hoja de cálculo (CSV). **B**
20. Exportar el inventario a CSV/Excel para la contabilidad. **B**
21. Búsqueda por color, transmisión, combustible y kilometraje máximo. **B**
22. Comparador de 2 o 3 vehículos lado a lado en el PDF. **B**
23. Vista «tablero»: disponibles, reservados, vendidos del mes. **B**
24. Ubicación del vehículo dentro del patio o en otro local. **C**
25. Control de llaves y documentos (matrícula física, revisión, SPPAT). **B**

## Datos oficiales y confianza

26. ✅ Verificación cruzada con las fuentes que realmente respondieron (SRI, ATM y AMT). **A**
27. Reconsulta automática de cada vehículo una vez por semana y aviso si algo cambió (deuda nueva, RTV). **A**
28. Alerta cuando se acerque el vencimiento de la revisión técnica de un vehículo en venta. **A**
29. Alerta de matrícula del año por pagar antes de diciembre. **A**
30. Historial del odómetro en gráfico (solo para el vendedor). **B**
31. Sello «Datos verificados el …» con QR que abre la consulta oficial del SRI. **A**
32. Informe técnico completo (todas las revisiones y defectos) como anexo opcional del PDF. **B**
33. Cálculo del costo del traspaso (1 % + tasas) con los valores del SRI. **A**
34. Detección de vehículos de servicio público o con cambio de servicio pendiente. **B**
35. Avisos de prohibición de enajenar o bloqueo si la fuente lo informa. **B**
36. Registro de cada consulta (fecha y fuente) para respaldar lo que se le dijo al cliente. **B**
37. Bloqueo opcional de publicar si el kilometraje escrito es menor que el de la RTV (hoy solo avisa). **B**
38. Consulta por lotes programada en la noche para no esperar en el patio. **B**
39. ✅ Caché compartida de 6 horas: una placa consultada sirve a todos los teléfonos. **A**
40. ✅ Estado de cada fuente (SRI/ATM/AMT) con su última respuesta (`/salud`). **B**

## Ventas y clientes

41. Ficha de cliente: nombre, teléfono, qué busca, presupuesto, cómo llegó. **A**
42. Guardar a qué cliente se envió qué catálogo y cuándo. **A**
43. Catálogo personalizado automático: «clientes que buscan sedán hasta $4.000» + vehículos que encajan. **A**
44. Aviso al vendedor cuando entra un vehículo que encaja con lo que un cliente pidió. **A**
45. Agenda de citas para ver vehículos, con recordatorio. **A**
46. Mensajes de seguimiento listos («¿Pudiste revisar el catálogo?») a los 2 y 7 días. **A**
47. Etapas: interesado → visita → prueba de manejo → separado → vendido. **B**
48. Registro de visitas al patio y de pruebas de manejo. **B**
49. Reserva con anticipo: fecha, valor y vencimiento de la reserva. **B**
50. Notas internas por cliente (solo vendedores). **C**
51. Respuestas rápidas que insertan precio, deudas y fotos del vehículo elegido. **A**
52. Enviar la ficha de UN vehículo por WhatsApp con un toque desde la lista. **A**
53. Enlace de catálogo con caducidad (para que el precio no circule para siempre). **B**
54. Saber si el cliente abrió el catálogo (página pública con contador). **B**
55. Encuesta corta al cerrar la venta (cómo nos conociste, qué tal la atención). **C**

## Publicación en Marketplace y redes

56. Publicación generada desde el catálogo (título, descripción y etiquetas) con sus fotos. **A**
57. Recordar renovar avisos viejos y programar republicaciones. **A**
58. Marcar en el catálogo qué vehículos están publicados y dónde. **B**
59. Imagen cuadrada para estados de WhatsApp con foto, precio y logo. **A**
60. Carrusel de 3 imágenes para Instagram/Facebook generado de la ficha. **B**
61. Video corto automático con las fotos, precio y número. **B**
62. Textos alternativos por plataforma (Marketplace, WhatsApp, Instagram). **B**
63. Rotar el orden de fotos en cada republicación. **C**
64. Estadísticas: qué vehículos generan más mensajes. **C**
65. Banco de fotos del patio (fachada, letrero) para la portada del catálogo. **B**

## PDF y presentación

66. ✅ Hoja de fotos detrás de cada ficha, con distribución según cuántas fotos haya. **A**
67. Plantillas de portada por temporada (fin de año, regreso a clases). **B**
68. Catálogo compacto: 2 vehículos por hoja para listas largas. **A**
69. Índice con enlaces que llevan a la ficha dentro del PDF. **B**
70. Portada con la foto del patio y el letrero. **B**
71. Cada ficha como imagen para enviarla como foto por WhatsApp. **A**
72. Firma y sello del negocio en la última hoja. **C**
73. Hoja de condiciones (garantía, mecánico de confianza, escritura) editable. **B**
74. Idioma alternativo (inglés) para clientes extranjeros. **C**
75. Elegir qué datos salen (ocultar placa, ocultar deudas) por catálogo. **B**

## Operación del negocio

76. Usuarios por vendedor con su propio número en el PDF. **A**
77. Permisos: vendedor (ver y enviar) y administrador (precios, compras). **B**
78. Registro de quién cambió qué y cuándo. **B**
79. Gastos por vehículo (lavado, mecánica, pintura, trámites) y costo total. **A**
80. Reporte mensual: vendidos, ingresos, días promedio en venta. **A**
81. Comisiones por vendedor. **C**
82. Recordatorios de trámites pendientes (traspaso, matrícula, revisión). **A**
83. Lista de entrega del vehículo (documentos, llaves, limpieza) por venta. **B**
84. Contrato de compraventa armado con los datos del vehículo (sin datos inventados). **B**
85. Archivo de documentos escaneados por vehículo (guardados en el servidor). **B**

## Técnico y seguridad

86. ✅ Clave de acceso para el catálogo y las fotos; fotos con nombres imposibles de adivinar. **A**
87. ✅ Reconexión automática del tiempo real y estado visible. **A**
88. https con Let's Encrypt al migrar (gratis). **A**
89. Copia de seguridad diaria automática de `datos/` a otra carpeta o disco. **A**
90. Funcionar sin internet: cola de cambios que se envía al volver la conexión. **B**
91. Notificaciones en el teléfono (cambio de deuda, cita, cliente nuevo). **B**
92. Fotos en WebP desde el servidor para cargar más rápido. **C**
93. Límite de intentos de clave y registro de accesos. **B**
94. Panel de estado del servidor (disco, fotos, consultas del día). **C**
95. Actualizar el servidor con un clic desde el repositorio. **C**
96. Exportar todo (catálogo, fotos, clientes) en un solo archivo para mudarse de servidor. **B**
97. Ejecutar las pruebas del servidor en GitHub Actions en cada cambio. **B**
98. Modo demostración con datos de prueba para enseñar la app sin tocar el inventario real. **C**
99. ✅ App instalada (APK) que comparte el PDF con el menú de Android. **A**
100. Sugerencia de precio comparando con vehículos parecidos vendidos antes (datos propios). **C**

## Siguiente paso recomendado

* **Primero:** 27–29 (alertas de deudas y revisión técnica), 41–46 (clientes y catálogos personalizados automáticos),
  11–13 (QR y vitrina pública) y 79–80 (gastos y reporte). Son las que más ventas y tiempo ahorran.
* Al migrar al servidor contratado: https (88), copia de seguridad diaria (89) y usuarios por vendedor (76).
* Fotos: siempre en horizontal, de día, con el mismo fondo del patio; la principal de tres cuartos frontal.

## Aplicadas en v0.19.0 (revisión «quisquillosa» probando la app)

Encontradas usando la app como el vendedor (catálogo de 8–9 carros, etiquetas a mano, precios que bajan) y ya corregidas.

**Etiquetas, equipamiento y textos**
1. Las etiquetas propias ya no quedan pegadas entre el precio y las formas de pago: bloque propio con líneas en blanco (error reportado).
2. Los datos que una plantilla no traía también van en su propio bloque, separados.
3. Equipamiento escrito con comas, «;» o «+» se separa en un chip por característica.
4. Varias etiquetas a la vez separadas por comas: cada una queda como su propia casilla.
5. Mayúscula inicial automática en chips y etiquetas («llantas nuevas» → «Llantas nuevas»).
6. Sin repetidos aunque cambien tildes o mayúsculas.
7. Botón «＋» visible para agregar equipamiento en el celular (antes solo con Enter).
8. La respuesta «Lo que ofrece» incluye el equipamiento, con « · » entre cada punto y sin repetir.
9. Si una etiqueta no se puede crear, se explica cuál y por qué, y las demás sí se agregan.

**Títulos**
10. ≈45 títulos en 14 tipos: Nuevo precio, Vendo, Vendo o cambio, Oportunidad, Remate, Llévate, Buen precio, Se vende ya, De contado, Papeles y confianza, Equipado, Pregunta, Directo y Lo destacado.
11. Todos llevan el precio.
12. Todos terminan con el número (con el estilo anti-Facebook del perfil).
13. Si no cabe en 100 caracteres se quita lo opcional; nunca el vehículo, el precio ni el número.
14. Pestañas por tipo con la cantidad de cada uno; la última elegida se recuerda.
15. En «Todos», cada título muestra su tipo.
16. Aviso «Falta el precio» encima de los títulos.
17. Red de seguridad: ningún título puede afirmar algo que las casillas niegan (precio fijo, sin cambio…).
18. Remate, Llévate, Buen precio y Se vende ya solo aparecen con precio (no tienen sentido sin él).

**Precio anterior y rebajas**
19. Al bajar el precio, el anterior queda guardado solo (origen «automático»).
20. Si el precio vuelve a subir, la rebaja desaparece sola.
21. Un precio anterior escrito a mano se respeta.
22. Con la misma placa ya publicada a un precio mayor, la publicación nueva detecta la rebaja.
23. Cuatro títulos «Nuevo precio» aparecen primero (antes/ahora, de-a, ahorro).
24. Descripción «¡Bajó de precio!» con antes, ahora y cuánto se ahorra.
25. Las respuestas «Sobre el precio» y «Para subir la publicación» anuncian el precio nuevo.
26. Aviso en el formulario con botón «No anunciar la rebaja».
27. Precio tachado en la caja «Precio para Marketplace» y en el historial («Bajó de $X a $Y»).

**Catálogo**
28. Los 8 datos de la ficha (marca, modelo, año, cilindraje, carrocería, puertas, tracción, país) se completan o corrigen a mano.
29. Cilindraje en cualquier formato: «1,6», «1600», «1.6 L», «150cc».
30. Cada dato dice «oficial», «tuyo» o «falta»; el dato oficial se ve de sugerencia; borrar vuelve al oficial.
31. Aviso con lo que no trajeron las fuentes y chip «Faltan N datos» en la lista.
32. Una placa sin respuesta de ninguna fuente se puede completar a mano y ya muestra su nombre.
33. Precio anterior automático en el catálogo y campo para escribirlo o quitarlo.
34. «Antes $X · Nuevo precio» en la hoja del PDF, precio tachado en el índice y en WhatsApp.
35. Corregido: el campo de precio quedaba desactualizado si el precio cambiaba desde otro lado.
36. El kilometraje del catálogo solo acepta números.
37. Volver a pegar una placa con un precio menor detecta la rebaja.
38. Tracción agregada a la ficha técnica del PDF.

**Sincronía de todo el ecosistema**
39. Catálogo → publicación abierta en AutoPublicador, al instante (solo los campos que cambiaron).
40. AutoPublicador → catálogo, al instante (solo lo que el vendedor edita; abrir una publicación no pisa nada).
41. Catálogo → publicaciones guardadas del historial con esa placa (con título y descripción rehechos).
42. Publicación nueva con una placa del catálogo: trae precio, datos y correcciones.
43. «Varias placas» también trae lo del catálogo.
44. El SRI ya no reemplaza lo que el vendedor corrigió en el catálogo.
45. Nuevos orígenes visibles en cada campo: «catálogo» y «automático»; insignia «En el catálogo» en el historial.
46. Lo escrito en AutoPublicador (no lo investigado en Wikipedia/Google) completa la ficha del catálogo si las fuentes no lo trajeron.

**Siguientes recomendadas (no hechas todavía)**
* Historial de precios con fecha por placa (gráfico de cuándo bajó) y aviso «lleva 30 días sin bajar».
* Botón «Copiar los 4 títulos de este tipo» para repostear con variedad.
* Elegir el título «del día» automáticamente para no repetir el mismo en Marketplace.
* Sincronizar también el historial entre teléfonos con el servidor propio (hoy viaja el catálogo).
