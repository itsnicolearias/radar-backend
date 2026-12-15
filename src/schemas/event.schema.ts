import { z } from "zod"
import { latitudeSchema, longitudeSchema, radiusSchema } from "./geo.schema"
import { eventLocationFields, eventLocationSchema } from "./event-location.schema"
import { venueNameSchema } from "./place.schema"

/**
 * @swagger
 * components:
 *   schemas:
 *     Event:
 *       type: object
 *       properties:
 *         eventType: { type: string, enum: [event, plan] }
 *         zone: { type: string, nullable: true }
 *         participantCount: { type: integer, minimum: 1 }
 *         spotsLeft: { type: integer, minimum: 0 }
 *         availability: { type: string, enum: [open, full] }
 *         hasWhatsAppGroup: { type: boolean }
 *         myParticipation: { type: string, enum: [none, joined, organizer], description: Authenticated plan reads only }
 *         interestCount: { type: integer }
 *         isInterested: { type: boolean }
 *         nextSession: { type: string, format: date-time }
 *         rank: { type: integer, minimum: 1 }
 *         Organizer:
 *           type: object
 *           nullable: true
 *           properties:
 *             displayName: { type: string, nullable: true }
 *         eventId:
 *           type: string
 *           format: uuid
 *         userId:
 *           description: Technical owner for imports. See organizerName for the actual organizer.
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
 *         venueName:
 *           type: string
 *           nullable: true
 *         city:
 *           type: string
 *           nullable: true
 *         province:
 *           type: string
 *           nullable: true
 *         countryCode:
 *           type: string
 *           nullable: true
 *         placeId:
 *           type: string
 *           nullable: true
 *         geocodingProvider:
 *           type: string
 *           nullable: true
 *         timezone:
 *           type: string
 *           nullable: true
 *         locationSource:
 *           type: string
 *           enum: [geocoded, manual]
 *           nullable: true
 *         distance:
 *           type: number
 *           description: Distance in meters, present in geographic results.
 *         startDate:
 *           type: string
 *           format: date-time
 *           nullable: true
 *           description: An imported draft can await date and time confirmation.
 *         endDate:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         scheduleType:
 *           type: string
 *           enum: [continuous, daily, specific, unknown]
 *           nullable: true
 *         schedule:
 *           type: object
 *           nullable: true
 *           properties:
 *             timezone: { type: string }
 *             startDay: { type: string, format: date, nullable: true }
 *             endDay: { type: string, format: date, nullable: true }
 *             sourceText: { type: string, nullable: true }
 *             sessions:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   startsAt: { type: string, format: date-time }
 *                   endsAt: { type: string, format: date-time }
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
 *         sourceType:
 *           type: string
 *           enum: [user, official, external]
 *         sourceName:
 *           type: string
 *           nullable: true
 *         sourceUrl:
 *           type: string
 *           format: uri
 *           nullable: true
 *         organizerName:
 *           type: string
 *           nullable: true
 *         publicationStatus:
 *           type: string
 *           enum: [draft, published, cancelled, rejected]
 *         imageUrl:
 *           type: string
 *           format: uri
 *           nullable: true
 *         imageAuthorized:
 *           type: boolean
 *           readOnly: true
 *           description: Whether the published cover was authorized for public display.
 *         lastVerifiedAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         ticketUrl:
 *           type: string
 *           format: uri
 *           nullable: true
 *         currency:
 *           type: string
 *           nullable: true
 *           example: ARS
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
 *       description: Plans require maxAttendees of at least 2 including the organizer. Supply a confirmed placeId with locationSource geocoded, or a confirmed address and map pin with locationSource manual and an optional countryCode. Existing clients can submit the location, latitude and longitude tuple.
 *       oneOf:
 *         - required: [locationSource, locationConfirmed, placeId]
 *           properties:
 *             locationSource:
 *               enum: [geocoded]
 *         - required: [locationSource, locationConfirmed, location, latitude, longitude, city, province, timezone]
 *           properties:
 *             locationSource:
 *               enum: [manual]
 *         - required: [location, latitude, longitude]
 *           not:
 *             required: [locationSource]
 *       properties:
 *         eventType: { type: string, enum: [event, plan], default: event }
 *         zone: { type: string, nullable: true, maxLength: 100 }
 *         imageUrl: { type: string, format: uri, nullable: true }
 *         whatsappGroupUrl: { type: string, format: uri, writeOnly: true, nullable: true, description: HTTPS chat.whatsapp.com invitation for plans only }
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
 *         venueName:
 *           type: string
 *           nullable: true
 *         city:
 *           type: string
 *         province:
 *           type: string
 *         countryCode:
 *           type: string
 *         placeId:
 *           type: string
 *         timezone:
 *           type: string
 *         locationSource:
 *           type: string
 *           enum: [geocoded, manual]
 *         locationConfirmed:
 *           type: boolean
 *           enum: [true]
 *         confirmedCoordinates:
 *           type: object
 *           description: Required for Geoapify selections. Supply the displayed coordinates.
 *           required: [latitude, longitude]
 *           properties:
 *             latitude: { type: number }
 *             longitude: { type: number }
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
  eventType: z.enum(["event", "plan"]).optional(),
  zone: z.string().trim().min(1).max(100).nullable().optional(),
  imageUrl: z
    .url({ protocol: /^https$/ })
    .nullable()
    .optional(),
  whatsappGroupUrl: z
    .string()
    .regex(/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{10,64}$/)
    .nullable()
    .optional(),
  title: z.string().min(1).max(100),
  description: z.string().optional(),
  venueName: venueNameSchema.optional(),
  startDate: z
    .string()
    .datetime({ offset: true })
    .transform((value) => new Date(value)),
  endDate: z
    .string()
    .datetime({ offset: true })
    .transform((value) => new Date(value)),
  isPublic: z.boolean().optional(),
  maxAttendees: z.number().int().min(-2147483648).max(2147483647).optional(),
  price: z.number().min(-99999999.99).max(99999999.99).optional(),
  category: z.string().max(255).optional(),
})

const locationKeys = Object.keys(eventLocationFields.shape) as Array<keyof typeof eventLocationFields.shape>

export const createEventSchema = z.intersection(eventFields, eventLocationFields).transform((body, ctx) => {
  const { locationFields, fields } = separateLocation(body)
  const parsed = eventLocationSchema.safeParse(locationFields)
  if (!parsed.success) {
    ctx.addIssue({
      code: "custom",
      path: ["location"],
      message: "Provide a complete location using one supported origin",
    })
    return z.NEVER
  }
  return { ...fields, locationChange: parsed.data }
})

export const updateEventSchema = z.intersection(eventFields.partial(), eventLocationFields).transform((body, ctx) => {
  const { locationFields, fields } = separateLocation(body)
  if (Object.keys(locationFields).length === 0) return { ...fields, locationChange: undefined }
  const parsed = eventLocationSchema.safeParse(locationFields)
  if (!parsed.success) {
    ctx.addIssue({
      code: "custom",
      path: ["location"],
      message: "Provide a complete location using one supported origin",
    })
    return z.NEVER
  }
  return { ...fields, locationChange: parsed.data }
})

function separateLocation<T extends z.output<typeof eventLocationFields>>(body: T) {
  const fields = { ...body }
  const locationFields: Record<string, unknown> = {}
  for (const key of locationKeys) {
    if (fields[key] !== undefined) locationFields[key] = fields[key]
    delete fields[key]
  }
  return { fields: fields as Omit<T, keyof typeof eventLocationFields.shape>, locationFields }
}

export const eventIdSchema = z.string().uuid()

const positiveInteger = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().positive().max(2147483647))

export const eventListSchema = z
  .object({
    eventType: z.enum(["event", "plan"]).optional(),
    scope: z.enum(["public", "organized", "joined"]).optional(),
    city: z.string().trim().min(1).max(100).optional(),
    zone: z.string().trim().min(1).max(100).optional(),
    day: z.iso.date().optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    availability: z.enum(["open", "full"]).optional(),
    page: positiveInteger.optional(),
    limit: positiveInteger.optional(),
    all: z.enum(["true", "false"]).optional(),
    latitude: latitudeSchema.optional(),
    longitude: longitudeSchema.optional(),
    radius: radiusSchema.optional(),
    category: z.string().min(1).max(255).optional(),
  })
  .transform(({ latitude, longitude, radius, ...query }, ctx) => {
    if ((query.day && (query.from || query.to)) || (query.from && query.to && query.from > query.to)) {
      ctx.addIssue({ code: "custom", message: "Invalid local date range" })
      return z.NEVER
    }
    if (latitude === undefined && longitude === undefined && radius === undefined) {
      return { ...query, geo: undefined }
    }
    if (latitude === undefined || longitude === undefined || radius === undefined) {
      ctx.addIssue({ code: "custom", message: "latitude, longitude and radius must be provided together" })
      return z.NEVER
    }
    return { ...query, geo: { latitude, longitude, radius } }
  })

export type EventListQuery = z.output<typeof eventListSchema>
