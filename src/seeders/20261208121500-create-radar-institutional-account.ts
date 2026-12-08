import { QueryTypes, type QueryInterface } from "sequelize";
import { RADAR_EVENT_OWNER_EMAIL, RADAR_EVENT_OWNER_ID } from "../constants/account.constants";

const owner = { id: RADAR_EVENT_OWNER_ID, email: RADAR_EVENT_OWNER_EMAIL };

export default {
  async up({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        INSERT INTO users (
          user_id, first_name, last_name, display_name, email, account_type,
          is_verified, is_visible, invisible_mode, created_at, updated_at
        )
        VALUES (:id, 'Radar', 'Institucional', 'Radar', :email, 'institutional',
          FALSE, FALSE, TRUE, NOW(), NOW())
        ON CONFLICT (user_id) DO NOTHING
      `, { replacements: owner, transaction });

      const accounts = await sequelize.query(
        "SELECT 1 FROM users WHERE user_id = :id AND email = :email AND account_type = 'institutional'",
        { replacements: owner, type: QueryTypes.SELECT, transaction },
      );
      if (!accounts.length) {
        throw new Error("The reserved Radar user ID belongs to a different account");
      }
    });
  },

  async down({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      // Lock the owner row so a concurrent event insert cannot race this check and cascade.
      const accounts = await sequelize.query(
        "SELECT 1 FROM users WHERE user_id = :id AND email = :email AND account_type = 'institutional' FOR UPDATE",
        { replacements: owner, type: QueryTypes.SELECT, transaction },
      );
      if (!accounts.length) return;

      const events = await sequelize.query(
        "SELECT 1 FROM events WHERE user_id = :id LIMIT 1",
        { replacements: owner, type: QueryTypes.SELECT, transaction },
      );
      if (events.length) throw new Error("Cannot remove the Radar account while it owns events");

      await sequelize.query("DELETE FROM users WHERE user_id = :id", { replacements: owner, transaction });
    });
  },
};
