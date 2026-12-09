import { DataTypes, QueryInterface, QueryTypes } from "sequelize"
import { scheduleTypes } from "../interfaces/event-schedule.interface"

export default {
  async up(queryInterface: QueryInterface) {
    const { sequelize } = queryInterface
    await sequelize.transaction(async (transaction) => {
      const [{ schema }] = await sequelize.query<{ schema: string }>(
        "SELECT current_schema() AS schema", { type: QueryTypes.SELECT, transaction },
      )
      const events = { tableName: "events", schema }
      await queryInterface.addColumn(events, "schedule_type", { type: DataTypes.STRING(16) }, { transaction })
      await queryInterface.addColumn(events, "schedule", { type: DataTypes.JSONB }, { transaction })
      await queryInterface.addColumn(events, "import_manual_fields", { type: DataTypes.JSONB }, { transaction })
      await queryInterface.addConstraint(events, {
        fields: ["schedule_type"], type: "check", name: "events_schedule_type_check",
        where: { schedule_type: [...scheduleTypes] }, transaction,
      })
    })
  },

  async down(queryInterface: QueryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.removeColumn("events", "import_manual_fields", { transaction })
      await queryInterface.removeColumn("events", "schedule", { transaction })
      await queryInterface.removeColumn("events", "schedule_type", { transaction })
    })
  },
}
