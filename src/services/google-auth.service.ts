import Boom from "@hapi/boom"
import bcrypt from "bcrypt"
import { gaxios, OAuth2Client } from "google-auth-library"
import { Op, UniqueConstraintError } from "sequelize"
import { z } from "zod"
import { config } from "../config/config"
import { RADAR_EVENT_OWNER_EMAIL } from "../constants/account.constants"
import { sequelize, User } from "../models"
import { googleName, type GoogleAuthInput, type LinkGoogleInput } from "../schemas/auth.schema"
import { authResponse, createPersonalAccount, emailMatches } from "./auth.service"

const client = new OAuth2Client({ issuers: ["accounts.google.com", "https://accounts.google.com"] })
const claimsSchema = z.object({
  sub: z.string().min(1).max(255).regex(/^[!-~]+$/),
  email: z.email().max(150).toLowerCase(),
  email_verified: z.literal(true),
  exp: z.number().int(),
  hd: z.string().trim().min(1).optional(),
  given_name: googleName.optional().catch(undefined),
  family_name: googleName.optional().catch(undefined),
})
type Claims = z.infer<typeof claimsSchema>

function authError(statusCode: number, code: string, message: string) {
  const error = new Boom.Boom(message, { statusCode })
  error.output.payload.code = code
  return error
}

function identityConflict() {
  return authError(409, "GOOGLE_IDENTITY_CONFLICT", "Google identity already linked")
}

async function verifyGoogleToken(idToken: string): Promise<Claims> {
  const audience = config.googleClientId
  if (!audience) throw Boom.serverUnavailable("Google sign-in is disabled")

  let payload
  try {
    const ticket = await client.verifyIdToken({ idToken, audience })
    payload = ticket.getPayload()
  } catch (error) {
    // Library errors may contain the entire credential. Never forward or log them.
    if (error instanceof gaxios.GaxiosError) throw Boom.serverUnavailable("Google verification unavailable")
    throw Boom.unauthorized("Invalid Google ID token")
  }
  const claims = claimsSchema.safeParse(payload)
  // The library permits clock skew. Radar must not accept an already expired token.
  if (!claims.success || claims.data.exp <= Date.now() / 1000) {
    throw Boom.unauthorized("Invalid Google ID token")
  }
  if (claims.data.email === RADAR_EVENT_OWNER_EMAIL) throw Boom.forbidden("Google sign-in unavailable for this account")
  return claims.data
}

async function existingSession({ sub, email }: Claims) {
  // Inspect both keys in one snapshot. Only the stable subject can start a session.
  const accounts = await User.unscoped().findAll({
    where: { [Op.or]: [{ googleId: sub }, emailMatches(email)] },
    include: "Profile",
    logging: false,
  })
  const user = accounts.find(account => account.googleId === sub) ?? accounts[0]
  if (!user) return null
  if (user.accountType !== "personal") throw Boom.forbidden("Google sign-in unavailable for this account")
  if (user.googleId === sub) {
    await user.update({ lastSeenAt: new Date() })
    return { ...authResponse(user), isNewUser: false }
  }
  if (user.googleId) throw identityConflict()
  throw authError(409, "GOOGLE_LINK_REQUIRED", "Sign in with your password to link Google")
}

export async function authenticateGoogle(input: GoogleAuthInput) {
  const claims = await verifyGoogleToken(input.idToken)
  const session = await existingSession(claims)
  if (session) return session
  if (!input.acceptedTerms) throw authError(422, "TERMS_REQUIRED", "Accept the terms to register")

  const firstName = claims.given_name ?? input.firstName
  const lastName = claims.family_name ?? input.lastName
  if (!firstName || !lastName) {
    throw authError(422, "REGISTRATION_INCOMPLETE", "Provide the missing first name or last name")
  }

  try {
    const user = await createPersonalAccount({
      firstName, lastName, language: input.language,
      email: claims.email,
      googleId: claims.sub,
      passwordHash: null,
      isVerified: claims.email.endsWith("@gmail.com") || Boolean(claims.hd),
    })
    return { ...authResponse(user), isNewUser: true }
  } catch (error) {
    if (!(error instanceof UniqueConstraintError)) throw error
    // A simultaneous registration may have committed while our insert waited.
    const winner = await existingSession(claims)
    if (winner) return winner
    throw identityConflict()
  }
}

export async function linkGoogle(userId: string, input: LinkGoogleInput) {
  const claims = await verifyGoogleToken(input.idToken)
  try {
    await sequelize.transaction(async (transaction) => {
      const user = await User.unscoped().findOne({
        where: { userId, accountType: "personal" },
        transaction, lock: transaction.LOCK.UPDATE,
      })
      if (!user?.passwordHash || !(await bcrypt.compare(input.password, user.passwordHash))) {
        throw Boom.unauthorized("Invalid credentials")
      }
      if (!user.isVerified) throw authError(403, "EMAIL_VERIFICATION_REQUIRED", "Verify your Radar email before linking")
      if (user.email.toLowerCase() !== claims.email) throw Boom.forbidden("Google email does not match")
      if (user.googleId && user.googleId !== claims.sub) throw identityConflict()
      await user.update({ googleId: claims.sub }, { transaction })
    })
  } catch (error) {
    if (error instanceof UniqueConstraintError) throw identityConflict()
    throw error
  }
}
