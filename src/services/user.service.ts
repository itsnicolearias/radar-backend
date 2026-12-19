import { forbidden, notFound, validationError } from "../utils/errors"
import type { Transaction } from "sequelize"
import { sequelize } from "../models"
import { canParticipateInRadar, publishRadarPresence, radarPresence } from "./radar-presence.service"
import logger from "../utils/logger"
import { updateLocationSchema, updateUserSchema, type UpdateLocationInput, type UpdateUserInput, type ToggleVisibilityInput } from "../schemas/user.schema"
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

export function updateUserLocation(userId: string, input: UpdateLocationInput) {
  const parsed = updateLocationSchema.safeParse(input);
  if (!parsed.success) throw validationError("Invalid location or radar notice");
  const data = parsed.data;
  return sequelize.transaction(async (transaction) => {
    const user = await getUserForUpdate(userId, transaction);
    const previous = radarPresence(user);
    if (data.activateRadar && (user.invisibleMode || !user.displayName?.trim() || !canParticipateInRadar(user))) {
      throw forbidden("Radar activation is unavailable");
    }
    await user.update({
      ...(data.activateRadar && { isVisible: true }),
      lastLatitude: data.latitude,
      lastLongitude: data.longitude,
      lastSeenAt: new Date(),
    }, { transaction });
    const current = radarPresence(user);
    transaction.afterCommit(() => {
      if (data.activateRadar && !previous.visible && current.visible) {
        logger.info("Radar activated", { userId, noticeVersion: data.noticeVersion });
      }
      publishRadarPresence(previous, current);
    });

    return {
      userId: user.userId,
      isVisible: current.visible,
      invisibleMode: user.invisibleMode,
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
  // A stale form may request more privacy, but only an explicit action can publish.
  const { invisibleMode, ...fields } = updateUserSchema.parse(data);
  await user.update({
    ...fields,
    ...(invisibleMode === true && { invisibleMode: true, isVisible: false }),
  }, { transaction });
  if (previous.visible && !user.isVisible) {
    transaction.afterCommit(() => { publishRadarPresence(previous, radarPresence(user)); });
  }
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
    const previous = radarPresence(user);
    const isVisible = data.isVisible && canParticipateInRadar(user) && Boolean(user.displayName?.trim());
    await user.update({ invisibleMode: !data.isVisible, isVisible }, { transaction });
    transaction.afterCommit(() => { publishRadarPresence(previous, radarPresence(user)); });
    return { userId: user.userId, isVisible: radarPresence(user).visible };
  });
}

export async function completeRadarInvite(userId: string) {
  await User.scope("personal").update({ radarInvitePending: false }, {
    where: { userId, radarInvitePending: true },
  });
  return { radarInvitePending: false };
}
