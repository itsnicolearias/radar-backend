import type { QueryInterface } from "sequelize"

module.exports = {
  async up({ sequelize }: QueryInterface) {
    await sequelize.query(`
      CREATE TABLE geocoding_usage (
        provider varchar(50) PRIMARY KEY,
        usage_day date NOT NULL,
        daily_credits integer NOT NULL CHECK (daily_credits > 0),
        usage_second bigint NOT NULL,
        second_requests integer NOT NULL CHECK (second_requests > 0)
      )
    `)
  },

  async down({ sequelize }: QueryInterface) {
    await sequelize.query("DROP TABLE geocoding_usage")
  },
}
