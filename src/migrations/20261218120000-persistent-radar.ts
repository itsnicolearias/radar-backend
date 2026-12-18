import type { QueryInterface } from "sequelize"

export default {
  async up({ sequelize }: QueryInterface) {
    // Account preferences and coordinates already live on users. Do not copy temporary session fixes.
    await sequelize.query("DROP TABLE radar_presence")
  },

  async down({ sequelize }: QueryInterface) {
    // Older servers require this table. Clients must publish a new position after rollback.
    await sequelize.query(`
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
      `)
  },
}
