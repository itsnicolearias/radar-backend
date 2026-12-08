import { DataTypes, QueryTypes, type QueryInterface } from "sequelize";
import { RADAR_EVENT_OWNER_EMAIL, RADAR_EVENT_OWNER_ID } from "../constants/account.constants";

const constraint = "users_account_type_check";
const owner = { id: RADAR_EVENT_OWNER_ID, email: RADAR_EVENT_OWNER_EMAIL };

export default {
  async up(queryInterface: QueryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const [{ schema }] = await sequelize.query<{ schema: string }>(
        "SELECT current_schema() AS schema", { type: QueryTypes.SELECT, transaction },
      );
      await queryInterface.addColumn({ tableName: "users", schema }, "account_type", {
        type: DataTypes.STRING(16),
        allowNull: false,
        defaultValue: "personal",
      }, { transaction });

      await sequelize.query("ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL", { transaction });
      // Preserve references when upgrading a database that applied the original BE-04 migration.
      await sequelize.query(`
        UPDATE users SET
          account_type = 'institutional', password_hash = NULL, email_verification_token = NULL,
          is_verified = FALSE, is_visible = FALSE, invisible_mode = TRUE,
          last_latitude = NULL, last_longitude = NULL, last_seen_at = NULL, updated_at = NOW()
        WHERE user_id = :id AND email = :email
      `, { replacements: owner, transaction });

      await sequelize.query(`
        ALTER TABLE users ADD CONSTRAINT ${constraint} CHECK (
          (account_type = 'personal' AND password_hash IS NOT NULL AND user_id <> :id
            AND lower(email) <> :email)
          OR (account_type = 'institutional' AND password_hash IS NULL
            AND email_verification_token IS NULL
            AND last_latitude IS NULL AND last_longitude IS NULL AND last_seen_at IS NULL)
        )
      `, { replacements: owner, transaction });
    });
  },

  async down(queryInterface: QueryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      await sequelize.query("LOCK TABLE users IN ACCESS EXCLUSIVE MODE", { transaction });
      const institutions = await sequelize.query(
        "SELECT 1 FROM users WHERE account_type = 'institutional' LIMIT 1",
        { type: QueryTypes.SELECT, transaction },
      );
      if (institutions.length) {
        throw new Error("Remove the institutional accounts safely before rolling back account types");
      }

      const [{ schema }] = await sequelize.query<{ schema: string }>(
        "SELECT current_schema() AS schema", { type: QueryTypes.SELECT, transaction },
      );
      await queryInterface.removeConstraint({ tableName: "users", schema }, constraint, { transaction });
      await sequelize.query("ALTER TABLE users ALTER COLUMN password_hash SET NOT NULL", { transaction });
      await queryInterface.removeColumn({ tableName: "users", schema }, "account_type", { transaction });
    });
  },
};
