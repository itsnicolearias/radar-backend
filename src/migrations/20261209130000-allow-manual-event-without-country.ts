import type { QueryInterface } from "sequelize"

async function replaceLocationCheck({ sequelize }: QueryInterface, requireManualCountry: boolean) {
  const validCountry = "(country_code IS NOT NULL AND country_code ~ '^[A-Z]{2}$')"
  const countryCodeCheck = requireManualCountry
    ? validCountry
    : `(${validCountry} OR (location_source = 'manual' AND country_code IS NULL))`

  await sequelize.transaction(async (transaction) => {
    await sequelize.query(
      `ALTER TABLE events
        DROP CONSTRAINT events_location_source_check,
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
              ${countryCodeCheck} AND
              timezone IS NOT NULL AND timezone ~ '[^[:space:]]' AND
              CASE WHEN location_source = 'geocoded' THEN
                place_id IS NOT NULL AND geocoding_provider IS NOT NULL AND
                split_part(place_id, ':', 1) = geocoding_provider AND geocoding_provider <> ''
              ELSE
                place_id IS NULL AND geocoding_provider IS NULL
              END
            ELSE FALSE
          END
        )`,
      { transaction }
    )
  })
}

export default {
  up: (queryInterface: QueryInterface) => replaceLocationCheck(queryInterface, false),
  down: (queryInterface: QueryInterface) => replaceLocationCheck(queryInterface, true),
}
