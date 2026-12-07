import type { z } from "zod";
import type { createEventSchema, updateEventSchema } from "../schemas/event.schema";

export type CreateEventInput = z.output<typeof createEventSchema>;
export type UpdateEventInput = z.output<typeof updateEventSchema>;

export interface EventLocationAttributes {
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  city: string | null;
  province: string | null;
  countryCode: string | null;
  placeId: string | null;
  geocodingProvider: string | null;
  timezone: string | null;
  locationSource: "geocoded" | "manual" | null;
}

export interface EventAttributes extends EventLocationAttributes {
  eventId: string;
  userId: string;
  title: string;
  description: string | null;
  venueName: string | null;
  startDate: Date;
  endDate: Date | null;
  isPublic: boolean;
  maxAttendees: number | null;
  price: number | null;
  category: string | null;
}

export type EventCreationAttributes =
  Pick<EventAttributes, "userId" | "title" | "startDate" | "endDate"> &
  Partial<Omit<EventAttributes, "userId" | "title" | "startDate" | "endDate">>;
