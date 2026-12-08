export const IMPORTED_EVENT_SOURCE_TYPES = ["official", "external"] as const;
export const EVENT_SOURCE_TYPES = ["user", ...IMPORTED_EVENT_SOURCE_TYPES] as const;
export const EVENT_PUBLICATION_STATUSES = ["draft", "published", "cancelled", "rejected"] as const;
