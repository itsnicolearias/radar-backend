import { z } from "zod"
import { languageSchema } from "./profile.schema";

export const registerUserSchema = z.object({
  firstName: z.string().min(2, "First name must be at least 2 characters"),
  lastName: z.string().min(2, "Last name must be at least 2 characters"),
  email: z.string().email("Invalid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  language: languageSchema.optional(),
})

export const loginUserSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
});

export const resendVerificationEmailSchema = z.object({
  email: z.string().email('Invalid email address'),
});

export type RegisterUserInput = z.infer<typeof registerUserSchema>;
export type LoginUserInput = z.infer<typeof loginUserSchema>;
export type ResendVerificationEmailInput = z.infer<
  typeof resendVerificationEmailSchema
>;

const idToken = z.string().min(1).max(8192);
export const googleName = z.string().trim().min(1).max(100).regex(/^\P{Cc}+$/u);

export const googleAuthSchema = z.strictObject({
  idToken,
  acceptedTerms: z.boolean().optional(),
  firstName: googleName.optional(),
  lastName: googleName.optional(),
  language: languageSchema.optional(),
});

export const linkGoogleSchema = z.strictObject({
  idToken,
  password: z.string().min(1).max(1024),
});

export type GoogleAuthInput = z.infer<typeof googleAuthSchema>;
export type LinkGoogleInput = z.infer<typeof linkGoogleSchema>;
