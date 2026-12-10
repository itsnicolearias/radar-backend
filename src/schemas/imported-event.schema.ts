import { z } from "zod";
import { IMPORTED_EVENT_SOURCE_TYPES } from "../constants/event.constants";

const webUrl = z.string().trim().max(2048).url().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
}, "Expected an HTTP(S) URL without credentials");

// Store the supplied link without rewriting its path or query string.
const dateTime = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const eventFields = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().optional(),
  location: z.string().trim().min(1).max(150).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  startDate: dateTime,
  endDate: dateTime.optional(),
  organizerName: z.string().trim().min(1).max(150).nullable().optional(),
  imageUrl: webUrl.nullable().optional(),
  ticketUrl: webUrl.nullable().optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).nullable().optional(),
  price: z.number().min(0).max(99999999.99).optional(),
  maxAttendees: z.number().int().min(1).max(2147483647).optional(),
  category: z.string().trim().min(1).max(255).optional(),
});

export const importEventSchema = eventFields.extend({
  sourceType: z.enum(IMPORTED_EVENT_SOURCE_TYPES),
  sourceName: z.string().trim().min(1).max(150),
  sourceUrl: webUrl,
  externalId: z.string().trim().min(1).max(255),
}).strict();

const session = z.strictObject({
  startsAt: dateTime,
  endsAt: dateTime,
}).refine(({ startsAt, endsAt }) => endsAt > startsAt, "Session end must be after its start");

export const editImportedEventSchema = eventFields.partial().extend({
  sourceUrl: webUrl.optional(),
  scheduleType: z.enum(["continuous", "specific"]).optional(),
  sessions: z.array(session).min(1).max(367).optional(),
}).strict()
  .refine((body) => Object.keys(body).length > 0, "At least one field is required")
  .refine((body) => !(body.scheduleType === "continuous" && body.sessions) &&
    !(body.scheduleType === "specific" && !body.sessions), "Provide sessions for a specific schedule only");

export const approveImportedEventSchema = z.object({
  sourceVerified: z.literal(true),
  imageReuseAuthorized: z.boolean().optional(),
  reviewedDuplicateIds: z.array(z.string().uuid()).default([]),
}).strict();

export const listEventDraftsSchema = z.object({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type ImportEventInput = z.infer<typeof importEventSchema>;
export type EditImportedEventInput = z.infer<typeof editImportedEventSchema>;
export type ApproveImportedEventInput = z.infer<typeof approveImportedEventSchema>;

/**
 * @swagger
 * components:
 *   parameters:
 *     ImportedEventId:
 *       in: path
 *       name: eventId
 *       required: true
 *       schema: { type: string, format: uuid }
 *   responses:
 *     EventModeratorRequired:
 *       description: A verified account in the event moderator allowlist is required
 *   schemas:
 *     ImportedEventEdit:
 *       type: object
 *       additionalProperties: false
 *       minProperties: 1
 *       properties:
 *         title: { type: string, maxLength: 100 }
 *         description: { type: string }
 *         location: { type: string, maxLength: 150 }
 *         latitude: { type: number, minimum: -90, maximum: 90 }
 *         longitude: { type: number, minimum: -180, maximum: 180 }
 *         startDate: { type: string, format: date-time }
 *         endDate: { type: string, format: date-time }
 *         scheduleType:
 *           type: string
 *           enum: [continuous, specific]
 *           description: Confirm a continuous interval, or provide a replacement list of sessions.
 *         sessions:
 *           type: array
 *           minItems: 1
 *           maxItems: 367
 *           description: Confirmed replacement sessions. Omitted event dates are derived from these sessions.
 *           items:
 *             type: object
 *             required: [startsAt, endsAt]
 *             properties:
 *               startsAt: { type: string, format: date-time }
 *               endsAt: { type: string, format: date-time }
 *         organizerName: { type: string, maxLength: 150, nullable: true }
 *         sourceUrl: { type: string, format: uri }
 *         imageUrl: { type: string, format: uri, nullable: true }
 *         ticketUrl: { type: string, format: uri, nullable: true }
 *         currency: { type: string, example: ARS, nullable: true }
 *         price: { type: number, minimum: 0 }
 *         maxAttendees: { type: integer, minimum: 1 }
 *         category: { type: string }
 *     EventImport:
 *       type: object
 *       additionalProperties: false
 *       required: [sourceType, sourceName, sourceUrl, externalId, title, startDate]
 *       properties:
 *         sourceType: { type: string, enum: [official, external] }
 *         sourceName: { type: string, maxLength: 150 }
 *         sourceUrl: { type: string, format: uri }
 *         externalId: { type: string, maxLength: 255 }
 *         title: { type: string, maxLength: 100 }
 *         description: { type: string }
 *         location: { type: string, maxLength: 150 }
 *         latitude: { type: number, minimum: -90, maximum: 90 }
 *         longitude: { type: number, minimum: -180, maximum: 180 }
 *         startDate: { type: string, format: date-time }
 *         endDate: { type: string, format: date-time }
 *         organizerName: { type: string, maxLength: 150, nullable: true }
 *         imageUrl: { type: string, format: uri, nullable: true }
 *         ticketUrl: { type: string, format: uri, nullable: true }
 *         currency: { type: string, example: ARS, nullable: true }
 *         price: { type: number, minimum: 0 }
 *         maxAttendees: { type: integer, minimum: 1 }
 *         category: { type: string }
 *     EventModerationReview:
 *       type: object
 *       properties:
 *         event:
 *           allOf:
 *             - $ref: '#/components/schemas/Event'
 *             - type: object
 *               properties:
 *                 importSnapshot:
 *                   type: object
 *                   nullable: true
 *                   description: Latest municipal observation, including source fields and issues for review.
 *         possibleDuplicates:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               eventId: { type: string, format: uuid }
 *               title: { type: string }
 *               startDate: { type: string, format: date-time }
 *               location: { type: string }
 *               sourceName: { type: string }
 *               sourceUrl: { type: string, format: uri }
 *               publicationStatus: { type: string, enum: [draft, published] }
 *     EventImportResult:
 *       allOf:
 *         - $ref: '#/components/schemas/EventModerationReview'
 *         - type: object
 *           properties:
 *             created: { type: boolean }
 *     EventApproval:
 *       type: object
 *       additionalProperties: false
 *       required: [sourceVerified]
 *       properties:
 *         sourceVerified:
 *           type: boolean
 *           enum: [true]
 *           description: The moderator verified the event information against the source URL
 *         imageReuseAuthorized:
 *           type: boolean
 *           description: Must be true when the event has an image URL
 *         reviewedDuplicateIds:
 *           type: array
 *           description: IDs of possible duplicates reviewed by the moderator
 *           items: { type: string, format: uuid }
 */
