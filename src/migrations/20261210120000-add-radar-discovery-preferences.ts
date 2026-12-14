import type { QueryInterface } from "sequelize";

export default {
  async up({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        ALTER TABLE users
          ADD COLUMN username VARCHAR(32),
          ADD COLUMN radar_invite_pending BOOLEAN NOT NULL DEFAULT FALSE;
        CREATE SEQUENCE radar_username_numbers;
        CREATE FUNCTION next_radar_username() RETURNS TEXT
        LANGUAGE SQL VOLATILE AS $$
          SELECT (ARRAY['sonar', 'nautilus', 'batiscafo', 'abismo', 'triton'])[(number % 5)::int + 1]
            || '-' || lpad(number::text, greatest(4, length(number::text)), '0')
          FROM (SELECT nextval('radar_username_numbers') AS number) AS allocation
        $$;
        CREATE FUNCTION assign_radar_username() RETURNS TRIGGER
        LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.account_type = 'personal' AND NEW.username IS NULL THEN
            NEW.username := next_radar_username();
          END IF;
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER users_assign_radar_username BEFORE INSERT ON users
          FOR EACH ROW EXECUTE FUNCTION assign_radar_username();
        UPDATE users SET username = next_radar_username() WHERE account_type = 'personal';
        ALTER TABLE users ADD CONSTRAINT users_personal_username_check CHECK (
          account_type <> 'personal' OR (username IS NOT NULL AND username ~ '^[a-z]+-[0-9]+$')
        );
        CREATE UNIQUE INDEX users_username_unique ON users (lower(username));
        CREATE INDEX users_username_prefix ON users (lower(username) text_pattern_ops);
        ALTER TABLE profiles ALTER COLUMN show_age SET DEFAULT FALSE;
      `, { transaction });
    });
  },

  async down({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        ALTER TABLE profiles ALTER COLUMN show_age SET DEFAULT TRUE;
        DROP TRIGGER users_assign_radar_username ON users;
        DROP FUNCTION assign_radar_username();
        DROP FUNCTION next_radar_username();
        DROP SEQUENCE radar_username_numbers;
        ALTER TABLE users DROP COLUMN username, DROP COLUMN radar_invite_pending;
      `, { transaction });
    });
  },
};
