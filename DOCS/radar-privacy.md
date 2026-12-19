# Privacidad de ubicación en Radar

## Qué recibe cada cuenta

El backend conserva la última posición GPS para la cuenta autenticada. El titular puede consultarla en su propio perfil. Las búsquedas de personas y señales usan una cuadrícula de aproximadamente 1,1 km por lado. Se redondean tanto el origen como la posición de la otra persona antes de filtrar, ordenar y calcular la proximidad. Los avisos por socket y la comprobación de aperturas de señales usan la misma cuadrícula.

La proximidad estima la distancia entre centros de celda. Cerca de los bordes puede incluir o excluir personas respecto de un radio GPS exacto. Variar el radio permite inferir la celda aproximada. En una zona poco poblada o con información adicional, esa referencia puede identificar un lugar. Para salir de los resultados hay que activar el modo invisible.

Los eventos conservan las coordenadas del lugar publicado y su distancia al origen solicitado. El cambio tampoco modifica el texto o las fotos que cada persona comparte por decisión propia.

## Integración en web y móvil

En `GET /api/radar/nearby` los elementos de `data.users` y `data.signals` usan `distanceBand` y `sector`. El evento `nearby:update` entrega las mismas listas sin el envoltorio HTTP. Los campos `lastLatitude`, `lastLongitude` y `distance` desaparecen de esas personas y señales. Los participantes en mensajes, conversaciones, conexiones y notificaciones tampoco incluyen coordenadas ni distancias.

| Campo | Valores | Presentación |
|---|---|---|
| `distanceBand` | `under_1km`, `1_5km`, `5_10km`, `10_25km`, `25km_plus` | Mostrar una franja aproximada. Para la primera, usar «Muy cerca». |
| `sector` | `N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, `NW` | Orientación en ocho sectores. Es `null` para la primera franja. |
| Ambos en `null` | La cuenta tiene `showLocation` desactivado o falta información | Omitir la referencia geográfica. La cuenta puede seguir apareciendo en Radar. |

Al recibir `location-updated` con `{ userId, timestamp }`, refrescar los datos. El movimiento dentro de la misma celda no genera este aviso. Procesar también `radar:visibility-changed` con `{ userId, isVisible }` y retirar de inmediato los resultados ocultos.

Antes del despliegue, adaptar y probar ambos clientes con respuestas sin coordenadas de terceros. Descartar las posiciones antiguas de la caché y evitar representar a una persona con un pin exacto. Verificar en dos cuentas de prueba la búsqueda, la apertura de señales, las conversaciones y el modo invisible. Los clientes que dependen de los campos anteriores necesitan esta actualización.

## Guardado y activación

1. Guardar el apodo con `PATCH /api/profile` y `{"User":{"displayName":"nautilus-0481"}}`. Se recortan los extremos y se admiten de 1 a 50 puntos de código Unicode. Guardar el apodo, verificar el correo o iniciar sesión conserva una cuenta oculta. Reenviar `invisibleMode: false` desde un formulario tampoco activa Radar.
2. Solo si la persona eligió activar, obtener una posición actual en primer plano y enviar `PATCH /api/users/location` con `{"latitude":-31.63,"longitude":-60.70,"activateRadar":true,"noticeVersion":"radar-visibility-v1"}`. Las coordenadas del ejemplo son ficticias. La activación y la posición se guardan en una transacción. El servidor valida el rango, pero no puede comprobar la antigüedad real de la medición.
3. Si se pierde la respuesta, consultar `GET /api/profile` antes de reintentar. Leer `data.User.isVisible` y `data.User.invisibleMode`. El primer campo refleja la visibilidad efectiva según la política de verificación. Para cambiar la preferencia manualmente se conserva `PATCH /api/users/visibility` con `{"isVisible":false}` o `true`, y su equivalente `toggle-visibility`. La activación manual puede usar la última posición almacenada.

Las mediciones HTTP sin bandera o con `activateRadar: false` y las mediciones por `update-location` conservan el estado. HTTP devuelve 422 por coordenadas inválidas o una versión de aviso inválida o ausente al activar. Devuelve 403 al intentar activar sin apodo, con el modo invisible elegido o sin la verificación exigida. Un rechazo deja intacta la posición anterior y conserva el apodo guardado.

La activación desde el modal registra el identificador interno, el instante y la versión del aviso al confirmar el cambio a visible. La retención depende del sistema de logs. La aplicación no crea una tabla de auditoría. Revisar por separado los registros de proxies y servicios externos que puedan conservar parámetros de búsqueda.
