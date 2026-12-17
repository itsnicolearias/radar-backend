import { Op } from "sequelize";
import { Profile, User, sequelize } from "../models";
import type { IRadarUserResponse } from "../interfaces/radar.interface";
import { geoQuerySchema, type GeoQueryInput } from "../schemas/geo.schema";
import { decimalToNumber } from "../utils/decimal";
import { validationError } from "../utils/errors";
import EventService from "./event.service";
import SignalService from "./signal.service";
import { assertSearchRadius } from "./subscription-radius.service";
import { radarVerificationFilter } from "./radar-presence.service";
import { visibleAge } from "./user-directory.service";

export const getNearbyUsers = async (
  userId: string,
  { latitude, longitude, radius }: GeoQueryInput
): Promise<IRadarUserResponse[]> => {
  const origin = sequelize.cast(sequelize.fn("ST_MakePoint", longitude, latitude), "geography");
  const position = sequelize.cast(
    sequelize.fn("ST_MakePoint", sequelize.col("last_longitude"), sequelize.col("last_latitude")),
    "geography"
  );
  const nearbyUsers = await User.findAll({
    where: {
      userId: { [Op.ne]: userId },
      accountType: "personal",
      ...radarVerificationFilter(),
      isVisible: true,
      invisibleMode: false,
      lastLatitude: { [Op.between]: [-90, 90] },
      lastLongitude: { [Op.between]: [-180, 180] },
      [Op.and]: sequelize.where(sequelize.fn("ST_DWithin", origin, position, radius), true),
    },
    include: [{
      model: Profile,
      as: "Profile",
      attributes: ["photoUrl", "bio", "age", "interests", "province", "showAge", "showLocation"],
    }],
    attributes: {
      exclude: ["passwordHash", "emailVerificationToken", "googleId", "isVerified", "email", "birthDate", "firstName", "lastName", "radarInvitePending"],
      include: [[sequelize.fn("ST_Distance", origin, position), "distance"]],
    },
    order: [[sequelize.col("distance"), "ASC"], ["userId", "ASC"]],
    limit: 50,
  });

  return nearbyUsers.map((user) => ({
    ...user.get({ plain: true }),
    Profile: visibleAge(user.Profile?.get({ plain: true })) ?? null,
    lastLatitude: decimalToNumber(user.lastLatitude),
    lastLongitude: decimalToNumber(user.lastLongitude),
  })) as unknown as IRadarUserResponse[];
};

export const getNearbyAll = async (userId: string, query: unknown) => {
  const parsed = geoQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw validationError(parsed.error.issues.map(({ path, message }) =>
      `${path.join(".")}: ${message}`
    ).join(", "));
  }
  const geo = parsed.data;
  await assertSearchRadius(geo.radius, userId);

  const [users, events, signals] = await Promise.all([
    getNearbyUsers(userId, geo),
    EventService.getNearbyEvents(geo, userId),
    SignalService.getNearbySignals(userId, geo),
  ]);

  return { users, events, signals };
};
