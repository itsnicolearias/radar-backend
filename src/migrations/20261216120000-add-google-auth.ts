import type { QueryInterface } from "sequelize";
import { RADAR_EVENT_OWNER_EMAIL, RADAR_EVENT_OWNER_ID } from "../constants/account.constants";

const owner = { id: RADAR_EVENT_OWNER_ID, email: RADAR_EVENT_OWNER_EMAIL };

function accountConstraint(googleEnabled: boolean) {
  return `
    ALTER TABLE users DROP CONSTRAINT users_account_type_check,
      ADD CONSTRAINT users_account_type_check CHECK (
        (account_type = 'personal' AND user_id <> :id AND lower(email) <> :email
          AND (password_hash IS NOT NULL ${googleEnabled ? "OR google_id IS NOT NULL" : ""}))
        OR (account_type = 'institutional' AND password_hash IS NULL
          ${googleEnabled ? "AND google_id IS NULL" : ""}
          AND email_verification_token IS NULL AND last_latitude IS NULL
          AND last_longitude IS NULL AND last_seen_at IS NULL)
      )
  `;
}

export default {
  async up({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        LOCK TABLE users IN ACCESS EXCLUSIVE MODE;
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM users GROUP BY lower(email) HAVING count(*) > 1) THEN
            RAISE EXCEPTION 'Resolve case-insensitive duplicate user emails before enabling Google';
          END IF;
        END $$;
        CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email));
        ALTER TABLE users ADD COLUMN google_id VARCHAR(255) UNIQUE CHECK (btrim(google_id) <> '');
      `, { transaction });
      await sequelize.query(accountConstraint(true), { replacements: owner, transaction });
    });
  },

  async down({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        LOCK TABLE users IN ACCESS EXCLUSIVE MODE;
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM users WHERE google_id IS NOT NULL) THEN
            RAISE EXCEPTION 'Cannot discard Google identities. Roll back the application only';
          END IF;
        END $$;
      `, { transaction });
      await sequelize.query(accountConstraint(false), { replacements: owner, transaction });
      await sequelize.query("ALTER TABLE users DROP COLUMN google_id; DROP INDEX users_email_lower_unique", { transaction });
    });
  },
};
