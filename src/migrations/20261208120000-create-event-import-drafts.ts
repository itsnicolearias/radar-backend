import { DataTypes, QueryInterface } from "sequelize"

const table = "event_import_drafts"

export default {
  async up(queryInterface: QueryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(table, {
        source: { type: DataTypes.STRING(80), primaryKey: true },
        external_id: { type: DataTypes.STRING(512), primaryKey: true },
        starts_at: { type: DataTypes.DATE },
        ends_at: { type: DataTypes.DATE },
        review_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "pending" },
        snapshot: { type: DataTypes.JSONB, allowNull: false },
        last_checked_at: { type: DataTypes.DATE, allowNull: false },
        created_at: { type: DataTypes.DATE, allowNull: false },
        updated_at: { type: DataTypes.DATE, allowNull: false },
      }, { transaction })
      await queryInterface.addIndex(table, ["starts_at"], { transaction })
    })
  },

  async down(queryInterface: QueryInterface) {
    await queryInterface.dropTable(table)
  },
}
