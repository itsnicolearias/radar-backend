import { DataTypes, QueryTypes, type QueryInterface, type Transaction } from "sequelize"

const table = "events"
const locationSourceConstraint = "events_location_source_check"
const columns = {
  venue_name: DataTypes.STRING(150),
  city: DataTypes.STRING(100),
  province: DataTypes.STRING(100),
  country_code: DataTypes.STRING(2),
  place_id: DataTypes.STRING(512),
  geocoding_provider: DataTypes.STRING(50),
  timezone: DataTypes.STRING(100),
  location_source: DataTypes.STRING(12),
}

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

module.exports = {
  async up(queryInterface: QueryInterface) {
    const { sequelize } = queryInterface
    await sequelize.transaction(async (transaction) => {
      const eventsTable = await resolveEventsTable(queryInterface, transaction)
      for (const [name, type] of Object.entries(columns)) {
        await queryInterface.addColumn(eventsTable, name, { type, allowNull: true }, { transaction })
      }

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

  async down(queryInterface: QueryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const eventsTable = await resolveEventsTable(queryInterface, transaction)
      await queryInterface.removeConstraint(eventsTable, locationSourceConstraint, { transaction })
      for (const name of Object.keys(columns).reverse()) {
        await queryInterface.removeColumn(eventsTable, name, { transaction })
      }
    })
  },
}
