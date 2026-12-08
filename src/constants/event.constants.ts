export const RADAR_EVENT_OWNER_ID = "5b3bc9d2-46d7-43a9-8ee6-8cd2c6e448a7";

export const IMPORTED_EVENT_SOURCE_TYPES = ["official", "external"] as const;
export const EVENT_SOURCE_TYPES = ["user", ...IMPORTED_EVENT_SOURCE_TYPES] as const;
export const EVENT_PUBLICATION_STATUSES = ["draft", "published", "cancelled", "rejected"] as const;
