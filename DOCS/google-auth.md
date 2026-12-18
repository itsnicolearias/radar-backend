# Autenticación con Google Identity Services

## Auditoría previa sobre dev (7cb3213)

- En `auth.routes.ts`, `auth.controller.ts`, `auth.schema.ts` y `auth.service.ts` el alta y el login usan correo exacto. El alta crea usuario, perfil y plan Free en una transacción. Genera el JWT de Radar y envía la verificación después del commit. El login exige bcrypt y actualiza `lastSeenAt`. Conviene compartir la creación y la lista explícita de campos de sesión, normalizar las búsquedas de correo (incluido el reenvío) y tratar las colisiones concurrentes en PostgreSQL.
- El middleware de validación descarta el resultado transformado por Zod. Las nuevas rutas necesitan consumir el resultado validado, limitar intentos y distinguir los pasos pendientes sin emitir JWT. `auth.middleware.ts` comprueba el JWT y la cuenta personal, pero la vinculación también debe exigir contraseña, correo de Radar verificado, coincidencia de correo e identidad de Google libre. El correo por sí solo nunca autoriza el acceso a una cuenta existente.
- `user.model.ts` y `user.interface.ts` ya admiten un hash nulo. Los nombres son obligatorios (100 caracteres por campo). Hay que pedir los datos faltantes. Las consultas de usuarios, perfiles, radar, conexiones, mensajes y notificaciones usan exclusiones o listas explícitas. El identificador del proveedor debe quedar fuera de las proyecciones públicas, de los scopes normales y del JWT.
- La migración inicial define unicidad sensible a mayúsculas. La de tipos de cuenta (20261208121000) quita NOT NULL al hash, pero `users_account_type_check` exige contraseña para personas, reserva el propietario de eventos y restringe las instituciones. Hace falta otra migración transaccional con unicidad de correo normalizado y de identificador, que preserve las reservas, impida Google para instituciones y se detenga ante duplicados históricos. El trigger de 20261210120000 asigna el username, por lo que el alta debe omitirlo.
- `radar-presence.service.ts` aplica `RADAR_ALLOW_UNVERIFIED_USERS` a la participación. La sesión tradicional existe antes de verificar. Se debe mantener esa política, el idioma del perfil, la invitación pendiente y la visibilidad inicial desactivada. Solo un correo verificado de Gmail o Workspace permite omitir el correo de Radar.
- `auth.test.ts` está deshabilitado y su preparación usa sincronización destructiva. Las pruebas nuevas deben usar esquemas aislados con datos anteriores a la migración y cubrir firma, concurrencia, privacidad y reversión.

## Contrato para el frontend

Enviar la propiedad `credential` del callback de Google Identity Services como `idToken` por HTTPS en el cuerpo JSON de `POST /api/auth/google`. El backend contrasta la firma con certificados de Google, exige `iss` de Google, `aud` igual al cliente web configurado, vigencia, `sub`, correo válido y `email_verified=true`. El identificador estable es `sub`. Si Google cambia el correo asociado, el login por ese identificador conserva el correo y los datos de Radar.

```json
{
  "idToken": "<credential>",
  "acceptedTerms": true,
  "language": "es"
}
```

La respuesta incluye `{ "success": true, "data": { "token": "<JWT de Radar>", "user": {}, "isNewUser": true } }`. El alta devuelve 201. El usuario existente recibe 200 e `isNewUser=false`. Solo enviar `acceptedTerms: true` después del consentimiento explícito en la interfaz. El idioma inicial admite `es` (predeterminado) y `en`.

| HTTP | Código en el cuerpo de error | Acción |
| --- | --- | --- |
| 422 | `TERMS_REQUIRED` | Mostrar los términos y volver a enviar la solicitud tras la aceptación. |
| 422 | `REGISTRATION_INCOMPLETE` | Pedir `firstName` y/o `lastName` y repetir el alta. Se priorizan los datos válidos de Google. |
| 409 | `GOOGLE_LINK_REQUIRED` | Iniciar sesión con contraseña y solicitar la vinculación explícita. |
| 403 | `EMAIL_VERIFICATION_REQUIRED` | Verificar el correo mediante Radar antes de volver a vincular. |
| 409 | `GOOGLE_IDENTITY_CONFLICT` | Conservar la identidad actual y detener la vinculación. |

Estas respuestas llevan `success: false`, `message` y `code`, sin sesión. Para vincular, enviar `POST /api/auth/google/link` con `Authorization: Bearer <JWT de Radar>` y `{ "idToken": "<credential>", "password": "<contraseña actual>" }`. Se exige la misma dirección sin distinguir mayúsculas. La respuesta 200 contiene `data.linked=true`. Se conserva la sesión y la contraseña. Renovar el ID token si caducó durante el flujo. Consultar los demás estados en `/api/docs`.

Google acredita la titularidad actual para Gmail y Workspace con dominio alojado (`hd`). Para otras direcciones, incluso con `email_verified=true`, Radar crea la cuenta pendiente de verificación y envía su enlace una vez tras confirmar la transacción. Si falla el envío, la cuenta ya existe y se puede usar `POST /api/auth/resend-verification`. La sesión tiene la misma política de radar que el alta con contraseña. Mantener `RADAR_ALLOW_UNVERIFIED_USERS` según el entorno.

## Despliegue

1. En Google Cloud, configurar la pantalla de consentimiento, los dominios autorizados y un cliente OAuth de tipo aplicación web. Registrar cada origen JavaScript exacto del frontend (esquema, host y puerto). Usar clientes separados por entorno y publicar la aplicación cuando corresponda.
2. Preparar una copia de seguridad y verificar su restauración. Confirmar que existe el plan `Free` y revisar la siguiente consulta antes de migrar. Si hay grupos duplicados, identificar a sus titulares y resolverlos preservando sus registros y relaciones. La migración aborta sin fusionar ni eliminar cuentas.

   ```sql
   SELECT lower(email), count(*) FROM users GROUP BY lower(email) HAVING count(*) > 1;
   SELECT subscription_plan_id FROM subscription_plans WHERE name = 'Free';
   ```

3. Ejecutar `npm ci` y `npm run build`. Con `NODE_ENV=production` y `DATABASE_URL` del entorno de destino, ejecutar `npm run migrations:run` antes de arrancar la nueva versión. Sequelize CLI lee las migraciones de `dist`. Reservar una ventana para el bloqueo exclusivo de `users` durante la creación del índice y la validación de restricciones. La migración `20261216120000-add-google-auth` agrega `google_id` único y nullable, exige al menos una credencial personal e impide ambas para instituciones.
4. Configurar `GOOGLE_CLIENT_ID` con el mismo ID web que usa el frontend. No se requiere secreto OAuth. Verificar `JWT_SECRET`, `URL` pública del backend, `CLIENT_URL` del frontend y variables SMTP. Permitir HTTPS saliente a `www.googleapis.com` para los certificados. Reiniciar las instancias. Sin ID configurado las rutas de Google devuelven 503 y el acceso tradicional sigue disponible.
5. Habilitar el botón en el frontend. Probar con cuentas de prueba reales de Gmail, Workspace y correo externo, verificar el enlace de Radar y vincular una cuenta con contraseña. Comprobar que ambos métodos conservan el mismo usuario y que una cuenta institucional sigue bloqueada. Revisar 401, 409, 429 y 503 sin registrar credenciales. Las rutas comparten un límite de 30 solicitudes por IP cada 15 minutos por proceso. En varias réplicas, aplicar también un límite global en el proxy y verificar la IP efectiva.

## Reversión segura

Retirar el botón y desactivar Google vaciando `GOOGLE_CLIENT_ID` y reiniciando las instancias, o volver a la versión anterior conservando el esquema. Las cuentas sin contraseña no podrán volver a iniciar sesión mientras Google esté deshabilitado. Restaurar el servicio cuanto antes. Mantener las identidades para recuperar el acceso.

Solo si la migración es la última, la versión nueva está fuera de servicio y `SELECT count(*) FROM users WHERE google_id IS NOT NULL;` devuelve cero, ejecutar desde el artefacto nuevo `npm run migrations:revert -- 20261216120000-add-google-auth.js`. La reversión vuelve a comprobarlo bajo bloqueo y rechaza descartar incluso las vinculaciones con contraseña. No borrar identificadores ni crear contraseñas ficticias.

## Pruebas

Usar una base PostgreSQL con PostGIS exclusiva para pruebas y configurar `DATABASE_TEST_URL`, `JWT_SECRET` y `ENCRYPTION_KEY`. La suite completa contiene pruebas que recrean tablas. Ejecutar `npm test -- --silent google-auth radar-verification swagger` para la validación específica y `npm test -- --silent` para la regresión completa.

La suite de Google firma tokens con claves RSA locales y sustituye la descarga de certificados para ejecutar el verificador oficial sin credenciales. El correo se simula. Incluye la migración con datos anteriores, reversión, colisiones por correo y por identidad, comprobación de contraseña y titularidad, fallos transaccionales, privacidad y límites de intentos. La validación con cuentas reales forma parte de la habilitación en el entorno de destino.
