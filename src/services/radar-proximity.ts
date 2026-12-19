// Apply only after PostGIS has filtered, ordered and limited the results.
export function publicDistance(meters: unknown): number {
  if (typeof meters !== "number" || !Number.isFinite(meters) || meters < 0) {
    throw new Error("Invalid radar distance");
  }
  return Math.max(50, meters);
}
