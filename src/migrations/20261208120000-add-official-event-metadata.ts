import { DataTypes, QueryInterface, QueryTypes } from "sequelize";
import { EVENT_PUBLICATION_STATUSES, EVENT_SOURCE_TYPES, RADAR_EVENT_OWNER_ID } from "../constants/event.constants";

const columns = {
  source_type: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "user" },
  source_name: { type: DataTypes.STRING(150) },
  source_url: { type: DataTypes.TEXT },
  external_id: { type: DataTypes.STRING(255) },
  organizer_name: { type: DataTypes.STRING(150) },
  publication_status: {
    type: DataTypes.STRING(10),
    allowNull: false,
    defaultValue: "published",
  },
  image_url: { type: DataTypes.TEXT },
  last_verified_at: { type: DataTypes.DATE },
  ticket_url: { type: DataTypes.TEXT },
  currency: { type: DataTypes.STRING(3) },
};

export default {
  async up(queryInterface: QueryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const [{ schema }] = await sequelize.query<{ schema: string }>(
        "SELECT current_schema() AS schema", { type: QueryTypes.SELECT, transaction },
      );
      const events = { tableName: "events", schema };
      const users = { tableName: "users", schema };
      const now = new Date();
      await queryInterface.bulkInsert(users, [{
        user_id: RADAR_EVENT_OWNER_ID,
        first_name: "Radar",
        last_name: "Institucional",
        display_name: "Radar",
        email: "event-owner@radar.invalid",
        password_hash: "disabled",
        is_verified: false,
        is_visible: false,
        invisible_mode: true,
        created_at: now,
        updated_at: now,
      }], { transaction });

      for (const [name, definition] of Object.entries(columns)) {
        await queryInterface.addColumn(events, name, definition, { transaction });
      }

      await queryInterface.addConstraint(events, {
        fields: ["source_type", "publication_status"],
        type: "check",
        name: "events_moderation_values_check",
        where: {
          source_type: [...EVENT_SOURCE_TYPES],
          publication_status: [...EVENT_PUBLICATION_STATUSES],
        },
        transaction,
      });
      await sequelize.query(`
        ALTER TABLE events ADD CONSTRAINT events_imported_source_check CHECK (
          source_type = 'user' OR (
            user_id = :ownerId AND
            NULLIF(btrim(source_name), '') IS NOT NULL AND
            NULLIF(btrim(source_url), '') IS NOT NULL AND
            NULLIF(btrim(external_id), '') IS NOT NULL
          )
        )
      `, { replacements: { ownerId: RADAR_EVENT_OWNER_ID }, transaction });
      await sequelize.query(`
        ALTER TABLE events ADD CONSTRAINT events_imported_publication_check CHECK (
          source_type = 'user' OR publication_status <> 'published' OR (
            NULLIF(btrim(title), '') IS NOT NULL AND
            NULLIF(btrim(location), '') IS NOT NULL AND
            end_date IS NOT NULL AND isfinite(end_date) AND isfinite(start_date) AND end_date > start_date AND
            latitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND
            longitude IS NOT NULL AND longitude BETWEEN -180 AND 180 AND
            last_verified_at IS NOT NULL
          )
        )
      `, { transaction });
      await sequelize.query(`
        CREATE UNIQUE INDEX events_external_id_per_source
        ON events (lower(btrim(source_name)), external_id)
        WHERE source_name IS NOT NULL AND external_id IS NOT NULL
      `, { transaction });
      await queryInterface.addIndex(events, ["start_date"], { name: "events_duplicate_search_start_idx", transaction });
      // Community writes keep their existing guards. Imports are allowed to be incomplete in draft.
      await sequelize.query(`
        DROP TRIGGER radar_validate_event_write ON events;
        CREATE TRIGGER radar_validate_event_write
          BEFORE INSERT OR UPDATE OF location, latitude, longitude, start_date, end_date ON events
          FOR EACH ROW WHEN (NEW.source_type = 'user') EXECUTE FUNCTION radar_validate_event_write();
      `, { transaction });
    });
  },

  async down(queryInterface: QueryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const [{ schema }] = await sequelize.query<{ schema: string }>(
        "SELECT current_schema() AS schema", { type: QueryTypes.SELECT, transaction },
      );
      const events = { tableName: "events", schema };
      const users = { tableName: "users", schema };
      await sequelize.query("LOCK TABLE events IN ACCESS EXCLUSIVE MODE", { transaction });
      const [imports] = await sequelize.query(
        "SELECT 1 FROM events WHERE source_type <> 'user' LIMIT 1", { transaction },
      );
      if (imports.length > 0) {
        throw new Error("Cannot roll back event moderation while imported events exist");
      }

      await sequelize.query(`
        DROP TRIGGER radar_validate_event_write ON events;
        CREATE TRIGGER radar_validate_event_write
          BEFORE INSERT OR UPDATE OF location, latitude, longitude, start_date, end_date ON events
          FOR EACH ROW EXECUTE FUNCTION radar_validate_event_write();
      `, { transaction });
      await queryInterface.removeIndex(events, "events_duplicate_search_start_idx", { transaction });
      await queryInterface.removeIndex(events, "events_external_id_per_source", { transaction });
      await queryInterface.removeConstraint(events, "events_imported_source_check", { transaction });
      await queryInterface.removeConstraint(events, "events_imported_publication_check", { transaction });
      await queryInterface.removeConstraint(events, "events_moderation_values_check", { transaction });
      for (const name of Object.keys(columns)) {
        await queryInterface.removeColumn(events, name, { transaction });
      }
      await queryInterface.bulkDelete(users, { user_id: RADAR_EVENT_OWNER_ID }, { transaction });
    });
  },
};
