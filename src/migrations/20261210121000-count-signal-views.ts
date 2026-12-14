import type { QueryInterface } from "sequelize";

export default {
  async up({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        ALTER TABLE signals ADD COLUMN view_count INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE signal_openings (
          signal_id UUID NOT NULL REFERENCES signals(signal_id) ON DELETE CASCADE,
          viewer_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
          opening_id UUID NOT NULL,
          PRIMARY KEY (signal_id, viewer_id, opening_id)
        );
      `, { transaction });
    });
  },

  async down({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        DROP TABLE signal_openings;
        ALTER TABLE signals DROP COLUMN view_count;
      `, { transaction });
    });
  },
};
