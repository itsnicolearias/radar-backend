import { z } from "zod"
import { addressSchema, eventCoordinates, localitySchema, placeIdSchema, timezoneSchema } from "./place.schema"

const coordinates = eventCoordinates.shape
export const eventLocationFields = z
  .object({
    location: addressSchema,
    ...coordinates,
    city: localitySchema,
    province: localitySchema,
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    timezone: timezoneSchema,
    locationSource: z.enum(["geocoded", "manual"]),
    locationConfirmed: z.literal(true),
    confirmedCoordinates: eventCoordinates,
    placeId: placeIdSchema,
    geocodingProvider: z.never(),
  })
  .partial()

const legacy = z.strictObject({ location: addressSchema, ...coordinates })
const manual = legacy.extend({
  locationSource: z.literal("manual"),
  locationConfirmed: z.literal(true),
  city: localitySchema,
  province: localitySchema,
  countryCode: eventLocationFields.shape.countryCode.unwrap(),
  timezone: timezoneSchema,
})
const geocoded = z.strictObject({
  locationSource: z.literal("geocoded"),
  locationConfirmed: z.literal(true),
  placeId: placeIdSchema,
  confirmedCoordinates: eventCoordinates.optional(),
})

export const eventLocationSchema = z
  .union([geocoded, manual, legacy])
  .superRefine((value, ctx) => {
    if ("latitude" in value && !eventCoordinates.safeParse(value).success) {
      ctx.addIssue({ code: "custom", path: ["latitude"], message: "Coordinates must not be 0,0" })
    }
  })
  .transform((value) => {
    if ("locationSource" in value) return value
    return { ...value, locationSource: null }
  })

export type EventLocationWrite = z.output<typeof eventLocationSchema>
