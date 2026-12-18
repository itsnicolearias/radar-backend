import { forbidden, notFound, unauthorized, validationError } from "../utils/errors"
import type { Transaction } from "sequelize"
import { sequelize } from "../models"
import { canParticipateInRadar, publishRadarPresence, radarPresence } from "./radar-presence.service"
import type { UpdateLocationInput, UpdateUserInput, ToggleVisibilityInput } from "../schemas/user.schema"
import { invalidateRadar } from "../config/realtime"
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

export function updateUserLocation(userId: string, data: UpdateLocationInput, version = 0) {
  return sequelize.transaction(async (transaction) => {
    // A late GPS fix must recheck the preference and credentials under the same lock as hiding.
    const user = await getUserForUpdate(userId, transaction)
    if (user.sessionVersion !== version) throw unauthorized()
    if (!canParticipateInRadar(user) || user.invisibleMode || (!user.isVisible && !data.activateRadar)) {
      throw forbidden("Radar visibility required")
    }
    if (!user.displayName?.trim()) throw validationError("Confirm a display name first")
    const { latitude, longitude } = data
    await user.update(
      { lastLatitude: latitude, lastLongitude: longitude, ...(data.activateRadar && { isVisible: true }) },
      { transaction, logging: false }
    )
    transaction.afterCommit(invalidateRadar)
    return { userId, isVisible: user.isVisible, invisibleMode: user.invisibleMode }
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
  // Legacy profile forms can still request hiding. Only the visibility action may undo it.
  const hide = data.invisibleMode === true
  await user.update(
    { ...data, invisibleMode: hide || user.invisibleMode, isVisible: !hide && user.isVisible },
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

export function toggleVisibility(userId: string, data: ToggleVisibilityInput, version = 0) {
  return sequelize.transaction(async (transaction) => {
    const user = await getUserForUpdate(userId, transaction)
    if (user.sessionVersion !== version) throw unauthorized()
    if (data.isVisible && !canParticipateInRadar(user)) throw forbidden("Verification required")
    if (data.isVisible && !user.displayName?.trim()) throw validationError("Confirm a display name first")
    await user.update({ invisibleMode: !data.isVisible, isVisible: data.isVisible }, { transaction })
    transaction.afterCommit(invalidateRadar)
    return { userId, isVisible: user.isVisible, invisibleMode: user.invisibleMode }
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
