# BE-05 · Importación de eventos de Santa Fe

## Fuentes verificadas el 8 de diciembre de 2026

| Fuente | Resultado | Integración |
| --- | --- | --- |
| [Agenda Santa Fe Ciudad](https://agenda.santafeciudad.gov.ar/eventos/) | La [API de Events Manager](https://agenda.santafeciudad.gov.ar/wp-json/events-manager/v1/events) devolvió HTTP 401 sin credenciales. El [tipo de evento de WordPress](https://agenda.santafeciudad.gov.ar/wp-json/wp/v2/event) devolvió 404. El [RSS](https://agenda.santafeciudad.gov.ar/feed/) solo devolvió «Hola Mundo». | Cheerio recorre las páginas del listado. Las fichas aportan JSON-LD de tipo `Event` para título, lugar, fecha y estado. El HTML complementa horarios, categorías, precio y organizador. |
| [Capital Cultural](https://www.santafeciudad.gov.ar/capitalcultural/#agenda) | [`cc_propuesta`](https://www.santafeciudad.gov.ar/capitalcultural/wp-json/wp/v2/cc_propuesta?per_page=10) devolvió HTTP 200 con contenido y taxonomías. Sus fechas de publicación y edición corresponden a WordPress. El [RSS](https://www.santafeciudad.gov.ar/capitalcultural/feed/) devolvió una nota del Día del Cine Santafesino. | La sección Agenda delimita las propuestas activas destacadas. Se usa su ficha de WordPress para el extracto y el detalle de la sede para fechas y horarios visibles. Los enlaces a Agenda reutilizan el mismo parser. |

El [robots.txt de Agenda](https://agenda.santafeciudad.gov.ar/robots.txt) excluía `/wp-admin/` y el [robots.txt municipal](https://www.santafeciudad.gov.ar/robots.txt) tenía `Disallow` vacío. Las rutas consultadas eran públicas. Capital Cultural muestra un aviso de copyright y la revisión de las fuentes y la búsqueda pública dejaron sin verificar una licencia o términos que autoricen redistribución periódica. Antes de habilitar persistencia o programación, corresponde confirmar las condiciones de reutilización con la Municipalidad. El importador usa un agente identificable, consulta robots.txt, espacia las solicitudes, limita páginas y tamaño de respuesta, y pausa un origen durante la corrida ante HTTP 403, 429 o 503.

## Uso

```sh
npm ci
npm run build
npm run --silent events:import -- --dry-run
npm run --silent events:import -- --dry-run --snapshot /ruta/capturas.json
```

El snapshot es un objeto con URL absolutas como claves y `{"status": 200, "body": "..."}` como valores. El modo dry-run imprime JSON con cifras por fuente, advertencias y vistas previas. Funciona sin conexión a la base y omite BE-03, cuyo presupuesto de Geoapify se actualiza en PostgreSQL. Los conteos de actualización y duplicados frente a registros históricos requieren una corrida con almacenamiento.

Para escribir borradores, aplicar la migración en la base del entorno elegido y configurar BE-03. `EVENT_IMPORT_SOURCES_ENABLED` habilita corridas con almacenamiento tras revisar las condiciones de las fuentes.

```sh
npm run migrations:run
EVENT_IMPORT_SOURCES_ENABLED=true npm run events:import
```

| Variable | Predeterminado |
| --- | --- |
| `EVENT_IMPORT_SOURCES_ENABLED` | `false` |
| `EVENT_IMPORT_SCHEDULE_ENABLED` | `false` |
| `EVENT_IMPORT_INTERVAL_MINUTES` | `1440` (24 horas) |
| `EVENT_IMPORT_AGENDA_PAGES` | `3` (máximo configurable de 10) |

El servidor de larga duración programa la primera corrida tras el intervalo, con ambos interruptores habilitados. En un despliegue serverless se puede invocar el comando de almacenamiento con el programador del entorno. El mismo bloqueo transaccional PostgreSQL evita superposición entre réplicas y comandos de almacenamiento. El proceso consulta hasta 25 detalles ausentes del listado por fuente y corrida, priorizando los que llevan más tiempo sin revisar, para eventos de los últimos 30 días o que siguen vigentes. La revisión de detalles continúa si el listado queda vacío o falla. Un HTTP 404 o 410 en la ficha la marca como no disponible para revisión. Los fallos transitorios se registran como advertencias. Los cambios explícitos de estado y de contenido se guardan en el borrador pendiente.

## Datos y revisión

Los candidatos quedan en `event_import_drafts` con `review_status = 'pending'` y evidencia de la fuente en `snapshot`. La columna relacional `review_status` contiene el estado de revisión vigente. La tabla `events` se consulta para detectar coincidencias. La aprobación y publicación quedan para el flujo editorial. Los extractos cortos se guardan como texto plano de referencia para que la revisión editorial conserve los datos factuales.

Las fechas sin offset se interpretan en `America/Argentina/Cordoba`, zona de Santa Fe anunciada por el sitio municipal. Los instantes confirmados se guardan en UTC. Un intervalo de varios días requiere evidencia de continuidad. Para horarios separados o continuidad ambigua se preservan las fechas y el horario originales, y los campos UTC quedan vacíos. La ausencia de datos y las contradicciones quedan registradas en `missingFields` e `issues`. BE-03 aporta un candidato de ubicación cuando devuelve una sola opción para Santa Fe Capital. El candidato queda pendiente de confirmación humana.

En `dev` (commit base `859718b`) y las ramas y PR disponibles no se encontró BE-04. La deduplicación provisional compara identidad de origen, enlace original, o título, comienzo UTC y sede normalizados. Para muestras de ambos portales también compara título sin el sufijo «Muestra», sede o dirección, y fecha de cierre. El punto de integración con BE-04 es `ImportStore.isDuplicate`. Un futuro adaptador para flyers revisados por personas puede entregar el mismo contrato `EventSourceAdapter`.

## Dry-run con datos municipales

El conector Firecrawl obtuvo 22 respuestas públicas, incluidas las dos páginas de Agenda, 11 fichas, la portada y tres páginas de sedes culturales, tres respuestas de la API cultural y dos robots.txt. El mismo comando de importación procesó el snapshot en modo solo lectura. La corrida HTTP directa desde Cloud falló para ambos dominios por su política de salida.

| Fuente | Encontrados | Nuevos | Duplicados | Actualizados | Rechazados |
| --- | ---: | ---: | ---: | ---: | ---: |
| Agenda | 11 | 11 | 0 | 0 | 0 |
| Capital Cultural | 4 | 1 | 3 | 0 | 0 |
| **Total** | **15** | **12** | **3** | **0** | **0** |

- **Gran feria Santa Fe**, el 8 de diciembre, de 16 a 21 en Salones del Galeón, Aristóbulo del Valle 5260. Inicio y fin UTC el 8 a las 19:00 y el 9 a las 00:00. Gratuito. La edición del 20 se conservó como otra ocurrencia. [Ficha municipal](https://agenda.santafeciudad.gov.ar/evento/gran-feria-santa-fe-edicion-pre-navidena/)
- **Actividades en Puerto Plaza**, del 8 al 21 de diciembre con funciones en días separados. Las fechas y la franja informada quedan disponibles para revisión sin intervalo UTC. [Ficha municipal](https://agenda.santafeciudad.gov.ar/evento/actividades-en-puerto-plaza/)
- **JAJA Eventos**, el 8 de diciembre a las 17 en Mercado Progreso. El campo de costo dice «Gratuito» y la descripción indica «$2000 o un alimento no perecedero/juguete». El borrador conserva la condición publicada y señala la contradicción. [Ficha municipal](https://agenda.santafeciudad.gov.ar/evento/jaja-eventos/)
- **Fuimos otros bajo este mismo cielo**. Capital Cultural publica la muestra hasta el 31 de enero y Agenda tiene una ficha para su inauguración el 10 de diciembre. Ambos borradores se conservan porque describen actividades de distinta duración. [Muestra](https://www.santafeciudad.gov.ar/capitalcultural/museos-y-salas/mmav/#ccp-propuesta-34180) · [Inauguración](https://agenda.santafeciudad.gov.ar/evento/fuimos-otros-bajo-este-mismo-cielo-inauguracion/)
