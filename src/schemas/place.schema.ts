import { z } from "zod"

/**
 * @swagger
 * components:
 *   schemas:
 *     GeocodedPlace:
 *       type: object
 *       properties:
 *         placeId: { type: string }
 *         geocodingProvider: { type: string }
 *         location: { type: string }
 *         venueName: { type: string }
 *         city: { type: string }
 *         province: { type: string }
 *         countryCode: { type: string }
 *         timezone: { type: string }
 *         latitude: { type: number }
 *         longitude: { type: number }
 *         precision: { type: string, enum: [approximate, exact] }
 *         match:
 *           type: object
 *           description: Optional provider match metadata. Confidence is not an assertion that a venue is correct.
 *           properties:
 *             resultType: { type: string }
 *             confidence: { type: number, minimum: 0, maximum: 1 }
 *             buildingConfidence: { type: number, minimum: 0, maximum: 1 }
 *             matchType: { type: string }
 *             street: { type: string }
 *             houseNumber: { type: string }
 */
const locationText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}]+$/u, "Location fields cannot contain control characters")

export const addressSchema = locationText(150)
export const localitySchema = locationText(100)
export const placeIdSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[a-z][a-z0-9-]*:[A-Za-z0-9_:-]+$/)
export const placeSearchSchema = z.strictObject({
  address: addressSchema,
  city: localitySchema,
  province: localitySchema,
  countryCode: z
    .string()
    .regex(/^[a-z]{2}$/i)
    .transform((value) => value.toUpperCase())
    .optional(),
  kind: z.enum(["address", "venue"]).optional(),
})

export const eventCoordinates = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  })
  .refine(
    ({ latitude, longitude }) => Math.round(latitude * 1e7) !== 0 || Math.round(longitude * 1e7) !== 0,
    "Coordinates must not be 0,0"
  )

export const venueNameSchema = locationText(150).nullable()
export const timezoneSchema = z
  .string()
  .max(100)
  .refine((value) => {
    if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(value)) return false
    try {
      new Intl.DateTimeFormat("en", { timeZone: value })
      return true
    } catch {
      return false
    }
  }, "timezone must be an IANA time zone")

const decimalCoordinate = z
  .string()
  .regex(/^-?(?:\d+(?:\.\d+)?|\.\d+)$/)
  .transform(Number)
export const reversePlaceSchema = z
  .strictObject({
    latitude: decimalCoordinate,
    longitude: decimalCoordinate,
  })
  .pipe(eventCoordinates)
