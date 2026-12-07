import { z } from "zod";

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
 *           type: string
 *           nullable: true
 *         longitude:
 *           type: string
 *           nullable: true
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
 *           type: string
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
  latitude: z.number().min(-90).max(90).transform(String),
  longitude: z.number().min(-180).max(180).transform(String),
  startDate: z.string().datetime({ offset: true }).transform((value) => new Date(value)),
  endDate: z.string().datetime({ offset: true }).transform((value) => new Date(value)),
  isPublic: z.boolean().optional(),
  maxAttendees: z.number().int().min(-2147483648).max(2147483647).optional(),
  price: z.number().min(-99999999.99).max(99999999.99).transform(String).optional(),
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
});
