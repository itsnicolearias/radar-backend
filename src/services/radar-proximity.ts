// SQL fragments below use fixed identifiers, named placeholders or validated finite numbers.
// Use the same grid for inclusion, ordering, distances and socket watches. Otherwise varying
// the radius would reveal the original point even when the response only contains a band.
function gridPoint(longitude: string, latitude: string) {
  const row = `round(CAST(${latitude} AS numeric), 2)`;
  // 0.01° latitude is about 1.1 km. Use fewer columns towards the poles, based only
  // on the rounded latitude so that the spacing cannot disclose the original latitude.
  const halfColumns = `GREATEST(1, round(18000 * cos(radians(${row}))))`;
  return `ST_SnapToGrid(ST_MakePoint(${longitude}, ${row}), 0, 0, 180.0 / ${halfColumns}, 0.01)::geography`;
}

export function queryPoint(longitude: number, latitude: number) {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) throw new Error("Invalid radar origin");
  return gridPoint(String(longitude), String(latitude));
}

export const radarPoints = {
  user: gridPoint("last_longitude", "last_latitude"),
  origin: gridPoint(":lng", ":lat"),
  observer: gridPoint("longitude", "latitude"),
  previous: gridPoint(":previousLongitude", ":previousLatitude"),
  current: gridPoint(":longitude", ":latitude"),
};

const sectors = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
export type Proximity = {
  distanceBand: "under_1km" | "1_5km" | "5_10km" | "10_25km" | "25km_plus" | null;
  sector: typeof sectors[number] | null;
};

export function publicProximity(meters: unknown, azimuth: unknown, showLocation: boolean): Proximity {
  if (!showLocation || typeof meters !== "number" || !Number.isFinite(meters)) return { distanceBand: null, sector: null };
  if (meters < 1000) return { distanceBand: "under_1km", sector: null };
  const sector = typeof azimuth === "number" && Number.isFinite(azimuth)
    ? sectors[Math.round(azimuth * 4 / Math.PI) % sectors.length]
    : null;
  if (meters < 5000) return { distanceBand: "1_5km", sector };
  if (meters < 10000) return { distanceBand: "5_10km", sector };
  if (meters < 25000) return { distanceBand: "10_25km", sector };
  return { distanceBand: "25km_plus", sector };
}
