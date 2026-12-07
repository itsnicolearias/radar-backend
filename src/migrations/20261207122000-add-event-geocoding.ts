import { QueryTypes, type DataTypes, type QueryInterface, type Transaction } from "sequelize"

const table = "events"
const locationSourceConstraint = "events_location_source_check"
async function resolveEventsTable({ sequelize }: QueryInterface, transaction: Transaction) {
  // Sequelize defaults unqualified column operations to public. Preserve PostgreSQL's search_path.
  const [relation] = await sequelize.query<{ schema: string }>(
    `SELECT namespace.nspname AS schema
     FROM pg_catalog.pg_class AS relation
     JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
     WHERE relation.oid = CAST($table AS regclass)`,
    { bind: { table }, transaction, type: QueryTypes.SELECT }
  )
  return { tableName: table, schema: relation.schema }
}

export default {
  up: async (queryInterface: QueryInterface, Sequelize: typeof DataTypes) => {
    const { sequelize } = queryInterface
    await sequelize.transaction(async (transaction) => {
      const eventsTable = await resolveEventsTable(queryInterface, transaction)
      await queryInterface.addColumn(
        eventsTable,
        "venue_name",
        { type: Sequelize.STRING(150), allowNull: true },
        { transaction }
      )
      await queryInterface.addColumn(
        eventsTable,
        "city",
        { type: Sequelize.STRING(100), allowNull: true },
        { transaction }
      )
      await queryInterface.addColumn(
        eventsTable,
        "province",
        { type: Sequelize.STRING(100), allowNull: true },
        { transaction }
      )
      await queryInterface.addColumn(
        eventsTable,
        "country_code",
        { type: Sequelize.STRING(2), allowNull: true },
        { transaction }
      )
      await queryInterface.addColumn(
        eventsTable,
        "place_id",
        { type: Sequelize.STRING(512), allowNull: true },
        { transaction }
      )
      await queryInterface.addColumn(
        eventsTable,
        "geocoding_provider",
        { type: Sequelize.STRING(50), allowNull: true },
        { transaction }
      )
      await queryInterface.addColumn(
        eventsTable,
        "timezone",
        { type: Sequelize.STRING(100), allowNull: true },
        { transaction }
      )
      await queryInterface.addColumn(
        eventsTable,
        "location_source",
        { type: Sequelize.STRING(12), allowNull: true },
        { transaction }
      )

      // Sequelize 6 has no NOT VALID option. PostgreSQL enforces the CHECK on writes
      // immediately, and the next migration validates historical rows with a weaker lock.
      await sequelize.query(
        `
        ALTER TABLE ${table} ADD CONSTRAINT ${locationSourceConstraint} CHECK (
            CASE
              WHEN location_source IS NULL THEN
                place_id IS NULL AND geocoding_provider IS NULL AND
                city IS NULL AND province IS NULL AND country_code IS NULL AND timezone IS NULL
              WHEN location_source IN ('manual', 'geocoded') THEN
                location IS NOT NULL AND location ~ '[^[:space:]]' AND
                latitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND
                longitude IS NOT NULL AND longitude BETWEEN -180 AND 180 AND
                (latitude <> 0 OR longitude <> 0) AND
                city IS NOT NULL AND city ~ '[^[:space:]]' AND
                province IS NOT NULL AND province ~ '[^[:space:]]' AND
                country_code IS NOT NULL AND country_code ~ '^[A-Z]{2}$' AND
                timezone IS NOT NULL AND timezone ~ '[^[:space:]]' AND
                CASE WHEN location_source = 'geocoded' THEN
                  place_id IS NOT NULL AND geocoding_provider IS NOT NULL AND
                  split_part(place_id, ':', 1) = geocoding_provider AND geocoding_provider <> ''
                ELSE
                  place_id IS NULL AND geocoding_provider IS NULL
                END
              ELSE FALSE
            END
          ) NOT VALID;
      `,
        { transaction }
      )
    })
  },

  down: async (queryInterface: QueryInterface) => {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const eventsTable = await resolveEventsTable(queryInterface, transaction)
      await queryInterface.removeConstraint(eventsTable, locationSourceConstraint, { transaction })
      await queryInterface.removeColumn(eventsTable, "location_source", { transaction })
      await queryInterface.removeColumn(eventsTable, "timezone", { transaction })
      await queryInterface.removeColumn(eventsTable, "geocoding_provider", { transaction })
      await queryInterface.removeColumn(eventsTable, "place_id", { transaction })
      await queryInterface.removeColumn(eventsTable, "country_code", { transaction })
      await queryInterface.removeColumn(eventsTable, "province", { transaction })
      await queryInterface.removeColumn(eventsTable, "city", { transaction })
      await queryInterface.removeColumn(eventsTable, "venue_name", { transaction })
    })
  },
}
