import type { QueryInterface } from "sequelize"

export default {
  async up({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(
        `
        ALTER TABLE users ADD COLUMN onboarding_completed_at timestamptz,
          ADD COLUMN session_version integer NOT NULL DEFAULT 0;
        UPDATE users SET onboarding_completed_at=now()
          WHERE account_type='personal' AND display_name ~ '[^[:space:]]';
        CREATE TABLE password_resets (
          user_id uuid PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
          token_hash char(64) NOT NULL UNIQUE,
          expires_at timestamptz NOT NULL
        );
        CREATE TABLE radar_presence (
          user_id uuid REFERENCES users(user_id) ON DELETE CASCADE,
          session_id text NOT NULL,
          channel text NOT NULL,
          latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),
          longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180),
          renewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
          PRIMARY KEY(user_id, session_id, channel)
        );
        CREATE INDEX presence_expiry ON radar_presence(renewed_at);
      `,
        { transaction }
      )
    })
  },

  async down({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(
        `
        DROP TABLE radar_presence, password_resets;
        ALTER TABLE users DROP COLUMN onboarding_completed_at, DROP COLUMN session_version;
      `,
        { transaction }
      )
    })
  },
}
