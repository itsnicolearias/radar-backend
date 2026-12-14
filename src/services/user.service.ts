import { notFound, validationError } from "../utils/errors"
import type { Transaction } from "sequelize"
import { sequelize } from "../models"
import { renewPresence, revokePresence, publishRadarPresence, radarPresence } from "./radar-presence.service"
import type { UpdateLocationInput, UpdateUserInput, ToggleVisibilityInput } from "../schemas/user.schema"
import Profile from "../models/profile.model"
import User from "../models/user.model"
import type { IUserResponse } from "../interfaces/user.interface"

export const ownUserAttributes = [
  "userId",
  "accountType",
  "firstName",
  "lastName",
  "email",
  "displayName",
  "username",
  "onboardingCompletedAt",
  "radarInvitePending",
  "lastSeenAt",
  "isVerified",
  "invisibleMode",
  "isVisible",
  "birthDate",
  "createdAt",
  "updatedAt",
]
export const getUserById = async (userId: string): Promise<IUserResponse> => {
  const user = await User.scope("personal").findByPk(userId, {
    include: [{ model: Profile, as: "Profile" }],
    attributes: ownUserAttributes,
  })

  if (!user) throw notFound("User not found")
  return { ...user.get({ plain: true }), isVisible: radarPresence(user).visible } as IUserResponse
}

export function updateUserLocation(
  userId: string,
  data: UpdateLocationInput,
  sessionId?: string,
  channel?: string,
  version?: number
) {
  return sequelize.transaction(async (transaction) => {
    const user = await getUserForUpdate(userId, transaction)
    return renewPresence(user, data, transaction, sessionId, channel, version)
  })
}

export function completeOnboarding(userId: string) {
  return sequelize.transaction(async (transaction) => {
    const user = await getUserForUpdate(userId, transaction)
    if (!user.displayName?.trim()) throw validationError("Confirm a display name first")
    if (!user.onboardingCompletedAt) await user.update({ onboardingCompletedAt: new Date() }, { transaction })
    return {
      onboardingCompletedAt: user.onboardingCompletedAt,
      isVisible: radarPresence(user).visible,
      invisibleMode: user.invisibleMode,
    }
  })
}

export async function getUserForUpdate(userId: string, transaction: Transaction) {
  const user = await User.scope("personal").findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE })
  if (!user) throw notFound("User not found")
  return user
}

export async function updateRadarUser(user: User, data: UpdateUserInput, transaction: Transaction) {
  const previous = radarPresence(user)
  const firstDisplayName = !user.displayName?.trim() && Boolean(data.displayName?.trim())
  const invisibleMode = data.invisibleMode ?? user.invisibleMode
  const willHaveDisplayName = Boolean((data.displayName ?? user.displayName)?.trim())
  let isVisible = user.isVisible
  if (data.invisibleMode !== undefined || firstDisplayName) {
    isVisible = willHaveDisplayName && !invisibleMode
  }

  if (!isVisible) await revokePresence(user.userId, undefined, undefined, transaction)
  await user.update(
    { ...data, invisibleMode, isVisible },
    {
      fields: ["firstName", "lastName", "displayName", "birthDate", "invisibleMode", "isVisible"],
      transaction,
    }
  )
  transaction.afterCommit(() => publishRadarPresence(previous, radarPresence(user)))
  return user
}

export function updateUser(userId: string, data: UpdateUserInput) {
  return sequelize.transaction(async (transaction) => {
    const user = await getUserForUpdate(userId, transaction)
    await updateRadarUser(user, data, transaction)
    return {
      userId: user.userId,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      displayName: user.displayName,
      birthDate: user.birthDate,
      username: user.username,
      invisibleMode: user.invisibleMode,
      isVisible: radarPresence(user).visible,
    }
  })
}

export function toggleVisibility(userId: string, data: ToggleVisibilityInput) {
  return sequelize.transaction(async (transaction) => {
    const user = await getUserForUpdate(userId, transaction)
    await updateRadarUser(user, { invisibleMode: !data.isVisible }, transaction)
    return { userId: user.userId, isVisible: radarPresence(user).visible }
  })
}

export async function completeRadarInvite(userId: string) {
  await User.scope("personal").update(
    { radarInvitePending: false },
    {
      where: { userId, radarInvitePending: true },
    }
  )
  return { radarInvitePending: false }
}
