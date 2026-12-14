# BE-03 · Geocodificación de eventos

Geoapify es el proveedor principal. Georef queda disponible como alternativa para direcciones argentinas y viene deshabilitado. El guardado manual funciona de forma independiente de ambos proveedores.

## Contrato para el selector

Todas las rutas de lugares requieren `Authorization: Bearer <token>`. El frontend usa el backend de Radar y nunca recibe la clave de Geoapify.

| Ruta | Parámetros | Respuesta |
| --- | --- | --- |
| `GET /api/places/search` | `address`, `city`, `province`; opcionales `countryCode` y `kind` | Estado y candidatos normalizados. |
| `GET /api/places/autocomplete` | Los mismos de búsqueda, con al menos 3 caracteres en `address` | Estado y candidatos normalizados. |
| `GET /api/places/resolve` | `placeId` | Un candidato normalizado. El identificador es opaco e incluye su proveedor. |
| `GET /api/places/reverse` | `latitude`, `longitude` del pin que marcó el usuario | Coordenadas originales y `suggestion`, que puede ser `null`. |

En `address` se admite una calle con altura o el nombre de un establecimiento (1–150 caracteres). `city` y `province` son obligatorios (1–100 caracteres). Radar añade esos campos a la consulta y ordena los candidatos por país, localidad y provincia. `countryCode` usa el formato ISO 3166-1 alfa-2 y aplica una preferencia geográfica. Por defecto se prioriza `AR`. Se admiten resultados internacionales. `kind=venue` solicita establecimientos y puntos de interés. `kind=address` limita la lista a direcciones. Omitirlo permite ambos tipos.

Para Santa Fe Capital, Radar pide a Geoapify priorizar ubicaciones cerca de la ciudad. El autocompletado envía lo que escribió la persona sin agregar la localidad al texto. La búsqueda completa añade «Santa Fe, Argentina».

Ejemplo de autocompletado con consulta simulada:

```text
GET /api/places/autocomplete?address=Estaci%C3%B3n%20Belgrano&city=Santa%20Fe&province=Santa%20Fe&countryCode=AR&kind=venue
```

```json
{
  "status": "confirmation_required",
  "results": [
    {
      "placeId": "geoapify:51b5f5419",
      "geocodingProvider": "geoapify",
      "location": "Estación Belgrano, Bulevar Gálvez, Santa Fe, Argentina",
      "venueName": "Estación Belgrano",
      "city": "Santa Fe",
      "province": "Santa Fe",
      "countryCode": "AR",
      "timezone": "America/Argentina/Buenos_Aires",
      "latitude": -31.6381,
      "longitude": -60.6902,
      "precision": "approximate"
    }
  ]
}
```

| Estado HTTP 200 | Comportamiento del selector |
| --- | --- |
| `confirmation_required` | Mostrar el candidato y el pin aproximado. Pedir confirmación o permitir ajustar el pin. |
| `ambiguous` | Mostrar opciones con ciudad y provincia y dejar que el usuario elija y confirme. |
| `manual_required` | Mantener la dirección ingresada y permitir ubicar y confirmar el pin manualmente. `results` es `[]`. |

Para acotar el consumo mientras se escribe, esperar unos 450 ms tras la última edición antes de solicitar sugerencias. Cancelar o descartar respuestas obsoletas y omitir consultas idénticas. Limitar la búsqueda explícita a cuando el usuario la pide. Resolver una selección cuando sea necesario actualizarla, por ejemplo tras un 409, y confirmar las coordenadas que se muestran.

La geocodificación inversa se ejecuta al terminar de mover el pin o al pedir una dirección. `suggestion` tiene la forma de un candidato, incluida la coordenada aproximada de la dirección encontrada. El pin confirmado debe usar `latitude` y `longitude` de la raíz de la respuesta, que conservan el punto elegido, aunque la sugerencia muestre otro punto. Si el proveedor falla o no sugiere una dirección, el usuario puede completar los campos a mano. El GPS o la ubicación de perfil del creador no se utilizan para ubicar el evento.

### Guardar una ubicación confirmada

En `POST /api/events` agregar una variante de ubicación a los demás campos del evento. En `PUT /api/events/:eventId` enviar la variante completa si cambia la ubicación. Para editar solo otros campos, omitir la ubicación. `venueName` es opcional, admite hasta 150 caracteres y se puede editar o limpiar con `null`. Si un candidato lo trae, el frontend puede usarlo para completar ese campo.

**Confirmación de un candidato de Geoapify**

```json
{
  "venueName": "Estación Belgrano",
  "locationSource": "geocoded",
  "locationConfirmed": true,
  "placeId": "geoapify:51b5f5419",
  "confirmedCoordinates": { "latitude": -31.6381, "longitude": -60.6902 }
}
```

Enviar las coordenadas del candidato que vio el usuario. El backend resuelve el identificador, valida que las coordenadas coincidan a la precisión almacenada y guarda su proveedor, su referencia y los campos geográficos normalizados. Un cambio en el punto resuelto devuelve HTTP 409 para pedir otra confirmación. Las referencias anteriores de Georef siguen admitiendo el mismo payload sin `confirmedCoordinates` si se habilita Georef.

**Confirmación de un pin manual o ajustado**

```json
{
  "venueName": "Estación Belgrano",
  "locationSource": "manual",
  "locationConfirmed": true,
  "location": "Bulevar Gálvez 1150, Santa Fe",
  "city": "Santa Fe",
  "province": "Santa Fe",
  "countryCode": "AR",
  "timezone": "America/Argentina/Buenos_Aires",
  "latitude": -31.63769,
  "longitude": -60.69011
}
```

Las coordenadas de ambos ejemplos son simuladas. En producción se envían los valores del candidato o del pin que confirmó el usuario. Se aceptan latitudes de −90 a 90 y longitudes de −180 a 180, salvo el par `0,0`. `timezone` debe ser una zona IANA reconocida. Una sugerencia inversa puede completar el texto y los datos administrativos, pero el evento conserva origen `manual` y se limpian `placeId` y `geocodingProvider`.

Las respuestas de eventos conservan `location` como dirección formateada y exponen `latitude`, `longitude`, `venueName`, `city`, `province`, `countryCode`, `placeId`, `geocodingProvider`, `timezone` y `locationSource`. El origen `null` identifica ubicaciones históricas o de clientes antiguos. Esos clientes pueden seguir enviando el conjunto completo `location`, `latitude`, `longitude` donde ya se admitía. `locationConfirmed` y `confirmedCoordinates` se usan en la escritura.

### Errores y recuperación

| HTTP | Causa | Respuesta del selector |
| --- | --- | --- |
| 400 / 422 | Parámetros o ubicación inválidos | Mantener el formulario para corregirlo. |
| 401 | Sesión ausente o inválida | Recuperar la sesión. |
| 404 | Referencia que dejó de resolver | Volver a buscar o confirmar manualmente. |
| 409 | El pin resuelto difiere del que se confirmó | Resolver de nuevo y solicitar confirmación. |
| 429 | Cuota diaria, límite de frecuencia de Radar o límite de Geoapify | Mantener la alternativa manual. Respetar `Retry-After` si está presente. |
| 502 / 503 / 504 | Error, proveedor desactivado, configuración incompleta o timeout | Mantener el texto y el pin y permitir confirmación manual. |

### Atribución para el frontend

Mostrar **Powered by [Geoapify](https://www.geoapify.com/)** y **© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)** en el selector, junto a los resultados y las sugerencias inversas. Conservar la atribución visible donde se muestren mapas o datos derivados de Geoapify, incluidos datos que se reutilicen desde la caché o que se hayan completado a partir de una sugerencia inversa. Si otro conjunto de datos requiere créditos adicionales, aplicar las condiciones de esa fuente. En web, el enlace de Geoapify debe ser navegable y de seguimiento. [Condiciones de atribución de Geoapify](https://www.geoapify.com/terms-and-conditions/#attribution)

## Configuración, consumo y despliegue

| Variable | Predeterminado | Uso |
| --- | --- | --- |
| `GEOCODING_PROVIDER` | `geoapify` | Admite `geoapify` o `georef`. |
| `GEOAPIFY_API_KEY` | Vacía | Clave del plan gratuito, guardada como secreto del servidor. |
| `GEOAPIFY_BASE_URL` | `https://api.geoapify.com/v1` | Base HTTPS de geocodificación. Place Details usa la ruta hermana `v2/place-details` del mismo host. Configurar solo destinos de confianza. |
| `GEOCODING_DAILY_LIMIT` | `2000` | Tope de créditos estimados de Radar por día UTC, configurable hasta 3000. |
| `GEOCODING_REQUESTS_PER_SECOND` | `4` | Límite global de solicitudes salientes por segundo, configurable hasta 5. |
| `GEOCODING_TIMEOUT_MS` | `5000` | Tiempo de espera por consulta de Geoapify, incluida la lectura del cuerpo. Se puede ampliar hasta `10000` si las respuestas llegan tarde. |
| `GEOREF_ENABLED` | `false` | Habilita Georef. Si Geoapify es el principal, Georef puede responder búsquedas argentinas de direcciones cuando el principal falla o devuelve cero candidatos. |
| `GEOREF_TIMEOUT_MS` | `3000` | Timeout de Georef. |
| `GEOREF_REQUESTS_PER_MINUTE` | `60` | Límite de Georef por proceso. |

El presupuesto de PostgreSQL serializa las reservas de Geoapify entre réplicas, incluidas búsquedas, autocompletado, consultas inversas, resoluciones y guardados geocodificados. Cada solicitud saliente reserva un crédito antes del envío. Se contabilizan también los errores que el proveedor podría haber cobrado. La resolución en frío solicita solo la característica `details` (un crédito). La cuota por cuenta de Radar es de 30 solicitudes por minuto y proceso y se comparte entre las rutas de lugares y las escrituras geocodificadas. No hay reintentos automáticos. Tras un 429 de Geoapify se pausa temporalmente el envío en el proceso que recibió el error.

La caché en memoria guarda hasta 1000 entradas durante 5 minutos y comparte solicitudes idénticas que ya están en curso. La clave del proveedor queda fuera de las claves de caché, respuestas y mensajes de error. Guardar o resolver una selección encontrada en el mismo proceso puede reutilizar el candidato de la caché. Los costos usan los valores publicados para Geocoding, Autocomplete y Reverse y para Place Details con una sola característica. [Precios y créditos](https://www.geoapify.com/pricing-details/) · [Caché de direcciones y sugerencias](https://www.geoapify.com/address-autocomplete/) · [Costo de Place Details](https://apidocs.geoapify.com/docs/place-details/)

Ejemplo de consumo en frío para 100 eventos con cuatro sugerencias, una búsqueda, un detalle y una consulta inversa por evento: hasta **700 créditos estimados**. Una ejecución de la evaluación de 22 búsquedas usa hasta **22 créditos**. El plan gratuito ofrece 3000 créditos diarios. La configuración de 2000 deja 1000 para otras APIs o aplicaciones que compartan la cuenta. Radar no cuenta llamadas que se ejecuten fuera del backend y se deben incluir al dimensionar el margen.

En desarrollo o pruebas, ejecutar `npm run build` y aplicar las migraciones al entorno correspondiente antes de habilitar el proveedor. Las migraciones de eventos mantienen sus columnas anulables y preservan los registros existentes. La migración adicional solo crea el contador de cuota. Se necesita acceso HTTPS al host de Geoapify. Si falta la clave o el contador no está disponible, las operaciones de Geoapify devuelven 503 y el guardado manual sigue funcionando.

## Validación de cobertura en Santa Fe Capital

**Validación en vivo pendiente.** La clave `GEOAPIFY_API_KEY` está disponible en Codex Cloud. El proxy devuelve HTTP 403 al intentar abrir el túnel HTTPS hacia `api.geoapify.com`, y Cloud rechazó agregar ese dominio porque la configuración publicada del entorno restringe ese acceso. El bloqueo ocurrió antes de llegar a Geoapify. Todavía no hay resultados del proveedor ni mediciones de precisión. La muestra de [22 ubicaciones de Santa Fe Capital](../scripts/evaluate-geoapify.mjs) cubre clubes, calles, espacios públicos y establecimientos habituales de eventos.

Con una clave propia del plan gratuito, levantar un backend de desarrollo con Geoapify habilitado y Georef deshabilitado. Usar `RADAR_PLACES_TOKEN` como variable de entorno del evaluador y ejecutar `node scripts/evaluate-geoapify.mjs DOCS/data/geoapify-santa-fe-referencias.json > geoapify-santa-fe.jsonl`. Configurar `RADAR_API_URL` si el backend no escucha en `http://localhost:4000`. El informe registra candidatos, ambigüedad, ausencia de respuesta y errores. Para comparar el pin con una entrada verificada, pasar como primer argumento un JSON indexado por el texto exacto de la consulta con campos `latitude`, `longitude` y `source` para cada referencia. El informe registra para cada candidato su distancia aproximada en metros a ese punto. Revisar manualmente la identidad y la entrada de cada lugar junto con esa distancia. El [archivo de referencia](data/geoapify-santa-fe-referencias.json) contiene cinco puntos cartográficos publicados y sus fuentes. Sirven para medir la distancia respecto al punto publicado del lugar. Para evaluar la precisión respecto a una entrada específica, agregar un punto verificado de esa entrada. Las consultas sin referencia quedan con `distanceMeters: null`.

Geoapify puede devolver centros de edificios, puntos sobre la calle o accesos aproximados. La cobertura de nombres, alturas y entradas depende de la cartografía disponible. Si el país usa otra división administrativa, Radar puede usar el distrito o condado reportado en `province`. Un candidato sin datos administrativos o zona horaria suficientes queda fuera de la lista. El selector presenta estos puntos como aproximados y permite ajustar el pin. Las pruebas con respuestas simuladas cubren normalización, búsqueda internacional, autocompletado, geocodificación inversa, consumo, errores y guardado del evento.

### Evaluación anterior de Georef

Se probaron 22 direcciones públicas de la provincia en [evaluate-georef.mjs](../scripts/evaluate-georef.mjs). Las consultas desde Cloud fallaron por DNS, timeout o bloqueo del proxy. Una consulta externa a Georef 2.1 devolvió HTTP 521. La cobertura de Georef sigue sin medición en vivo. [Documentación oficial de Georef](https://www.argentina.gob.ar/georef)
