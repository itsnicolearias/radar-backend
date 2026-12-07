# RADAR BE-01 · Contrato y migraciones de eventos

## Hallazgos de la auditoría

En `main` (`98e3e27`), el tipo de entrada omitía `category`, aunque el esquema y PostgreSQL ya tenían el campo. El alta admitía eventos sin lugar, coordenadas o fin, y el servicio convertía `isPublic: false` a `true`. Las fechas se escribían sin validar su relación. El listado público, el detalle, las consultas de interés y el radar podían exponer eventos privados. Las asociaciones seleccionaban registros completos de usuario. Las excepciones se convertían en errores 400, el parámetro `all=false` se interpretaba como verdadero y las pruebas de eventos estaban desactivadas. El alta de la API ya estaba disponible para cualquier usuario autenticado, mientras que el seeder devolvía `canCreateEvents: false` para Free.

## Contrato para radar-frontend

- `POST /api/events` requiere un token y los campos `title`, `location`, `latitude`, `longitude`, `startDate` y `endDate`. Las coordenadas deben ser números JSON, latitud en [-90, 90] y longitud en [-180, 180]. `0,0` se acepta cuando el cliente lo envía de forma explícita. El lugar se recorta y debe tener entre 1 y 150 caracteres. `category` sigue siendo una cadena opcional de hasta 255 caracteres.
- Enviar fechas ISO 8601 con zona horaria. El fin debe ser posterior al inicio y estar en el futuro al crear. Se admiten eventos en curso y de varios días. `isPublic` acepta un booleano JSON y su valor predeterminado es `true`.
- El cliente puede ofrecer el formulario de creación a Free y Radar Plus (Premium). Los dos planes publican `features.canCreateEvents: true` después de aplicar la migración o el seeder actualizado. El alta conserva la autenticación existente y funciona aunque el usuario carezca de una fila de suscripción.
- `PUT /api/events/:eventId` sigue aceptando actualizaciones parciales. Al enviar una fecha, el backend la combina con la fecha guardada. Un evento histórico sin fecha de fin requiere un fin válido para cambiar el inicio. Los eventos históricos pueden corregirse usando fechas pasadas coherentes. Los campos ausentes se conservan.
- `GET /api/events` sin token devuelve eventos públicos. Con un token válido incluye también los privados del usuario. `all=true` devuelve un array y `all=false` (o su omisión) devuelve `{ count, rows }`. El radar existente aplica la misma visibilidad para usuarios autenticados y omite ubicaciones con coordenadas ausentes o fuera de rango.
- El detalle y las operaciones de interés requieren token. Un evento privado es visible únicamente para su organizador, incluso si otro usuario registró interés cuando era público. Esa relación queda registrada y vuelve a estar disponible si el evento vuelve a ser público.
- `Organizer` e `InterestedUsers` contienen `{ userId, displayName }`, con `displayName` potencialmente nulo. `GET /api/events/:eventId/interest` conserva su respuesta real, un objeto de evento con `InterestedUsers`. Las respuestas de lectura conservan coordenadas y precio como decimales de PostgreSQL (cadenas cuando están presentes). En registros históricos, manejar `null` en `location`, `latitude`, `longitude`, `endDate` y `category`.

| Estado | Comportamiento |
| --- | --- |
| 201 / 200 / 204 | Alta, lectura o actualización, y baja u operación de interés, respectivamente. |
| 400 | UUID inválido o parámetros de listado inválidos. |
| 401 | Token ausente en una ruta protegida o token inválido enviado al listado. |
| 403 | Intento de editar o borrar un evento público de otro organizador. |
| 404 | Evento inexistente, evento privado ajeno o interés inexistente al quitarlo. |
| 409 | Intento de registrar dos veces el mismo interés. |
| 422 | Cuerpo inválido, fechas incoherentes o alta de un evento finalizado. |

### Ejemplos

Enviar `Authorization: Bearer <token>` y `Content-Type: application/json` en estos ejemplos. Las fechas de alta deben ser futuras al ejecutarlos.

**Alta válida** mediante `POST /api/events` (201).

```json
{
  "title": "Festival de verano",
  "location": "Parque Centenario, Buenos Aires",
  "latitude": -34.6064,
  "longitude": -58.4353,
  "startDate": "2099-01-12T18:00:00-03:00",
  "endDate": "2099-01-14T22:00:00-03:00",
  "isPublic": false,
  "category": "music"
}
```

**Actualización válida** mediante `PUT /api/events/<eventId>` (200 para el organizador).

```json
{"endDate":"2099-01-15T22:00:00-03:00"}
```

**Alta inválida** mediante `POST /api/events` (422 por lugar ausente y latitud fuera de rango).

```json
{
  "title": "Festival de verano",
  "latitude": 91,
  "longitude": -58.4353,
  "startDate": "2099-01-12T18:00:00-03:00",
  "endDate": "2099-01-14T22:00:00-03:00"
}
```

**Actualización inválida** mediante `PUT /api/events/<eventId>` después del alta válida (422 porque se compara con el inicio guardado).

```json
{"endDate":"2099-01-11T22:00:00-03:00"}
```

## Migraciones y despliegue

- `20261207120000-enable-event-creation-for-plans` ajusta la clave `canCreateEvents` en los planes Free y Radar Plus existentes y conserva los demás beneficios, IDs y suscripciones. Volver a ejecutar el ajuste no cambia filas ya corregidas. El `down` mantiene el permiso para respetar posibles ediciones posteriores. Una reversión de ese permiso requiere una decisión de producto.
- `20261207121000-guard-event-writes` protege nuevas filas y valida los campos históricos de lugar, coordenadas y fechas cuando cambian. Las filas previas permanecen intactas y pueden recibir otras ediciones. La fecha de fin futura se valida al crear mediante la API. El `down` retira el trigger y su función.
- En un despliegue por etapas, desplegar primero la API nueva y retirar las instancias que ejecutan el alta anterior antes de instalar el trigger. Así los clientes desactualizados reciben una respuesta 422 de la API. Coordinar con el frontend la disponibilidad de las coordenadas y de la fecha de fin antes de habilitar el formulario.
- La migración de planes actúa sobre objetos JSON y los nombres `Free` y `Radar Plus` del repositorio. Verificar en staging si hubo planes renombrados o datos de otro tipo. Resolver esos casos con el catálogo del entorno.

### Comandos de verificación en PowerShell

Usar una base desechable. La suite completa contiene pruebas preexistentes que ejecutan `sync({ force: true })`. Instalar PostGIS en esa base para cubrir la consulta cercana. `DATABASE_TEST_URL` y `JWT_SECRET` deben apuntar a credenciales de prueba.

```powershell
$env:NODE_ENV = 'test'
$env:DATABASE_TEST_URL = 'postgres://radar_test:password@localhost:5432/radar_be01_sandbox'
$env:JWT_SECRET = 'only-for-local-tests'
psql "$env:DATABASE_TEST_URL" -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS postgis"
npm ci
npm run build
npm run migrations:run -- --env test
npx sequelize db:migrate:status --env test
npm test -- src/tests/event.test.ts
```

Para las verificaciones generales, usar otra base desechable con PostGIS y asignarla a `DATABASE_TEST_URL`.

```powershell
npx tsc --noEmit
npm run lint
npm test
```

### Inventario histórico en staging

La presencia de filas incompatibles depende de cada entorno. Ejecutar esta consulta de lectura antes de planear restricciones definitivas.

```sql
SELECT event_id, location, latitude, longitude, start_date, end_date
FROM events
WHERE location IS NULL OR location !~ '[^[:space:]]'
   OR latitude IS NULL OR latitude NOT BETWEEN -90 AND 90
   OR longitude IS NULL OR longitude NOT BETWEEN -180 AND 180
   OR end_date IS NULL OR NOT isfinite(end_date)
   OR NOT isfinite(start_date) OR end_date <= start_date;
```

Si devuelve filas, corregirlas únicamente a partir de información verificable del organizador o de la fuente original. Una migración posterior puede imponer restricciones definitivas cuando el inventario sea cero. Como la versión anterior convertía `isPublic: false` a `true` en el alta, coordinar con los organizadores cualquier cambio de visibilidad retrospectivo que pueda justificarse con datos disponibles.

## Resultado de la verificación

- `tsc --noEmit` y `npm run build` completaron correctamente.
- `npm run lint` completó con 0 errores y 12 advertencias preexistentes.
- La suite de eventos pasó sus 18 casos contra PostgreSQL 14 con PostGIS. Cubre altas, privacidad, intereses, actualizaciones parciales concurrentes y compatibilidad histórica.
- El comando de migración aplicó las 20 migraciones del repositorio en una base temporal. Se verificó también la reversión y reaplicación del trigger.
- La suite general queda bloqueada por los cuatro casos preexistentes de `src/tests/softDelete.test.ts`. Se reprodujeron en un export limpio de `main` (`98e3e27`) con otra base temporal. El registro de la prueba falla al no encontrar el plan Free tras `sync({ force: true })`. El teardown también intenta usar la conexión después de cerrarla.
