import type { EventSchedule, ScheduleType } from "./event-schedule.interface";
import type { EVENT_PUBLICATION_STATUSES, EVENT_SOURCE_TYPES } from "../constants/event.constants";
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
  eventType: "event" | "plan";
  zone: string | null;
  userId: string;
  title: string;
  description: string | null;
  venueName: string | null;
  startDate: Date | null;
  endDate: Date | null;
  isPublic: boolean;
  maxAttendees: number | null;
  price: number | null;
  category: string | null;
  sourceType: typeof EVENT_SOURCE_TYPES[number];
  sourceName: string | null;
  sourceUrl: string | null;
  externalId: string | null;
  organizerName: string | null;
  publicationStatus: typeof EVENT_PUBLICATION_STATUSES[number];
  imageUrl: string | null;
  coverCloudinaryPublicId: string | null;
  readonly imageAuthorized?: boolean;
  lastVerifiedAt: Date | null;
  ticketUrl: string | null;
  currency: string | null;
  scheduleType: ScheduleType | null;
  schedule: EventSchedule | null;
  importManualFields: string[] | null;
  importSnapshot: unknown;
  importCheckedAt: Date | null;
}

export type EventCreationAttributes =
  Pick<EventAttributes, "userId" | "title" | "startDate" | "endDate"> &
  Partial<Omit<EventAttributes, "userId" | "title" | "startDate" | "endDate">>;
