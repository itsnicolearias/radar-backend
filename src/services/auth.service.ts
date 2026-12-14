import { RADAR_EVENT_OWNER_EMAIL } from "../constants/account.constants"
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

export const registerUser = async (data: RegisterUserInput): Promise<AuthResponse> => {
  try {
    if (data.email.trim().toLowerCase() === RADAR_EVENT_OWNER_EMAIL) {
      throw conflict("Email already registered")
    }
    const existingUser = await User.findOne({ where: { email: data.email } })

    if (existingUser) {
      throw conflict("Email already registered")
    }

    const passwordHash = await bcrypt.hash(data.password, 10)

    const emailVerificationToken = crypto.randomBytes(32).toString("hex")
    const hashedToken = crypto.createHash("sha256").update(emailVerificationToken).digest("hex")

    const user = await sequelize.transaction(async (transaction) => {
      const freePlan = await SubscriptionPlan.findOne({ where: { name: "Free" }, transaction })
      if (!freePlan) throw badRequest("Free subscription plan not found. Please seed the database.")

      const createdUser = await User.create(
        {
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          passwordHash,
          emailVerificationToken: hashedToken,
          isVerified: false,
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

    const token = generateToken({
      sessionId: crypto.randomUUID(),
      sessionVersion: user.sessionVersion,
      userId: user.userId,
      email: user.email,
      firstName: user.firstName,
    })

    const verificationUrl = `${config.url}/api/auth/verify-email/${emailVerificationToken}`
    await sendVerificationEmail({
      userId: user.userId,
      to: user.email,
      userName: user.firstName,
      verificationUrl,
    })

    return {
      token,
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
  } catch (error) {
    throw badRequest(error)
  }
}

export const resendVerificationEmail = async (email: string): Promise<IResendVerificationEmailResponse> => {
  try {
    const user = await User.scope("personal").findOne({ where: { email } })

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

    const verificationUrl = `${config.url}/api/auth/verify-email/${emailVerificationToken}`
    await sendVerificationEmail({
      userId: user.userId,
      to: user.email,
      userName: user.firstName,
      verificationUrl,
    })

    return { message: "Verification email sent" }
  } catch (error) {
    throw badRequest(error)
  }
}

export const loginUser = async (data: LoginUserInput): Promise<AuthResponse> => {
  try {
    const user = await User.scope("personal").findOne({ where: { email: data.email }, include: "Profile" })

    if (!user?.passwordHash) {
      throw unauthorized("Invalid email or password")
    }

    const isPasswordValid = await bcrypt.compare(data.password, user.passwordHash)

    if (!isPasswordValid) {
      throw unauthorized("Invalid email or password")
    }

    await user.update({ lastSeenAt: new Date() })

    const token = generateToken({
      sessionId: crypto.randomUUID(),
      sessionVersion: user.sessionVersion,
      userId: user.userId,
      email: user.email,
      firstName: user.firstName,
    })

    return {
      token,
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

        Profile: user.Profile,
      },
    }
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
