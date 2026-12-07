import type { z } from "zod";
import type { createEventSchema, updateEventSchema } from "../schemas/event.schema";

export type CreateEventInput = z.output<typeof createEventSchema>;
export type UpdateEventInput = z.output<typeof updateEventSchema>;

export interface EventAttributes {
  eventId: string;
  userId: string;
  title: string;
  description: string | null;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  startDate: Date;
  endDate: Date | null;
  isPublic: boolean;
  maxAttendees: number | null;
  price: number | null;
  category: string | null;
}

export type EventCreationAttributes = CreateEventInput & {
  eventId?: string;
  userId: string;
};
