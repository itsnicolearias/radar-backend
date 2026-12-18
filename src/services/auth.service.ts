import { RADAR_EVENT_OWNER_EMAIL } from "../constants/account.constants"
import { col, fn, where, UniqueConstraintError } from "sequelize"
import bcrypt from "bcrypt"
import crypto from "crypto"
import { generateToken } from "../utils/jwt"
import { unauthorized, conflict, notFound } from "../utils/errors"
import { config } from "../config/config"
import type { RegisterUserInput, LoginUserInput } from "../schemas/auth.schema"
import { badRequest } from "@hapi/boom"
import User from "../models/user.model"
import { Profile, Subscription, SubscriptionPlan, sequelize } from "../models"
import { UserAttributes } from "../interfaces/user.interface"
import type { IResendVerificationEmailResponse, IVerifyEmailResponse } from "../interfaces/auth.interface"
import { sendVerificationEmail } from "./email.service"
import { DEFAULT_LANGUAGE } from "../interfaces/profile.interface"
import { publishRadarPresence, radarPresence } from "./radar-presence.service"

export interface AuthResponse {
  token: string
  user: Partial<UserAttributes>
}

export function emailMatches(email: string) {
  return where(fn("lower", col("User.email")), email.toLowerCase())
}

type Registration = Pick<RegisterUserInput, "firstName" | "lastName" | "email" | "language"> &
  (
    | { passwordHash: string; googleId?: never; isVerified: false }
    | { googleId: string; passwordHash: null; isVerified: boolean }
  )

async function sendVerification(user: User, token: string) {
  await sendVerificationEmail({
    userId: user.userId,
    to: user.email,
    userName: user.firstName,
    verificationUrl: `${config.url}/api/auth/verify-email/${token}`,
  })
}

export async function createPersonalAccount(data: Registration) {
  const verificationToken = data.isVerified ? null : crypto.randomBytes(32).toString("hex")
  const user = await sequelize.transaction(async (transaction) => {
    const freePlan = await SubscriptionPlan.findOne({ where: { name: "Free" }, transaction })
    if (!freePlan) throw badRequest("Free subscription plan not found. Please seed the database.")

    const createdUser = await User.create(
      {
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email.toLowerCase(),
        passwordHash: data.passwordHash,
        googleId: data.googleId,
        emailVerificationToken:
          verificationToken && crypto.createHash("sha256").update(verificationToken).digest("hex"),
        isVerified: data.isVerified,
        invisibleMode: false,
        isVisible: false,
        radarInvitePending: true,
      },
      { transaction }
    )

    await Profile.create(
      {
        userId: createdUser.userId,
        language: data.language || DEFAULT_LANGUAGE,
      },
      { transaction }
    )

    await Subscription.create(
      {
        userId: createdUser.userId,
        planId: freePlan.subscriptionPlanId,
        status: "active",
        startDate: new Date(),
        endDate: new Date("9999-12-31"),
      },
      { transaction }
    )

    return createdUser
  })

  if (verificationToken) await sendVerification(user, verificationToken)
  return user
}

export function authResponse(user: User): AuthResponse {
  return {
    token: generateToken({
      sessionId: crypto.randomUUID(),
      sessionVersion: user.sessionVersion,
      userId: user.userId,
      email: user.email,
      firstName: user.firstName,
    }),
    user: {
      userId: user.userId,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      isVerified: user.isVerified,
      displayName: user.displayName,
      username: user.username,
      onboardingCompletedAt: user.onboardingCompletedAt,
      invisibleMode: user.invisibleMode,
      isVisible: radarPresence(user).visible,
      radarInvitePending: user.radarInvitePending,
      birthDate: user.birthDate,
      ...(user.Profile && {
        Profile: user.Profile,
      }),
    },
  }
}

export const registerUser = async (data: RegisterUserInput): Promise<AuthResponse> => {
  try {
    if (
      data.email.trim().toLowerCase() === RADAR_EVENT_OWNER_EMAIL ||
      (await User.findOne({ where: emailMatches(data.email), attributes: ["userId"] }))
    ) {
      throw conflict("Email already registered")
    }
    const passwordHash = await bcrypt.hash(data.password, 10)
    const user = await createPersonalAccount({
      firstName: data.firstName,
      lastName: data.lastName,
      email: data.email,
      language: data.language,
      passwordHash,
      isVerified: false,
    })
    return authResponse(user)
  } catch (error) {
    if (error instanceof UniqueConstraintError) throw badRequest("Email already registered")
    throw badRequest(error)
  }
}

export const resendVerificationEmail = async (email: string): Promise<IResendVerificationEmailResponse> => {
  try {
    const user = await User.scope("personal").findOne({ where: emailMatches(email) })

    if (!user) {
      throw notFound("User not found")
    }

    if (user.isVerified) {
      throw badRequest("Email already verified")
    }

    const emailVerificationToken = crypto.randomBytes(32).toString("hex")
    const hashedToken = crypto.createHash("sha256").update(emailVerificationToken).digest("hex")

    await user.update({
      emailVerificationToken: hashedToken,
    })

    await sendVerification(user, emailVerificationToken)
    return { message: "Verification email sent" }
  } catch (error) {
    throw badRequest(error)
  }
}

export const loginUser = async (data: LoginUserInput): Promise<AuthResponse> => {
  try {
    const user = await User.scope("personal").findOne({ where: emailMatches(data.email), include: "Profile" })

    if (!user?.passwordHash) {
      throw unauthorized("Invalid email or password")
    }

    const isPasswordValid = await bcrypt.compare(data.password, user.passwordHash)

    if (!isPasswordValid) {
      throw unauthorized("Invalid email or password")
    }

    await user.update({ lastSeenAt: new Date() })

    return authResponse(user)
  } catch (error) {
    throw badRequest(error)
  }
}

export const verifyEmail = async (token: string): Promise<IVerifyEmailResponse> => {
  try {
    const hashedToken = crypto.createHash("sha256").update(token).digest("hex")

    const user = await User.scope("personal").findOne({
      where: { emailVerificationToken: hashedToken },
      include: "Profile",
    })

    if (!user || !user.Profile) {
      throw notFound("Invalid or expired verification token")
    }

    if (user.isVerified) {
      return {
        message: "Email already verified",
        user: {
          userId: user.userId,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          isVerified: user.isVerified,
          displayName: user.displayName,
          username: user.username,
          onboardingCompletedAt: user.onboardingCompletedAt,
          invisibleMode: user.invisibleMode,
          isVisible: radarPresence(user).visible,
          radarInvitePending: user.radarInvitePending,
          birthDate: user.birthDate,
        },
      }
    }

    const previous = radarPresence(user)
    await user.update({
      isVerified: true,
      emailVerificationToken: null,
      isVisible: Boolean(user.displayName?.trim()) && !user.invisibleMode && user.isVisible,
    })
    publishRadarPresence(previous, radarPresence(user))

    return {
      message: "Email verified successfully",
      user: {
        userId: user.userId,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        isVerified: user.isVerified,
        displayName: user.displayName,
        username: user.username,
        onboardingCompletedAt: user.onboardingCompletedAt,
        invisibleMode: user.invisibleMode,
        isVisible: radarPresence(user).visible,
        radarInvitePending: user.radarInvitePending,
        birthDate: user.birthDate,
        language: user.Profile.language,
      },
    }
  } catch (error) {
    throw badRequest(error)
  }
}
