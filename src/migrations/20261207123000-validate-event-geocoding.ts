import type { QueryInterface } from "sequelize"

export default {
  up: async (queryInterface: QueryInterface) => {
    await queryInterface.sequelize.query("ALTER TABLE events VALIDATE CONSTRAINT events_location_source_check")
  },

  // PostgreSQL cannot mark an existing validated constraint as NOT VALID in place.
  // The preceding migration removes it when rolling the feature back.
  down: async () => {},
}
