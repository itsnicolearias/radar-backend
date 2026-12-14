import { fn, col, Op, where, type IncludeOptions } from "sequelize";
import { Profile, User } from "../models";
import { notFound } from "../utils/errors";
import type { UserSearchInput } from "../schemas/user.schema";
import type { IUserPublicContext } from "../interfaces/user.interface";
import { radarPresence, radarVerificationFilter } from "./radar-presence.service";

const PAGE_SIZE = 20;
const publicUserAttributes = ["userId", "username", "displayName"];
const contextUserAttributes = [...publicUserAttributes, "isVerified", "isVisible", "invisibleMode"];

const publicProfileInclude = () => ({
  model: Profile,
  as: "Profile",
  attributes: ["photoUrl", "bio", "age", "interests", "province", "showAge", "showLocation"],
});

export const publicUserInclude = (as: "Sender" | "Receiver"): IncludeOptions => ({
  model: User,
  as,
  where: { accountType: "personal" },
  attributes: contextUserAttributes,
  include: [publicProfileInclude()],
});

export function visibleAge<T extends { age?: number | null; showAge?: boolean }>(profile?: T | null) {
  return profile && { ...profile, age: profile.showAge === true ? profile.age ?? null : null };
}

export function publicUserContext(user: User): IUserPublicContext {
  const profile = user.Profile;
  return {
    userId: user.userId,
    username: user.username,
    displayName: user.displayName,
    Profile: profile ? {
      photoUrl: profile.photoUrl,
      bio: profile.bio,
      age: profile.showAge === true ? profile.age : null,
      interests: profile.interests,
      province: profile.showLocation === true && radarPresence(user).visible ? profile.province : null,
      showAge: profile.showAge === true,
      showLocation: profile.showLocation === true,
    } : { photoUrl: null },
  };
}

export async function getPublicUserContext(userId: string) {
  const user = await User.scope("personal").findOne({
    where: { userId, ...radarVerificationFilter() },
    attributes: contextUserAttributes,
    include: [publicProfileInclude()],
  });
  if (!user) throw notFound("User not found");
  return publicUserContext(user);
}

export async function searchUsers(userId: string, { q, page }: UserSearchInput) {
  const normalizedUsername = fn("lower", col("User.username"));
  const users = await User.scope("personal").findAll({
    where: {
      userId: { [Op.ne]: userId },
      isVerified: true,
      [Op.and]: where(normalizedUsername, { [Op.like]: `${q}%` }),
    },
    attributes: publicUserAttributes,
    include: [{ model: Profile, as: "Profile", attributes: ["photoUrl"] }],
    order: [[normalizedUsername, "ASC"]],
    offset: (page - 1) * PAGE_SIZE,
    limit: PAGE_SIZE + 1,
  });

  return {
    users: users.slice(0, PAGE_SIZE).map((user) => ({
      userId: user.userId,
      username: user.username,
      displayName: user.displayName,
      Profile: { photoUrl: user.Profile?.photoUrl ?? null },
    })),
    hasMore: users.length > PAGE_SIZE,
  };
}

export function serializeParticipant(user?: User) {
  if (!user) return undefined;
  return {
    ...user.get({ plain: true }),
    Profile: visibleAge(user.Profile?.get({ plain: true })) ?? null,
  };
}
