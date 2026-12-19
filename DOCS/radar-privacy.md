# Privacidad de ubicación en Radar

## Distancias y radio

La cuenta autenticada puede consultar sus propias coordenadas en `GET /api/profile` y `GET /api/users`. Para buscar personas y señales, PostGIS usa el origen de la consulta y las posiciones almacenadas. `ST_DWithin` evalúa el radio real, incluso para abrir señales y avisar de movimientos. `ST_Distance` calcula la distancia real en metros.

Radar ordena hasta 50 personas por distancia real y luego por identificador. Mantiene la selección de señales recientes por emisor, con un máximo de 50 señales ordenadas de más reciente a más antigua. Se conservan el límite del plan y los filtros de cuenta personal, visibilidad, modo invisible, verificación y coordenadas válidas. `showLocation` controla la provincia. Al desactivarlo, `Profile.province` es `null` y la persona sigue siendo elegible.

Solo al construir la respuesta de personas y señales se valida que la distancia sea un número finito y no negativo y se aplica `Math.max(50, distanciaReal)`. En una consulta de 20 m, una persona a 19 m aparece con 50 m y una a 21 m queda fuera. Los eventos conservan la ubicación publicada y la distancia real al origen, incluso a 0 m.

| Distancia real en metros | 0 | 10 | 49 | 50 | 120 | 1500 |
|---|---:|---:|---:|---:|---:|---:|
| Distancia pública de personas y señales | 50 | 50 | 50 | 50 | 120 | 1500 |

**Límite de privacidad.** El mínimo protege el valor mostrado. A partir de 50 m se informa la distancia real. Consultas repetidas con distintos orígenes o radios, el orden de los resultados y los avisos de entrada y salida pueden permitir inferir una posición precisa. Para dejar de aparecer hay que activar el modo invisible. Los textos y fotos que comparte cada persona también pueden revelar su ubicación.

## Integración en web y móvil

`GET /api/radar/nearby` devuelve `data.users`, `data.events` y `data.signals`. `nearby:update` entrega el mismo objeto `data` directamente. Las personas incluyen `lastLatitude: null`, `lastLongitude: null` y `distance` numérico. Las señales incluyen `distance` sin coordenadas del emisor. Se omiten el rumbo y cualquier distancia alternativa. Los perfiles de terceros, participantes de mensajes, conexiones, visitas y notificaciones tampoco incluyen coordenadas ni distancias.

Ejemplo parcial de una cuenta sintética con la provincia oculta, antes en `dev` y ahora en Radar.

```json
{
  "antes": { "distance": 9.99649027, "lastLatitude": 0, "lastLongitude": 0.0000898, "Profile": { "province": "Santa Fe", "showLocation": false } },
  "ahora": { "distance": 50, "lastLatitude": null, "lastLongitude": null, "Profile": { "province": null, "showLocation": false } }
}
```

- Al recibir `location-updated` con `{ userId, timestamp }`, volver a consultar el radio activo. También se avisan movimientos inferiores a 50 m. Descartar coordenadas antiguas de la caché.
- Al recibir `radar:visibility-changed` con `{ userId, isVisible }`, retirar de inmediato los resultados ocultos y refrescar la búsqueda.
- En web y móvil, ubicar a las personas mediante la presentación alternativa para coordenadas nulas. Antes de desplegar, actualizar los tipos y manejadores de `location-updated` que aún leen latitud y longitud. Probar con dos cuentas el movimiento, los cambios de visibilidad y la apertura de señales.

## Política de verificación

El registro, el inicio de sesión y Google devuelven `data.user.emailVerificationRequired`. La cuenta también lo recibe en `GET /api/users` dentro de `data` y en `GET /api/profile` dentro de `data.User`. Los cambios de cuenta devuelven la misma política cuando incluyen el usuario actualizado.

El servidor devuelve `false` solo cuando `RADAR_ALLOW_UNVERIFIED_USERS=true`. En los demás casos, incluido el valor ausente, devuelve `true`. El cliente puede considerar cumplida la condición de correo si `isVerified === true || emailVerificationRequired === false`. El campo `isVerified` sigue indicando el estado real de la cuenta. La política por sí sola nunca activa el Radar.

## Guardado y activación

1. Guardar el apodo con `PATCH /api/profile` y `{"User":{"displayName":"nautilus-0481"}}`. Se recortan los extremos y se admiten de 1 a 50 puntos de código Unicode. Guardar el apodo, verificar el correo o iniciar sesión conserva una cuenta oculta. Reenviar `invisibleMode: false` desde un formulario tampoco activa Radar.
2. Solo si la persona eligió activar, obtener una posición actual en primer plano y enviar `PATCH /api/users/location` con `{"latitude":-31.63,"longitude":-60.70,"activateRadar":true,"noticeVersion":"radar-visibility-v1"}`. Las coordenadas del ejemplo son ficticias. La activación y la posición se guardan en una transacción. El servidor valida el rango, pero no puede comprobar la antigüedad real de la medición.
3. Si se pierde la respuesta, consultar `GET /api/profile` antes de reintentar. Leer `data.User.isVisible` y `data.User.invisibleMode`. El primer campo refleja la visibilidad efectiva según la política de verificación. Para cambiar la preferencia manualmente se conserva `PATCH /api/users/visibility` con `{"isVisible":false}` o `true`, y su equivalente `toggle-visibility`. La activación manual puede usar la última posición almacenada.

Las mediciones HTTP sin bandera o con `activateRadar: false` y las mediciones por `update-location` conservan el estado. HTTP devuelve 422 por coordenadas inválidas o una versión de aviso inválida o ausente al activar. Devuelve 403 al intentar activar sin apodo, con el modo invisible elegido o sin la verificación exigida. Un rechazo deja intacta la posición anterior y conserva el apodo guardado.

La activación desde el modal registra el identificador interno, el instante y la versión del aviso al confirmar el cambio a visible. La retención depende del sistema de logs. La aplicación no crea una tabla de auditoría. Revisar por separado los registros de proxies y servicios externos que puedan conservar parámetros de búsqueda.
