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

### Cuenta y descubrimiento para Next y Expo

1. El alta y el ingreso por correo o Google entregan `data.user`. Al recargar usá `GET /profile` (`data.User`) o `GET /users` (`data`). Los tres incluyen `username`, `displayName`, `onboardingCompletedAt`, `isVisible` e `invisibleMode`. Mostrá solo el apodo o el identificador público. Si la persona confirma su `username`, enviá ese valor como `User.displayName` mediante `PATCH /profile`. El apodo debe tener de 1 a 50 caracteres después de recortar espacios. Se pueden enviar a la vez `Profile.language` y `Profile.interests`. Se conservan los intereses desconocidos.
2. En la bienvenida, guardar el apodo y completar el recorrido dejan intacta la visibilidad. Para «Ahora no», completá únicamente `PATCH /users/onboarding/complete` tras confirmar el apodo. Es idempotente e independiente de `radarInvitePending`. Para activar, explicá que la posición puede seguir usándose tras salir, solicitá el permiso del dispositivo y enviá una medición válida a `PATCH /users/location` con `{"latitude":-31.623,"longitude":-60.677,"activateRadar":true}`. La posición y la activación se confirman juntas. Recargá el perfil tras la acción.
3. Las mediciones posteriores omiten `activateRadar`. La respuesta HTTP incluye `data.userId`, `data.isVisible` y `data.invisibleMode`. Socket.IO acepta el mismo objeto en `update-location` y confirma con un booleano. Un JWT inválido devuelve 401, una cuenta invisible o sin autorización devuelve 403 y una medición o apodo inválidos devuelven 422. Si `RADAR_ALLOW_UNVERIFIED_USERS=false`, se exige verificación para participar. El servidor valida cuenta, sesión y rangos. El cliente obtiene el permiso y la medición del dispositivo.
4. La acción de Perfil `PATCH /users/visibility` con `{"isVisible":false}` oculta a la persona y sus señales en todos los dispositivos. Con `true` vuelve a permitir el uso de la última ubicación válida, que puede ser antigua. Una medición, incluso con `activateRadar:true`, no desactiva el modo invisible. `DELETE /users/location` responde 204 por compatibilidad sin alterar ubicación ni preferencias. `POST /auth/logout` desconecta los sockets de ese inicio de sesión. Descartá el JWT en el cliente. El logout normal no mantiene una lista de tokens revocados.
5. `GET /radar/nearby` y `nearby:fetch` usan la posición solicitada para actividades y la última medición guardada del observador para personas y señales. Sin una cuenta visible y una posición válida se reciben solo actividades. Ordená `users` y `events` por `rank` ascendente y agrupá `signals` por `senderId` antes de paginar. `total` cuenta personas y actividades. `distanceBand={min,max}` está en metros con máximo exclusivo. `sector` es N, NE, E, SE, S, SW, W, NW o null por debajo de 50 m. Las actividades conservan ubicación pública y distancia exacta. Solo las señales vencen a las 24 horas de su creación. Usá su `expiresAt` para retirar la señal y conservá a la persona. Revalidá al recuperar el foco y al recibir `radar:changed` o `events:changed`, ambos sin datos adjuntos.
6. `POST /messages` y `send-message` aceptan `{receiverId,signalId,content}`. Solo puede recibir la respuesta quien publicó la señal vigente y está en el radio autorizado. Se admiten diez respuestas por minuto por remitente. Una solicitud pendiente no impide responder. Un registro de conexión con estado blocked impide citar. El producto actual no expone un flujo para crear bloqueos. El chat normal sigue sin requerir amistad. Usar `new-message` y su `Signal` para la cita. Se dejó de emitir el segundo aviso `signal:reply`.
7. `POST /auth/forgot-password` acepta `{email}`. Configurá `CLIENT_URL` con el origen HTTPS de Next. El correo localizado abre `/{es|en}/reset-password#token=…`. Extraer el fragmento y retirarlo del historial. Solo `POST /auth/reset-password` con `{token,newPassword}` consume el token. Mínimo seis caracteres. La solicitud más reciente reemplaza la anterior. El enlace dura 30 minutos. El error RESET_INVALID permite pedir otro. Se admiten cinco solicitudes por email y treinta operaciones por origen en 15 minutos por proceso. Al cambiar la contraseña se invalidan todos los JWT previos y se desconectan los sockets de esa cuenta. La ubicación y la visibilidad permanecen intactas.

## Permisos de suscripción

Usá `checkPlanLimits` de `src/middlewares/plan.middleware.ts` después de `authenticate`. Las reglas de `src/services/subscription-access.service.ts` consultan `SubscriptionPlan.features` de la suscripción activa vigente. Ante coincidencias se elige la de inicio más reciente y se desempata por ID. El middleware rechaza el acceso con 403 antes del controlador. Los servicios vuelven a comprobar los permisos dentro de la transacción y controlan los cupos bajo bloqueo.

| Regla | Configuración y uso |
| --- | --- |
| `signal` | `POST /signals/send` requiere suscripción vigente. `signalLimit` es un entero positivo por ventana móvil de 24 horas. Al agotar el cupo se devuelve 429. Free permite 1 y Radar Plus usa `null` para envíos ilimitados. Si falta la clave se aplica 1. Cero y valores inválidos deshabilitan el envío. |
| `createEvent` | `POST /events` para eventos ordinarios se bloquea con `canCreateEvents: false`. Se mantiene el acceso histórico de cuentas sin suscripción. El límite de un plan de encuentro activo por cuenta gratuita se verifica por separado. |
| `advancedFilters` | Disponible para futuras rutas que exijan `advancedFilters: true`. Los filtros actuales siguen disponibles. |
| `extendedRadius` | Disponible para futuras rutas que exijan `filterRangeKm` mayor que 10. Las consultas actuales siguen validando el radio solicitado contra el máximo autorizado. |

Para agregar otro permiso, definí su validación en `planPermissions`, cubrí la configuración ausente y usá `checkPlanLimits` con la nueva clave en la ruta. Si existe un cupo, validá el consumo junto con la escritura en el servicio.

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

Las cuentas son `sol@example.test`, `luna@example.test` y `mar@example.test`. Para el invitado omití Authorization. El plan `10000000-0000-4000-8000-000000000001` tiene a Sol y una plaza libre. La invitación es sintética. La feria municipal y el taller recurrente terminan en 002 y 003, el privado en 051 y el cancelado en 052. Hay 50 fichas públicas. Los datos sintéticos incluyen posiciones persistentes de Sol (-31.623, -60.677), Luna (-31.622, -60.677) y Mar (-31.621, -60.677). Al escanear desde Sol con radio 10000 inmediatamente después de cargar los datos se esperan 25 actividades próximas y dos personas. Luna tiene una señal activa y la de Mar venció. Para repetir desde cero usá una base nueva.

## Importación municipal

El workflow `.github/workflows/import-events.yml` se programa desde la rama predeterminada. `0 11 * * 1,4` corresponde a lunes y jueves a las 08:00 de Argentina. Para cambiar el horario, ajustar el cron UTC y la prueba de calendario. El control de concurrencia serializa las corridas y PostgreSQL conserva el bloqueo transaccional entre procesos. Reiniciar el servidor no altera el turno.

* Dejá `EVENT_IMPORT_SCHEDULE_ENABLED=false` en el servidor. Para usar el cron externo configurá también `EVENT_IMPORT_CRON_ENABLED=true` en el servidor para bloquear el intervalo. El disparador real se habilita por separado con la variable de **repositorio** `EVENT_IMPORT_CRON_ENABLED=true` una vez integrados los cambios en main. Dejarla vacía o en false para desactivar. No hay disparador de escritura HTTP.
* En el entorno protegido `santa-fe-import`, guardar `DATABASE_URL` y `GEOAPIFY_API_KEY` como secretos. Limitar la rama a main y el rol SQL a lectura de la cuenta institucional y operaciones necesarias sobre events, geocoding_usage y event_import_success. No usar credenciales de migración. El paso de simulación recibe valores vacíos para ambos secretos.
* Mantener la autorización de fuentes, orígenes exactos, límites y mapa de categorías de [BE-05](BE-05-importacion-santa-fe.md) y [las reglas de publicación](BE-05.2-05.4-reparacion-publicacion.md). Definir las variables `EVENT_IMPORT_*`, `GEOCODING_*` y `GEOREF_*` enumeradas en el workflow. Solo activar `EVENT_IMPORT_SOURCES_ENABLED=true` tras confirmar permisos de reutilización. `EVENT_IMPORT_AUTO_PUBLISH_SOURCES` vacío conserva borradores.
* Para recuperar un turno, correr manualmente con `dry_run=true`, revisar el resumen y, con fuentes autorizadas, repetir con false. No usar `--repair` de rutina. Una simulación sin base no calcula el último éxito ni compara con el histórico. Una corrida persistida guarda la última ejecución correcta por fuente. `partial=true` y salida 1 indican rechazos o errores de fuente o geocodificación. Verificar los contadores y los borradores antes de repetir. `already_running` indica que otra transacción tenía el bloqueo.

## Despliegue y reversión

Coordiná la publicación con [frontend #66](https://github.com/itsnicolearias/radar-frontend/pull/66). Antes de habilitar la versión, retiren los temporizadores de renovación, el vencimiento de personas y las expectativas de `ttlSeconds` o `renewAfterSeconds`. Actualicen la bienvenida, los textos de privacidad y los clientes móviles instalados. Una cuenta visible con ubicación histórica válida puede reaparecer de inmediato. Hay que informar que salir o revocar el permiso del dispositivo detiene futuras mediciones pero conserva la última posición. La acción para dejar de aparecer es el modo invisible.

- Hacé un respaldo consistente y revisá las migraciones pendientes. Mantené las de agenda y cuenta de Fase 1, portadas y Google. La migración posterior `20261218120000-persistent-radar` retira únicamente la tabla temporal `radar_presence`. No copia sus filas a las cuentas ni cambia coordenadas, apodos, verificación, visibilidad, bienvenida, versión de sesión ni recuperación.
- Retirá las instancias que todavía consultan esa tabla antes de migrar. Ejecutá `npm run build` y `npm run migrations:run`, iniciá la API compatible y comprobá agenda, permisos, visibilidad, recuperación y sockets. Retirá las variables `RADAR_PRESENCE_RENEW_SECONDS` y `RADAR_PRESENCE_TTL_SECONDS`.
- Para volver a la presencia temporal detené las escrituras y revertí únicamente `20261218120000-persistent-radar` con `npx sequelize db:migrate:undo --name 20261218120000-persistent-radar.js` antes de iniciar la versión anterior compatible con Google. Se recrea la tabla vacía y los clientes deben volver a enviar su ubicación. Conservá el historial de Google y de planes. [Restricciones para revertir Google](google-auth.md#reversión-segura).

La entrega del piloto presupone un único proceso de sockets. Para varias réplicas hace falta compartir las invalidaciones, desconexiones y límites de solicitudes. La base controla cupos, unicidad, vigencia, versión de sesión y consumo de tokens entre procesos. El envío de correo usa el transporte actual sin cola persistente. Ante un fallo de entrega se puede solicitar otro enlace.

## Borrador para revisión legal · ES

Radar permite descubrir y compartir actividades organizadas por la comunidad y por terceros. Salvo indicación expresa, la organización y supervisión corresponden a quien convoca. Consultá con el organizador los horarios, cupos, precios, condiciones de acceso y cancelaciones antes de asistir o pagar. Podés reportar información incorrecta o conductas riesgosas desde la ficha. Esta información no limita los derechos ni las responsabilidades previstos por la legislación aplicable.

La agenda municipal identifica la fuente y ofrece el enlace original disponible. En eventos y planes de la comunidad se muestra el apodo público. Los planes cuentan a quien organiza. Solo quienes se sumaron pueden ver apodos y fotos de participantes y consultar el enlace del grupo vigente. Al abrir WhatsApp salís de Radar y tu número puede quedar visible. Salir de un plan o cancelarlo interrumpe el acceso futuro al enlace en Radar. No te expulsa del grupo ni revoca copias anteriores.

Podés explorar actividades sin cuenta y por ciudad sin GPS. Si activás el radar, otras personas cercanas pueden encontrarte por tu última ubicación guardada, incluso semanas después de cerrar sesión. Esa posición puede estar desactualizada. Solo compartimos bandas de distancia y dirección aproximada. El modo invisible te oculta a vos y a tus señales en todos tus dispositivos. Al volver a activar la visibilidad se puede usar tu última posición. Las señales duran 24 horas. Otras cuentas pueden escribirte sin amistad. La cita de una señal queda en el chat. La cancelación conserva el historial de confirmaciones y los reportes quedan para revisión interna. No hay un plazo automático de eliminación para esos historiales en esta versión.

## Draft for legal review · EN

Radar lets you discover and share activities organized by the community and third parties. Unless expressly stated, the host organizes and supervises the activity. Confirm times, capacity, prices, admission and cancellations with the host before attending or paying. You can report incorrect information or unsafe conduct from the activity page. This information does not limit rights or obligations under applicable law.

Municipal listings identify the source and link to the original when available. Community events and plans show the host’s public nickname. The host counts toward capacity. Only confirmed members can view member nicknames and photos and request the current group link. Opening WhatsApp takes you outside Radar and may reveal your phone number. Leaving or cancelling ends future access to the link in Radar. It does not remove you from the group or revoke previously copied invitations.

You can browse activities without an account and choose a city without GPS. If you turn on Radar, nearby people can find you based on your last saved location, even weeks after you sign out. This position may be out of date. We share only approximate distance bands and directions. Invisible mode hides you and your signals across all devices. Turning visibility back on can reuse your last saved position. Signals last 24 hours. Other accounts can message you without a friend connection. Quoted signals remain in chat. Cancellation preserves participation history and reports remain for internal review. This release does not automatically delete those histories.

## Evidencia del Agente A

| Caso | Comprobación local |
| --- | --- |
| Agenda y privacidad | HTTP con PostGIS. Invitado, token inválido, ficha fuera de página, 50 publicaciones, privado y cancelado, filtros por día y zona, recurrencias y radio. |
| Alta, baja y cancelación | Dos altas por el último lugar, creación concurrente gratuita, edición simultánea del cupo, cancelación durante el alta, reintento, aviso, permisos de miembros, retiro de enlace y reportes. |
| Cuenta | Registro, apodo, omisión de ubicación, alta y baja, apertura autorizada, recuperación, verificación y nuevo login en HTTP local con Mailpit. Pruebas ES/EN con transporte simulado, token sustituido, vencido, doble consumo y desconexión de JWT y socket. |
| Presencia y señales | HTTP y Socket.IO tras 6 minutos, 24 horas y 30 días simulados, cierre de pestaña, logout y reinicio del proceso. Dos dispositivos, modo invisible, medición tardía, vencimiento de señal, bloqueo, movimiento, verificación y cupo concurrente. |
| Radar | 27 posiciones ordenadas. Separación lógica 10/10/7 sin repetir, señal sobre su autor y sectores cardinales. Falta comprobar composición visual y dispositivos con B. |
| Importación | Simulación sin red con dos procesos para los turnos de lunes y jueves. Lotes de prueba en PostgreSQL, bloqueo concurrente, deduplicación, edición manual, fuente caída, revisión y publicación autorizada. El cron productivo permanece apagado. |
| Migraciones | Base local vacía con PostGIS y carga de datos sintéticos. Reversión y reaplicación de la migración de descubrimiento con cuentas visibles e invisibles y una medición temporal diferente. |
| Regresión | Node 24 local, npm ci, compilación, 168 pruebas en 17 suites, validador OpenAPI y lint sin errores. Persisten 11 advertencias de tipado y enumeraciones. |

Queda pendiente validar el contrato actualizado con Next, Expo y la landing, incluidos permisos nativos y dispositivos físicos. La simulación local no acredita una ejecución programada de GitHub Actions.
