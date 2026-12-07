import { z } from "zod";
import { latitudeSchema, longitudeSchema, radiusSchema } from "./geo.schema";

/**
 * @swagger
 * components:
 *   schemas:
 *     Event:
 *       type: object
 *       properties:
 *         eventId:
 *           type: string
 *           format: uuid
 *         userId:
 *           type: string
 *           format: uuid
 *         title:
 *           type: string
 *         description:
 *           type: string
 *         location:
 *           type: string
 *           nullable: true
 *         latitude:
 *           type: number
 *           nullable: true
 *         longitude:
 *           type: number
 *           nullable: true
 *         distance:
 *           type: number
 *           description: Distance in meters, present in geographic results.
 *         startDate:
 *           type: string
 *           format: date-time
 *         endDate:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         isPublic:
 *           type: boolean
 *         maxAttendees:
 *           type: integer
 *         price:
 *           type: number
 *           nullable: true
 *         category:
 *           type: string
 *           nullable: true
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *     CreateEvent:
 *       type: object
 *       required:
 *         - title
 *         - startDate
 *         - endDate
 *         - location
 *         - latitude
 *         - longitude
 *       properties:
 *         title:
 *           type: string
 *         description:
 *           type: string
 *         location:
 *           type: string
 *         latitude:
 *           type: number
 *         longitude:
 *           type: number
 *         startDate:
 *           type: string
 *           format: date-time
 *         endDate:
 *           type: string
 *           format: date-time
 *         isPublic:
 *           type: boolean
 *         maxAttendees:
 *           type: integer
 *         price:
 *           type: number
 *         category:
 *           type: string
 */
const eventFields = z.object({
  title: z.string().min(1).max(100),
  description: z.string().optional(),
  location: z.string().trim().min(1).max(150),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  startDate: z.string().datetime({ offset: true }).transform((value) => new Date(value)),
  endDate: z.string().datetime({ offset: true }).transform((value) => new Date(value)),
  isPublic: z.boolean().optional(),
  maxAttendees: z.number().int().min(-2147483648).max(2147483647).optional(),
  price: z.number().min(-99999999.99).max(99999999.99).optional(),
  category: z.string().max(255).optional(),
});

export const createEventSchema = eventFields;
export const updateEventSchema = eventFields.partial();

export const eventIdSchema = z.string().uuid();

const positiveInteger = z.string().regex(/^\d+$/).transform(Number).pipe(
  z.number().int().positive().max(2147483647)
);

export const eventListSchema = z.object({
  page: positiveInteger.optional(),
  limit: positiveInteger.optional(),
  all: z.enum(["true", "false"]).optional(),
  latitude: latitudeSchema.optional(),
  longitude: longitudeSchema.optional(),
  radius: radiusSchema.optional(),
  category: z.string().min(1).max(255).optional(),
}).transform(({ latitude, longitude, radius, ...query }, ctx) => {
  if (latitude === undefined && longitude === undefined && radius === undefined) {
    return { ...query, geo: undefined };
  }
  if (latitude === undefined || longitude === undefined || radius === undefined) {
    ctx.addIssue({ code: "custom", message: "latitude, longitude and radius must be provided together" });
    return z.NEVER;
  }
  return { ...query, geo: { latitude, longitude, radius } };
});

export type EventListQuery = z.output<typeof eventListSchema>;
