import { z } from "zod"

export const updateLocationSchema = z.object({
  activateRadar: z.boolean().optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
})

export const updateUserSchema = z.object({
  firstName: z.string().min(2).optional(),
  lastName: z.string().min(2).optional(),
  displayName: z.string().trim().min(1).max(50).optional(),
  birthDate: z
    .union([z.iso.date(), z.iso.datetime({ offset: true }), z.date()])
    .pipe(z.coerce.date())
    .optional(),
  invisibleMode: z.boolean().optional(),
})

export const toggleVisibilitySchema = z.object({
  isVisible: z.boolean(),
})

export const updateProfilePhotoSchema = z.object({
  photoUrl: z.string().url(),
})

export type UpdateLocationInput = z.infer<typeof updateLocationSchema>
export type UpdateUserInput = z.infer<typeof updateUserSchema>
export type ToggleVisibilityInput = z.infer<typeof toggleVisibilitySchema>
export type UpdateProfilePhotoInput = z.infer<typeof updateProfilePhotoSchema>

export const userSearchSchema = z.object({
  q: z
    .string()
    .trim()
    .transform((value) => value.toLowerCase().replace(/^@/, ""))
    .pipe(
      z
        .string()
        .min(2)
        .max(32)
        .regex(/^[a-z0-9-]+$/)
    ),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
})

export const userContextParamsSchema = z.object({ userId: z.string().uuid() })

export type UserSearchInput = z.infer<typeof userSearchSchema>
