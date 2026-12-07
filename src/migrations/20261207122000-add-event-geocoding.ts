import type { QueryInterface } from "sequelize"

module.exports = {
  async up({ sequelize }: QueryInterface) {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(
        `
        ALTER TABLE events
          ADD COLUMN venue_name varchar(150),
          ADD COLUMN city varchar(100),
          ADD COLUMN province varchar(100),
          ADD COLUMN country_code varchar(2),
          ADD COLUMN place_id varchar(512),
          ADD COLUMN geocoding_provider varchar(50),
          ADD COLUMN timezone varchar(100),
          ADD COLUMN location_source varchar(12),
          ADD CONSTRAINT events_location_source_check CHECK (
            CASE
              WHEN location_source IS NULL THEN
                place_id IS NULL AND geocoding_provider IS NULL AND
                city IS NULL AND province IS NULL AND country_code IS NULL AND timezone IS NULL
              WHEN location_source IN ('manual', 'geocoded') THEN
                location IS NOT NULL AND location ~ '[^[:space:]]' AND
                latitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND
                longitude IS NOT NULL AND longitude BETWEEN -180 AND 180 AND
                (latitude <> 0 OR longitude <> 0) AND
                city IS NOT NULL AND city ~ '[^[:space:]]' AND
                province IS NOT NULL AND province ~ '[^[:space:]]' AND
                country_code IS NOT NULL AND country_code ~ '^[A-Z]{2}$' AND
                timezone IS NOT NULL AND timezone ~ '[^[:space:]]' AND
                CASE WHEN location_source = 'geocoded' THEN
                  place_id IS NOT NULL AND geocoding_provider IS NOT NULL AND
                  split_part(place_id, ':', 1) = geocoding_provider AND geocoding_provider <> ''
                ELSE
                  place_id IS NULL AND geocoding_provider IS NULL
                END
              ELSE FALSE
            END
          ) NOT VALID;
      `,
        { transaction }
      )
    })
  },

  async down({ sequelize }: QueryInterface) {
    await sequelize.query(`
      ALTER TABLE events
        DROP CONSTRAINT events_location_source_check,
        DROP COLUMN location_source,
        DROP COLUMN timezone,
        DROP COLUMN geocoding_provider,
        DROP COLUMN place_id,
        DROP COLUMN country_code,
        DROP COLUMN province,
        DROP COLUMN city,
        DROP COLUMN venue_name;
    `)
  },
}
