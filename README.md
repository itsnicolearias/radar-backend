# Radar Backend API

A social networking backend API built with Node.js, TypeScript, Express, Sequelize, PostgreSQL, and Socket.io.

## Features

- JWT authentication with password or [Google Identity Services](DOCS/google-auth.md)
- User profiles with customizable settings
- Connection requests (friend system)
- Real-time messaging with Socket.io
- Notifications system
- Location tracking
- AWS S3 integration for file uploads
- Cloudinary profile image storage (selectable with `IMAGE_STORAGE_PROVIDER`)
- Email notifications with Nodemailer
- Redis caching (optional)
- **Swagger API Documentation**
- **Comprehensive test coverage with Jest**
- **ESLint and Prettier for code quality**
- **CI/CD pipeline with GitHub Actions**

## Tech Stack

- **Runtime**: Node.js
- **Language**: TypeScript
- **Framework**: Express
- **Database**: PostgreSQL with PostGIS
- **ORM**: Sequelize
- **Real-time**: Socket.io
- **Validation**: Zod
- **Authentication**: JWT + bcrypt
- **Cloud Storage**: AWS S3 and Cloudinary
- **Profile image storage**: Cloudinary by default; AWS S3 remains available for the legacy signed-URL flow
- **Email**: Nodemailer
- **Cache**: Redis (optional)
- **Documentation**: Swagger/OpenAPI
- **Testing**: Jest + Supertest
- **Code Quality**: ESLint + Prettier
- **Logging**: Morgan + Winston

## Project Structure

\`\`\`
src/
├── config/          # Configuration files (database, email, S3, Redis, Swagger)
├── interfaces/      # TypeScript interfaces and types
├── models/          # Sequelize models
├── migrations/      # Database migrations
├── controllers/     # Route controllers
├── services/        # Business logic
├── routes/          # API routes
├── schemas/         # Zod validation schemas
├── middlewares/     # Custom middleware
├── utils/           # Utility functions
├── tests/           # Integration tests
├── app.ts           # Express app setup
└── server.ts        # Server entry point
\`\`\`

## Installation

1. Clone the repository
2. Install dependencies:
\`\`\`bash
npm install
\`\`\`

3. Copy `.env.example` to `.env` and configure your environment variables

   For Cloudinary profile uploads, set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and
   `CLOUDINARY_API_SECRET`. Set `IMAGE_STORAGE_PROVIDER=cloudinary` (default), or use
   `IMAGE_STORAGE_PROVIDER=s3` to retain the existing signed-URL upload endpoint.

4. Run migrations:
\`\`\`bash
npm run migrations:run
\`\`\`

The profile image metadata migration adds nullable `photo_storage_provider` and
`cloudinary_public_id` columns. Existing `photo_url` values are preserved so profiles
with older S3 images continue to display.

5. Start the development server:
\`\`\`bash
npm run dev
\`\`\`

## Scripts

### Development
- `npm run dev` - Start development server with hot reload
- `npm run build` - Build TypeScript for production
- `npm start` - Start production server

### Database
- `npm run migrations:run` - Run all pending migrations
- `npm run migrations:delete` - Undo all migrations
- `npm run migrations:revert` - Undo last migration
- `npm run seed` - Run database seeders

### Code Quality
- `npm run lint` - Run ESLint and auto-fix issues
- `npm run format` - Format code with Prettier

### Testing
- `npm test` - Run all tests
- `npm run test:watch` - Run tests in watch mode
- `npm run test:coverage` - Run tests with coverage report

## API Documentation

Interactive API documentation is available at:
\`\`\`
http://localhost:8000/api/docs
\`\`\`

The Swagger UI provides:
- Complete API endpoint documentation
- Request/response schemas
- Interactive API testing
- Authentication examples

## API Endpoints

### Authentication
- `POST /api/auth/register` - Register new user
- `POST /api/auth/login` - Login user
- `POST /api/auth/google` - Sign in or register with a Google ID token
- `POST /api/auth/google/link` - Link Google using a Radar session and the current password
- `POST /api/auth/resend-verification` - Resend verification email

### Users
- `GET /api/users` - Get the authenticated account
- `PATCH /api/users` - Update the authenticated account
- `PATCH /api/users/location` - Update private coordinates and optionally activate Radar
- `PATCH /api/users/visibility` - Explicit visibility control
- `GET /api/radar/nearby` - [Distance in meters, null third-party coordinates and explicit activation](DOCS/radar-privacy.md)

### Profiles
- `POST /api/profile/photo` - Upload or replace your profile image (multipart field `image`, JPEG/PNG/WebP, max 5 MB)
- `GET /api/get-signed-url` - Existing AWS S3 signed upload URL (`IMAGE_STORAGE_PROVIDER=s3`)
- `GET /api/profile` - Get your profile, effective visibility and Radar email policy (`data.User.emailVerificationRequired`)
- `PATCH /api/profile` - Update your profile or nickname
- `DELETE /api/profile` - Delete your profile

### Connections
- `POST /api/connections` - Send connection request
- `GET /api/connections` - Get all connections
- `PATCH /api/connections/:connectionId` - Accept/reject connection
- `DELETE /api/connections/:connectionId` - Delete connection

### Messages
- `GET /api/messages` - Get recent conversations
- `POST /api/messages` - Send message
- `GET /api/messages/:userId` - Get messages with user
- `PATCH /api/messages/read` - Mark messages as read
- `GET /api/messages/unread/count` - Get unread message count

### Notifications
- `GET /api/notifications` - Get all notifications
- `PATCH /api/notifications/read` - Mark notifications as read
- `GET /api/notifications/unread/count` - Get unread notification count
- `DELETE /api/notifications/:notificationId` - Delete notification

## Socket.io Events

### Client to Server
- `nearby:fetch` - Request nearby results with `{ lat, lng, radius }`
- `radar:watch` / `radar:unwatch` - Subscribe with `{ latitude, longitude, radius }` or stop listening for changes
- `update-location` - Update private coordinates without activating Radar
- `send-message` - Send real-time message
- `connection-request` - Send connection request
- `connection-accepted` - Accept connection
- `typing` - User is typing
- `stop-typing` - User stopped typing

### Server to Client
- `nearby:update` - Same payload as REST `data`. People and signals report at least 50 m after filtering by real distance
- `radar:visibility-changed` - Remove hidden results and refresh the active search
- `location-updated` - Refresh nearby results. Contains only `userId` and `timestamp`
- `new-message` - New message received
- `new-connection-request` - New connection request
- `connection-request-accepted` - Connection accepted
- `user-typing` - User is typing
- `user-stopped-typing` - User stopped typing

## Database Schema

- **users** - User authentication and basic info
- **profiles** - User profiles and preferences
- **connections** - Friend connections (status stored as VARCHAR)
- **messages** - Direct messages
- **notifications** - User notifications (type stored as VARCHAR)

**Note**: ENUMs are implemented as TypeScript enums for type safety, while database columns use VARCHAR to avoid database-level enum constraints.

## Testing

The project includes comprehensive integration tests covering:
- Authentication (register, login)
- Profile management
- Connection requests
- Message handling

Run tests with:
\`\`\`bash
npm test
\`\`\`

Tests use a separate test database and clean up after each test run.

## CI/CD

GitHub Actions workflow automatically:
1. Runs ESLint for code quality
2. Checks code formatting with Prettier
3. Compiles TypeScript
4. Runs database migrations
5. Executes all tests
6. Builds Docker image (on main branch)
7. Uploads coverage reports

## Docker

Build and run with Docker:
\`\`\`bash
docker build -t radar-backend .
docker run -p 3000:3000 --env-file .env radar-backend
\`\`\`

## Environment Variables

See `.env.example` for all required environment variables:

### Required
- `NODE_ENV` - Environment (development/test/production)
- `PORT` - Server port
- `DATABASE_URL` - PostgreSQL connection string
- `JWT_SECRET` - Secret key for JWT tokens
- `ENCRYPTION_KEY` - Secret key for message encryption

### Database
- `DB_USER` - Database username
- `DB_PASSWORD` - Database password
- `DB_NAME` - Database name
- `DB_HOST` - Database host
- `DB_PORT` - Database port

### AWS S3
- `AWS_REGION` - AWS region
- `AWS_ACCESS_KEY_ID` - AWS access key
- `AWS_SECRET_ACCESS_KEY` - AWS secret key
- `AWS_S3_BUCKET` - S3 bucket name

### Email
- `EMAIL_HOST` - SMTP host
- `EMAIL_PORT` - SMTP port
- `EMAIL_USER` - Email username
- `EMAIL_PASS` - Email password
- `EMAIL_FROM` - From email address

### Optional
- `REDIS_URL` - Redis connection URL

## Code Quality

The project follows strict code quality standards:
- **TypeScript**: Full type safety with interfaces and types
- **ESLint**: Enforces coding standards and best practices
- **Prettier**: Consistent code formatting
- **Modular Architecture**: Separation of concerns (controllers, services, routes)
- **Error Handling**: Centralized error handling with Boom
- **Validation**: Input validation with Zod schemas

## Architecture Decisions

### Centralized Configuration
All environment variables are accessed through `src/config/config.ts` for consistency and maintainability.

### Interface Separation
TypeScript interfaces are organized in `src/interfaces/` for better code organization and reusability.

### TypeScript ENUMs over Database ENUMs
ENUMs are defined in TypeScript for type safety while using VARCHAR in the database to avoid migration complexity.

### Testing Strategy
Integration tests focus on API endpoints with real database interactions to ensure end-to-end functionality.

## Portadas de eventos de la comunidad

Los usuarios pueden elegir una portada al crear o editar su propio evento. `POST /api/events` y `PUT /api/events/:eventId` aceptan `multipart/form-data` con un campo `event` que contiene el mismo JSON y un archivo `image` JPEG, PNG o WebP de hasta 5 MB. El formato JSON existente sigue disponible para operaciones sin imagen.

Las portadas se guardan en Cloudinary usando las credenciales `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` y `CLOUDINARY_API_SECRET`. La migración `20261215120000` agrega el identificador interno de Cloudinary para reemplazar o limpiar la foto al borrar el evento. Ejecutar `npm run build` y `npm run migrations:run` antes de desplegar esta versión. La URL se entrega en `imageUrl` y los clientes usan `imageAuthorized` para mostrarla.

## Moderación de eventos importados

Prepara la cuenta institucional según la sección siguiente. Configura `RADAR_EVENT_ADMIN_USER_IDS` con los UUID de las cuentas verificadas que pueden moderar eventos, separados por comas. Una lista vacía deniega el acceso administrativo.

- `POST /api/admin/events/import` crea un borrador con el enlace original. Envía un `sourceName` estable por fuente y el `externalId` que usa esa fuente. Repetir la importación devuelve el estado existente. La cuenta institucional que instala el seeder figura como propietaria técnica en `userId`. El organizador real se guarda en `organizerName`.
- `GET /api/admin/events/drafts` muestra los borradores y las coincidencias entre fuentes. La detección compara título y ubicación normalizados y admite una diferencia de hasta una hora entre las fechas de inicio.
- `PATCH /api/admin/events/:eventId` corrige los datos. Editar un evento publicado lo devuelve a borrador.
- `POST /api/admin/events/:eventId/approve` publica. El moderador confirma la fuente con `sourceVerified: true`, revisa las coincidencias y envía sus IDs en `reviewedDuplicateIds`. Si hay imagen, confirma su permiso de reutilización con `imageReuseAuthorized: true` o elimina el enlace con `imageUrl: null`.
- `POST /api/admin/events/:eventId/reject` rechaza un borrador. `POST /api/admin/events/:eventId/cancel` cancela un borrador o un evento publicado. Ambos conservan el registro y sus intereses.

Radar aplica los filtros temporales y geográficos existentes a los eventos publicados. Los eventos que terminaron siguen disponibles en el historial mediante su enlace directo. La migración impide la reversión mientras haya eventos importados para preservar sus estados y su procedencia.

### Cuenta institucional

Ejecuta los siguientes comandos para crear o actualizar el esquema y preparar la cuenta antes de importar eventos.

```sh
npm run build
npm run migrations:run
npx sequelize-cli db:seed --seed 20261208121500-create-radar-institutional-account.js
```

La migración `20261208121000` asigna `personal` a las cuentas existentes y nuevas. Si ya se aplicó la versión anterior de BE-04, convierte la cuenta técnica de Radar y conserva su UUID y sus eventos. El seeder se puede ejecutar varias veces y crea la cuenta sin contraseña, token de verificación, perfil ni suscripción. El correo reservado pertenece a `.invalid` y se usa como identificador interno.

Las cuentas institucionales quedan fuera de la autenticación HTTP y Socket.IO, de las consultas sociales y de las personas y señales de Radar. La base impide que almacenen coordenadas o registren actividad en `lastSeenAt`. Los eventos publicados conservan sus coordenadas y pasan por los filtros normales de Radar. El permiso de moderación sigue dependiendo de una cuenta personal verificada incluida en `RADAR_EVENT_ADMIN_USER_IDS`.

La reversión del seeder se bloquea si Radar tiene eventos a su nombre. La migración de cuentas solo se revierte cuando ya no quedan cuentas institucionales.

Las pruebas de integración de `imported-events.test.ts` cubren el seeder idempotente, la reserva del identificador, los intentos de autenticación y modificación de `accountType`, las interacciones sociales bloqueadas y la publicación de eventos sin suscripción institucional.

## License

ISC

## Ubicación de eventos

Consultar el [contrato del selector y evaluación de Geoapify](DOCS/BE-03-geocodificacion-eventos.md) para configurar la búsqueda, confirmar ubicaciones y ejecutar las pruebas de cobertura.
