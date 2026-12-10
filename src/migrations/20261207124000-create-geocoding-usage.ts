import { Op, type DataTypes, type QueryInterface } from "sequelize"

export default {
  up: async (queryInterface: QueryInterface, Sequelize: typeof DataTypes) => {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        "geocoding_usage",
        {
          provider: {
            type: Sequelize.STRING(50),
            primaryKey: true,
          },
          usage_day: {
            type: Sequelize.DATEONLY,
            allowNull: false,
          },
          daily_credits: {
            type: Sequelize.INTEGER,
            allowNull: false,
          },
          usage_second: {
            type: Sequelize.BIGINT,
            allowNull: false,
          },
          second_requests: {
            type: Sequelize.INTEGER,
            allowNull: false,
          },
        },
        { transaction }
      )

      await queryInterface.addConstraint("geocoding_usage", {
        fields: ["daily_credits"],
        type: "check",
        name: "geocoding_usage_daily_credits_check",
        where: { daily_credits: { [Op.gt]: 0 } },
        transaction,
      })
      await queryInterface.addConstraint("geocoding_usage", {
        fields: ["second_requests"],
        type: "check",
        name: "geocoding_usage_second_requests_check",
        where: { second_requests: { [Op.gt]: 0 } },
        transaction,
      })
    })
  },

  down: async (queryInterface: QueryInterface) => {
    await queryInterface.dropTable("geocoding_usage")
  },
}
