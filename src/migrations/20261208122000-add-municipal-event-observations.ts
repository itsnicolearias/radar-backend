import { DataTypes, QueryInterface, QueryTypes } from "sequelize"

const startConstraint = "events_verified_start_required"

export default {
  async up(queryInterface: QueryInterface) {
    const { sequelize } = queryInterface
    await sequelize.transaction(async (transaction) => {
      const [{ schema }] = await sequelize.query<{ schema: string }>(
        "SELECT current_schema() AS schema", { type: QueryTypes.SELECT, transaction },
      )
      const events = { tableName: "events", schema }
      await queryInterface.addColumn(events, "import_snapshot", { type: DataTypes.JSONB }, { transaction })
      await queryInterface.addColumn(events, "import_checked_at", { type: DataTypes.DATE }, { transaction })
      await sequelize.query(`
        ALTER TABLE events
          ALTER COLUMN start_date DROP NOT NULL,
          ADD CONSTRAINT ${startConstraint}
          CHECK (start_date IS NOT NULL OR (source_type <> 'user' AND publication_status <> 'published'))
      `, { transaction })
    })
  },

  async down(queryInterface: QueryInterface) {
    const { sequelize } = queryInterface
    await sequelize.transaction(async (transaction) => {
      const [{ schema }] = await sequelize.query<{ schema: string }>(
        "SELECT current_schema() AS schema", { type: QueryTypes.SELECT, transaction },
      )
      await sequelize.query(`
        ALTER TABLE events
          ALTER COLUMN start_date SET NOT NULL,
          DROP CONSTRAINT ${startConstraint}
      `, { transaction })
      const events = { tableName: "events", schema }
      await queryInterface.removeColumn(events, "import_checked_at", { transaction })
      await queryInterface.removeColumn(events, "import_snapshot", { transaction })
    })
  },
}
