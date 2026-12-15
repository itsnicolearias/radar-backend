# Radar Fase 1 · contrato de integración A/B

Base `/api`. Especificación en `/api/docs`. Las mutaciones y consultas privadas requieren Authorization Bearer. Un encabezado inválido devuelve 401 incluso en lecturas públicas.

* GET /events acepta eventType=event|plan, city, zone, category, day o from/to (YYYY-MM-DD inclusivos en la zona de la actividad, por defecto Argentina), availability=open|full (planes), page y limit. Con latitude/longitude/radius en metros se ordena por distancia e ID. Sin GPS, por próxima sesión e ID. GET /events/:eventId admite invitados. Por defecto la agenda paginada es pública. scope=organized y scope=joined devuelven secciones propias vigentes. all=true conserva el array legado, incluidos privados propios con sesión. Invitados reciben hasta 50 por página.
* POST /events y PUT /events/:eventId usan los campos actuales más eventType (inmutable), zone, imageUrl y whatsappGroupUrl (null para quitar). Elegí un lugar público, nunca un domicilio. En planes maxAttendees incluye a quien organiza. POST y DELETE /events/:eventId/join devuelven la ficha actualizada. POST /events/:eventId/cancel conserva historial. GET /events/:eventId/participants devuelve un array de {displayName,photoUrl}. GET /events/:eventId/whatsapp devuelve {url} solo tras acción explícita. POST /events/:eventId/report recibe {reason}. El interés sigue en /interest solo para eventos.
* Ejemplo parcial de GET /events?city=Santa%20Fe&eventType=plan con sesión
```json
{"count":1,"rows":[{"eventId":"10000000-0000-4000-8000-000000000001","eventType":"plan","title":"Mates en la Costanera","maxAttendees":2,"participantCount":1,"spotsLeft":1,"hasWhatsAppGroup":true,"availability":"open","myParticipation":"none","Organizer":{"displayName":"Sol"}}]}
```
* Sin sesión se omite myParticipation. Con sesión puede ser none, joined u organizer. availability solo indica cupo. Usar endDate y revalidar tras volver al foco, tras 409 y al recibir events:changed. Los errores incluyen success=false, message y code. Ejemplo `{"success":false,"code":"PLAN_FULL","message":"Plan is full"}`. 409 también incluye PLAN_CLOSED, CAPACITY_BELOW_CONFIRMED y ACTIVE_PLAN_LIMIT. 401 requiere sesión, 403 indica falta de permisos, 404 se usa para fichas ajenas privadas o retiradas, 422 para datos inválidos y 429 para límites de frecuencia.

## Contrato para Next y Expo

Para generar clientes y validar el contrato, descargá `GET /api/openapi.json`. Es la misma especificación que muestra Swagger UI en `/api/docs`. Los eventos de usuario siguen las tres variantes de lugar de BE-03. En planes, el enlace opcional acepta `https://chat.whatsapp.com/` seguido de 10 a 64 caracteres alfanuméricos, guion o guion bajo. Se rechazan parámetros, fragmentos y credenciales. El servidor valida el formato, sin consultar WhatsApp. Para retirar un plan con participantes usá cancelación. Un evento ordinario continúa usando DELETE. Para reportar una actividad hay un límite de cinco reportes por hora por cuenta. Los moderadores verificados de `RADAR_EVENT_ADMIN_USER_IDS` consultan `GET /events/reports` y marcan la revisión con `PATCH /events/reports/:reportId`.

El listado y la ficha usan `interestCount` e `isInterested` (este último con sesión). Para el detalle de interesados de un evento, sigue disponible `GET /events/:eventId/interest` autenticado. En el formato legado `all=true` los invitados reciben bloques de 50 con `page`. La agenda normal entrega el total filtrado en `count`. `nextSession` representa el inicio de la sesión en curso o siguiente que coincide con el intervalo. La fecha final del filtro incluye todo el día. La hora de cierre de una sesión queda fuera del intervalo. El campo `scheduleType=unknown` requiere mostrar “Horario a confirmar” y queda fuera del radar.

1. Usá `GET /users` o `GET /profile` después del login. `onboardingCompletedAt` es independiente de `radarInvitePending`. Guardá el apodo confirmado en `PATCH /profile` con `{"User":{"displayName":"Sol"},"Profile":{"language":"es","interests":["music"]}}`. El servidor conserva los intereses desconocidos. Al terminar, aun si se omite GPS, llamá `PATCH /users/onboarding/complete`. La operación es idempotente.
2. `isVisible` representa la preferencia efectiva con la política de verificación. Para aparecer y consultar personas se necesita además presencia vigente en la sesión. `PATCH /users/visibility` recibe `{"isVisible":true}`. Si `RADAR_ALLOW_UNVERIFIED_USERS=false`, una cuenta pendiente recibe 403 al publicar posición. La exploración de actividades permanece disponible. Cada login nuevo genera un identificador firmado de sesión. Los JWT antiguos comparten el identificador legacy de la cuenta hasta renovar el login.
3. Con permiso y en primer plano, elegí un solo transporte. `PATCH /users/location` recibe `{"latitude":-31.623,"longitude":-60.677}` y devuelve `data.renewAfterSeconds` y `data.ttlSeconds` (60 y 300 por defecto). El canal compatible `update-location` de Socket.IO admite el mismo objeto y confirmación booleana. Renovar incluso sin movimiento. Las pestañas de socket tienen registros independientes y la desconexión elimina solo el propio. La presencia HTTP persiste hasta revocación o vencimiento. `DELETE /users/location` revoca todos los canales del login actual. La invisibilidad purga todos los dispositivos. `POST /auth/logout` desconecta los sockets de esa sesión y retira su presencia. Borrá también el JWT en el dispositivo. El logout normal no mantiene una lista de tokens revocados.
4. `GET /radar/nearby` y `nearby:fetch` usan la posición solicitada para las actividades y la presencia confirmada para personas y señales. Enviar la misma posición. Sin presencia se reciben solo actividades. Las respuestas contienen `users`, `signals`, `events` y `total`. Se entrega el conjunto completo de la ventana de 24 h y el radio autorizado. Ordenar por `rank` ascendente. Agrupar por `senderId` con la persona antes de paginar. Las bandas `distanceBand={min,max}` son en metros con máximo exclusivo. `sector` usa N, NE, E, SE, S, SW, W, NW o null por debajo de 50 m. Solo los lugares de actividades conservan coordenadas y distancia exacta. Descartar resultados al vencer `expiresAt`, al perder permiso o al recibir `radar:changed`. Revalidar también `events:changed` y al recuperar foco. Ambas invalidaciones llegan sin carga útil. Eliminar dependencias de `lastLatitude`, `lastLongitude`, `distance` de terceros y `location-updated` antes de actualizar el servidor. Coordinar el mínimo de versión móvil, ya que estos datos se retiran por privacidad.
5. `POST /messages` y `send-message` aceptan `{receiverId,signalId,content}`. Solo puede recibir la respuesta quien publicó la señal vigente y está en el radio autorizado. Se admiten diez respuestas por minuto por remitente. Una solicitud pendiente no impide responder. Un registro de conexión con estado blocked impide citar. El producto actual no expone un flujo para crear bloqueos. El chat normal sigue sin requerir amistad. Usar `new-message` y su `Signal` para la cita. Se dejó de emitir el segundo aviso `signal:reply`.
6. `POST /auth/forgot-password` acepta `{email}`. Configurá `CLIENT_URL` con el origen HTTPS de Next. El correo localizado abre `/{es|en}/reset-password#token=…`. Extraer el fragmento y retirarlo del historial. Solo `POST /auth/reset-password` con `{token,newPassword}` consume el token. Mínimo seis caracteres. La solicitud más reciente reemplaza la anterior. El enlace dura 30 minutos. El error RESET_INVALID permite pedir otro. Se admiten cinco solicitudes por email y treinta operaciones por origen en 15 minutos por proceso. Al cambiar la contraseña se invalidan todos los JWT previos, se cierra la presencia y se desconectan las conexiones del servidor.

## Entorno de integración descartable

Usá Node 20 como en CI, PostgreSQL 17 con PostGIS habilitado y Mailpit, sin salida de correo real. Prepará una base exclusiva para el piloto y otra para Jest. Configurá las variables de `.env.example` en el entorno. Para `NODE_ENV=test` se usa `DATABASE_TEST_URL`. Definí `JWT_SECRET`, `ENCRYPTION_KEY`, `PORT`, `URL`, `CLIENT_URL`, `REDIS_URL` y las variables `EMAIL_*` del transporte local. Mantené desactivados ambos programadores. En una base nueva, ejecutar una vez los seeders que crean las suscripciones y la cuenta institucional.

```sh
npm ci
npm run build
npm run lint
npm test -- --silent
node scripts/simulate-import.cjs

# En otra base local vacía y con PostGIS, para el recorrido manual
export NODE_ENV=test DATABASE_TEST_URL="$PILOT_DB_URL"
npm run migrations:run
npm run seed
# Inyectar RADAR_FIXTURE_PASSWORD de 12+ caracteres desde el entorno de prueba
node dist/commands/phase1-fixtures.js
npm start
```

Las cuentas son `sol@example.test`, `luna@example.test` y `mar@example.test`. Para el invitado omití Authorization. El plan `10000000-0000-4000-8000-000000000001` tiene a Sol y una plaza libre. La invitación es sintética. La feria municipal y el taller recurrente terminan en 002 y 003, el privado en 051 y el cancelado en 052. Hay 50 fichas públicas. Para el escaneo de Sol, publicá la posición del paso 3 y usá radio 10000 antes del vencimiento de las presencias de prueba. Si vencen, renová Luna en (-31.622, -60.677) y Mar en (-31.621, -60.677). Se esperan 25 actividades próximas y dos personas. Luna tiene una señal activa y la de Mar venció. Para repetir desde cero usá una base nueva.

## Importación municipal

El workflow `.github/workflows/import-events.yml` se programa desde la rama predeterminada. `0 11 * * 1,4` corresponde a lunes y jueves a las 08:00 de Argentina. Para cambiar el horario, ajustar el cron UTC y la prueba de calendario. El control de concurrencia serializa las corridas y PostgreSQL conserva el bloqueo transaccional entre procesos. Reiniciar el servidor no altera el turno.

* Dejá `EVENT_IMPORT_SCHEDULE_ENABLED=false` en el servidor. Para usar el cron externo configurá también `EVENT_IMPORT_CRON_ENABLED=true` en el servidor para bloquear el intervalo. El disparador real se habilita por separado con la variable de **repositorio** `EVENT_IMPORT_CRON_ENABLED=true` una vez integrados los cambios en main. Dejarla vacía o en false para desactivar. No hay disparador de escritura HTTP.
* En el entorno protegido `santa-fe-import`, guardar `DATABASE_URL` y `GEOAPIFY_API_KEY` como secretos. Limitar la rama a main y el rol SQL a lectura de la cuenta institucional y operaciones necesarias sobre events, geocoding_usage y event_import_success. No usar credenciales de migración. El paso de simulación recibe valores vacíos para ambos secretos.
* Mantener la autorización de fuentes, orígenes exactos, límites y mapa de categorías de [BE-05](BE-05-importacion-santa-fe.md) y [las reglas de publicación](BE-05.2-05.4-reparacion-publicacion.md). Definir las variables `EVENT_IMPORT_*`, `GEOCODING_*` y `GEOREF_*` enumeradas en el workflow. Solo activar `EVENT_IMPORT_SOURCES_ENABLED=true` tras confirmar permisos de reutilización. `EVENT_IMPORT_AUTO_PUBLISH_SOURCES` vacío conserva borradores.
* Para recuperar un turno, correr manualmente con `dry_run=true`, revisar el resumen y, con fuentes autorizadas, repetir con false. No usar `--repair` de rutina. Una simulación sin base no calcula el último éxito ni compara con el histórico. Una corrida persistida guarda la última ejecución correcta por fuente. `partial=true` y salida 1 indican rechazos o errores de fuente o geocodificación. Verificar los contadores y los borradores antes de repetir. `already_running` indica que otra transacción tenía el bloqueo.

## Despliegue y reversión

Coordinar primero las versiones de los clientes y el enlace de recuperación. Tomar respaldo consistente, migrar con `npm run build` y `npm run migrations:run`, verificar la cuenta institucional, iniciar la API y comprobar lectura anónima, permisos, correo de prueba y conexiones. La versión anterior no debe seguir sirviendo tráfico con el esquema nuevo. Para revertir sin datos nuevos, detener escrituras, ejecutar `npx sequelize db:migrate:undo` dos veces en orden inverso y rotar la clave JWT para impedir revalidar sesiones antiguas. Con planes, zonas o reportes guardados, la reversión de agenda se bloquea para evitar pérdida. En ese caso conservar la copia, exportar los cambios y restaurar el respaldo coordinadamente.

La entrega del piloto presupone un único proceso de sockets. Para varias réplicas hace falta compartir las invalidaciones, desconexiones y límites de solicitudes. La base controla cupos, unicidad, vigencia, versión de sesión y consumo de tokens entre procesos. El envío de correo usa el transporte actual sin cola persistente. Ante un fallo de entrega se puede solicitar otro enlace.

## Borrador para revisión legal · ES

Radar permite descubrir y compartir actividades organizadas por la comunidad y por terceros. Salvo indicación expresa, la organización y supervisión corresponden a quien convoca. Consultá con el organizador los horarios, cupos, precios, condiciones de acceso y cancelaciones antes de asistir o pagar. Podés reportar información incorrecta o conductas riesgosas desde la ficha. Esta información no limita los derechos ni las responsabilidades previstos por la legislación aplicable.

La agenda municipal identifica la fuente y ofrece el enlace original disponible. En eventos y planes de la comunidad se muestra el apodo público. Los planes cuentan a quien organiza. Solo quienes se sumaron pueden ver apodos y fotos de participantes y consultar el enlace del grupo vigente. Al abrir WhatsApp salís de Radar y tu número puede quedar visible. Salir de un plan o cancelarlo interrumpe el acceso futuro al enlace en Radar. No te expulsa del grupo ni revoca copias anteriores.

Podés explorar actividades sin cuenta y por ciudad sin GPS. Para descubrir personas y señales se necesita una sesión visible con permiso y una posición vigente. El servidor calcula proximidad y muestra a terceros bandas de distancia y sectores aproximados. La presencia vence a los cinco minutos de la última renovación por defecto. El servidor activo limpia las filas vencidas periódicamente. El modo invisible retira tu presencia de todos los dispositivos. Las ubicaciones históricas previas a la migración no se usan para búsquedas. Otras cuentas pueden escribirte sin amistad. La cita de una señal queda en el chat. La cancelación conserva el historial de confirmaciones y los reportes quedan para revisión interna. No hay un plazo automático de eliminación para esos historiales en esta versión.

## Draft for legal review · EN

Radar lets you discover and share activities organized by the community and third parties. Unless expressly stated, the host organizes and supervises the activity. Confirm times, capacity, prices, admission and cancellations with the host before attending or paying. You can report incorrect information or unsafe conduct from the activity page. This information does not limit rights or obligations under applicable law.

Municipal listings identify the source and link to the original when available. Community events and plans show the host’s public nickname. The host counts toward capacity. Only confirmed members can view member nicknames and photos and request the current group link. Opening WhatsApp takes you outside Radar and may reveal your phone number. Leaving or cancelling ends future access to the link in Radar. It does not remove you from the group or revoke previously copied invitations.

You can browse activities without an account and choose a city without GPS. Discovering people and signals requires a visible session with permission and a current position. The server computes proximity and shares approximate distance bands and directions with others. Presence expires five minutes after the last renewal by default. The running server periodically deletes expired records. Invisible mode removes presence across devices. Searches ignore pre-migration location history. Other accounts can message you without a friend connection. Quoted signals remain in chat. Cancellation preserves participation history and reports remain for internal review. This release does not automatically delete those histories.

## Evidencia del Agente A · 14 de diciembre de 2026

| Caso | Comprobación local |
| --- | --- |
| Agenda y privacidad | HTTP con PostGIS. Invitado, token inválido, ficha fuera de página, 50 publicaciones, privado y cancelado, filtros por día y zona, recurrencias y radio. |
| Alta, baja y cancelación | Dos altas por el último lugar, creación concurrente gratuita, edición simultánea del cupo, cancelación durante el alta, reintento, aviso, permisos de miembros, retiro de enlace y reportes. |
| Cuenta | Registro, apodo, omisión de ubicación, alta y baja, apertura autorizada, recuperación, verificación y nuevo login en HTTP local con Mailpit. Pruebas ES/EN con transporte simulado, token sustituido, vencido, doble consumo y desconexión de JWT y socket. |
| Presencia y señales | Dos clientes Socket.IO locales, vencimiento, revocación, cierre de sesión, verificación obligatoria y opcional, movimiento, respuesta privada con solicitud pendiente y sin amistad, cita y notificación única. |
| Radar | 27 posiciones ordenadas. Separación lógica 10/10/7 sin repetir, señal sobre su autor y sectores cardinales. Falta comprobar composición visual y dispositivos con B. |
| Importación | Simulación sin red con dos procesos para los turnos de lunes y jueves. Lotes de prueba en PostgreSQL, bloqueo concurrente, deduplicación, edición manual, fuente caída, revisión y publicación autorizada. El cron productivo permanece apagado. |
| Migraciones | Base local vacía con PostGIS, reversión de las dos migraciones nuevas, inserción de usuario, evento e interés anteriores y reaplicación con ID y relación conservados. |
| Regresión | Node 24 local, npm ci, compilación, 130 pruebas en 15 suites, validador OpenAPI y lint sin errores. Persisten 11 advertencias de tipado y enumeraciones. |

La entrega integrada sigue abierta. Faltan los PR compatibles de B, pruebas contra la misma API desde Next, Expo y la landing, metadatos, permisos nativos, enlaces compartidos, capturas y comprobaciones móviles en navegadores y dispositivos. La simulación local no acredita una ejecución de GitHub Actions programada.
