import type { QueryInterface } from "sequelize";

module.exports = {
  async up({ sequelize }: QueryInterface) {
    await sequelize.query(`
      UPDATE subscription_plans
      SET features = jsonb_set(features, '{canCreateEvents}', 'true'::jsonb),
          updated_at = CURRENT_TIMESTAMP
      WHERE name IN ('Free', 'Radar Plus')
        AND jsonb_typeof(features) = 'object'
        AND features->'canCreateEvents' IS DISTINCT FROM 'true'::jsonb
    `);
  },

  async down() {
    // Preserve entitlement corrections and any subsequent edits to existing plans.
  },
};
