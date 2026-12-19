# BE-02 · Visibilidad temporal y geográfica de eventos

| Consulta | Ventana temporal | Filtros y orden |
| --- | --- | --- |
| `GET /api/radar/nearby` y `nearby:fetch` por Socket.IO | `startDate <= now + 24 h` y `endDate > now` | Radar usa el origen solicitado y la distancia real para filtrar. El [mínimo público de 50 m](radar-privacy.md) solo se aplica a usuarios y señales. Devuelve hasta 50 eventos dentro del radio, por distancia ascendente y luego por ID. |
| `GET /api/events` | `endDate > now` | Admite `category` como coincidencia exacta. El filtro geográfico exige `latitude`, `longitude` y `radius` juntos. Ordena por distancia y luego por ID cuando hay origen, o por ID cuando se omite. |

Las comparaciones se hacen con instantes UTC y la anticipación equivale a 24 horas exactas. Un evento que empieza en 25 horas puede aparecer en la pestaña Eventos. Un festival permanece visible durante toda su duración. Al alcanzar la fecha de fin, el listado y Radar lo excluyen. Los registros históricos sin fecha de fin quedan fuera de ambos listados.

PostGIS usa `ST_DWithin` y `ST_Distance` sobre geografías. Los radios y las distancias se expresan en metros. Las búsquedas geográficas excluyen eventos sin coordenadas o con valores fuera de rango. `0,0` es válido. La respuesta incluye `distance` en las búsquedas geográficas. Para eventos, `latitude`, `longitude` y `price` se serializan como números o `null`.

El límite geográfico proviene del campo `filterRangeKm` de la suscripción activa vigente. Los planes iniciales permiten 10 000 m para Free y 30 000 m para Radar Plus. El acceso anónimo y los usuarios sin un límite activo válido usan 10 000 m. Las solicitudes HTTP que exceden el límite reciben 403.

Los dos listados incluyen eventos públicos y, con autenticación, eventos privados del organizador que consulta. El listado paginado acepta `page` y `limit` (1 y 10 por defecto) y responde con `{ rows, count }`. `count` cuenta todos los eventos que cumplen los filtros. `all=true` devuelve un array sin paginación y aplica las mismas reglas de fecha, privacidad, categoría y distancia.

```http
GET /api/events?latitude=-34.6037&longitude=-58.3816&radius=5000&category=music&page=1&limit=10
```

## Verificación

Usa una base de pruebas desechable con PostGIS y las variables de prueba del repositorio. La suite de eventos crea y elimina su propio esquema, y establece una zona horaria de PostgreSQL distinta a la de Node.

```bash
npm run build
TZ=America/Los_Angeles NODE_ENV=test npm test -- --runTestsByPath src/tests/event.test.ts
npm run lint
```

### Resultados

- PostgreSQL 17.5 con PostGIS 3.5.2. Pasaron 28 pruebas de eventos y Radar, más 4 de cifrado y validación de imágenes. La suite de eventos usó `Pacific/Auckland` en PostgreSQL y `America/Los_Angeles` en Node.
- Pasó `npm run build`. Se verificaron en el Swagger generado los parámetros, los formatos de respuesta, los tipos numéricos y la respuesta 403 de Radar. `npm run lint` reportó 0 errores y 12 advertencias preexistentes.
- `npm test` completo terminó con código 1 en BE-02 y en un export limpio de BE-01 (`d41a621`). En ambos, los cuatro casos de `softDelete.test.ts` fallaron por ausencia del plan Free en la preparación de la base de pruebas. Después, Jest abortó por una conexión de Sequelize cerrada durante la limpieza.
