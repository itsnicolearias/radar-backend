import type { QueryInterface } from "sequelize"

export default {
  async up({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(
        `
        ALTER TABLE events
          ADD COLUMN event_type varchar(5) NOT NULL DEFAULT 'event',
          ADD COLUMN zone varchar(100),
          ADD COLUMN whatsapp_group_url text,
          ADD CONSTRAINT events_plan_check CHECK (
            (event_type = 'event' AND whatsapp_group_url IS NULL) OR
            (event_type = 'plan' AND source_type = 'user' AND max_attendees IS NOT NULL AND max_attendees >= 2
              AND start_date IS NOT NULL AND end_date IS NOT NULL AND end_date > start_date
              AND (whatsapp_group_url IS NULL OR whatsapp_group_url ~ '^https://chat[.]whatsapp[.]com/[A-Za-z0-9_-]{10,64}$'))
          );
        CREATE INDEX events_owner_active_plans ON events(user_id, end_date)
          WHERE event_type='plan' AND publication_status='published';
        CREATE TABLE event_participants (
          event_id uuid REFERENCES events(event_id) ON DELETE CASCADE,
          user_id uuid REFERENCES users(user_id) ON DELETE CASCADE,
          created_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY(event_id, user_id)
        );
        CREATE INDEX participants_by_user ON event_participants(user_id, event_id);
        CREATE TABLE event_reports (
          report_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          event_id uuid REFERENCES events(event_id) ON DELETE SET NULL,
          user_id uuid REFERENCES users(user_id) ON DELETE SET NULL,
          reason varchar(500) NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          reviewed_at timestamptz,
          reviewed_by uuid REFERENCES users(user_id) ON DELETE SET NULL
        );
        CREATE INDEX reports_by_user ON event_reports(user_id, created_at);
        CREATE TABLE event_import_success (source text PRIMARY KEY, succeeded_at timestamptz NOT NULL);
      `,
        { transaction }
      )
    })
  },

  async down({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(
        `
        DO $$ BEGIN
          IF EXISTS (SELECT FROM events WHERE event_type='plan' OR zone IS NOT NULL)
             OR EXISTS (SELECT FROM event_reports) THEN
            RAISE EXCEPTION 'Archive phase 1 data and restore the pre-upgrade backup';
          END IF;
        END $$;
        DROP TABLE event_reports, event_participants, event_import_success;
        ALTER TABLE events DROP COLUMN event_type, DROP COLUMN zone, DROP COLUMN whatsapp_group_url;
      `,
        { transaction }
      )
    })
  },
}
