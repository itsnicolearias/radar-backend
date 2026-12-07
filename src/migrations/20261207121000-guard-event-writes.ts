import type { QueryInterface } from "sequelize";

module.exports = {
  async up({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        CREATE FUNCTION radar_validate_event_write() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF TG_OP = 'INSERT' OR NEW.location IS DISTINCT FROM OLD.location THEN
            IF NEW.location IS NULL OR NEW.location !~ '[^[:space:]]' THEN
              RAISE EXCEPTION 'Event location is required' USING ERRCODE = '23514';
            END IF;
          END IF;
          IF TG_OP = 'INSERT' OR NEW.latitude IS DISTINCT FROM OLD.latitude THEN
            IF NEW.latitude IS NULL OR NEW.latitude NOT BETWEEN -90 AND 90 THEN
              RAISE EXCEPTION 'Invalid event latitude' USING ERRCODE = '23514';
            END IF;
          END IF;
          IF TG_OP = 'INSERT' OR NEW.longitude IS DISTINCT FROM OLD.longitude THEN
            IF NEW.longitude IS NULL OR NEW.longitude NOT BETWEEN -180 AND 180 THEN
              RAISE EXCEPTION 'Invalid event longitude' USING ERRCODE = '23514';
            END IF;
          END IF;
          IF TG_OP = 'INSERT' OR NEW.start_date IS DISTINCT FROM OLD.start_date
            OR NEW.end_date IS DISTINCT FROM OLD.end_date THEN
            IF NEW.end_date IS NULL OR NOT isfinite(NEW.end_date)
              OR NOT isfinite(NEW.start_date) OR NEW.end_date <= NEW.start_date THEN
              RAISE EXCEPTION 'Event end date must be after start date' USING ERRCODE = '23514';
            END IF;
          END IF;
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER radar_validate_event_write
          BEFORE INSERT OR UPDATE OF location, latitude, longitude, start_date, end_date
          ON events FOR EACH ROW EXECUTE FUNCTION radar_validate_event_write();
      `, { transaction });
    });
  },

  async down({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(`
        DROP TRIGGER radar_validate_event_write ON events;
        DROP FUNCTION radar_validate_event_write();
      `, { transaction });
    });
  },
};
