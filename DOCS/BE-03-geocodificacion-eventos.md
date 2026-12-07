# BE-03 · Geocodificación de eventos

## Contrato para el selector

Las dos rutas de lugares requieren `Authorization: Bearer <token>`. Usar el backend de Radar como único punto de acceso a Georef.

### Buscar direcciones

`GET /api/places/search?address=Urquiza%20400&city=Rosario&province=Santa%20Fe`

Los tres parámetros son obligatorios. Enviar calle y altura en `address` (1–150 caracteres), localidad en `city` y provincia en `province` (1–100 caracteres cada uno). Codificar los valores como parámetros de URL. Se recortan los espacios en los extremos. Esperar a que el usuario termine de escribir o inicie la búsqueda, y descartar respuestas anteriores si cambió la consulta.

Ejemplo basado en una respuesta simulada:

```json
{
  "status": "confirmation_required",
  "results": [
    {
      "placeId": "georef:v1:82:82084160:8208416001280:400:VVJRVUlaQQ",
      "geocodingProvider": "georef",
      "location": "URQUIZA 400, Rosario, Santa Fe",
      "city": "Rosario",
      "province": "Santa Fe",
      "countryCode": "AR",
      "timezone": "America/Argentina/Buenos_Aires",
      "latitude": -32.932417,
      "longitude": -60.688217,
      "precision": "approximate"
    }
  ]
}
```

| Estado HTTP 200 | Comportamiento del selector |
| --- | --- |
| `confirmation_required` | Mostrar la dirección y el pin como aproximados. Pedir al usuario que confirme o ajuste el pin. |
| `ambiguous` | Mostrar las opciones con su ciudad y provincia. Dejar que el usuario elija y confirme, o ajuste el pin. |
| `manual_required` | Mostrar la dirección ingresada y permitir completar los datos y ubicar el pin manualmente. `results` es `[]`. |

Todas las coordenadas devueltas hoy llevan `precision: "approximate"`. Mantener disponible la opción manual desde cualquier resultado. El nombre del establecimiento se introduce en un campo separado, `venueName`.

### Resolver una selección

`GET /api/places/resolve?placeId=<id-codificado>` devuelve un objeto con la misma forma que un elemento de `results`. Sirve para verificar o refrescar una selección. Interpretar el identificador como una cadena opaca y conservarlo tal como se recibió. Incluye los códigos de Georef y la altura de la dirección. El backend verifica que la referencia siga devolviendo las mismas entidades y no guarda la lista de búsqueda en memoria. Un cambio en el catálogo puede requerir una nueva selección.

### Guardar el evento

En `POST /api/events` enviar los campos del evento junto con una de las variantes de ubicación. En `PUT /api/events/:eventId` se usa la misma variante completa cuando cambia la ubicación. Para editar solo el título, horario, visibilidad u otros campos, omitir la ubicación. `venueName` es opcional, admite hasta 150 caracteres y se puede editar o limpiar con `null` de forma independiente.

**Cuando el usuario confirma un resultado aproximado de Georef**, agregar:

```json
{
  "venueName": "Nombre del establecimiento",
  "locationSource": "geocoded",
  "locationConfirmed": true,
  "placeId": "georef:v1:82:82084160:8208416001280:400:VVJRVUlaQQ"
}
```

El backend vuelve a resolver la referencia y persiste la dirección normalizada, coordenadas y metadatos del proveedor. El payload geocodificado solo admite los campos de ubicación del ejemplo.

**Cuando el usuario ubica o ajusta el pin**, agregar:

```json
{
  "venueName": "Portal Rosario Shopping",
  "locationSource": "manual",
  "locationConfirmed": true,
  "location": "Nansen 255, Rosario, Santa Fe",
  "city": "Rosario",
  "province": "Santa Fe",
  "countryCode": "AR",
  "timezone": "America/Argentina/Buenos_Aires",
  "latitude": -32.9,
  "longitude": -60.7
}
```

Las coordenadas del ejemplo manual son ilustrativas. Enviar las coordenadas del pin que el usuario confirmó. Las coordenadas deben ser números en los intervalos de latitud `[-90, 90]` y longitud `[-180, 180]`. Se rechaza el par `0,0`. `countryCode` tiene el formato de dos letras mayúsculas y `timezone` debe ser una zona IANA reconocida. Para Santa Fe usar `America/Argentina/Buenos_Aires`. Completar `location` con la dirección que se va a mostrar. El backend limpia `placeId` y `geocodingProvider` al guardar una ubicación manual.

Las respuestas de eventos incluyen `venueName`, `city`, `province`, `countryCode`, `placeId`, `geocodingProvider`, `timezone` y `locationSource`, además de `location`, `latitude` y `longitude`. `locationSource: null` identifica una ubicación histórica o de un cliente anterior sin confirmación explícita. Los clientes anteriores pueden seguir enviando el conjunto completo `location`, `latitude`, `longitude`; una ubicación ya confirmada requiere una variante explícita para cambiarla. `locationConfirmed` se usa únicamente en la escritura.

### Errores y recuperación

| HTTP | Causa | Comportamiento |
| --- | --- | --- |
| 400 | Parámetros de búsqueda o referencia inválidos | Corregir la entrada. |
| 401 | Token ausente o inválido en rutas de lugares | Recuperar la sesión. |
| 404 | La referencia dejó de resolver, o el evento solicitado no es visible | Si se está resolviendo un lugar, buscar de nuevo o confirmar manualmente. |
| 422 | Datos de evento o de ubicación inválidos | Mantener el formulario para corregirlo. |
| 429 | Límite de Radar por cuenta o por proceso | Respetar `Retry-After` si está presente. Habilitar confirmación manual. |
| 502 / 503 / 504 | Georef respondió con un error, agotó su cuota, está desactivado o excedió el tiempo de espera | Mantener el formulario y habilitar confirmación manual. |

## Configuración y despliegue

| Variable | Predeterminado | Uso |
| --- | --- | --- |
| `GEOREF_ENABLED` | `false` | Habilitar con `true` después de validar la cobertura y acceder al endpoint desde el despliegue. |
| `GEOREF_TIMEOUT_MS` | `3000` | Tiempo total de consulta, incluida la lectura del cuerpo. Acepta enteros entre 1 y 10000. |
| `GEOREF_REQUESTS_PER_MINUTE` | `60` | Consultas salientes por proceso y por minuto, incluidas las escrituras geocodificadas. Acepta enteros entre 1 y 600. Ajustar teniendo en cuenta el número de réplicas y la cuota pública compartida de Georef. |

Radar limita además las rutas de lugares a 30 solicitudes por cuenta y por minuto en cada proceso. Georef se llama desde el servidor mediante su API pública 2.1. No se configuraron credenciales, servicios pagos ni caché de búsquedas. Se requiere salida HTTPS a `apis.datos.gob.ar`. La búsqueda, resolución y guardado geocodificado son las únicas operaciones que dependen de Georef. La edición de los demás datos del evento, el radar y la confirmación manual siguen operativos si Georef está desactivado o falla.

Ejecutar `npm run build` y luego `npm run migrations:run` antes de desplegar el código. La primera migración añade columnas anulables y una restricción para las nuevas variantes. La segunda valida esa restricción con un bloqueo de menor impacto que el cambio de esquema. Se preservan las direcciones, coordenadas y metadatos de origen desconocido que ya existen.

## Evaluación de Georef para Santa Fe

El 7 de diciembre de 2026 se lanzó una muestra de **22 direcciones públicas** de Rosario, Santa Fe, Rafaela y Reconquista. Incluye calles con altura, accesos a espacios públicos e instituciones y establecimientos. El listado reproducible está en [scripts/evaluate-georef.mjs](../scripts/evaluate-georef.mjs).

Desde Codex Cloud, la primera pasada de 22 consultas terminó con 11 fallos de DNS y 11 tiempos de espera. Se repitió la muestra completa contra 2.1 mediante el proxy y las 22 consultas fallaron al conectar. La comprobación directa del túnel HTTPS devolvió 403. Las consultas independientes a los endpoints públicos de las versiones 1.0 y 2.1 devolvieron HTTP 521 de Cloudflare. **Queda pendiente verificar la cobertura y precisión con datos del servicio en vivo.** Los resultados simulados siguen el esquema público de direcciones del repositorio oficial. Antes de habilitar, comprobar también que el endpoint 2.1 conserva los campos y filtros que usa el adaptador. La referencia enlazada desde el portal oficial no cargó su especificación OpenAPI.

Antes de habilitar Georef, ejecutar `node scripts/evaluate-georef.mjs > georef-santa-fe.jsonl` desde una red con acceso al servicio. Para cada dirección, registrar coincidencias con coordenadas, resultados ambiguos y casos sin coincidencia o sin coordenadas. Verificar localidad, calle y altura contra la dirección publicada. Comparar cada pin con la entrada del lugar en cartografía de referencia y registrar la distancia cuando se disponga de una referencia verificable. El script muestra los resultados originales y devuelve un código distinto de cero si alguna consulta falla.

La API oficial normaliza calles y alturas. Sus coordenadas son aproximadas y pueden faltar según la disponibilidad de la cartografía vial. Incluso con una calle y altura correctas, el pin puede quedar sobre el eje de la calle y lejos de la entrada real de un predio. Georef no ofrece búsqueda por nombre comercial. El adaptador inicial admite direcciones con altura numérica y un identificador de calle y localidad. Para esquinas, parques, accesos múltiples y establecimientos con una dirección postal insuficiente, el flujo manual permite seleccionar la entrada real.

[Documentación oficial de Georef](https://www.argentina.gob.ar/georef) · [Normalización de direcciones y precisión](https://datosgobar.github.io/georef-ar-api/addresses/) · [Recursos oficiales de Georef 2.1](https://www.argentina.gob.ar/georef/documentacion-y-recursos-georef-v21)
