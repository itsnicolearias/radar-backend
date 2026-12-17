import { notFound } from "../utils/errors"
import type { Transaction } from "sequelize"
import { sequelize } from "../models"
import { canParticipateInRadar, publishRadarPresence, radarPresence } from "./radar-presence.service"
import type { UpdateLocationInput, UpdateUserInput, ToggleVisibilityInput } from "../schemas/user.schema"
import Profile from "../models/profile.model"
import User from "../models/user.model"
import type {
  IUserResponse,
} from "../interfaces/user.interface"

export const getUserById = async (userId: string): Promise<IUserResponse> => {
  const user = await User.scope("personal").findByPk(userId, {
    include: [{ model: Profile, as: "Profile" }],
    attributes: { exclude: ["passwordHash", "emailVerificationToken", "googleId"] },
  });

  if (!user) throw notFound("User not found");
  return { ...user.get({ plain: true }), isVisible: radarPresence(user).visible } as unknown as IUserResponse;
}

export function updateUserLocation(userId: string, data: UpdateLocationInput) {
  return sequelize.transaction(async (transaction) => {
    const user = await getUserForUpdate(userId, transaction);
    const previous = radarPresence(user);
    await user.update({
      lastLatitude: data.latitude,
      lastLongitude: data.longitude,
      lastSeenAt: new Date(),
    }, { transaction });
    transaction.afterCommit(() => publishRadarPresence(previous, radarPresence(user)));

    return {
      userId: user.userId,
      latitude: user.lastLatitude,
      longitude: user.lastLongitude,
      lastSeenAt: user.lastSeenAt,
    };
  });
}

export async function getUserForUpdate(userId: string, transaction: Transaction) {
  const user = await User.scope("personal").findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!user) throw notFound("User not found");
  return user;
}

export async function updateRadarUser(user: User, data: UpdateUserInput, transaction: Transaction) {
  const previous = radarPresence(user);
  const firstDisplayName = !user.displayName?.trim() && Boolean(data.displayName?.trim());
  const invisibleMode = data.invisibleMode ?? user.invisibleMode;
  const willHaveDisplayName = Boolean((data.displayName ?? user.displayName)?.trim());
  let isVisible = user.isVisible;
  if (data.invisibleMode !== undefined || firstDisplayName) {
    isVisible = canParticipateInRadar(user) && willHaveDisplayName && !invisibleMode;
  }

  await user.update({ ...data, invisibleMode, isVisible }, {
    fields: ["firstName", "lastName", "displayName", "birthDate", "invisibleMode", "isVisible"],
    transaction,
  });
  transaction.afterCommit(() => publishRadarPresence(previous, radarPresence(user)));
  return user;
}

export function updateUser(userId: string, data: UpdateUserInput) {
  return sequelize.transaction(async (transaction) => {
    const user = await getUserForUpdate(userId, transaction);
    await updateRadarUser(user, data, transaction);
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
    };
  });
}

export function toggleVisibility(userId: string, data: ToggleVisibilityInput) {
  return sequelize.transaction(async (transaction) => {
    const user = await getUserForUpdate(userId, transaction);
    await updateRadarUser(user, { invisibleMode: !data.isVisible }, transaction);
    return { userId: user.userId, isVisible: radarPresence(user).visible };
  });
}

export async function completeRadarInvite(userId: string) {
  await User.scope("personal").update({ radarInvitePending: false }, {
    where: { userId, radarInvitePending: true },
  });
  return { radarInvitePending: false };
}
